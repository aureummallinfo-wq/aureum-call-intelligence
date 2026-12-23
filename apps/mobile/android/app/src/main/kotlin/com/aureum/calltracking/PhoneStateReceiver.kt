package com.aureum.calltracking

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import com.aureum.calltracking.recording.CallRecorderService
import com.aureum.calltracking.sync.DeviceEnrollmentClient

class PhoneStateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val app = context.applicationContext
        when (intent.getStringExtra(TelephonyManager.EXTRA_STATE)) {
            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                val session = DeviceEnrollmentClient(app).session() ?: return
                if (CallRecorderService.canRecord(app, session)) CallRecorderService.start(app)
            }
            TelephonyManager.EXTRA_STATE_IDLE -> {
                if (BuildConfig.ENTERPRISE_FEATURES) runCatching { CallRecorderService.stop(app) }
                MetadataCaptureScheduler.schedule(app)
            }
        }
    }
}
