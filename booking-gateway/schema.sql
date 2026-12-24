-- Synthetic local-only D1 schema. Never run against the live property/PMS.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS demo_meta (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);
INSERT OR IGNORE INTO demo_meta(key,value) VALUES ('role','synthetic-booking-sandbox-v1');

CREATE TABLE IF NOT EXISTS demo_slots (
  room_id TEXT NOT NULL,
  night TEXT NOT NULL,
  room_type TEXT NOT NULL CHECK(room_type='DEMO_DELUXE'),
  PRIMARY KEY(room_id,night)
);

CREATE TABLE IF NOT EXISTS demo_bookings (
  id TEXT PRIMARY KEY,
  request_key TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  quote_json TEXT NOT NULL,
  hold_json TEXT NOT NULL,
  chosen_mode TEXT NOT NULL CHECK(chosen_mode IN ('ADVANCE','HALF','FULL')),
  room_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('HELD','PAYMENT_PENDING','HOLD_EXPIRED','MANUAL_REVIEW','CONFIRMED')),
  state_json TEXT,
  expires_ms INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS demo_claims (
  room_id TEXT NOT NULL, night TEXT NOT NULL, booking_id TEXT NOT NULL,
  PRIMARY KEY(room_id,night),
  FOREIGN KEY(room_id,night) REFERENCES demo_slots(room_id,night),
  FOREIGN KEY(booking_id) REFERENCES demo_bookings(id)
);
CREATE INDEX IF NOT EXISTS demo_claims_booking ON demo_claims(booking_id);

CREATE TABLE IF NOT EXISTS demo_enquiries (
  id TEXT PRIMARY KEY,
  request_key TEXT UNIQUE NOT NULL,
  fingerprint TEXT NOT NULL,
  quote_json TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_events (
  event_id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES demo_bookings(id),
  identity_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS demo_payments (
  payment_id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES demo_bookings(id),
  amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
  evidence_json TEXT NOT NULL
);
-- A VALUES insert with a CHECK constraint on the computed guard makes a failed
-- CAS or incomplete hold abort the entire D1 batch, never partially confirm.
CREATE TABLE IF NOT EXISTS demo_transition_guards (
  event_id TEXT PRIMARY KEY REFERENCES demo_events(event_id),
  allowed INTEGER NOT NULL CHECK(allowed=1)
);
CREATE TABLE IF NOT EXISTS demo_commits (
  booking_id TEXT PRIMARY KEY REFERENCES demo_bookings(id),
  payment_id TEXT UNIQUE NOT NULL REFERENCES demo_payments(payment_id),
  commit_id TEXT UNIQUE NOT NULL,
  allowed INTEGER NOT NULL CHECK(allowed=1)
);
CREATE TABLE IF NOT EXISTS demo_outbox (
  booking_id TEXT PRIMARY KEY REFERENCES demo_commits(booking_id),
  payload_json TEXT NOT NULL
);
