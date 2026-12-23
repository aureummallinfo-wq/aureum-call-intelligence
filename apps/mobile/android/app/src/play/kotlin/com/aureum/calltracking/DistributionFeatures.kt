package com.aureum.calltracking

import android.content.Context

/** Store-safe implementation: no recorder or developer-settings code is compiled in. */
class DistributionFeatures(@Suppress("UNUSED_PARAMETER") context: Context) {
    fun isRecorderAvailable(): Boolean = false

    fun openRecorderCompanion(): Boolean = false

    fun openWirelessDebugging(): Boolean = false
}
