package com.aureum.calltracking

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import com.aureum.calltracking.recording.AudioSourceSelector
import com.aureum.calltracking.recording.CallRecorderService

class PhoneStateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return

        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE)

        when (state) {
            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                if (BuildConfig.ENTERPRISE_FEATURES &&
                    AudioSourceSelector.select(context).tier == AudioSourceSelector.Tier.ENTERPRISE
                ) {
                    CallRecorderService.start(
                        context.applicationContext,
                        callLogId = -1,
                        startedAtMs = System.currentTimeMillis(),
                    )
                }
            }
            TelephonyManager.EXTRA_STATE_IDLE -> {
                if (BuildConfig.ENTERPRISE_FEATURES) {
                    CallRecorderService.stop(context.applicationContext)
                }
                MetadataCaptureScheduler.schedule(context.applicationContext)
            }
        }
    }
}
