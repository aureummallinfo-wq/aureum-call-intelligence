package com.aureum.calltracking.recording

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.view.accessibility.AccessibilityEvent

/** Retained as a disabled compatibility class; accessibility is not a call recording mechanism. */
class RecorderAccessibilityService : AccessibilityService() {
    override fun onServiceConnected() = disableSelf()
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
    companion object {
        @Suppress("UNUSED_PARAMETER")
        fun isEnabled(context: Context): Boolean = false
    }
}
