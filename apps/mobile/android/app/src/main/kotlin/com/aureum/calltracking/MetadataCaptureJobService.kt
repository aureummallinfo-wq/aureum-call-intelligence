package com.aureum.calltracking

import android.app.job.JobParameters
import android.app.job.JobService
import android.content.pm.PackageManager
import java.util.concurrent.Executors
import java.util.concurrent.Future

class MetadataCaptureJobService : JobService() {
    private val executor = Executors.newSingleThreadExecutor()
    private var running: Future<*>? = null

    override fun onStartJob(params: JobParameters): Boolean {
        if (checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }

        running = executor.submit {
            val shouldReschedule = runCatching { captureDiscoveredRows() }.getOrElse { true }
            jobFinished(params, shouldReschedule)
        }
        return true
    }

    /** Returns true when a bounded job run left additional rows for the next run. */
    private fun captureDiscoveredRows(): Boolean {
        val cursorStore = CallCaptureCursorStore(this)
        var highWater = cursorStore.lastDurableCallLogId()
        val providerHighWater = CallLogReader.highestCallLogId(this)

        // A restored/reset call-log database can restart row IDs below our old cursor.
        if (providerHighWater != null && providerHighWater < highWater) {
            check(cursorStore.reset()) { "Could not reset the call-log discovery cursor" }
            highWater = 0L
        }

        CallOutboxStore(this).use { store ->
            if (highWater == 0L) {
                // Enrollment backfills only the most recent bounded set by policy. Sorting
                // ascending makes the cursor update deterministic after one DB transaction.
                val initial = CallLogReader.read(this, INITIAL_BACKFILL_LIMIT)
                    .sortedBy(CallMetadata::callLogId)
                store.enqueueAll(initial)
                initial.lastOrNull()?.callLogId?.let { durableId ->
                    check(cursorStore.advanceAfterDurableInsert(durableId)) {
                        "Could not persist the call-log discovery cursor"
                    }
                    highWater = durableId
                }
            }

            var pagesRead = 0
            while (pagesRead < MAX_PAGES_PER_JOB) {
                val page = CallLogReader.readAfterId(this, highWater, PAGE_SIZE)
                if (page.isEmpty()) return false

                // enqueueAll commits (or throws) before this cursor can advance. A crash
                // between the two operations only replays keys, which UNIQUE safely ignores.
                store.enqueueAll(page)
                val durableId = page.last().callLogId
                check(cursorStore.advanceAfterDurableInsert(durableId)) {
                    "Could not persist the call-log discovery cursor"
                }
                highWater = durableId
                pagesRead += 1

                if (page.size < PAGE_SIZE) return false
            }
        }

        return providerHighWater != null && highWater < providerHighWater
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel(true)
        running = null
        return true
    }

    override fun onDestroy() {
        executor.shutdownNow()
        super.onDestroy()
    }

    companion object {
        /** Deliberate enrollment policy: import at most the latest 500 device calls. */
        private const val INITIAL_BACKFILL_LIMIT = 500
        private const val PAGE_SIZE = 200
        private const val MAX_PAGES_PER_JOB = 10
    }
}
