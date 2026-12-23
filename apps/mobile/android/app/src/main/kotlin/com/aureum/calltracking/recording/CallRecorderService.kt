package com.aureum.calltracking.recording

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import com.aureum.calltracking.BuildConfig
import com.aureum.calltracking.MetadataCaptureScheduler
import com.aureum.calltracking.sync.DeviceEnrollmentClient
import java.io.File

/** Only the privileged enterprise recording source is eligible, with an active visible notification. */
class CallRecorderService : Service() {
    private val enrollment by lazy { DeviceEnrollmentClient(applicationContext) }
    private val files by lazy { RecordingFileStore(applicationContext) }
    private var activeSession: DeviceEnrollmentClient.Session? = null
    private var recorder: MediaRecorder? = null
    private var partialFile: File? = null
    private var started = false

    override fun onBind(intent: Intent?): IBinder? = null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (recorder != null) return START_NOT_STICKY
        val session = enrollment.session()
        if (intent?.action != ACTION_START || session == null || !canRecord(this, session)) {
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            val channel = "aureum_recording"
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(channel, "Call recording", NotificationManager.IMPORTANCE_LOW),
            )
            if (getSystemService(NotificationManager::class.java).getNotificationChannel(channel).importance ==
                NotificationManager.IMPORTANCE_NONE) {
                stopSelf()
                return START_NOT_STICKY
            }
            startForeground(2001, Notification.Builder(this, channel)
                .setContentTitle("Call recording")
                .setContentText("Aureum is recording this business call")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now).setOngoing(true).build())
            activeSession = session
            partialFile = files.createPartialFile(session.deviceId, System.currentTimeMillis())
            val media = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(this) else MediaRecorder()
            recorder = media
            media.setAudioSource(MediaRecorder.AudioSource.VOICE_CALL)
            media.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            media.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            media.setAudioEncodingBitRate(128_000)
            media.setAudioChannels(1)
            media.setAudioSamplingRate(44100)
            media.setOutputFile(checkNotNull(partialFile).absolutePath)
            media.setMaxFileSize(RecordingFileStore.MAX_RECORDING_BYTES - 64 * 1024)
            media.setOnErrorListener { _, _, _ -> started = false; stopSelf() }
            media.setOnInfoListener { _, what, _ ->
                if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) {
                    // Partial/truncated recordings are not automatically uploaded.
                    started = false; stopSelf()
                }
            }
            media.prepare()
            media.start()
            started = true
        } catch (_: Exception) {
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        val session = activeSession
        val valid = started && runCatching { recorder?.stop(); true }.getOrDefault(false)
        runCatching { recorder?.release() }
        recorder = null
        started = false
        if (valid && session != null && enrollment.isCurrent(session) && canRecord(this, session)) {
            partialFile?.let { files.finalizeFile(it) }
            MetadataCaptureScheduler.schedule(applicationContext)
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        private const val ACTION_START = "com.aureum.calltracking.recording.START"

        fun canRecord(context: Context, session: DeviceEnrollmentClient.Session): Boolean =
            BuildConfig.ENTERPRISE_FEATURES && session.recordingEnabled &&
                Build.VERSION.SDK_INT >= 26 &&
                AudioSourceSelector.select(context).tier == AudioSourceSelector.Tier.ENTERPRISE &&
                context.getSystemService(NotificationManager::class.java).areNotificationsEnabled() &&
                context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED &&
                (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED)

        fun start(context: Context) {
            val session = DeviceEnrollmentClient(context).session() ?: return
            if (!canRecord(context, session)) return
            runCatching {
                context.startForegroundService(Intent(context, CallRecorderService::class.java).setAction(ACTION_START))
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, CallRecorderService::class.java))
        }
    }
}
