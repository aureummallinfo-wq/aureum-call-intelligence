package com.aureum.calltracking

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CallLog
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import java.security.MessageDigest

data class CallMetadata(
    val callLogId: Long,
    val phoneNumber: String,
    val cachedName: String?,
    val startedAtMillis: Long,
    val durationSeconds: Long,
    val type: Int,
    val simLabel: String,
) {
    /** Deterministic UUID v4 per CallLog row (stable, no phone data in key). */
    val idempotencyKey: String by lazy {
        val input = "$callLogId|$startedAtMillis"
        val hash = MessageDigest.getInstance("SHA-256")
            .digest(input.toByteArray(Charsets.UTF_8))
        // Set version 4 (bits 48-51) and variant 1 (bits 64-65)
        hash[6] = ((hash[6].toInt() and 0x0f) or 0x40).toByte()
        hash[8] = ((hash[8].toInt() and 0x3f) or 0x80).toByte()
        val hex = hash.take(16).joinToString("") { "%02x".format(it.toInt() and 0xff) }
        "${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20, 32)}"
    }

    fun toChannelMap(): Map<String, Any?> = mapOf(
        "id" to callLogId.toString(),
        "number" to phoneNumber,
        "name" to cachedName,
        "date" to startedAtMillis,
        "duration" to durationSeconds,
        "type" to type,
        "sim" to simLabel,
        "idempotencyKey" to idempotencyKey,
    )
}

object CallLogReader {
    fun read(context: Context, limit: Int = 100): List<CallMetadata> = query(
        context = context,
        selection = null,
        selectionArgs = null,
        sortOrder = "${CallLog.Calls.DATE} DESC",
        limit = limit,
    )

    fun readAfterId(context: Context, afterExclusive: Long, limit: Int): List<CallMetadata> = query(
        context = context,
        selection = "${CallLog.Calls._ID} > ?",
        selectionArgs = arrayOf(afterExclusive.toString()),
        sortOrder = "${CallLog.Calls._ID} ASC",
        limit = limit,
    )

    fun highestCallLogId(context: Context): Long? {
        check(
            context.checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) ==
                PackageManager.PERMISSION_GRANTED,
        ) { "READ_CALL_LOG permission is not granted" }

        return context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls._ID),
            null,
            null,
            "${CallLog.Calls._ID} DESC",
        )?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getLong(0) else null
        }
    }

    private fun query(
        context: Context,
        selection: String?,
        selectionArgs: Array<String>?,
        sortOrder: String,
        limit: Int,
    ): List<CallMetadata> {
        check(
            context.checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) ==
                PackageManager.PERMISSION_GRANTED,
        ) { "READ_CALL_LOG permission is not granted" }

        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION,
            CallLog.Calls.TYPE,
            CallLog.Calls.PHONE_ACCOUNT_COMPONENT_NAME,
            CallLog.Calls.PHONE_ACCOUNT_ID,
        )

        val calls = mutableListOf<CallMetadata>()
        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            selection,
            selectionArgs,
            sortOrder,
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(CallLog.Calls._ID)
            val numberIndex = cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)
            val nameIndex = cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)
            val dateIndex = cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)
            val durationIndex = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)
            val typeIndex = cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)
            val componentIndex = cursor.getColumnIndexOrThrow(
                CallLog.Calls.PHONE_ACCOUNT_COMPONENT_NAME,
            )
            val accountIdIndex = cursor.getColumnIndexOrThrow(CallLog.Calls.PHONE_ACCOUNT_ID)

            while (cursor.moveToNext() && calls.size < limit.coerceIn(1, 500)) {
                val component = cursor.getString(componentIndex)
                val accountId = cursor.getString(accountIdIndex)
                calls += CallMetadata(
                    callLogId = cursor.getLong(idIndex),
                    phoneNumber = cursor.getString(numberIndex).orEmpty().ifBlank { "Unknown" },
                    cachedName = cursor.getString(nameIndex)?.takeIf(String::isNotBlank),
                    startedAtMillis = cursor.getLong(dateIndex),
                    durationSeconds = cursor.getLong(durationIndex),
                    type = cursor.getInt(typeIndex),
                    simLabel = resolveSimLabel(context, component, accountId),
                )
            }
        }
        return calls
    }

    private fun resolveSimLabel(
        context: Context,
        flattenedComponent: String?,
        accountId: String?,
    ): String {
        if (flattenedComponent.isNullOrBlank() || accountId.isNullOrBlank()) return "SIM"
        return runCatching {
            val componentName = ComponentName.unflattenFromString(flattenedComponent)
                ?: return@runCatching "SIM"
            val handle = PhoneAccountHandle(componentName, accountId)
            val telecom = context.getSystemService(TelecomManager::class.java)
            telecom.getPhoneAccount(handle)?.label?.toString()?.takeIf(String::isNotBlank) ?: "SIM"
        }.getOrDefault("SIM")
    }
}
