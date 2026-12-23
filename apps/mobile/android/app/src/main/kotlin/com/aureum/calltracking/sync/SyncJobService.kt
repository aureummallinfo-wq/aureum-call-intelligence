package com.aureum.calltracking.sync

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobService
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import com.aureum.calltracking.MetadataCaptureScheduler
import java.util.concurrent.Executors
import java.util.concurrent.Future

class SyncJobService : JobService() {
    companion object {
        private const val JOB_ID = 2001
        private const val PERIODIC_INTERVAL_MS = 15 * 60 * 1000L

        fun scheduleImmediate(context: Context): Boolean {
            if (DeviceEnrollmentClient(context).session() == null) return false
            val scheduler = context.getSystemService(JobScheduler::class.java)
            if (scheduler.getPendingJob(JOB_ID + 1) != null) return true
            val job = JobInfo.Builder(JOB_ID + 1, ComponentName(context, SyncJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(1_000)
                .build()
            return scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS
        }

        fun schedulePeriodic(context: Context): Boolean {
            if (DeviceEnrollmentClient(context).session() == null) return false
            val scheduler = context.getSystemService(JobScheduler::class.java)
            if (scheduler.getPendingJob(JOB_ID) != null) return true
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, SyncJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(PERIODIC_INTERVAL_MS)
                .setPersisted(true)
                .build()
            return scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS
        }

        fun cancel(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            scheduler.cancel(JOB_ID)
            scheduler.cancel(JOB_ID + 1)
        }
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val jobs = mutableMapOf<Int, Future<*>>()

    override fun onStartJob(params: JobParameters): Boolean {
        if (DeviceEnrollmentClient(this).session() == null) return false
        if (params.jobId == JOB_ID) MetadataCaptureScheduler.schedule(applicationContext)
        val job = executor.submit {
            val result = SyncWorker(applicationContext).sync()
            val more = result is SyncResult.Success && result.count >= SyncWorker.MAX_BATCH
            jobFinished(params, more && DeviceEnrollmentClient(this).session() != null)
        }
        jobs[params.jobId] = job
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        jobs.remove(params.jobId)?.cancel(true)
        return DeviceEnrollmentClient(this).session() != null
    }

    override fun onDestroy() {
        executor.shutdownNow()
        jobs.clear()
        super.onDestroy()
    }
}
