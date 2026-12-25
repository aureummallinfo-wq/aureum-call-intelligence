package com.aureum.calltracking

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import com.aureum.calltracking.recording.AudioSourceSelector

import com.aureum.calltracking.recording.RecordingFileStore
import com.aureum.calltracking.sync.DeviceEnrollmentClient
import com.aureum.calltracking.sync.EnrollmentResult
import com.aureum.calltracking.sync.SyncContract
import com.aureum.calltracking.sync.SyncJobService
import java.util.concurrent.Executors
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var pendingPermissionResult: MethodChannel.Result? = null
    private val enrollmentExecutor = Executors.newSingleThreadExecutor()
    private val enrollment by lazy { DeviceEnrollmentClient(applicationContext) }
    private val distributionFeatures by lazy { DistributionFeatures(this) }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            CHANNEL_NAME,
        ).setMethodCallHandler { call, result ->
            val scope = { enrollment.scopedSession(call.argument<String>("expectedTenantId"), call.argument<String>("userId")) }
            when (call.method) {
                "enrollDevice" -> {
                    val base = call.argument<String>("baseUrl").orEmpty()
                    val slug = call.argument<String>("tenantSlug").orEmpty()
                    val code = call.argument<String>("enrollmentCode").orEmpty()
                    val tenant = call.argument<String>("expectedTenantId").orEmpty()
                    val actor = call.argument<String>("userId").orEmpty()
                    val recording = call.argument<Boolean>("allowRecording") == true
                    val accessToken = call.argument<String>("accessToken").orEmpty()
                    enrollmentExecutor.execute {
                        val response = when (val value = enrollment.enroll(base, slug, code, tenant, actor, recording, accessToken)) {
                            is EnrollmentResult.Success -> mapOf("enrolled" to true, "deviceId" to value.deviceId,
                                "recordingEnabled" to value.recordingEnabled)
                            is EnrollmentResult.Failed -> mapOf("enrolled" to false, "error" to "Pairing rejected (HTTP ${value.httpCode}). Check the code.")
                            is EnrollmentResult.Error -> mapOf("enrolled" to false, "error" to value.message)
                        }
                        runOnUiThread { result.success(response) }
                    }
                }
                "isEnrolled" -> result.success(scope() != null)
                "pauseEnrollment" -> result.success(enrollment.pause())
                "triggerSync" -> {
                    if (scope() == null) result.success(false)
                    else {
                        val capture = MetadataCaptureScheduler.schedule(applicationContext)
                        val periodic = SyncJobService.schedulePeriodic(applicationContext)
                        val immediate = SyncJobService.scheduleImmediate(applicationContext)
                        result.success(capture && periodic && immediate)
                    }
                }
                "getDeviceSnapshot" -> result.success(deviceSnapshot(scope()))
                "getRecentCalls" -> getRecentCalls(scope(), result)
                "requestCallPermissions" -> requestCallPermissions(result)
                "openRecorderCompanion" -> result.success(openRecorderCompanion())
                "openWirelessDebugging" -> result.success(false)
                "getRecordingCapability" -> result.success(getRecordingCapability(scope()))
                "getRecordingFilePath" -> {
                    val callLogId = (call.argument<Number>("callLogId"))?.toLong() ?: -1L
                    result.success(getRecordingFilePath(scope(), callLogId))
                }
                "requestRecordingPermissions" -> requestRecordingPermissions(result)
                "isAccessibilityEnabled" -> result.success(
                    false,
                )
                else -> result.notImplemented()
            }
        }

        if (hasCallPermissions()) {
            MetadataCaptureScheduler.schedule(applicationContext)
        }
    }

    private fun deviceSnapshot(session: DeviceEnrollmentClient.Session?): Map<String, Any?> {
        val recorderAvailable = distributionFeatures.isRecorderAvailable()
        val pendingEvents = runCatching {
            if (session == null) 0 else CallOutboxStore(applicationContext, session.deviceId).use(CallOutboxStore::pendingCount)
        }.getOrDefault(0)
        return mapOf(
            "enrolled" to (session != null),
            "recordingEnabled" to (session?.recordingEnabled == true),
            "deviceId" to session?.deviceId,
            "lastSyncAt" to session?.let { enrollment.lastSyncAt(it) },
            "callLogPermission" to hasCallPermissions(),
            "recorderInstalled" to recorderAvailable,
            // Installation is not health. Keep this false until an authenticated,
            // freshness-checked companion heartbeat is implemented.
            "recorderHealthy" to false,
            "recorderHealthVerified" to false,
            "androidVersion" to "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
            "pendingEvents" to pendingEvents,
            "enterpriseFeatures" to BuildConfig.ENTERPRISE_FEATURES,
        )
    }

    private fun getRecentCalls(session: DeviceEnrollmentClient.Session?, result: MethodChannel.Result) {
        if (session == null) { result.success(emptyList<Map<String, Any?>>()); return }
        if (!hasCallPermissions()) {
            result.error(
                "permission_denied",
                "Call log permission must be granted before reading call metadata.",
                null,
            )
            return
        }
        runCatching {
            CallLogReader.read(this).filter {
                it.startedAtMillis >= session.consentAt && SyncContract.isCallTypeSupported(it.type)
            }.map { call ->
                call.toChannelMap() + ("clientEventId" to SyncContract.eventId(session.deviceId, call.idempotencyKey))
            }
        }
            .onSuccess(result::success)
            .onFailure { error ->
                result.error("call_log_read_failed", error.message, null)
            }
    }

    private fun requestCallPermissions(result: MethodChannel.Result) {
        if (hasCallPermissions()) {
            result.success(true)
            MetadataCaptureScheduler.schedule(applicationContext)
            return
        }
        if (pendingPermissionResult != null) {
            result.error("request_in_progress", "A permission request is already open.", null)
            return
        }
        pendingPermissionResult = result
        requestPermissions(REQUIRED_CALL_PERMISSIONS, CALL_PERMISSION_REQUEST)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        when (requestCode) {
            CALL_PERMISSION_REQUEST -> {
                val granted = hasCallPermissions()
                pendingPermissionResult?.success(granted)
                pendingPermissionResult = null
                if (granted) MetadataCaptureScheduler.schedule(applicationContext)
            }
            RECORDING_PERMISSION_REQUEST -> {
                val granted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
                pendingPermissionResult?.success(granted)
                pendingPermissionResult = null
            }
            else -> return
        }
    }

    private fun hasCallPermissions(): Boolean = REQUIRED_CALL_PERMISSIONS.all { permission ->
        checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun openRecorderCompanion(): Boolean = distributionFeatures.openRecorderCompanion()


    private fun getRecordingCapability(session: DeviceEnrollmentClient.Session?): Map<String, Any> {
        if (!BuildConfig.ENTERPRISE_FEATURES) {
            return mapOf(
                "tier" to "DISABLED",
                "audioSource" to "",
                "accessibilityEnabled" to false,
                "micPermission" to false,
                "storageSizeBytes" to 0L,
                "pendingUploads" to 0,
            )
        }
        val source = AudioSourceSelector.select(this)
        val fileStore = RecordingFileStore(this)
        return mapOf(
            "tier" to source.tier.name,
            "audioSource" to source.label,
            "accessibilityEnabled" to false,
            "micPermission" to (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED),
            "storageSizeBytes" to (session?.let { fileStore.totalSizeBytes(it.deviceId) } ?: 0L),
            "pendingUploads" to (session?.let { fileStore.listPendingUploads(it.deviceId).size } ?: 0),
        )
    }

    private fun getRecordingFilePath(session: DeviceEnrollmentClient.Session?, callLogId: Long): String? {
        if (session?.recordingEnabled != true || !hasCallPermissions()) return null
        val call = CallLogReader.read(this, 500).singleOrNull { it.callLogId == callLogId && it.startedAtMillis >= session.consentAt } ?: return null
        return RecordingFileStore(this).getBoundFile(session.deviceId, call.idempotencyKey)?.absolutePath
    }

    private fun requestRecordingPermissions(result: MethodChannel.Result) {
        if (!BuildConfig.ENTERPRISE_FEATURES || Build.VERSION.SDK_INT < 26 ||
            AudioSourceSelector.select(this).tier != AudioSourceSelector.Tier.ENTERPRISE) {
            result.success(false)
            return
        }
        val perms = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val needed = perms.filter {
            checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED
        }
        if (needed.isEmpty()) {
            result.success(true)
            return
        }
        if (pendingPermissionResult != null) {
            result.error("request_in_progress", "A permission request is already open.", null)
            return
        }
        pendingPermissionResult = result
        requestPermissions(needed.toTypedArray(), RECORDING_PERMISSION_REQUEST)
    }

    override fun onDestroy() {
        enrollmentExecutor.shutdownNow()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_NAME = "com.aureum.calltracking/native"
        private const val CALL_PERMISSION_REQUEST = 4172
        private const val RECORDING_PERMISSION_REQUEST = 4173

        private val REQUIRED_CALL_PERMISSIONS = arrayOf(
            Manifest.permission.READ_CALL_LOG,
            Manifest.permission.READ_PHONE_STATE,
        )
    }
}
