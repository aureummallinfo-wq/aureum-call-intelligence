# Aureum Call Intelligence Mobile

The employee-facing Flutter application for Aureum's call-tracking CRM.

## Current capabilities

- Aureum dark premium design system
- Login, disclosure and device enrolment journey
- Dashboard, recent calls, call detail and after-call actions
- Enterprise-only recorder companion setup/health entry points
- Offline/sync status presentation
- Native Android bridge for call-log access and device health
- Metadata-first, Keystore-encrypted SQLite outbox with idempotent capture

The recorder is a separately compiled private companion under `../recorder_companion`. Call tracking remains usable when the companion is unavailable.

## Distribution variants

The public CRM defaults to recorder-disabled even if no Dart define is provided:

```powershell
flutter build apk --flavor play --dart-define=ENTERPRISE_RECORDER=false
```

Only the privately distributed CRM exposes guided setup for the separately installed companion:

```powershell
flutter build apk --flavor enterprise --dart-define=ENTERPRISE_RECORDER=true
```

Release CI must enforce the matched flavor/define pair and inspect the final Play artifact for recorder, Wireless Debugging, ADB, or JemRec code.

## Android bridge

The `com.aureum.calltracking/native` method channel provides:

- `getDeviceSnapshot`
- `getRecentCalls`
- `requestCallPermissions`
- `openRecorderCompanion`
- `openWirelessDebugging`

After Android reports an ended call, `PhoneStateReceiver` schedules
`MetadataCaptureJobService`. The job reads recent `CallLog` rows and inserts them
into the app-private SQLite outbox using a unique SHA-256 idempotency key. This
path does not depend on a recording existing.

At first enrollment, capture deliberately backfills at most the latest 500 call
rows. Later runs page forward from a persisted `CallLog._ID` high-water mark in
200-row batches. The high-water mark advances only after the outbox transaction
(with Keystore AES/GCM field-encrypted phone, name, and SIM values) commits; a
crash can therefore replay a key but cannot silently skip it. A reset of the
system call-log database is detected and re-enrolled.

The current source intentionally stops before network delivery. API
authentication, encrypted transport, retry/backoff, and server acknowledgements
must be added against the CRM backend contract before production enrollment.

## Local Android setup

Create `android/local.properties` locally (it is ignored by Git):

```properties
sdk.dir=C:/path/to/Android/Sdk
flutter.sdk=C:/path/to/flutter
```

Both variants contain the metadata-first call-log bridge. The Play variant is
eligible for submission only after the business/enterprise CRM Call Log
permission declaration is approved; private enterprise distribution remains the
fallback if approval is not granted.

- `--flavor play`: canonical `com.aureum.calltracking` metadata-tracking app.
  Recorder discovery, companion launch, and developer-settings navigation are
  compiled as no-ops. A successful build is not Play-policy approval.
- `--flavor enterprise`: private `com.aureum.calltracking.enterprise` company-
  device build with metadata tracking and the separate recorder-companion bridge.

