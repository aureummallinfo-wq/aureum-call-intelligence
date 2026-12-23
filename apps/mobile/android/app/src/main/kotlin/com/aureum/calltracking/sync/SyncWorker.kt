package com.aureum.calltracking.sync

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import com.aureum.calltracking.CallLogReader
import com.aureum.calltracking.CallOutboxStore
import com.aureum.calltracking.SecureFieldCipher
import com.aureum.calltracking.recording.RecordingFileStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.locks.ReentrantLock

class SyncWorker(private val context: Context) {
    private val client = DeviceEnrollmentClient(context)
    private val cipher = SecureFieldCipher()
    private val fileStore by lazy { RecordingFileStore(context) }
    private val iso8601 = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
    }

    fun sync(): SyncResult {
        if (!LOCK.tryLock()) return SyncResult.NothingToSync
        try {
            val session = client.session() ?: return SyncResult.NotConfigured
            if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED ||
                context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED
            ) return SyncResult.NotConfigured

            if (session.recordingEnabled) {
                runCatching { fileStore.bindUnambiguous(session, CallLogReader.read(context, 500)) }
            }
            val pending = if (session.recordingEnabled) fileStore.pendingBoundFingerprints(session.deviceId)
                else emptyList()

            CallOutboxStore(context, session.deviceId).use { store ->
                val ready = mutableListOf<Row>()
                val repair = if (pending.isEmpty()) "0" else
                    "idempotency_key IN (${pending.joinToString(",") { "?" }})"
                val args = arrayOf(session.consentAt.toString(), System.currentTimeMillis().toString(),
                    *pending.toTypedArray(), MAX_BATCH.toString())
                store.readableDatabase.rawQuery(
                    """SELECT local_id, idempotency_key, call_log_id, phone_number_encrypted,
                       started_at_ms, duration_seconds, call_type, attempts
                       FROM call_outbox
                       WHERE started_at_ms >= ? AND (next_attempt_at_ms IS NULL OR next_attempt_at_ms <= ?)
                       AND (state = 'queued' OR $repair)
                       ORDER BY started_at_ms ASC LIMIT ?""", args,
                ).use { cursor ->
                    while (cursor.moveToNext()) ready.add(Row(
                        cursor.getLong(0), cursor.getString(1), cursor.getLong(2), cursor.getString(3),
                        cursor.getLong(4), cursor.getLong(5), cursor.getInt(6), cursor.getInt(7),
                    ))
                }
                if (ready.isEmpty()) return SyncResult.NothingToSync

                var acknowledged = 0
                var failures = false
                for (row in ready) {
                    if (Thread.currentThread().isInterrupted || !client.isCurrent(session)) break
                    val recording = if (session.recordingEnabled)
                        fileStore.getPendingBoundFile(session.deviceId, row.localFingerprint) else null
                    try {
                        val eventId = SyncContract.eventId(session.deviceId, row.localFingerprint)
                        val payload = buildPayload(row, eventId, recording != null)
                        val reply = send(session, eventId, payload, recording)
                        check(SyncContract.hasAcknowledged(reply, eventId, recording != null))
                        if (!client.isCurrent(session) || Thread.currentThread().isInterrupted) break
                        // Record the durable server acknowledgement, never the HTTP status alone.
                        recording?.let(fileStore::markUploaded)
                        store.writableDatabase.execSQL(
                            "UPDATE call_outbox SET state='synced', attempts=0, next_attempt_at_ms=NULL WHERE local_id=?",
                            arrayOf(row.localId),
                        )
                        client.noteAcknowledgement(session)
                        acknowledged += 1
                    } catch (e: ServerException) {
                        failures = true
                        backoff(store, row)
                        if (e.httpCode == 401 || e.httpCode == 403) {
                            if (client.isCurrent(session)) client.pause()
                            return SyncResult.ServerError(e.httpCode)
                        }
                        if (e.httpCode == 429 || e.httpCode >= 500) break
                    } catch (_: Exception) {
                        failures = true
                        backoff(store, row)
                    }
                }
                return if (failures) SyncResult.NetworkError("One or more events await a valid acknowledgement.")
                else SyncResult.Success(acknowledged)
            }
        } catch (_: Exception) {
            return SyncResult.NetworkError("Could not process the protected outbox.")
        } finally {
            LOCK.unlock()
        }
    }

    private fun buildPayload(row: Row, eventId: String, attached: Boolean): ByteArray {
        require(SyncContract.isCallTypeSupported(row.type) && row.duration in 0L..86400L)
        val number = cipher.decrypt(row.phoneEncrypted, "phone:${row.localFingerprint}")
        val numberState = SyncContract.numberState(number)
        val event = JSONObject().apply {
            put("eventId", eventId)
            put("sourceCallId", row.callLogId.toString())
            put("direction", if (row.type == 2) "outgoing" else "incoming")
            put("result", SyncContract.result(row.type, row.duration))
            put("remoteNumberState", numberState)
            if (numberState == "present") put("remoteNumberE164", number)
            put("occurredAt", iso8601.format(Date(row.startedAt)))
            put("endedAt", iso8601.format(Date(row.startedAt + row.duration * 1000L)))
            put("durationSeconds", row.duration)
            put("hasRecording", attached)
            // The OS display label is not verified SIM identity. Do not assert high confidence.
            put("simEvidence", JSONObject().put("source", "unknown").put("confidence", "unknown"))
        }
        return JSONObject().put("events", JSONArray().put(event)).toString().toByteArray(Charsets.UTF_8)
    }

    private fun send(session: DeviceEnrollmentClient.Session, eventId: String, json: ByteArray,
                     recording: File?): JSONObject {
        val connection = URL("${session.baseUrl}/v1/calls/batch").openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("X-Tenant-Id", session.tenantId)
            connection.setRequestProperty("X-Device-Id", session.deviceId)
            connection.setRequestProperty("X-Device-Token", session.token)
            connection.setRequestProperty("Idempotency-Key", eventId)
            connection.connectTimeout = 15_000
            connection.readTimeout = 60_000
            connection.doOutput = true
            if (recording == null) {
                connection.setRequestProperty("Content-Type", "application/json")
                connection.setFixedLengthStreamingMode(json.size)
                check(client.isCurrent(session))
                connection.outputStream.use { it.write(json) }
            } else {
                val boundary = "aureum-${UUID.randomUUID()}"
                val field = "--$boundary\r\nContent-Disposition: form-data; name=\"events\"\r\n" +
                    "Content-Type: application/json\r\n\r\n"
                val audio = "\r\n--$boundary\r\nContent-Disposition: form-data; name=\"recording_$eventId\"; filename=\"recording.m4a\"\r\n" +
                    "Content-Type: audio/mp4\r\n\r\n"
                val trailer = "\r\n--$boundary--\r\n"
                val prefix = field.toByteArray(Charsets.UTF_8)
                val audioHeader = audio.toByteArray(Charsets.UTF_8)
                val suffix = trailer.toByteArray(Charsets.UTF_8)
                val audioLength = recording.length()
                require(recording.isFile && audioLength in 1L..RecordingFileStore.MAX_RECORDING_BYTES)
                val contentLength = prefix.size + json.size + audioHeader.size + audioLength + suffix.size
                require(contentLength <= 55L * 1024 * 1024)
                connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                connection.setFixedLengthStreamingMode(contentLength)
                check(client.isCurrent(session))
                connection.outputStream.use { out ->
                    out.write(prefix); out.write(json); out.write(audioHeader)
                    recording.inputStream().use { input ->
                        val buffer = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            check(client.isCurrent(session) && !Thread.currentThread().isInterrupted)
                            val count = input.read(buffer)
                            if (count < 0) break
                            out.write(buffer, 0, count)
                            total += count
                        }
                        check(total == audioLength)
                    }
                    out.write(suffix)
                }
            }
            val code = connection.responseCode
            if (code !in 200..299) throw ServerException(code)
            return JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        } finally { connection.disconnect() }
    }

    private fun backoff(store: CallOutboxStore, row: Row) {
        val delay = (30_000L * (1L shl row.attempts.coerceIn(0, 10))).coerceAtMost(21_600_000L)
        store.writableDatabase.execSQL(
            "UPDATE call_outbox SET attempts=attempts+1, next_attempt_at_ms=? WHERE local_id=?",
            arrayOf(System.currentTimeMillis() + delay, row.localId),
        )
    }

    private data class Row(val localId: Long, val localFingerprint: String, val callLogId: Long,
                           val phoneEncrypted: String, val startedAt: Long, val duration: Long,
                           val type: Int, val attempts: Int)
    private class ServerException(val httpCode: Int) : Exception("HTTP $httpCode")

    companion object {
        const val MAX_BATCH = 20
        private val LOCK = ReentrantLock()
    }
}

sealed class SyncResult {
    data class Success(val count: Int) : SyncResult()
    data class ServerError(val httpCode: Int) : SyncResult()
    data class NetworkError(val message: String) : SyncResult()
    data object NothingToSync : SyncResult()
    data object NotConfigured : SyncResult()
}
