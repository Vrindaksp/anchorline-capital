import { NextResponse } from "next/server";
import { ensureTables, hasDb, q, DEFAULT_RULES } from "@/lib/db";
import * as alpaca from "@/lib/alpaca";

export const dynamic = "force-dynamic";

export async function GET() {
  const warnings: string[] = [];
  const out: any = {
    account: null,
    positions: [],
    history: [],
    trades: [],
    trust: [],
    rules: Object.entries(DEFAULT_RULES).map(([rule_key, rule_value]) => ({ rule_key, rule_value, raw_instruction: "default" })),
    emails: [],
    costs: [],
    runs: [],
    warnings,
  };

  await Promise.all([
    (async () => {
      if (!alpaca.hasAlpaca()) return warnings.push("Alpaca keys not configured");
      try {
        const [account, positions, hist] = await Promise.all([alpaca.getAccount(), alpaca.getPositions(), alpaca.getPortfolioHistory().catch(() => null)]);
        out.account = { equity: +account.equity, cash: +account.cash, last_equity: +account.last_equity, buying_power: +account.buying_power };
        out.positions = positions.map((p) => ({
          symbol: p.symbol, qty: +p.qty, market_value: +p.market_value, avg_entry_price: +p.avg_entry_price,
          current_price: +p.current_price, unrealized_pl: +p.unrealized_pl, unrealized_plpc: +p.unrealized_plpc,
        }));
        if (hist?.timestamp) {
          out.history = hist.timestamp
            .map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), equity: hist.equity[i] }))
            .filter((h) => h.equity && h.equity > 0);
        }
      } catch (e) {
        warnings.push((e as Error).message);
      }
    })(),
    (async () => {
      if (!hasDb()) return warnings.push("DATABASE_URL not configured");
      try {
        await ensureTables();
        const [trades, trust, rules, emails, costs, runs] = await Promise.all([
          q(`SELECT t.*, COALESCE(s.trust_score, 1.0) AS trust_score FROM trades t LEFT JOIN source_trust s ON s.source_name = t.news_source ORDER BY t.opened_at DESC LIMIT 500`),
          q(`SELECT * FROM source_trust ORDER BY trust_score DESC`),
          q(`SELECT rule_key, rule_value, raw_instruction, updated_at FROM pilot_rules WHERE LEFT(rule_key, 1) <> '_' ORDER BY rule_key`),
          q(`SELECT id, direction, subject, LEFT(body, 6000) AS body, parsed_action, created_at FROM email_logs ORDER BY created_at DESC LIMIT 50`),
          q(`SELECT run_date::text AS run_date, SUM(input_tokens)::int AS input_tokens, SUM(output_tokens)::int AS output_tokens, SUM(estimated_cost_usd)::float AS cost, COUNT(*)::int AS runs FROM system_costs GROUP BY run_date ORDER BY run_date`),
          q(`SELECT id, created_at, summary, input_tokens, output_tokens, estimated_cost_usd::float AS cost FROM system_costs ORDER BY id DESC LIMIT 30`),
        ]);
        // sync fills for open trades so entries and P&L are live between agent runs
        const livePos = alpaca.hasAlpaca() ? await alpaca.getPositions().catch(() => []) : [];
        const posMap = new Map<string, any>(livePos.map((p) => [p.symbol, { current_price: +p.current_price, unrealized_pl: +p.unrealized_pl, unrealized_plpc: +p.unrealized_plpc }]));
        await Promise.all(
          (trades as any[]).filter((t) => t.status === "OPEN").map(async (t) => {
            if (t.entry_price == null && t.alpaca_order_id && alpaca.hasAlpaca()) {
              const o = await alpaca.getOrder(t.alpaca_order_id).catch(() => null);
              if (o?.filled_avg_price) {
                await q(`UPDATE trades SET entry_price=$1, qty=$2 WHERE id=$3`, [o.filled_avg_price, o.filled_qty, t.id]);
                t.entry_price = o.filled_avg_price;
                t.qty = o.filled_qty;
              } else if (o) t.order_status = o.status;
            }
            const pos = posMap.get(t.symbol);
            if (pos) {
              t.current_price = pos.current_price;
              t.unrealized_pl = pos.unrealized_pl;
              t.unrealized_plpc = pos.unrealized_plpc;
            }
          })
        );
        Object.assign(out, { trades, trust, rules, emails, costs, runs });
      } catch (e) {
        warnings.push((e as Error).message);
      }
    })(),
  ]);

  return NextResponse.json(out);
}
