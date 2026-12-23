package com.aureum.calltracking.sync

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobService
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.util.Log
import java.util.concurrent.Executors

class SyncJobService : JobService() {
    companion object {
        private const val TAG = "SyncJobService"
        private const val JOB_ID = 2001
        private const val PERIODIC_INTERVAL_MS = 15 * 60 * 1000L

        fun scheduleImmediate(context: Context) {
            val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
            val component = ComponentName(context, SyncJobService::class.java)
            val job = JobInfo.Builder(JOB_ID + 1, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setOverrideDeadline(5_000)
                .build()
            scheduler.schedule(job)
        }

        fun schedulePeriodic(context: Context) {
            val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
            val component = ComponentName(context, SyncJobService::class.java)
            val job = JobInfo.Builder(JOB_ID, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(PERIODIC_INTERVAL_MS)
                .setPersisted(true)
                .build()
            scheduler.schedule(job)
        }
    }

    private val executor = Executors.newSingleThreadExecutor()

    override fun onStartJob(params: JobParameters?): Boolean {
        executor.execute {
            val worker = SyncWorker(applicationContext)
            var totalSynced = 0
            var keepGoing = true

            while (keepGoing) {
                when (val result = worker.sync()) {
                    is SyncResult.Success -> {
                        totalSynced += result.count
                        if (result.count < 100) keepGoing = false
                    }
                    else -> keepGoing = false
                }
            }
            Log.i(TAG, "Sync job done, total synced: $totalSynced")
            jobFinished(params, totalSynced == 0)
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean = true
}
