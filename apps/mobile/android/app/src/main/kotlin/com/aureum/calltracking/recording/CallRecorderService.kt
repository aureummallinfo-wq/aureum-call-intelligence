package com.aureum.calltracking.recording

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

class CallRecorderService : Service() {

    private val isRecording = AtomicBoolean(false)
    private var recordingThread: Thread? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var currentFile: File? = null
    private val fileStore by lazy { RecordingFileStore(this) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        when (action) {
            ACTION_START -> {
                val callLogId = intent.getLongExtra(EXTRA_CALL_LOG_ID, -1)
                val startedAtMs = intent.getLongExtra(EXTRA_STARTED_AT_MS, System.currentTimeMillis())
                startRecording(callLogId, startedAtMs)
            }
            ACTION_STOP -> stopRecording()
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    @SuppressLint("MissingPermission", "WakelockTimeout")
    private fun startRecording(callLogId: Long, startedAtMs: Long) {
        if (isRecording.getAndSet(true)) return

        val notification = buildNotification()
        startForeground(NOTIFICATION_ID, notification)

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
            acquire()
        }

        val source = AudioSourceSelector.select(this)
        Log.i(TAG, "Recording with ${source.label} (tier=${source.tier})")

        val outputFile = fileStore.createRecordingFile(callLogId, startedAtMs)
        currentFile = outputFile

        recordingThread = Thread({
            recordToFile(source, outputFile)
        }, "aureum-call-recorder").apply {
            priority = Thread.MAX_PRIORITY
            start()
        }
    }

    @SuppressLint("MissingPermission")
    private fun recordToFile(source: AudioSourceSelector.SelectedSource, outputFile: File) {
        val sampleRate = 44100
        val channelConfig = AudioFormat.CHANNEL_IN_MONO
        val audioFormat = AudioFormat.ENCODING_PCM_16BIT
        val minBufSize = AudioRecord.getMinBufferSize(sampleRate, channelConfig, audioFormat)
        val bufferSize = minBufSize * 4

        var audioRecord: AudioRecord? = null
        var muxer: MediaMuxer? = null
        var codec: MediaCodec? = null

        try {
            audioRecord = AudioRecord(
                source.audioSource,
                sampleRate,
                channelConfig,
                audioFormat,
                bufferSize,
            )

            if (audioRecord.state != AudioRecord.STATE_INITIALIZED) {
                Log.e(TAG, "AudioRecord failed to initialize with source ${source.label}")
                broadcastRecordingFailed("AudioRecord init failed")
                return
            }

            val mediaFormat = MediaFormat.createAudioFormat(
                MediaFormat.MIMETYPE_AUDIO_AAC,
                sampleRate,
                1,
            ).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
            }

            codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            codec.configure(mediaFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)

            muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            var trackIndex = -1
            var muxerStarted = false

            codec.start()
            audioRecord.startRecording()

            Log.i(TAG, "Recording started → ${outputFile.name}")
            broadcastRecordingStarted(outputFile.absolutePath)

            val pcmBuffer = ByteArray(bufferSize)
            val bufferInfo = MediaCodec.BufferInfo()
            var totalBytesRead = 0L

            while (isRecording.get()) {
                val inputIndex = codec.dequeueInputBuffer(10_000)
                if (inputIndex >= 0) {
                    val inputBuffer = codec.getInputBuffer(inputIndex) ?: continue
                    val bytesRead = audioRecord.read(pcmBuffer, 0, inputBuffer.remaining().coerceAtMost(pcmBuffer.size))
                    if (bytesRead > 0) {
                        inputBuffer.put(pcmBuffer, 0, bytesRead)
                        totalBytesRead += bytesRead
                        codec.queueInputBuffer(inputIndex, 0, bytesRead, totalBytesRead * 1_000_000 / (sampleRate * 2), 0)
                    } else {
                        codec.queueInputBuffer(inputIndex, 0, 0, 0, 0)
                    }
                }

                var outputIndex = codec.dequeueOutputBuffer(bufferInfo, 10_000)
                while (outputIndex >= 0) {
                    if (!muxerStarted) {
                        trackIndex = muxer.addTrack(codec.outputFormat)
                        muxer.start()
                        muxerStarted = true
                    }
                    val outputBuffer = codec.getOutputBuffer(outputIndex) ?: break
                    if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && bufferInfo.size > 0) {
                        muxer.writeSampleData(trackIndex, outputBuffer, bufferInfo)
                    }
                    codec.releaseOutputBuffer(outputIndex, false)
                    outputIndex = codec.dequeueOutputBuffer(bufferInfo, 0)
                }
            }

            // Drain remaining
            val drainIndex = codec.dequeueInputBuffer(10_000)
            if (drainIndex >= 0) {
                codec.queueInputBuffer(drainIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            }
            var draining = true
            while (draining) {
                val outIndex = codec.dequeueOutputBuffer(bufferInfo, 10_000)
                if (outIndex >= 0) {
                    if (!muxerStarted) {
                        trackIndex = muxer.addTrack(codec.outputFormat)
                        muxer.start()
                        muxerStarted = true
                    }
                    val outBuf = codec.getOutputBuffer(outIndex)
                    if (outBuf != null && bufferInfo.size > 0) {
                        muxer.writeSampleData(trackIndex, outBuf, bufferInfo)
                    }
                    codec.releaseOutputBuffer(outIndex, false)
                    if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) draining = false
                } else {
                    draining = false
                }
            }

            Log.i(TAG, "Recording finished: ${outputFile.name} (${outputFile.length()} bytes)")
            broadcastRecordingComplete(outputFile.absolutePath)
        } catch (e: Exception) {
            Log.e(TAG, "Recording failed", e)
            broadcastRecordingFailed(e.message ?: "Unknown error")
            outputFile.delete()
        } finally {
            runCatching { audioRecord?.stop() }
            runCatching { audioRecord?.release() }
            runCatching { codec?.stop() }
            runCatching { codec?.release() }
            runCatching { muxer?.stop() }
            runCatching { muxer?.release() }
        }
    }

    private fun stopRecording() {
        isRecording.set(false)
        recordingThread?.join(5_000)
        recordingThread = null
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        stopRecording()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Call Recording",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Active call recording indicator"
                setShowBadge(false)
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Recording call")
                .setContentText("Aureum is recording this call")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build()
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
                .setContentTitle("Recording call")
                .setContentText("Aureum is recording this call")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build()
        }
    }

    private fun broadcastRecordingStarted(path: String) {
        sendBroadcast(Intent(BROADCAST_RECORDING_STATE).apply {
            putExtra("state", "recording")
            putExtra("path", path)
            setPackage(packageName)
        })
    }

    private fun broadcastRecordingComplete(path: String) {
        sendBroadcast(Intent(BROADCAST_RECORDING_STATE).apply {
            putExtra("state", "complete")
            putExtra("path", path)
            setPackage(packageName)
        })
    }

    private fun broadcastRecordingFailed(error: String) {
        sendBroadcast(Intent(BROADCAST_RECORDING_STATE).apply {
            putExtra("state", "failed")
            putExtra("error", error)
            setPackage(packageName)
        })
    }

    companion object {
        private const val TAG = "CallRecorderService"
        private const val CHANNEL_ID = "aureum_recording"
        private const val NOTIFICATION_ID = 2001
        private const val WAKE_LOCK_TAG = "aureum:call_recording"
        const val ACTION_START = "com.aureum.calltracking.recording.START"
        const val ACTION_STOP = "com.aureum.calltracking.recording.STOP"
        const val EXTRA_CALL_LOG_ID = "call_log_id"
        const val EXTRA_STARTED_AT_MS = "started_at_ms"
        const val BROADCAST_RECORDING_STATE = "com.aureum.calltracking.RECORDING_STATE"

        fun start(context: Context, callLogId: Long, startedAtMs: Long) {
            val intent = Intent(context, CallRecorderService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_CALL_LOG_ID, callLogId)
                putExtra(EXTRA_STARTED_AT_MS, startedAtMs)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, CallRecorderService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }
    }
}
