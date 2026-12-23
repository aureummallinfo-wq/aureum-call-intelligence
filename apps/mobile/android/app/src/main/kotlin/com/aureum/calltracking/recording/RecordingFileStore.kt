package com.aureum.calltracking.recording

import android.content.Context
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class RecordingFileStore(context: Context) {

    private val recordingsDir: File = File(context.filesDir, "recordings").also { it.mkdirs() }

    fun createRecordingFile(callLogId: Long, startedAtMs: Long): File {
        val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date(startedAtMs))
        return File(recordingsDir, "call_${callLogId}_$timestamp.m4a")
    }

    fun getRecordingFile(callLogId: Long): File? {
        return recordingsDir.listFiles()
            ?.firstOrNull { it.name.startsWith("call_${callLogId}_") }
    }

    fun listPendingUploads(): List<File> {
        val uploadedMarkerDir = File(recordingsDir, ".uploaded")
        val uploadedNames = if (uploadedMarkerDir.exists()) {
            uploadedMarkerDir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
        } else {
            emptySet()
        }
        return recordingsDir.listFiles()
            ?.filter { it.isFile && it.extension == "m4a" && it.name !in uploadedNames }
            ?: emptyList()
    }

    fun markUploaded(file: File) {
        val markerDir = File(recordingsDir, ".uploaded").also { it.mkdirs() }
        File(markerDir, file.name).createNewFile()
    }

    fun pruneUploaded(keepDays: Int = 7) {
        val cutoff = System.currentTimeMillis() - keepDays * 86_400_000L
        val markerDir = File(recordingsDir, ".uploaded")
        if (!markerDir.exists()) return
        markerDir.listFiles()?.forEach { marker ->
            val recording = File(recordingsDir, marker.name)
            if (recording.exists() && recording.lastModified() < cutoff) {
                recording.delete()
                marker.delete()
            }
        }
    }

    fun totalSizeBytes(): Long = recordingsDir.listFiles()
        ?.filter { it.isFile && it.extension == "m4a" }
        ?.sumOf { it.length() }
        ?: 0L
}
