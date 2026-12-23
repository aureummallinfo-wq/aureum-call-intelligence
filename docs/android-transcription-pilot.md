# Android recording and transcription pilot

## Release gate

Use `qa/release-readiness` to run API and dashboard tests, PostgreSQL/Redis integration, Docker startup, Flutter analysis/tests and both Android debug builds. Native Android contract tests run on both flavors. Promote the exact successful candidate, never an untested snapshot. Do not change migrations 001–010, nginx routes, other VPS stacks or their data.

## One company-authorized phone

1. Sign in to the dashboard as owner or administrator. On **Employees**, select an active employee linked to the account that will sign in on the phone. If inviting a new employee, transfer their one-time initial password privately; it is not written to local browser storage.
2. Generate a device pairing code for that employee. It expires after 30 minutes and can be redeemed once by the matching authenticated employee in the same tenant. Do not submit it to anyone else or include it in logs.
3. Install only the verified candidate on the approved test handset. Sign in as that employee, review the in-app disclosure, grant only needed permissions, and confirm prospective call metadata sync. Separately opt in to audio recording only if the handset supports it and all participants have been informed and consent.
4. Complete pairing. Confirm the device appears in **Devices**, and that a new, disclosed test call appears in **Calls** under the correct employee. Pre-consent call history must not sync. Sign-out pauses collection/sync. The pilot owner can revoke device access in **Devices** to block subsequent uploads without deleting past records.

The Play flavor is metadata-only. Android reserves two-sided cellular `VOICE_CALL` audio capture to privileged system components granted `CAPTURE_AUDIO_OUTPUT`; an ordinary enterprise APK does not acquire that permission by being sideloaded. Unsupported devices must display metadata-only status. Do not use accessibility services, hidden recording, root or security bypasses. The enterprise recording path needs a suitable OEM/platform-supported deployment, OS permission, and visible recording notification. Real-device QA is required even if Gradle and unit tests are green. If platform capture is unavailable, use a consented OEM recording workflow or a business telephony/PBX integration as a separate authorized project.

## Cartesia pilot

- Never reuse an exposed key; rotate at Cartesia and enter the replacement only through the authenticated dashboard **Settings → AI integrations — Speech-to-text**. No key in Git, Compose files, chat logs, or test fixtures.
- Keep dispatch and the worker disabled while testing metadata/recording upload. Verify exactly one durable server receipt per event/audio pair, correct employee/call association, no replay duplicates, and no transfer of ambiguous recordings.
- After approval for a bounded provider pilot, select the language (Urdu, English or Punjabi), confirm disclosure/consent, set threshold **180 seconds** and a conservative monthly allowance. Start with manual requests on a small, explicitly consented sample. Do not enable automatic processing until the provider result, access control, cost allowance and retry behavior are verified.
- Automatic eligibility is strictly greater than 180 seconds for a completed connected call with a validated supported recording. 179s and 180s do not qualify; 181s can qualify. Missed calls and calls with no verified recording must not dispatch. Actual audio duration counts against the monthly allowance. Historical recordings do not enter the automatic queue.
- Verify the transcript in **Calls → Transcriptions**, compare against the consented test content, confirm job status and no duplicate provider request on retry/replay. Pause dispatch and disable automatic policy on any undesired recording, association, privacy or quota anomaly.

No real handset capture, external audio dispatch, or production release is established by source-only QA.
