package com.aureum.calltracking

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import com.aureum.calltracking.recording.AudioSourceSelector
import com.aureum.calltracking.recording.RecorderAccessibilityService
import com.aureum.calltracking.recording.RecordingFileStore
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var pendingPermissionResult: MethodChannel.Result? = null
    private val distributionFeatures by lazy { DistributionFeatures(this) }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            CHANNEL_NAME,
        ).setMethodCallHandler { call, result ->
            when (call.method) {
                "getDeviceSnapshot" -> result.success(deviceSnapshot())
                "getRecentCalls" -> getRecentCalls(result)
                "requestCallPermissions" -> requestCallPermissions(result)
                "openRecorderCompanion" -> result.success(openRecorderCompanion())
                "openWirelessDebugging" -> result.success(openWirelessDebugging())
                "getRecordingCapability" -> result.success(getRecordingCapability())
                "getRecordingFilePath" -> {
                    val callLogId = (call.argument<Number>("callLogId"))?.toLong() ?: -1L
                    result.success(getRecordingFilePath(callLogId))
                }
                "requestRecordingPermissions" -> requestRecordingPermissions(result)
                "isAccessibilityEnabled" -> result.success(
                    BuildConfig.ENTERPRISE_FEATURES && RecorderAccessibilityService.isEnabled(this),
                )
                else -> result.notImplemented()
            }
        }

        if (hasCallPermissions()) {
            MetadataCaptureScheduler.schedule(applicationContext)
        }
    }

    private fun deviceSnapshot(): Map<String, Any> {
        val recorderAvailable = distributionFeatures.isRecorderAvailable()
        val pendingEvents = runCatching {
            CallOutboxStore(applicationContext).use(CallOutboxStore::pendingCount)
        }.getOrDefault(0)
        return mapOf(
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

    private fun getRecentCalls(result: MethodChannel.Result) {
        if (!hasCallPermissions()) {
            result.error(
                "permission_denied",
                "Call log permission must be granted before reading call metadata.",
                null,
            )
            return
        }
        runCatching { CallLogReader.read(this).map(CallMetadata::toChannelMap) }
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
                val granted = grantResults.all { it == PackageManager.PERMISSION_GRANTED }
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

    private fun openWirelessDebugging(): Boolean = distributionFeatures.openWirelessDebugging()

    private fun getRecordingCapability(): Map<String, Any> {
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
            "accessibilityEnabled" to RecorderAccessibilityService.isEnabled(this),
            "micPermission" to (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED),
            "storageSizeBytes" to fileStore.totalSizeBytes(),
            "pendingUploads" to fileStore.listPendingUploads().size,
        )
    }

    private fun getRecordingFilePath(callLogId: Long): String? {
        if (!BuildConfig.ENTERPRISE_FEATURES) return null
        val fileStore = RecordingFileStore(this)
        return fileStore.getRecordingFile(callLogId)?.absolutePath
    }

    private fun requestRecordingPermissions(result: MethodChannel.Result) {
        if (!BuildConfig.ENTERPRISE_FEATURES) {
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
        pendingPermissionResult = result
        requestPermissions(needed.toTypedArray(), RECORDING_PERMISSION_REQUEST)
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
