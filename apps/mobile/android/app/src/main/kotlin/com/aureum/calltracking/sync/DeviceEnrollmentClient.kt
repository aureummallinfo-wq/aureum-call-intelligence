package com.aureum.calltracking.sync

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.aureum.calltracking.BuildConfig
import com.aureum.calltracking.MetadataCaptureScheduler
import com.aureum.calltracking.SecureFieldCipher
import com.aureum.calltracking.recording.AudioSourceSelector
import com.aureum.calltracking.recording.CallRecorderService
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class DeviceEnrollmentClient(private val context: Context) {
    private val prefs = context.getSharedPreferences("aureum_device", Context.MODE_PRIVATE)

    init {
        // Legacy plaintext credentials never grant a new session.
        synchronized(LOCK) {
            if (prefs.contains("device_token")) prefs.edit().remove("device_token").commit()
        }
    }

    data class Session(
        val baseUrl: String,
        val tenantId: String,
        val userId: String,
        val deviceId: String,
        val token: String,
        val consentAt: Long,
        val recordingEnabled: Boolean,
    )

    fun enroll(
        baseUrl: String, tenantSlug: String, enrollmentCode: String,
        expectedTenantId: String, userId: String, allowRecording: Boolean, accessToken: String,
    ): EnrollmentResult {
        val base = baseUrl.trimEnd('/')
        if (base != PRODUCTION_API || !SyncContract.isUuid(expectedTenantId) ||
            !SyncContract.isUuid(userId) || tenantSlug.isBlank() ||
            enrollmentCode.length !in 8..20 || accessToken.isBlank() || accessToken.length > 8192 ||
            accessToken.any { it.isWhitespace() }
        ) return EnrollmentResult.Error("Invalid production pairing details.")
        if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED ||
            context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED
        ) return EnrollmentResult.Error("Call permissions are required before pairing.")
        // One pairing at a time. Consent begins only after the server has accepted this code.
        val generation = synchronized(LOCK) {
            if (session() != null) return EnrollmentResult.Error("Pause the current pairing before replacing it.")
            prefs.getLong("generation", 0L)
        }
        val payload = JSONObject().apply {
            put("tenantSlug", tenantSlug)
            put("enrollmentCode", enrollmentCode)
            put("deviceModel", Build.MODEL)
            put("manufacturer", Build.MANUFACTURER)
            put("androidVersion", Build.VERSION.RELEASE)
            put("appVersion", getAppVersion())
            put("appBuildNumber", getAppBuildNumber().coerceAtLeast(1))
            put("simCount", getSimCount())
        }.toString().toByteArray(Charsets.UTF_8)
        return try {
            val conn = URL("$base/v1/devices/enroll").openConnection() as HttpURLConnection
            try {
                conn.requestMethod = "POST"
                conn.instanceFollowRedirects = false
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("Authorization", "Bearer $accessToken")
                conn.setRequestProperty("X-Tenant-Id", expectedTenantId)
                conn.connectTimeout = 15_000
                conn.readTimeout = 15_000
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(payload.size)
                conn.outputStream.use { it.write(payload) }
                val code = conn.responseCode
                if (code !in 200..299) return EnrollmentResult.Failed(code)
                val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                val tenantId = json.getString("tenantId")
                val deviceId = json.getString("deviceId")
                val deviceToken = json.getString("deviceToken")
                if (tenantId != expectedTenantId || !SyncContract.isUuid(deviceId) ||
                    deviceToken.length !in 32..512
                ) return EnrollmentResult.Error("Pairing response does not match this workspace.")
                val recording = allowRecording && BuildConfig.ENTERPRISE_FEATURES && Build.VERSION.SDK_INT >= 26 &&
                    AudioSourceSelector.select(context).tier == AudioSourceSelector.Tier.ENTERPRISE &&
                    context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED &&
                    (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                        PackageManager.PERMISSION_GRANTED)
                synchronized(LOCK) {
                    // A login/logout transition during the request must not activate this device.
                    if (generation != prefs.getLong("generation", 0L) || session() != null ||
                        Thread.currentThread().isInterrupted) {
                        return EnrollmentResult.Error("Pairing was cancelled. Request a new enrollment code.")
                    }
                    val encryptedToken = SecureFieldCipher().encrypt(deviceToken, aad(tenantId, userId, deviceId))
                    check(prefs.edit().putString("api_base_url", base)
                        .putString("tenant_id", tenantId).putString("user_id", userId)
                        .putString("device_id", deviceId).putString("device_token_encrypted", encryptedToken)
                        .remove("device_token").putBoolean("enrolled", true)
                        .putBoolean("recording_enabled", recording)
                        .putLong("consent_at", System.currentTimeMillis())
                        .putLong("generation", generation + 1).remove("last_sync_at").commit())
                }
                runCatching { MetadataCaptureScheduler.schedule(context) }
                runCatching { SyncJobService.schedulePeriodic(context) }
                runCatching { SyncJobService.scheduleImmediate(context) }
                EnrollmentResult.Success(deviceId, recording)
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            EnrollmentResult.Error("Could not securely enroll. Check the connection or request a fresh code.")
        }
    }

    fun session(): Session? = synchronized(LOCK) {
        if (!prefs.getBoolean("enrolled", false)) return@synchronized null
        val base = prefs.getString("api_base_url", null) ?: return@synchronized null
        val tenant = prefs.getString("tenant_id", null) ?: return@synchronized null
        val actor = prefs.getString("user_id", null) ?: return@synchronized null
        val device = prefs.getString("device_id", null) ?: return@synchronized null
        val encrypted = prefs.getString("device_token_encrypted", null) ?: return@synchronized null
        val consent = prefs.getLong("consent_at", 0L)
        if (base != PRODUCTION_API || !SyncContract.isUuid(tenant) || !SyncContract.isUuid(actor) ||
            !SyncContract.isUuid(device) || consent <= 0L) return@synchronized null
        val token = runCatching { SecureFieldCipher().decrypt(encrypted, aad(tenant, actor, device)) }.getOrNull()
            ?: return@synchronized null
        if (token.length !in 32..512) return@synchronized null
        Session(base, tenant, actor, device, token, consent, prefs.getBoolean("recording_enabled", false))
    }

    fun scopedSession(tenantId: String?, userId: String?): Session? =
        session()?.takeIf { it.tenantId == tenantId && it.userId == userId }

    fun isCurrent(session: Session): Boolean = synchronized(LOCK) {
        prefs.getBoolean("enrolled", false) &&
            prefs.getString("tenant_id", null) == session.tenantId &&
            prefs.getString("user_id", null) == session.userId &&
            prefs.getString("device_id", null) == session.deviceId &&
            prefs.getLong("consent_at", 0L) == session.consentAt &&
            prefs.contains("device_token_encrypted")
    }

    fun lastSyncAt(session: Session): Long? = synchronized(LOCK) {
        if (!isCurrent(session)) return@synchronized null
        prefs.getLong("last_sync_at", 0L).takeIf { it > 0L }
    }

    fun noteAcknowledgement(session: Session) = synchronized(LOCK) {
        if (isCurrent(session)) prefs.edit().putLong("last_sync_at", System.currentTimeMillis()).commit()
    }

    fun pause(): Boolean {
        val cleared = synchronized(LOCK) {
            val generation = prefs.getLong("generation", 0L)
            prefs.edit().clear().putLong("generation", generation + 1).commit()
        }
        MetadataCaptureScheduler.cancel(context)
        SyncJobService.cancel(context)
        runCatching { CallRecorderService.stop(context) }
        return cleared
    }

    private fun getAppVersion(): String =
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0.0.0"

    @Suppress("DEPRECATION")
    private fun getAppBuildNumber(): Int =
        context.packageManager.getPackageInfo(context.packageName, 0).let {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) it.longVersionCode.toInt() else it.versionCode
        }

    @Suppress("DEPRECATION")
    private fun getSimCount(): Int = runCatching {
        val tm = context.getSystemService(android.telephony.TelephonyManager::class.java)
        if (Build.VERSION.SDK_INT >= 30) tm.activeModemCount else tm.phoneCount
    }.getOrDefault(1).coerceIn(1, 4)

    companion object {
        private const val PRODUCTION_API = "https://api.aureummall.info"
        private val LOCK = Any()
        private fun aad(tenant: String, user: String, device: String) = "enrollment:$tenant:$user:$device"
    }
}

sealed class EnrollmentResult {
    data class Success(val deviceId: String, val recordingEnabled: Boolean) : EnrollmentResult()
    data class Failed(val httpCode: Int) : EnrollmentResult()
    data class Error(val message: String) : EnrollmentResult()
}
