package com.aureum.calltracking.recording

import android.content.Context
import android.media.MediaMetadataRetriever
import com.aureum.calltracking.CallMetadata
import com.aureum.calltracking.sync.DeviceEnrollmentClient
import com.aureum.calltracking.sync.SyncContract
import java.io.File
import java.util.UUID


class RecordingFileStore(context: Context) {
    private val recordingsDir = File(context.filesDir, "recordings").also { it.mkdirs() }
    private val markers = File(recordingsDir, ".uploaded").also { it.mkdirs() }

    fun createPartialFile(deviceId: String, startedAtMs: Long): File =
        File(recordingsDir, "pending_${deviceId}_${startedAtMs}_${UUID.randomUUID()}.partial")

    fun finalizeFile(partial: File): Boolean {
        if (partial.extension != "partial" || durationMillis(partial) == null) return false
        val target = File(recordingsDir, partial.nameWithoutExtension + ".m4a")
        return !target.exists() && partial.renameTo(target)
    }

    fun getBoundFile(deviceId: String, fingerprint: String): File? =
        File(recordingsDir, "bound_${deviceId}_${fingerprint}.m4a")
            .takeIf { it.isFile && it.length() in 1L..MAX_RECORDING_BYTES }

    fun getPendingBoundFile(deviceId: String, fingerprint: String): File? =
        getBoundFile(deviceId, fingerprint)?.takeUnless { File(markers, it.name).isFile }

    fun pendingBoundFingerprints(deviceId: String): List<String> =
        listPendingUploads(deviceId).mapNotNull { file ->
            val prefix = "bound_${deviceId}_"
            if (file.name.startsWith(prefix) && file.length() in 1L..MAX_RECORDING_BYTES)
                file.nameWithoutExtension.removePrefix(prefix).takeIf(SyncContract::isUuid)
            else null
        }.take(200)

    /** Finalized audio remains local unless both sides have one uniquely matching call interval.
     * Older/unscoped files, incomplete recordings and ambiguous/overlapping calls are never guessed.
     */
    fun bindUnambiguous(session: DeviceEnrollmentClient.Session, calls: List<CallMetadata>) {
        if (!session.recordingEnabled) return
        val prefix = "pending_${session.deviceId}_"
        val pending = listPendingUploads(session.deviceId).mapNotNull { file ->
            if (!file.name.startsWith(prefix) || file.length() !in 1L..MAX_RECORDING_BYTES) return@mapNotNull null
            val started = file.name.removePrefix(prefix).substringBefore('_').toLongOrNull()
                ?: return@mapNotNull null
            if (started < session.consentAt) return@mapNotNull null
            val duration = durationMillis(file) ?: return@mapNotNull null
            Pending(file, started, duration)
        }
        // A broad window detects competing calls; a narrow one accepts only close interval matches.
        val relevant = calls.filter { it.startedAtMillis >= session.consentAt }
        val recordings = pending.map { RecordingAssociationPolicy.Audio(it.file.name, it.started, it.duration) }
        val candidates = relevant.map { RecordingAssociationPolicy.Call(
            it.idempotencyKey, it.startedAtMillis, it.durationSeconds * 1000L,
            it.type in 1..2 && it.durationSeconds > 0L,
        ) }
        for (p in pending) {
            val audio = recordings.single { it.key == p.file.name }
            val matched = RecordingAssociationPolicy.match(audio, recordings, candidates) ?: continue
            val target = File(recordingsDir, "bound_${session.deviceId}_${matched}.m4a")
            if (!target.exists()) p.file.renameTo(target)
        }
    }

    private fun scopedFiles(deviceId: String): List<File> {
        if (!SyncContract.isUuid(deviceId)) return emptyList()
        return recordingsDir.listFiles()?.filter {
            it.isFile && (it.name.startsWith("pending_${deviceId}_") ||
                it.name.startsWith("bound_${deviceId}_"))
        }.orEmpty()
    }

    fun listPendingUploads(deviceId: String): List<File> = scopedFiles(deviceId)
        .filter { it.extension == "m4a" && !File(markers, it.name).isFile }

    fun markUploaded(file: File) {
        check(File(markers, file.name).exists() || File(markers, file.name).createNewFile())
    }

    fun totalSizeBytes(deviceId: String): Long = scopedFiles(deviceId)
        .filter { it.extension in setOf("m4a", "partial") }.sumOf { it.length() }

    private fun durationMillis(file: File): Long? = runCatching {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(file.absolutePath)
            val audio = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO)
            if (audio != "yes") null
            else retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                ?.toLongOrNull()?.takeIf { it > 0 && file.length() > 0 }
        } finally { retriever.release() }
    }.getOrNull()

    private data class Pending(val file: File, val started: Long, val duration: Long)
    companion object { const val MAX_RECORDING_BYTES = 50L * 1024 * 1024 }
}
