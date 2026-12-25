package com.aureum.calltracking.recording

import android.os.Build

/** No device is approved until its exact firmware is physically certified and
 * a revocable tenant policy is implemented. Permission alone is insufficient. */
object CertifiedRecordingDevices {
    data class BuildTuple(val manufacturer: String, val model: String, val sdk: Int, val fingerprint: String)

    // Populate only after physical certification and implementation of a
    // revocable server policy for the same tuple.
    private val approved = emptySet<BuildTuple>()

    fun isApproved(): Boolean = BuildTuple(
        Build.MANUFACTURER, Build.MODEL, Build.VERSION.SDK_INT, Build.FINGERPRINT,
    ) in approved
}
