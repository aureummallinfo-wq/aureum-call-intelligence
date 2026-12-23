package com.aureum.calltracking

import android.content.Context

/** No companion app launch or developer-settings path in the distribution. */
class DistributionFeatures(@Suppress("UNUSED_PARAMETER") context: Context) {
    fun isRecorderAvailable(): Boolean = false

    fun openRecorderCompanion(): Boolean = false

    fun openWirelessDebugging(): Boolean = false
}
