# Aureum Call Tracking API

This directory is a production-oriented **scaffold**, not a deployed backend.
It fixes the initial API boundary and implements the first metadata-ingestion
slice so the Android client, database, and later CRM worker can evolve against
one contract.

Implemented here:

- `GET /v1/health`
- `POST /v1/calls/batch`
- per-event duplicate suppression
- tenant-scoped database transactions
- encrypted phone-number storage and tenant-scoped matching hashes
- explicit `present`, `withheld`, `unknown`, and `non_e164` number states so
  private/service-number source strings are never uploaded as fake numbers
- transactional CRM/integration outbox creation
- PostgreSQL Row-Level Security baseline

Still required before production: OIDC/MFA for people, device-key enrollment
and rotation, KMS-backed per-tenant data keys, Redis/BullMQ workers, CRM webhook
delivery, rate limiting, audit export, observability, backups, and deployment.

## Local configuration

Set the following outside source control:

- `DATABASE_URL`
- `PHONE_ENCRYPTION_KEY_B64` (32 random bytes, base64 encoded)
- `PHONE_MATCH_KEY_B64` (at least 32 random bytes, base64 encoded)
- `PORT` (optional; defaults to `3000`)

Apply `migrations/001_initial.sql` with a database owner, seed an enrolled
device credential hash through an administrative path, then install packages
and run `npm run start:dev`. Never reuse the example/local keys in a release.
