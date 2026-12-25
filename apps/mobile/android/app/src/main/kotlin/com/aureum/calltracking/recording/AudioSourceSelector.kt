package com.aureum.calltracking.recording

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaRecorder

object AudioSourceSelector {

    enum class Tier { ENTERPRISE, STANDARD }

    data class SelectedSource(
        val audioSource: Int,
        val tier: Tier,
        val label: String,
    )

    fun select(context: Context): SelectedSource {
        if (hasPrivilegedCapture(context) && CertifiedRecordingDevices.isApproved()) {
            return SelectedSource(
                audioSource = MediaRecorder.AudioSource.VOICE_CALL,
                tier = Tier.ENTERPRISE,
                label = "VOICE_CALL (both sides)",
            )
        }
        return SelectedSource(
            audioSource = -1,
            tier = Tier.STANDARD,
            label = "Recording not supported on this device",
        )
    }

    private fun hasPrivilegedCapture(context: Context): Boolean = runCatching {
        context.checkSelfPermission(Manifest.permission.CAPTURE_AUDIO_OUTPUT) ==
            PackageManager.PERMISSION_GRANTED
    }.getOrDefault(false)
}
