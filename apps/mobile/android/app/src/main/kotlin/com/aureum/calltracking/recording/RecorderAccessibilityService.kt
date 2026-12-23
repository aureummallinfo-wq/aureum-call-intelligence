package com.aureum.calltracking.recording

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.Intent
import android.os.Build
import android.telephony.TelephonyManager
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Accessibility service used for standard-tier call recording on non-rooted devices.
 *
 * The AOSP audio policy grants an enabled accessibility service an exemption
 * to capture VOICE_RECOGNITION audio even during a phone call. This service
 * detects call state transitions via TelephonyManager callbacks and delegates
 * actual recording to [CallRecorderService].
 *
 * The service requests no window content and processes only TYPE_WINDOW_STATE_CHANGED
 * events to maintain foreground-service-like state during calls.
 */
class RecorderAccessibilityService : AccessibilityService() {

    private val inCall = AtomicBoolean(false)
    private var callStartedAtMs = 0L

    override fun onServiceConnected() {
        serviceInfo = AccessibilityServiceInfo().apply {
            eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
            feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            flags = AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS
            notificationTimeout = 500
        }
        Log.i(TAG, "Accessibility service connected — call recording standby")
        registerPhoneStateListener()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // We only need this service to be enabled for the AOSP audio exemption.
        // Window events keep the process in the foreground scheduling group.
    }

    override fun onInterrupt() {
        Log.w(TAG, "Accessibility service interrupted")
    }

    override fun onDestroy() {
        if (inCall.get()) {
            CallRecorderService.stop(this)
        }
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    private fun registerPhoneStateListener() {
        val telephony = getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            telephony.registerTelephonyCallback(
                mainExecutor,
                object : android.telephony.TelephonyCallback(), android.telephony.TelephonyCallback.CallStateListener {
                    override fun onCallStateChanged(state: Int) {
                        handleCallState(state)
                    }
                },
            )
        } else {
            telephony.listen(
                object : android.telephony.PhoneStateListener() {
                    override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                        handleCallState(state)
                    }
                },
                android.telephony.PhoneStateListener.LISTEN_CALL_STATE,
            )
        }
    }

    private fun handleCallState(state: Int) {
        when (state) {
            TelephonyManager.CALL_STATE_OFFHOOK -> {
                if (inCall.compareAndSet(false, true)) {
                    callStartedAtMs = System.currentTimeMillis()
                    Log.i(TAG, "Call detected → starting recording")
                    CallRecorderService.start(this, callLogId = -1, startedAtMs = callStartedAtMs)
                }
            }
            TelephonyManager.CALL_STATE_IDLE -> {
                if (inCall.compareAndSet(true, false)) {
                    Log.i(TAG, "Call ended → stopping recording")
                    CallRecorderService.stop(this)
                }
            }
        }
    }

    companion object {
        private const val TAG = "RecorderA11yService"

        fun isEnabled(context: Context): Boolean {
            val enabledServices = android.provider.Settings.Secure.getString(
                context.contentResolver,
                android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            ) ?: return false
            val serviceName = "${context.packageName}/${RecorderAccessibilityService::class.java.canonicalName}"
            return enabledServices.contains(serviceName)
        }
    }
}
