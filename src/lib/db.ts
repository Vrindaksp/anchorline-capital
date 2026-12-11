import { neon } from "@neondatabase/serverless";

type Row = Record<string, any>;
let client: ReturnType<typeof neon> | null = null;
let ready = false;

export function hasDb() {
  return !!process.env.DATABASE_URL;
}

function sqlClient() {
  if (!client) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    client = neon(process.env.DATABASE_URL);
  }
  return client;
}

export async function q<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const rows = await sqlClient().query(text, params);
  return rows as unknown as T[];
}

export const DEFAULT_RULES: Record<string, string> = {
  max_position_pct: "0.10",
  max_hold_days: "3",
  min_cash_reserve_pct: "0.15",
  custom_constraints: "None",
  take_profit_pct: "0.04",
  stop_loss_pct: "0.03",
  blocked_symbols: "",
  max_new_trades_per_run: "6",
  target_hold_days: "1",
  force_close: "",
  pilot_end_date: "2027-01-15",
};

export async function ensureTables() {
  if (ready) return;
  await q(`CREATE TABLE IF NOT EXISTS trades (
    id SERIAL PRIMARY KEY,
    alpaca_order_id TEXT,
    exit_order_id TEXT,
    symbol TEXT NOT NULL,
    side TEXT DEFAULT 'BUY',
    qty NUMERIC,
    notional NUMERIC,
    entry_price NUMERIC,
    exit_price NUMERIC,
    status TEXT DEFAULT 'OPEN',
    opened_at TIMESTAMPTZ DEFAULT NOW(),
    closed_at TIMESTAMPTZ,
    trading_days_held INT DEFAULT 0,
    news_headline TEXT,
    news_url TEXT,
    news_source TEXT,
    reasoning TEXT,
    conviction NUMERIC,
    exit_reason TEXT,
    pnl NUMERIC
  )`);
  await q(`CREATE TABLE IF NOT EXISTS source_trust (
    source_name TEXT PRIMARY KEY,
    trust_score NUMERIC DEFAULT 1.0,
    total_trades INT DEFAULT 0,
    winning_trades INT DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS pilot_rules (
    id SERIAL PRIMARY KEY,
    rule_key TEXT UNIQUE,
    rule_value TEXT,
    raw_instruction TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS email_logs (
    id SERIAL PRIMARY KEY,
    direction TEXT,
    subject TEXT,
    body TEXT,
    parsed_action TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS system_costs (
    id SERIAL PRIMARY KEY,
    run_date DATE DEFAULT CURRENT_DATE,
    input_tokens INT,
    output_tokens INT,
    estimated_cost_usd NUMERIC,
    summary TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`ALTER TABLE email_logs ADD COLUMN IF NOT EXISTS message_id TEXT`);
  for (const [k, v] of Object.entries(DEFAULT_RULES)) {
    await q(
      `INSERT INTO pilot_rules (rule_key, rule_value, raw_instruction) VALUES ($1,$2,'default') ON CONFLICT (rule_key) DO NOTHING`,
      [k, v]
    );
  }
  ready = true;
}

export async function getRules(): Promise<Record<string, string>> {
  const rows = await q<{ rule_key: string; rule_value: string }>(`SELECT rule_key, rule_value FROM pilot_rules`);
  const out = { ...DEFAULT_RULES };
  for (const r of rows) out[r.rule_key] = r.rule_value;
  return out;
}

export async function upsertRule(key: string, value: string, raw: string) {
  await q(
    `INSERT INTO pilot_rules (rule_key, rule_value, raw_instruction, updated_at) VALUES ($1,$2,$3,NOW())
     ON CONFLICT (rule_key) DO UPDATE SET rule_value=EXCLUDED.rule_value, raw_instruction=EXCLUDED.raw_instruction, updated_at=NOW()`,
    [key, value, raw]
  );
}

export async function logEmail(direction: "INBOUND" | "OUTBOUND", subject: string, body: string, parsed: string, messageId: string | null = null) {
  await q(`INSERT INTO email_logs (direction, subject, body, parsed_action, message_id) VALUES ($1,$2,$3,$4,$5)`, [
    direction,
    subject,
    body.slice(0, 20000),
    parsed,
    messageId,
  ]);
}
