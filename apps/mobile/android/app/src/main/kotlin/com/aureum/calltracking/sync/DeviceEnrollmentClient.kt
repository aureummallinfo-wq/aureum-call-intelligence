package com.aureum.calltracking.sync

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

class DeviceEnrollmentClient(private val context: Context) {
    private val prefs = context.getSharedPreferences("aureum_device", Context.MODE_PRIVATE)

    fun enroll(baseUrl: String, tenantSlug: String, enrollmentCode: String): EnrollmentResult {
        val payload = JSONObject().apply {
            put("tenantSlug", tenantSlug)
            put("enrollmentCode", enrollmentCode)
            put("deviceModel", Build.MODEL)
            put("manufacturer", Build.MANUFACTURER)
            put("androidVersion", Build.VERSION.RELEASE)
            put("appVersion", getAppVersion())
            put("appBuildNumber", getAppBuildNumber())
            put("simCount", getSimCount())
        }

        return try {
            val url = URL("$baseUrl/v1/devices/enroll")
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.doOutput = true

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }

            val code = conn.responseCode
            if (code in 200..299) {
                val body = conn.inputStream.bufferedReader().readText()
                val json = JSONObject(body)
                val deviceId = json.getString("deviceId")
                val deviceToken = json.getString("deviceToken")
                val tenantId = json.getString("tenantId")

                prefs.edit()
                    .putString("api_base_url", baseUrl)
                    .putString("tenant_slug", tenantSlug)
                    .putString("tenant_id", tenantId)
                    .putString("device_id", deviceId)
                    .putString("device_token", deviceToken)
                    .putBoolean("enrolled", true)
                    .apply()

                SyncJobService.schedulePeriodic(context)
                EnrollmentResult.Success(deviceId)
            } else {
                val errorBody = conn.errorStream?.bufferedReader()?.readText() ?: ""
                EnrollmentResult.Failed(code, errorBody)
            }
        } catch (e: Exception) {
            EnrollmentResult.Error(e.message ?: "Unknown error")
        }
    }

    fun isEnrolled(): Boolean = prefs.getBoolean("enrolled", false)

    private fun getAppVersion(): String =
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0.0.0"

    @Suppress("DEPRECATION")
    private fun getAppBuildNumber(): Int =
        context.packageManager.getPackageInfo(context.packageName, 0).let {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) it.longVersionCode.toInt()
            else it.versionCode
        }

    private fun getSimCount(): Int {
        val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as android.telephony.TelephonyManager
        return try { tm.activeModemCount } catch (_: Exception) { 1 }
    }
}

sealed class EnrollmentResult {
    data class Success(val deviceId: String) : EnrollmentResult()
    data class Failed(val httpCode: Int, val body: String) : EnrollmentResult()
    data class Error(val message: String) : EnrollmentResult()
}
