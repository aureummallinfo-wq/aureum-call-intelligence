package com.aureum.calltracking.sync

import android.content.Context
import android.util.Log
import com.aureum.calltracking.BuildConfig
import com.aureum.calltracking.CallOutboxStore
import com.aureum.calltracking.SecureFieldCipher
import com.aureum.calltracking.recording.RecordingFileStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

class SyncWorker(private val context: Context) {
    companion object {
        private const val TAG = "SyncWorker"
        private const val MAX_BATCH = 100
    }

    private val prefs = context.getSharedPreferences("aureum_device", Context.MODE_PRIVATE)
    private val outboxStore = CallOutboxStore(context)
    private val cipher = SecureFieldCipher()
    private val fileStore by lazy { RecordingFileStore(context) }
    private val iso8601 = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
    }

    fun sync(): SyncResult {
        val baseUrl = prefs.getString("api_base_url", null) ?: return SyncResult.NotConfigured
        val tenantId = prefs.getString("tenant_id", null) ?: return SyncResult.NotConfigured
        val deviceId = prefs.getString("device_id", null) ?: return SyncResult.NotConfigured
        val deviceToken = prefs.getString("device_token", null) ?: return SyncResult.NotConfigured

        val db = outboxStore.readableDatabase
        val cursor = db.rawQuery(
            """SELECT local_id, idempotency_key, call_log_id, phone_number_encrypted,
                      cached_name_encrypted, started_at_ms, duration_seconds, call_type,
                      sim_label_encrypted
               FROM call_outbox WHERE state = 'queued'
               ORDER BY started_at_ms ASC LIMIT ?""",
            arrayOf(MAX_BATCH.toString()),
        )

        val rows = mutableListOf<RowData>()
        cursor.use {
            while (it.moveToNext()) {
                val localId = it.getLong(0)
                val idempotencyKey = it.getString(1)
                val callLogId = it.getLong(2)
                val phoneEnc = it.getString(3)
                val nameEnc = it.getString(4)
                val startMs = it.getLong(5)
                val duration = it.getInt(6)
                val callType = it.getInt(7)
                val simEnc = it.getString(8)

                val phone = cipher.decrypt(phoneEnc, "phone:$idempotencyKey")
                val simLabel = cipher.decrypt(simEnc, "sim:$idempotencyKey")
                val direction = if (callType == 2) "outgoing" else "incoming"
                val result = if (duration > 0) "connected" else "missed"
                val recordingFile = if (BuildConfig.ENTERPRISE_FEATURES) {
                    fileStore.getRecordingFile(callLogId)
                } else {
                    null
                }

                rows.add(RowData(
                    localId = localId,
                    callLogId = callLogId,
                    fingerprint = idempotencyKey,
                    direction = direction,
                    result = result,
                    remoteNumber = phone,
                    occurredAt = iso8601.format(Date(startMs)),
                    endedAt = iso8601.format(Date(startMs + duration * 1000L)),
                    durationSeconds = duration,
                    simLabel = simLabel,
                    recordingFile = recordingFile,
                ))
            }
        }

        if (rows.isEmpty()) return SyncResult.NothingToSync

        val hasRecordings = rows.any { it.recordingFile != null }

        return try {
            val syncCount = if (hasRecordings) {
                syncMultipart(baseUrl, tenantId, deviceId, deviceToken, rows)
            } else {
                syncJson(baseUrl, tenantId, deviceId, deviceToken, rows)
            }
            SyncResult.Success(syncCount)
        } catch (e: ServerException) {
            SyncResult.ServerError(e.httpCode)
        } catch (e: Exception) {
            Log.e(TAG, "Sync failed", e)
            SyncResult.NetworkError(e.message ?: "Unknown error")
        }
    }

    private fun syncJson(
        baseUrl: String, tenantId: String, deviceId: String, deviceToken: String,
        rows: List<RowData>,
    ): Int {
        val payload = buildEventsJson(rows)
        val url = URL("$baseUrl/v1/calls/batch")
        val conn = url.openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.setRequestProperty("Content-Type", "application/json")
        setCommonHeaders(conn, tenantId, deviceId, deviceToken)
        conn.doOutput = true

        conn.outputStream.bufferedWriter(Charsets.UTF_8).use { it.write(payload.toString()) }

        val code = conn.responseCode
        if (code !in 200..299) throw ServerException(code)

        markSynced(rows)
        Log.i(TAG, "Uploaded ${rows.size} events (JSON), HTTP $code")
        return rows.size
    }

    private fun syncMultipart(
        baseUrl: String, tenantId: String, deviceId: String, deviceToken: String,
        rows: List<RowData>,
    ): Int {
        val boundary = "aureum-${UUID.randomUUID()}"
        val url = URL("$baseUrl/v1/calls/batch")
        val conn = url.openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        setCommonHeaders(conn, tenantId, deviceId, deviceToken)
        conn.doOutput = true
        conn.connectTimeout = 30_000
        conn.readTimeout = 120_000

        DataOutputStream(conn.outputStream).use { out ->
            // Events JSON part
            out.writeBytes("--$boundary\r\n")
            out.writeBytes("Content-Disposition: form-data; name=\"events\"\r\n")
            out.writeBytes("Content-Type: application/json\r\n\r\n")
            out.writeBytes(buildEventsJson(rows).toString())
            out.writeBytes("\r\n")

            // Recording file parts
            for (row in rows) {
                val file = row.recordingFile ?: continue
                if (!file.exists() || file.length() == 0L) continue
                out.writeBytes("--$boundary\r\n")
                out.writeBytes("Content-Disposition: form-data; name=\"recording_${row.fingerprint}\"; filename=\"${file.name}\"\r\n")
                out.writeBytes("Content-Type: audio/mp4\r\n\r\n")
                file.inputStream().use { it.copyTo(out) }
                out.writeBytes("\r\n")
            }
            out.writeBytes("--$boundary--\r\n")
        }

        val code = conn.responseCode
        if (code !in 200..299) throw ServerException(code)

        markSynced(rows)
        for (row in rows) {
            row.recordingFile?.let { fileStore.markUploaded(it) }
        }
        Log.i(TAG, "Uploaded ${rows.size} events with recordings (multipart), HTTP $code")
        return rows.size
    }

    private fun buildEventsJson(rows: List<RowData>): JSONObject {
        val eventsArray = JSONArray()
        for (row in rows) {
            val hasPhone = row.remoteNumber.isNotEmpty() && row.remoteNumber.startsWith("+")
            eventsArray.put(JSONObject().apply {
                put("eventId", row.fingerprint)
                put("sourceCallId", row.callLogId.toString())
                put("direction", row.direction)
                put("result", row.result)
                put("remoteNumberState", if (hasPhone) "present" else "withheld")
                if (hasPhone) put("remoteNumberE164", row.remoteNumber)
                put("occurredAt", row.occurredAt)
                put("endedAt", row.endedAt)
                put("durationSeconds", row.durationSeconds)
                put("hasRecording", row.recordingFile?.exists() == true)
                put("simEvidence", JSONObject().apply {
                    put("source", "phone_account")
                    put("confidence", "high")
                    if (row.simLabel.isNotEmpty()) put("displayLabel", row.simLabel)
                })
            })
        }
        return JSONObject().apply { put("events", eventsArray) }
    }

    private fun setCommonHeaders(conn: HttpURLConnection, tenantId: String, deviceId: String, deviceToken: String) {
        conn.setRequestProperty("X-Tenant-Id", tenantId)
        conn.setRequestProperty("X-Device-Id", deviceId)
        conn.setRequestProperty("X-Device-Token", deviceToken)
        conn.setRequestProperty("Idempotency-Key", UUID.randomUUID().toString())
        conn.connectTimeout = 15_000
        conn.readTimeout = 30_000
    }

    private fun markSynced(rows: List<RowData>) {
        val wdb = outboxStore.writableDatabase
        wdb.beginTransaction()
        try {
            for (row in rows) {
                wdb.execSQL(
                    "UPDATE call_outbox SET state = 'synced' WHERE local_id = ?",
                    arrayOf(row.localId),
                )
            }
            wdb.setTransactionSuccessful()
        } finally {
            wdb.endTransaction()
        }
    }

    private data class RowData(
        val localId: Long,
        val callLogId: Long,
        val fingerprint: String,
        val direction: String,
        val result: String,
        val remoteNumber: String,
        val occurredAt: String,
        val endedAt: String,
        val durationSeconds: Int,
        val simLabel: String,
        val recordingFile: File?,
    )

    private class ServerException(val httpCode: Int) : Exception("HTTP $httpCode")
}

sealed class SyncResult {
    data class Success(val count: Int) : SyncResult()
    data class ServerError(val httpCode: Int) : SyncResult()
    data class NetworkError(val message: String) : SyncResult()
    data object NothingToSync : SyncResult()
    data object NotConfigured : SyncResult()
}
