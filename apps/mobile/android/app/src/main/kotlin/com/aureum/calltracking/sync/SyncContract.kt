package com.aureum.calltracking.sync

import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

/** Pure wire-contract rules shared by capture and sync. */
object SyncContract {
    fun isUuid(value: String): Boolean = runCatching {
        val uuid = UUID.fromString(value)
        uuid.version() == 4 && uuid.variant() == 2 && uuid.toString().equals(value, ignoreCase = true)
    }.getOrDefault(false)

    fun eventId(deviceId: String, localFingerprint: String): String {
        val hash = MessageDigest.getInstance("SHA-256")
            .digest("$deviceId|$localFingerprint".toByteArray(Charsets.UTF_8))
        hash[6] = ((hash[6].toInt() and 0x0f) or 0x40).toByte()
        hash[8] = ((hash[8].toInt() and 0x3f) or 0x80).toByte()
        val buffer = java.nio.ByteBuffer.wrap(hash)
        return UUID(buffer.long, buffer.long).toString()
    }

    fun isCallTypeSupported(type: Int): Boolean = type in 1..3 || type == 5
    fun numberState(raw: String): String = when {
        Regex("^\\+[1-9][0-9]{6,14}$").matches(raw) -> "present"
        raw.isBlank() || raw.equals("unknown", true) || raw == "-2" -> "unknown"
        raw == "-1" || raw.equals("private", true) -> "withheld"
        else -> "non_e164"
    }

    fun result(type: Int, duration: Long): String = when (type) {
        3 -> "missed"
        5 -> "rejected"
        else -> if (duration > 0) "connected" else "unanswered"
    }

    fun hasAcknowledged(response: JSONObject, eventId: String, includesRecording: Boolean): Boolean =
        runCatching {
            if (response.getInt("received") != 1) return@runCatching false
            val acks = response.getJSONArray("acknowledgements")
            if (acks.length() != 1) return@runCatching false
            val ack = acks.getJSONObject(0)
            acknowledgementMatches(eventId, ack.getString("eventId"), ack.getString("callId"),
                ack.getString("status"), includesRecording, ack.opt("recordingStored") == true)
        }.getOrDefault(false)

    fun acknowledgementMatches(expected: String, actual: String, callId: String, status: String,
                               includesRecording: Boolean, recordingStored: Boolean): Boolean =
        actual == expected && status in setOf("accepted", "duplicate") &&
            isUuid(callId) && (!includesRecording || recordingStored)
}
