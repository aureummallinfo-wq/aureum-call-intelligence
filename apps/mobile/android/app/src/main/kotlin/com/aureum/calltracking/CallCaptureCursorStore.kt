package com.aureum.calltracking

import android.content.Context

/** Durable discovery cursor; it advances only after the matching outbox transaction commits. */
class CallCaptureCursorStore(context: Context, deviceId: String) {
    private val preferences = context.applicationContext.getSharedPreferences(
        "${PREFERENCES_NAME}_$deviceId",
        Context.MODE_PRIVATE,
    )

    fun lastDurableCallLogId(): Long = preferences.getLong(KEY_LAST_DURABLE_ID, 0L)

    fun advanceAfterDurableInsert(callLogId: Long): Boolean {
        if (callLogId <= lastDurableCallLogId()) return true
        return preferences.edit().putLong(KEY_LAST_DURABLE_ID, callLogId).commit()
    }

    fun reset(): Boolean = preferences.edit().remove(KEY_LAST_DURABLE_ID).commit()

    companion object {
        private const val PREFERENCES_NAME = "call_capture_cursor"
        private const val KEY_LAST_DURABLE_ID = "last_durable_call_log_id"
    }
}
