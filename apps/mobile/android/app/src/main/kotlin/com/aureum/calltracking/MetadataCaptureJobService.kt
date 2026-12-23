package com.aureum.calltracking

import android.app.job.JobParameters
import android.app.job.JobService
import android.content.pm.PackageManager
import com.aureum.calltracking.sync.DeviceEnrollmentClient
import com.aureum.calltracking.sync.SyncContract
import com.aureum.calltracking.sync.SyncJobService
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

        if (DeviceEnrollmentClient(this).session() == null) return false
        running = executor.submit {
            val shouldReschedule = runCatching { captureDiscoveredRows() }.getOrElse { true }
            SyncJobService.scheduleImmediate(applicationContext)
            jobFinished(params, shouldReschedule && DeviceEnrollmentClient(this).session() != null)
        }
        return true
    }

    /** Returns true when a bounded job run left additional rows for the next run. */
    private fun captureDiscoveredRows(): Boolean {
        val client = DeviceEnrollmentClient(this)
        val session = client.session() ?: return false
        val cursorStore = CallCaptureCursorStore(this, session.deviceId)
        fun eligible(call: CallMetadata) = call.startedAtMillis >= session.consentAt &&
            call.durationSeconds in 0L..86400L && SyncContract.isCallTypeSupported(call.type)
        var highWater = cursorStore.lastDurableCallLogId()
        val providerHighWater = CallLogReader.highestCallLogId(this)

        // A restored/reset call-log database can restart row IDs below our old cursor.
        if (providerHighWater != null && providerHighWater < highWater) {
            check(cursorStore.reset()) { "Could not reset the call-log discovery cursor" }
            highWater = 0L
        }

        CallOutboxStore(this, session.deviceId).use { store ->
            if (highWater == 0L) {
                // Only post-consent calls are eligible, even on initial capture. Sorting
                // ascending makes the cursor update deterministic after one DB transaction.
                val initial = CallLogReader.read(this, INITIAL_BACKFILL_LIMIT)
                    .sortedBy(CallMetadata::callLogId)
                if (!client.isCurrent(session) || Thread.currentThread().isInterrupted) return false
                store.enqueueAll(initial.filter(::eligible))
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
                if (!client.isCurrent(session) || Thread.currentThread().isInterrupted) return false
                store.enqueueAll(page.filter(::eligible))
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
        /** Bounded first discovery; pre-enrollment history is never enqueued. */
        private const val INITIAL_BACKFILL_LIMIT = 500
        private const val PAGE_SIZE = 200
        private const val MAX_PAGES_PER_JOB = 10
    }
}
