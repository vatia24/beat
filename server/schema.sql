CREATE TABLE IF NOT EXISTS br_accounts (
  subject text PRIMARY KEY,
  nickname text NOT NULL DEFAULT '',
  plan text NOT NULL DEFAULT 'Free' CHECK (plan IN ('Free','Pro')),
  revision integer NOT NULL DEFAULT 0,
  lists jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(lists) = 'array')
);
CREATE TABLE IF NOT EXISTS br_sessions (
  digest text PRIMARY KEY,
  subject text NOT NULL REFERENCES br_accounts(subject) ON DELETE CASCADE,
  expires timestamptz NOT NULL DEFAULT (now() + interval '7 days')
);
CREATE INDEX IF NOT EXISTS br_sessions_expiry ON br_sessions(expires);
