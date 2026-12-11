import { ensureTables, getRules, upsertRule, logEmail, q, DEFAULT_RULES } from "./db";
import * as alpaca from "./alpaca";
import { TokenMeter, parseEmail, selectTrades, type Pick } from "./gemini";
import { getRecentFilings } from "./sec";
import { fetchInstructionEmails, sendReport, hasEmail } from "./email";

const MAX_POSITION_USD = 4500;
const num = (v: unknown, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

interface RuleChange { subject: string; summary: string; changes: { key: string; value: string }[] }
interface Closed { symbol: string; pnl: number; reason: string; source: string; trust: number; days: number; entry: number; exit: number }
interface Opened { symbol: string; notional: number; pick: Pick }
interface Skipped { symbol: string; reason: string }

export interface RunResult {
  ok: boolean;
  log: string[];
  ruleChanges: RuleChange[];
  closed: Closed[];
  opened: Opened[];
  skipped: Skipped[];
  marketView: string;
  equity: number;
  cash: number;
  cost: number;
  emailed: boolean;
  ended: boolean;
  tradingDay: boolean;
}

export async function runCycle(trigger: string, dry = false, asOf?: string): Promise<RunResult> {
  const log: string[] = [];
  const meter = new TokenMeter();
  const r: RunResult = { ok: true, log, ruleChanges: [], closed: [], opened: [], skipped: [], marketView: "", equity: 0, cash: 0, cost: 0, emailed: false, ended: false, tradingDay: true };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      log.push(`✓ ${name}`);
    } catch (e) {
      r.ok = false;
      log.push(`✗ ${name}: ${(e as Error).message}`);
    }
  };

  await ensureTables();
  if (!dry) {
    await q(`INSERT INTO pilot_rules (rule_key, rule_value, raw_instruction, updated_at) VALUES ('_run_lock', 'lock', 'internal', '2000-01-01') ON CONFLICT (rule_key) DO NOTHING`);
    const got = await q(`UPDATE pilot_rules SET updated_at = NOW() WHERE rule_key = '_run_lock' AND updated_at < NOW() - INTERVAL '90 seconds' RETURNING id`);
    if (!got.length) throw new Error("busy: another cycle ran in the last 90 seconds");
  }
  log.push(`Run triggered by ${trigger}${dry ? " (DRY RUN: no orders, no email)" : ""} at ${new Date().toISOString()}`);

  // 1. Email triage
  await step("Email triage", async () => {
    if (dry) { log.push("  skipped in dry run"); return; }
    if (!hasEmail()) throw new Error("AGENT_EMAIL / AGENT_EMAIL_APP_PASSWORD not set");
    const known = new Set((await q<any>(`SELECT message_id FROM email_logs WHERE message_id IS NOT NULL`)).map((x) => x.message_id as string));
    const emails = await fetchInstructionEmails(known);
    const openSyms = (await q<any>(`SELECT symbol FROM trades WHERE status='OPEN'`)).map((x) => x.symbol as string);
    for (const m of emails) {
      const rules = await getRules();
      const parsed = await parseEmail(m.subject, m.body, rules, openSyms, meter);
      const valid = (parsed.updated_rules || []).filter((u) => u.key in DEFAULT_RULES && u.value !== undefined);
      if (parsed.is_rule_change) {
        for (const u of valid) await upsertRule(u.key, String(u.value), `${m.subject}: ${m.body.slice(0, 1000)}`);
      }
      await logEmail("INBOUND", m.subject, m.body, JSON.stringify({ ...parsed, updated_rules: valid }), m.messageId);
      if (parsed.is_rule_change && valid.length) r.ruleChanges.push({ subject: m.subject, summary: parsed.summary, changes: valid });
      else r.ruleChanges.push({ subject: m.subject, summary: `No rule change: ${parsed.summary}`, changes: [] });
    }
    log.push(`  ${emails.length} new email(s) from evaluator`);
  });

  const rules = await getRules();
  const today0 = dry && asOf ? asOf : alpaca.etDate();
  let tradingDay = true;
  try {
    tradingDay = (await alpaca.getCalendar(today0, today0)).some((c) => c.date === today0);
  } catch (e) {
    log.push(`  calendar check failed (${(e as Error).message.slice(0, 80)}); assuming a trading day`);
  }
  const endDate = (rules.pilot_end_date || "").trim();
  const ended = !!endDate && today0 > endDate;
  r.ended = ended;
  r.tradingDay = tradingDay;
  if (!tradingDay) log.push(`  US market closed on ${today0}: no trades this run`);
  if (ended) log.push(`  pilot ended (${endDate}): closing out positions, no new trades`);
  const maxHold = Math.max(1, Math.round(num(rules.max_hold_days, 3)));
  const targetHold = Math.min(maxHold, Math.max(1, Math.round(num(rules.target_hold_days, 1))));
  const forceRaw = (rules.force_close || "").trim().toUpperCase();
  const forceAll = forceRaw === "ALL" || ended;
  const forceSet = new Set(forceRaw.split(/[,\s]+/).filter(Boolean));
  const takeProfit = num(rules.take_profit_pct, 0.04);
  const stopLoss = num(rules.stop_loss_pct, 0.03);

  // 2. Sync fills, count trading days, exits, source-trust learning
  await step("Position sync & exits", async () => {
    if (dry) { log.push("  skipped in dry run"); return; }
    if (!tradingDay) { log.push("  skipped: market closed"); return; }
    const open = await q<any>(`SELECT * FROM trades WHERE status='OPEN' ORDER BY opened_at`);
    // backfill entry fills
    for (const t of open) {
      if (t.entry_price == null && t.alpaca_order_id) {
        const o = await alpaca.getOrder(t.alpaca_order_id).catch(() => null);
        if (o?.filled_avg_price) {
          await q(`UPDATE trades SET entry_price=$1, qty=$2 WHERE id=$3`, [o.filled_avg_price, o.filled_qty, t.id]);
          t.entry_price = o.filled_avg_price;
          t.qty = o.filled_qty;
        } else if (o && ["canceled", "expired", "rejected"].includes(o.status)) {
          await q(`UPDATE trades SET status='CANCELLED', closed_at=NOW(), exit_reason=$1 WHERE id=$2`, [`Entry order ${o.status}`, t.id]);
          t.status = "CANCELLED";
        }
      }
    }
    const positions = await alpaca.getPositions();
    const posMap = new Map(positions.map((p) => [p.symbol, p]));
    const today = alpaca.etDate();
    const earliest = open.length ? alpaca.etDate(new Date(open[0].opened_at)) : today;
    const cal = await alpaca.getCalendar(earliest, today);
    const tradingDays = cal.map((c) => c.date);

    for (const t of open) {
      if (t.status !== "OPEN") continue;
      const openedDay = alpaca.etDate(new Date(t.opened_at));
      const days = tradingDays.filter((d) => d > openedDay && d <= today).length;
      await q(`UPDATE trades SET trading_days_held=$1 WHERE id=$2`, [days, t.id]);
      const pos = posMap.get(t.symbol);
      if (!pos) continue; // not filled yet
      const plpc = num(pos.unrealized_plpc);
      let reason = "";
      if (forceAll || forceSet.has(t.symbol)) reason = "Closed on emailed instruction";
      else if (days >= maxHold) reason = `Max hold reached (${days}/${maxHold} trading days)`;
      else if (days >= targetHold) reason = `Planned exit after ${days} trading day(s)`;
      else if (plpc >= takeProfit) reason = `Take-profit hit (+${(plpc * 100).toFixed(2)}%)`;
      else if (plpc <= -stopLoss) reason = `Stop-loss hit (${(plpc * 100).toFixed(2)}%)`;
      if (!reason) continue;

      const order = await alpaca.closePosition(t.symbol);
      const exit = num(pos.current_price);
      const entry = num(t.entry_price, num(pos.avg_entry_price));
      const qty = num(t.qty, num(pos.qty));
      const pnl = (exit - entry) * qty;
      await q(
        `UPDATE trades SET status='CLOSED', exit_price=$1, pnl=$2, closed_at=NOW(), exit_order_id=$3, exit_reason=$4, trading_days_held=$5 WHERE id=$6`,
        [exit, pnl.toFixed(2), order.id, reason, days, t.id]
      );
      const src = t.news_source || "unknown";
      const win = pnl > 0;
      const rows = await q<any>(
        `INSERT INTO source_trust (source_name, trust_score, total_trades, winning_trades, updated_at)
         VALUES ($1, $2, 1, $3, NOW())
         ON CONFLICT (source_name) DO UPDATE SET
           trust_score = ${win ? "LEAST(2.0, source_trust.trust_score + 0.10)" : "GREATEST(0.2, source_trust.trust_score - 0.15)"},
           total_trades = source_trust.total_trades + 1,
           winning_trades = source_trust.winning_trades + $3,
           updated_at = NOW()
         RETURNING trust_score`,
        [src, win ? 1.1 : 0.85, win ? 1 : 0]
      );
      r.closed.push({ symbol: t.symbol, pnl, reason, source: src, trust: num(rows[0]?.trust_score, 1), days, entry, exit });
    }

    if (forceRaw) await upsertRule("force_close", "", "executed and cleared");

    // refine exit prices with actual fills from earlier closes
    const pending = await q<any>(`SELECT id, exit_order_id, entry_price, qty FROM trades WHERE status='CLOSED' AND exit_order_id IS NOT NULL AND closed_at > NOW() - INTERVAL '10 days'`);
    for (const t of pending) {
      const o = await alpaca.getOrder(t.exit_order_id).catch(() => null);
      if (o?.filled_avg_price) {
        const pnl = (num(o.filled_avg_price) - num(t.entry_price)) * num(o.filled_qty, num(t.qty));
        await q(`UPDATE trades SET exit_price=$1, pnl=$2 WHERE id=$3`, [o.filled_avg_price, pnl.toFixed(2), t.id]);
      }
    }
  });

  // 3 + 4. News, AI selection, guardrails, execution
  await step("News selection & execution", async () => {
    if (ended) { r.marketView = `The pilot ended on ${endDate}. The system has stopped opening trades and is closing any remaining positions.`; return; }
    if (!tradingDay) { r.marketView = `The US market is closed on ${today0} (weekend or holiday), so no trades were considered.`; return; }
    const account = await alpaca.getAccount();
    const equity = num(account.equity);
    let cash = num(account.cash);
    // reserve cash for buy orders not yet filled
    const openOrders = await alpaca.getOpenOrders();
    for (const o of openOrders) if (o.side === "buy") cash -= num(o.notional);

    const held = new Set<string>([
      ...(await alpaca.getPositions()).map((p) => p.symbol),
      ...openOrders.map((o) => o.symbol),
      ...(await q<any>(`SELECT symbol FROM trades WHERE status='OPEN'`)).map((t) => t.symbol),
    ]);
    const blocked = new Set(
      (rules.blocked_symbols || "").split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)
    );
    const maxPicks = Math.max(0, Math.min(6, Math.round(num(rules.max_new_trades_per_run, 6))));
    const maxPct = num(rules.max_position_pct, 0.1);
    const reservePct = num(rules.min_cash_reserve_pct, 0.15);
    const positionCap = Math.min(equity * maxPct, MAX_POSITION_USD);
    const reserve = equity * reservePct;

    if (maxPicks === 0) {
      r.marketView = "New trades are paused by the active pilot rules (max_new_trades_per_run = 0).";
      return;
    }
    if (cash - reserve < 100) {
      r.marketView = `No new trades: available cash ${usd(cash)} is at or below the required reserve ${usd(reserve)}.`;
      return;
    }

    const filings = await getRecentFilings().catch((e) => { log.push(`  SEC fetch failed: ${(e as Error).message}`); return []; });
    log.push(`  ${filings.length} recent SEC 8-K filing(s) added to the news pool`);
    const news = [...(await alpaca.getNews(30)).map((n) => ({ ...n, source: alpaca.hostOf(n.url, n.source) })), ...filings].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const trustRows = await q<any>(`SELECT source_name, trust_score FROM source_trust`);
    const trust = Object.fromEntries(trustRows.map((t) => [t.source_name, num(t.trust_score, 1)]));
    if (!news.length) {
      r.marketView = "No news articles were returned for the watchlist, so no trades were placed.";
      return;
    }
    const sel = await selectTrades(news, trust, rules, [...held], maxPicks, meter);
    r.marketView = sel.market_view || "";
    const urls = new Map(news.map((n) => [n.url, n]));
    const picks = (sel.picks || []).sort((a, b) => num(b.conviction) - num(a.conviction)).slice(0, maxPicks);

    for (const p of picks) {
      const sym = (p.symbol || "").toUpperCase().trim();
      const article = urls.get(p.news_url);
      if (!alpaca.UNIVERSE.includes(sym)) { r.skipped.push({ symbol: sym, reason: "Not in the approved universe" }); continue; }
      if (held.has(sym)) { r.skipped.push({ symbol: sym, reason: "Already held or pending" }); continue; }
      if (blocked.has(sym) || alpaca.sectorBlocked(sym, [...blocked])) { r.skipped.push({ symbol: sym, reason: "Blocked by pilot rule" }); continue; }
      if (!article) { r.skipped.push({ symbol: sym, reason: "News link did not match a fetched article" }); continue; }
      if (!article.symbols.includes(sym)) { r.skipped.push({ symbol: sym, reason: "Article is not tagged with this ticker" }); continue; }
      if ((trust[article.source] ?? 1) < 0.4 && num(p.conviction) < 9) { r.skipped.push({ symbol: sym, reason: `Source ${article.source} trust too low` }); continue; }
      const size = Math.floor(Math.min(positionCap, cash - reserve) * 100) / 100;
      if (size < 100) { r.skipped.push({ symbol: sym, reason: "Cash reserve floor reached" }); break; }

      try {
        if (dry) {
          cash -= size; held.add(sym);
          r.opened.push({ symbol: sym, notional: size, pick: { ...p, headline: article.headline, news_source: article.source } });
          continue;
        }
        const order = await alpaca.submitNotionalBuy(sym, size);
        await q(
          `INSERT INTO trades (alpaca_order_id, symbol, side, notional, status, opened_at, trading_days_held, news_headline, news_url, news_source, reasoning, conviction)
           VALUES ($1,$2,'BUY',$3,'OPEN',NOW(),0,$4,$5,$6,$7,$8)`,
          [order.id, sym, size, article.headline, article.url, article.source, p.thesis, num(p.conviction)]
        );
        cash -= size;
        held.add(sym);
        r.opened.push({ symbol: sym, notional: size, pick: { ...p, headline: article.headline, news_source: article.source } });
      } catch (e) {
        r.skipped.push({ symbol: sym, reason: `Order rejected: ${(e as Error).message.slice(0, 160)}` });
      }
    }
  });

  await step("Account snapshot", async () => {
    const a = await alpaca.getAccount();
    r.equity = num(a.equity);
    r.cash = num(a.cash);
  });

  // 5. Costs + report
  r.cost = meter.cost;
  await step("Cost log", async () => {
    if (dry) return;
    await q(`INSERT INTO system_costs (run_date, input_tokens, output_tokens, estimated_cost_usd, summary) VALUES ($1,$2,$3,$4,$5)`, [
      alpaca.etDate(),
      meter.input,
      meter.output,
      meter.cost.toFixed(6),
      `${trigger}: ${r.opened.length} opened, ${r.closed.length} closed, ${r.ruleChanges.length} emails`,
    ]);
  });

  await step("Email report", async () => {
    if (dry) { log.push("  skipped in dry run"); return; }
    if (!hasEmail()) throw new Error("Email credentials not set");
    if (!tradingDay && !r.ruleChanges.length && trigger !== "manual") { log.push("  report skipped (market closed, nothing to report)"); return; }
    if (ended && trigger !== "manual") {
      const fin = await q<any>(`SELECT 1 FROM email_logs WHERE direction='OUTBOUND' AND subject LIKE '%FINAL%' LIMIT 1`);
      if (fin.length && !r.closed.length) { log.push("  final report already sent"); return; }
    }
    const sentToday = await q<any>(
      `SELECT 1 FROM email_logs WHERE direction='OUTBOUND' AND (created_at AT TIME ZONE 'America/New_York')::date = $1::date LIMIT 1`,
      [alpaca.etDate()]
    );
    const eventful = r.opened.length || r.closed.length || r.ruleChanges.length;
    if (sentToday.length && !eventful && trigger !== "manual") {
      log.push("  report skipped (already sent today, nothing new)");
      return;
    }
    const { subject, html, text } = await buildReport(r, await getRules());
    await sendReport(subject, html, text);
    await logEmail("OUTBOUND", subject, text, `report: ${r.opened.length} opened, ${r.closed.length} closed`);
    r.emailed = true;
  });

  return r;
}

