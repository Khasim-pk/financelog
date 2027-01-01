-- FinanceLog — Supabase Database Setup
-- Run this entire script in your Supabase SQL Editor

-- 1. Transactions table
CREATE TABLE IF NOT EXISTS transactions (
  id            UUID          DEFAULT gen_random_uuid() PRIMARY KEY,
  type          TEXT          NOT NULL CHECK (type IN ('expense', 'income')),
  amount        NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  category      TEXT          NOT NULL,
  payment_mode  TEXT          CHECK (payment_mode IN ('Cash', 'UPI', 'Credit Card')),
  notes         TEXT,
  date          DATE          NOT NULL DEFAULT CURRENT_DATE,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- 2. Budget settings table (single row, id always = 1)
CREATE TABLE IF NOT EXISTS budget_settings (
  id              INTEGER       PRIMARY KEY DEFAULT 1,
  monthly_budget  NUMERIC(10,2) NOT NULL DEFAULT 0,
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- 3. Insert default budget row
INSERT INTO budget_settings (id, monthly_budget)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

-- 4. Enable Row Level Security
ALTER TABLE transactions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_settings ENABLE ROW LEVEL SECURITY;

-- 5. Allow all operations (personal app — no login required)
CREATE POLICY "Allow all on transactions"
  ON transactions FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Allow all on budget_settings"
  ON budget_settings FOR ALL USING (true) WITH CHECK (true);


-- ═══════════════════════════════════════════════════════════
-- UPGRADE: Spending Limits + EMI Tracker
-- Run this in your Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

-- 6. Add weekly budget to existing settings
ALTER TABLE budget_settings
  ADD COLUMN IF NOT EXISTS weekly_budget NUMERIC(10,2) DEFAULT 0;

-- 7. EMI / Loan Tracker table
CREATE TABLE IF NOT EXISTS emi_tracker (
  id                UUID          DEFAULT gen_random_uuid() PRIMARY KEY,
  loan_name         TEXT          NOT NULL,
  loan_icon         TEXT          DEFAULT '🏦',
  total_amount      NUMERIC(12,2) NOT NULL CHECK (total_amount > 0),
  emi_amount        NUMERIC(10,2) NOT NULL CHECK (emi_amount > 0),
  total_tenure      INTEGER       NOT NULL CHECK (total_tenure > 0),
  remaining_tenure  INTEGER       NOT NULL CHECK (remaining_tenure >= 0),
  total_paid        NUMERIC(12,2) NOT NULL DEFAULT 0,
  start_date        DATE          NOT NULL,
  last_deducted     DATE,
  is_active         BOOLEAN       DEFAULT true,
  created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- 8. Enable RLS on emi_tracker
ALTER TABLE emi_tracker ENABLE ROW LEVEL SECURITY;

-- 9. Allow all operations on emi_tracker (personal app)
CREATE POLICY "Allow all on emi_tracker"
  ON emi_tracker FOR ALL USING (true) WITH CHECK (true);


-- ═══════════════════════════════════════════════════════════
-- UPGRADE: Credit Card Bill Cycle Clearance Tracking
-- Run this in your Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

-- 10. Credit Card cleared bill cycles table
CREATE TABLE IF NOT EXISTS cc_bills (
  cycle_key   TEXT        PRIMARY KEY,
  cycle_start DATE        NOT NULL,
  cycle_end   DATE        NOT NULL,
  is_cleared  BOOLEAN     NOT NULL DEFAULT false,
  cleared_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Enable RLS on cc_bills
ALTER TABLE cc_bills ENABLE ROW LEVEL SECURITY;

-- 12. Allow all operations on cc_bills (personal app)
CREATE POLICY "Allow all on cc_bills"
  ON cc_bills FOR ALL USING (true) WITH CHECK (true);

-- 13. Expense classification and historical monthly budgets.
-- Existing rows remain intact; their classification defaults to regular.
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS expense_class TEXT NOT NULL DEFAULT 'regular'
  CHECK (expense_class IN ('regular', 'exceptional'));

CREATE TABLE IF NOT EXISTS monthly_budgets (
  month_key TEXT PRIMARY KEY,
  monthly_budget NUMERIC(10,2) NOT NULL DEFAULT 100000,
  weekly_budget NUMERIC(10,2) NOT NULL DEFAULT 0,
  alert_percent INTEGER NOT NULL DEFAULT 90,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE monthly_budgets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all on monthly_budgets"
  ON monthly_budgets FOR ALL USING (true) WITH CHECK (true);

ALTER TABLE cc_bills
  ADD COLUMN IF NOT EXISTS statement_amount NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS due_date DATE,
  ADD COLUMN IF NOT EXISTS actual_amount NUMERIC(10,2);
ALTER TABLE cc_bills ADD COLUMN IF NOT EXISTS is_paid BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS cc_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  statement_day INTEGER NOT NULL DEFAULT 15 CHECK (statement_day BETWEEN 1 AND 28),
  payment_day INTEGER NOT NULL DEFAULT 4 CHECK (payment_day BETWEEN 1 AND 28),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO cc_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE cc_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow all on cc_settings" ON cc_settings FOR ALL USING (true) WITH CHECK (true);

-- New CC entries use the short CC value; preserve compatibility with old rows.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_payment_mode_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_payment_mode_check
  CHECK (payment_mode IN ('UPI', 'CC', 'Credit Card', 'Cash'));
