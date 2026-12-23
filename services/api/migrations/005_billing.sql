-- Migration 005 — superseded by 002_full_schema.sql
--
-- The authoritative plans, subscriptions, usage_ledger definitions and
-- plan seed data live in 002. This file was an earlier draft whose
-- plans schema (price_monthly/price_yearly/limits/sort_order) does not
-- match 002's (price_monthly_cents/currency/max_devices/...), so its
-- INSERT INTO plans would fail at runtime against the already-created
-- 002 schema.
--
-- Kept as a numbered no-op to preserve migration order. A new migration
-- (011+) should be used for any future billing changes.

SELECT 1;
