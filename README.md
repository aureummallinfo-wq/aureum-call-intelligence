# Aureum Call Intelligence

A white-labelled Android-first call-tracking CRM application for Aureum's sales operations.

The product is metadata-first: completed SIM calls are captured from Android's call log, queued offline, synchronized idempotently, and linked to CRM leads. Recording is an optional capability and never blocks call tracking.

## Release channels

- **Play:** call tracking plus OEM/manual recording import. No embedded ADB or shell recorder code.
- **Enterprise:** private company-device build that may include the JemRec-derived recorder after device, security, consent, and legal certification.

## Repository map

- `apps/mobile` — Flutter mobile interface and Android native bridge.
- `apps/recorder_companion` - privately distributed Apache-2.0 recorder fork.
- `services/api` - NestJS/PostgreSQL metadata-ingestion service scaffold.
- `packages/contracts` - versioned OpenAPI contract shared by mobile and server.
- `docs/adr` — binding architecture and product decisions.
- `docs/architecture` — implementation contracts and data flow.
- `docs/device-certification` — physical-device validation evidence.
- `docs/licensing` — Apache and third-party compliance records.
- `research` — read-only upstream research; not shipped by default.

The final product goal is recorded in [`FINAL_PRODUCT_GOAL.md`](FINAL_PRODUCT_GOAL.md).

Start with the [developer setup and release guide](docs/DEVELOPER_SETUP_AND_RELEASE.md). The [product scope and security notes](docs/PRODUCT_SCOPE_AND_SECURITY.md) define what each distribution channel may ship and the controls required before recording is enabled.