async function buildReport(r: RunResult, rules: Record<string, string>) {
  const date = alpaca.etDate();
  const subject = `${r.ended ? "FINAL — pilot ended — " : ""}Anchorline Pilot Daily Report — ${date} — ${r.opened.length} bought, ${r.closed.length} sold`;
  const openTrades = await q<any>(`SELECT symbol, notional, entry_price, trading_days_held FROM trades WHERE status='OPEN' ORDER BY opened_at`);
  const totals = await q<any>(`SELECT COUNT(*)::int AS n, COALESCE(SUM(pnl),0) AS pnl, COUNT(*) FILTER (WHERE pnl>0)::int AS wins FROM trades WHERE status='CLOSED'`);
  const t = totals[0] || { n: 0, pnl: 0, wins: 0 };
  const ret = ((r.equity - 100000) / 100000) * 100;

  const rulesHtml = Object.entries(rules).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v || "—")}</li>`).join("");
  const emailsHtml = r.ruleChanges.length
    ? r.ruleChanges.map((c) => `<li><b>${esc(c.subject)}</b> — ${esc(c.summary)}${c.changes.length ? ` (applied: ${c.changes.map((x) => `${esc(x.key)}=${esc(x.value)}`).join(", ")})` : ""}</li>`).join("")
    : "<li>No new instructions received since the last report.</li>";
  const closedHtml = r.closed.length
    ? r.closed.map((c) => `<li><b>${c.symbol}</b>: sold after ${c.days} trading day(s) at ${usd(c.exit)} (bought ${usd(c.entry)}). P&amp;L <b style="color:${c.pnl > 0 ? "#16a34a" : "#dc2626"}">${usd(c.pnl)}</b>. ${esc(c.reason)}. Source <i>${esc(c.source)}</i> trust → ${c.trust.toFixed(2)}.</li>`).join("")
    : "<li>No positions were closed in this run.</li>";
  const openedHtml = r.opened.length
    ? r.opened.map((o) => `<li><b>${o.symbol}</b> — bought ${usd(o.notional)} (conviction ${o.pick.conviction}/10)<br/>News: <a href="${esc(o.pick.news_url)}">${esc(o.pick.headline)}</a> (${esc(o.pick.news_source)})<br/>Thesis: ${esc(o.pick.thesis)}</li>`).join("")
    : `<li>No new positions opened. Why: ${esc(r.marketView || "no article met the bar for a high-conviction, news-driven trade.")}</li>`;
  const skippedHtml = r.skipped.length ? `<p><b>Ideas rejected by guardrails:</b> ${r.skipped.map((s) => `${esc(s.symbol)} (${esc(s.reason)})`).join("; ")}</p>` : "";
  const errs = r.log.filter((l) => l.startsWith("✗"));
  const errHtml = errs.length ? `<h3 style="color:#dc2626">System issues</h3><ul>${errs.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "";
  const holdingsHtml = openTrades.length
    ? openTrades.map((o: any) => `<li>${o.symbol}: ${usd(num(o.notional))}${o.entry_price ? ` @ ${usd(num(o.entry_price))}` : " (fill pending)"}, day ${o.trading_days_held}/${rules.max_hold_days}</li>`).join("")
    : "<li>None</li>";

  const html = `<div style="font-family:Arial,sans-serif;max-width:680px;color:#111">
<h2 style="color:#6C5DD3">Anchorline Capital — Autonomous Pilot Report (${date})</h2>
<p><b>Equity:</b> ${usd(r.equity)} (${ret >= 0 ? "+" : ""}${ret.toFixed(2)}% vs $100,000) &nbsp;|&nbsp; <b>Cash:</b> ${usd(r.cash)} &nbsp;|&nbsp; <b>Closed trades:</b> ${t.n} (${t.wins} wins, realized ${usd(num(t.pnl))})</p>
<h3>Instructions received</h3><ul>${emailsHtml}</ul>
<h3>Active rules</h3><ul>${rulesHtml}</ul>
<h3>Sold / closed</h3><ul>${closedHtml}</ul>
<h3>Bought / opened</h3><ul>${openedHtml}</ul>${skippedHtml}
${errHtml}<h3>Open positions</h3><ul>${holdingsHtml}</ul>
<p style="color:#666;font-size:12px">AI cost this run: $${r.cost.toFixed(4)}. Paper trading only — no real money. Sent automatically by the Anchorline pilot agent.</p></div>`;
  const text = html.replace(/<br\/?>/g, "\n").replace(/<\/(li|p|h2|h3)>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
  return { subject, html, text };
}
