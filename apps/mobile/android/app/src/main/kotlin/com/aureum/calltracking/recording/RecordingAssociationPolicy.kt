package com.aureum.calltracking.recording

import kotlin.math.abs

/** Conservative interval association. No selection is made when nearby intervals compete. */
object RecordingAssociationPolicy {
    data class Audio(val key: String, val started: Long, val duration: Long)
    data class Call(val key: String, val started: Long, val duration: Long, val connected: Boolean)

    fun match(audio: Audio, recordings: List<Audio>, calls: List<Call>): String? {
        fun nearby(a: Audio, c: Call): Boolean =
            c.started <= a.started + a.duration + 30_000L &&
                c.started + c.duration >= a.started - 30_000L
        val call = calls.filter { nearby(audio, it) }.singleOrNull() ?: return null
        if (!call.connected || call.duration !in 1L..86_400_000L ||
            abs(call.started - audio.started) > 3_000L ||
            abs(call.duration - audio.duration) > 3_000L ||
            recordings.count { nearby(it, call) } != 1) return null
        return call.key
    }
}
