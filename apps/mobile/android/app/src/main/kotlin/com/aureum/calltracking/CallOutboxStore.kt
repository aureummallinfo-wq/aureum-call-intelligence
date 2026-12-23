package com.aureum.calltracking

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * App-private metadata outbox. It is deliberately independent of the optional
 * recorder companion so a failed or unsupported recording never loses the call event.
 */
class CallOutboxStore(context: Context, deviceId: String? = null) : SQLiteOpenHelper(
    context.applicationContext,
    if (deviceId == null) DATABASE_NAME else "call_metadata_outbox_${deviceId}.db",
    null,
    DATABASE_VERSION,
) {
    private val secureFields = SecureFieldCipher()

    override fun onConfigure(database: SQLiteDatabase) {
        database.setForeignKeyConstraintsEnabled(true)
        database.enableWriteAheadLogging()
    }

    override fun onCreate(database: SQLiteDatabase) {
        database.execSQL(
            """
            CREATE TABLE $TABLE_OUTBOX (
                local_id INTEGER PRIMARY KEY AUTOINCREMENT,
                idempotency_key TEXT NOT NULL UNIQUE,
                call_log_id INTEGER NOT NULL,
                phone_number_encrypted TEXT NOT NULL,
                cached_name_encrypted TEXT,
                started_at_ms INTEGER NOT NULL,
                duration_seconds INTEGER NOT NULL,
                call_type INTEGER NOT NULL,
                sim_label_encrypted TEXT NOT NULL,
                state TEXT NOT NULL DEFAULT 'queued',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_attempt_at_ms INTEGER,
                created_at_ms INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        database.execSQL(
            "CREATE INDEX outbox_state_next_idx ON $TABLE_OUTBOX(state, next_attempt_at_ms)",
        )
    }

    override fun onUpgrade(database: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Version 1 is the initial schema. Add explicit forward migrations here.
        require(oldVersion == newVersion) {
            "No outbox migration from $oldVersion to $newVersion is defined"
        }
    }

    fun enqueue(call: CallMetadata): Boolean {
        val phoneAad = "phone:${call.idempotencyKey}"
        val nameAad = "name:${call.idempotencyKey}"
        val simAad = "sim:${call.idempotencyKey}"
        val values = ContentValues().apply {
            put("idempotency_key", call.idempotencyKey)
            put("call_log_id", call.callLogId)
            put("phone_number_encrypted", secureFields.encrypt(call.phoneNumber, phoneAad))
            if (call.cachedName == null) {
                putNull("cached_name_encrypted")
            } else {
                put("cached_name_encrypted", secureFields.encrypt(call.cachedName, nameAad))
            }
            put("started_at_ms", call.startedAtMillis)
            put("duration_seconds", call.durationSeconds)
            put("call_type", call.type)
            put("sim_label_encrypted", secureFields.encrypt(call.simLabel, simAad))
            put("state", "queued")
            put("created_at_ms", System.currentTimeMillis())
        }
        return writableDatabase.insertWithOnConflict(
            TABLE_OUTBOX,
            null,
            values,
            SQLiteDatabase.CONFLICT_IGNORE,
        ) != -1L
    }

    fun enqueueAll(calls: Iterable<CallMetadata>): Int {
        var inserted = 0
        writableDatabase.beginTransaction()
        try {
            calls.forEach { call -> if (enqueue(call)) inserted += 1 }
            writableDatabase.setTransactionSuccessful()
        } finally {
            writableDatabase.endTransaction()
        }
        return inserted
    }

    fun pendingCount(): Int = readableDatabase.rawQuery(
        "SELECT COUNT(*) FROM $TABLE_OUTBOX WHERE state != 'synced'",
        null,
    ).use { cursor -> if (cursor.moveToFirst()) cursor.getInt(0) else 0 }

    companion object {
        private const val DATABASE_NAME = "call_metadata_outbox.db"
        private const val DATABASE_VERSION = 1
        private const val TABLE_OUTBOX = "call_outbox"
    }
}
