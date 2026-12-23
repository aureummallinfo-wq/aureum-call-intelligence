package com.aureum.calltracking

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context

object MetadataCaptureScheduler {
    private const val CAPTURE_JOB_ID = 0x415552 // "AUR"

    fun cancel(context: Context) {
        context.getSystemService(JobScheduler::class.java).cancel(CAPTURE_JOB_ID)
    }

    fun schedule(context: Context): Boolean {
        if (com.aureum.calltracking.sync.DeviceEnrollmentClient(context).session() == null) return false
        val scheduler = context.getSystemService(JobScheduler::class.java)
        val job = JobInfo.Builder(
            CAPTURE_JOB_ID,
            ComponentName(context, MetadataCaptureJobService::class.java),
        )
            .setMinimumLatency(1_000L)
            .setOverrideDeadline(8_000L)
            .build()
        return scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS
    }
}
