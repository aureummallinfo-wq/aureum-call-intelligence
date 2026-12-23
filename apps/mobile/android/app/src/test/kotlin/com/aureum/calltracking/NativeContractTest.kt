package com.aureum.calltracking

import com.aureum.calltracking.sync.SyncContract
import com.aureum.calltracking.recording.RecordingAssociationPolicy as Association
import org.junit.Assert.*
import org.junit.Test

class NativeContractTest {
    private val event = "dc8f48b2-7519-4b9f-87db-0f7f9f8bd41d"
    private val call = "b954d58d-4225-4fa3-9f0d-a95845238102"

    @Test fun eventIdsAreStableScopedUuidV4() {
        val fingerprint = "local-123"
        val first = SyncContract.eventId(event, fingerprint)
        assertTrue(SyncContract.isUuid(first))
        assertEquals(first, SyncContract.eventId(event, fingerprint))
        assertNotEquals(first, SyncContract.eventId(call, fingerprint))
    }

    @Test fun malformedNumbersNeverBecomeE164() {
        assertEquals("present", SyncContract.numberState("+923001234567"))
        assertEquals("non_e164", SyncContract.numberState("+012345678"))
        assertEquals("non_e164", SyncContract.numberState("+92 300"))
        assertEquals("non_e164", SyncContract.numberState("03001234567"))
        assertEquals("unknown", SyncContract.numberState("Unknown"))
        assertEquals("withheld", SyncContract.numberState("-1"))
    }

    @Test fun acknowledgementMustMatchEventAndAttachedRecording() {
        assertTrue(SyncContract.acknowledgementMatches(event, event, call, "accepted", false, false))
        assertTrue(SyncContract.acknowledgementMatches(event, event, call, "duplicate", true, true))
        assertFalse(SyncContract.acknowledgementMatches(event, call, call, "accepted", true, true))
        assertFalse(SyncContract.acknowledgementMatches(event, event, call, "rejected", false, false))
        assertFalse(SyncContract.acknowledgementMatches(event, event, "invalid", "accepted", false, false))
        assertFalse(SyncContract.acknowledgementMatches(event, event, call, "accepted", true, false))
    }

    @Test fun audioOnlyBindsOneCloseConnectedCallWithoutCompetitors() {
        val audio = Association.Audio("a", 1_000_000L, 181_000L)
        val matching = Association.Call("call", 1_001_000L, 182_000L, true)
        assertEquals("call", Association.match(audio, listOf(audio), listOf(matching)))
        assertNull(Association.match(audio, listOf(audio), listOf(matching, matching.copy(key = "other"))))
        assertNull(Association.match(audio, listOf(audio, audio.copy(key = "second")), listOf(matching)))
        assertNull(Association.match(audio, listOf(audio), listOf(matching.copy(started = 1_009_000L))))
        assertNull(Association.match(audio, listOf(audio), listOf(matching.copy(connected = false))))
    }
}
