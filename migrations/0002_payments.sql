ALTER TABLE users ADD COLUMN premium_until TEXT;
ALTER TABLE users ADD COLUMN premium_charge_id TEXT;
ALTER TABLE users ADD COLUMN premium_cancelled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;

CREATE TABLE IF NOT EXISTS payment_orders (
  payload TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('premium', 'credits_100', 'credits_500')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  charge_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_user
  ON payment_orders(user_id, created_at);

CREATE TABLE IF NOT EXISTS payment_ledger (
  charge_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('premium', 'credits_100', 'credits_500')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  credits INTEGER NOT NULL DEFAULT 0,
  expiration_at TEXT,
  applied INTEGER NOT NULL DEFAULT 0 CHECK (applied IN (0, 1)),
  refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payment_ledger_user
  ON payment_ledger(user_id, created_at);
