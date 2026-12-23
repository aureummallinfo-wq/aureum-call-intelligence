# Aureum Call Intelligence Mobile

The employee-facing Flutter app for Aureum Call Intelligence. Use only on company-authorized, consented test devices. See [the pilot runbook](../../docs/android-transcription-pilot.md) for release gates and the setup checklist.

## Capabilities

- Employee-specific one-time device pairing with the HTTPS API.
- In-app disclosure and explicit consent before prospective call metadata capture; separate recording consent for eligible devices.
- Call details, device and sync health, scoped encrypted offline outbox and idempotent authenticated upload.
- Strict per-event server acknowledgements, retry and fail-closed recording association.
- Memory-only account tokens; native device credentials protected by Android Keystore. Explicit sign-out pauses enrollment and sync.

## Distribution variants

Build verified debug APKs for QA, not release distribution:

~~~powershell
flutter build apk --debug --flavor play --dart-define=ENTERPRISE_RECORDER=false
flutter build apk --debug --flavor enterprise --dart-define=ENTERPRISE_RECORDER=true
~~~

The Play flavor is metadata-only. Call Log permission use requires the applicable Google Play policy approval; a successful APK build does not establish approval. The enterprise flavor is only for a company-managed, consented deployment. Two-sided cellular recording requires a supported privileged OEM/platform implementation and CAPTURE_AUDIO_OUTPUT; an ordinary sideloaded APK does not receive it. Unsupported handsets remain metadata-only. Accessibility-based capture and security bypasses are not supported. Recording requires a visible notification.

## Android bridge and delivery

The com.aureum.calltracking/native method channel pairs and confirms the device in the current authenticated tenant/employee scope, requests disclosed permissions, reports sync/recording capability and pauses enrollment on sign-out.

After Android reports an ended call, PhoneStateReceiver schedules bounded discovery through MetadataCaptureJobService. Only calls that begin after consent are eligible. Capture and the encrypted SQLite outbox are isolated to the paired device scope. SyncWorker uses stable event IDs, HTTPS and the device credential. A recording is attached only when there is one unambiguous matching interval and consented audio; the worker retains it until the server explicitly acknowledges durable storage.

## Local Android setup

Create android/local.properties locally (ignored by Git):

~~~properties
sdk.dir=C:/path/to/Android/Sdk
flutter.sdk=C:/path/to/flutter
~~~

Run flutter analyze, flutter test and both Gradle flavor unit-test tasks. The CI workflow also verifies merged Android manifests. A real consented handset pilot is required before recording/transcription is considered operational.
