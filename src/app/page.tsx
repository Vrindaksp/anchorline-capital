"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Bars, Card, Donut, EquityChart, Kpi, Progress, Skeleton, usd, pct, Empty } from "@/components/ui";

type Role = "owner" | "head" | "family";
const ROLES: { id: Role; name: string; sub: string }[] = [
  { id: "owner", name: "Mr. Anand", sub: "Owner View" },
  { id: "head", name: "Karthik", sub: "Investment Head" },
  { id: "family", name: "Client Family", sub: "Family Portal" },
];
const ICONS: Record<Role, string> = {
  owner: "M3 12l9-9 9 9M5 10v10h14V10",
  head: "M4 19V5m0 14h16M8 15l3-4 3 3 5-7",
  family: "M17 20v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2m18 0v-2a4 4 0 00-3-3.9M16 4a4 4 0 010 7.8M10 11a4 4 0 100-8 4 4 0 000 8z",
};
function Icon({ d, className = "h-4 w-4" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={d} />
    </svg>
  );
}
const START_EQUITY = 100000;
const n = (v: any) => (v == null ? 0 : Number(v));

export default function Page() {
  const [role, setRole] = useState<Role>("owner");
  const [dark, setDark] = useState(true);
  const [data, setData] = useState<any>(null);
  const [family, setFamily] = useState(1);
  const [running, setRunning] = useState(false);
  const [runMsg, setRunMsg] = useState<string>("");
  const [updated, setUpdated] = useState<Date | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/data", { cache: "no-store" });
      setData(await res.json());
      setUpdated(new Date());
    } catch {
      setData({ warnings: ["Could not reach /api/data"], trades: [], positions: [], history: [], rules: [], emails: [], costs: [], trust: [] });
    }
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("anchorline-theme");
    if (saved) setDark(saved === "dark");
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("anchorline-theme", dark ? "dark" : "light");
  }, [dark]);

  async function runNow() {
    setRunning(true);
    setRunMsg("");
    try {
      const res = await fetch("/api/cron/run", { method: "POST" });
      const j = await res.json();
      setRunMsg(
        res.ok
          ? `${j.ok ? "Cycle complete" : "Cycle finished with errors"}: ${j.opened?.length ?? 0} opened, ${j.closed?.length ?? 0} closed${j.emailed ? ", report emailed" : ""}.${j.ok ? "" : " " + (j.log || []).filter((l: string) => l.startsWith("✗")).join(" | ")}`
          : `Error: ${j.error || res.status}`
      );
    } catch (e) {
      setRunMsg(`Error: ${(e as Error).message}`);
    }
    setRunning(false);
    load();
  }

  const m = useMemo(() => {
    const d = data || {};
    const trades: any[] = d.trades || [];
    const closed = trades.filter((t) => t.status === "CLOSED");
    const open = trades.filter((t) => t.status === "OPEN");
    const wins = closed.filter((t) => n(t.pnl) > 0).length;
    const equity = d.account?.equity ?? START_EQUITY;
    const cash = d.account?.cash ?? START_EQUITY;
    const realized = closed.reduce((s, t) => s + n(t.pnl), 0);
    const history: { date: string; equity: number }[] = d.history || [];
    const eqSeries = history.map((h) => h.equity);
    const closedAsc = [...closed].sort((a, b) => +new Date(a.closed_at) - +new Date(b.closed_at));
    let run = 0;
    const cumPnl = closedAsc.map((t) => (run += n(t.pnl)));
    return {
      trades, closed, open, wins, equity, cash, realized,
      ret: ((equity - START_EQUITY) / START_EQUITY) * 100,
      winRate: closed.length ? (wins / closed.length) * 100 : 0,
      history, eqSeries,
      cashSeries: eqSeries.map(() => cash),
      cumPnl,
      winSeries: closedAsc.map((_, i) => (closedAsc.slice(0, i + 1).filter((t) => n(t.pnl) > 0).length / (i + 1)) * 100),
      positions: (d.positions || []) as any[],
    };
  }, [data]);

  const nav = (
    <nav className="mt-6 space-y-1">
      {ROLES.map((r) => (
        <button key={r.id} onClick={() => setRole(r.id)}
          className={`flex w-full flex-col rounded-xl px-4 py-2.5 text-left text-sm transition ${role === r.id ? "bg-brand text-white shadow-lg shadow-brand/30" : "text-slate-500 hover:bg-slate-500/10 dark:text-slate-300"}`}>
          <span className="flex items-center gap-2 font-semibold"><Icon d={ICONS[r.id]} />{r.name}</span>
          <span className={`pl-6 text-xs ${role === r.id ? "text-white/80" : "text-slate-400"}`}>{r.sub}</span>
        </button>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-lbg text-slate-800 dark:bg-dbg dark:text-slate-100">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col bg-white p-5 dark:bg-[#1A1F36] md:flex">
        <div className="text-lg font-extrabold tracking-tight text-brand">ANCHORLINE<span className="block text-[10px] font-semibold tracking-[0.3em] text-slate-400">CAPITAL</span></div>
        {nav}
        <div className="mt-auto mb-3 rounded-xl bg-brand/10 p-3 text-xs text-brand">
          <div className="font-semibold">Pilot window</div>
          <div className="mt-0.5 text-slate-500 dark:text-slate-300">14–18 Dec 2026 · runs automatically each US trading day</div>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-slate-500/10 px-3 py-2 text-sm">
          <span className="text-slate-500 dark:text-slate-300">{dark ? "Dark mode" : "Light mode"}</span>
          <button aria-label="Toggle theme" onClick={() => setDark(!dark)} className={`relative h-6 w-11 rounded-full transition ${dark ? "bg-brand" : "bg-slate-300"}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${dark ? "left-5" : "left-0.5"}`} />
          </button>
        </div>
      </aside>

      <div className="md:ml-60">
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-lbg/90 px-6 py-4 backdrop-blur dark:bg-dbg/90">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">{role === "owner" ? "Portfolio Overview" : role === "head" ? "Investment Head Console" : "Client Family Portal"}</h1>
            <p className="text-xs text-slate-500">AI news-driven paper-trading pilot · Alpaca paper account · not investment advice</p>
          </div>
          <div className="flex items-center gap-3">
            <input value={query} onChange={(e) => { setQuery(e.target.value); if (e.target.value) setRole("head"); }} placeholder="Search symbol…" className="hidden w-40 rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-sm outline-none focus:border-brand dark:border-white/5 dark:bg-dcard lg:block" />
            <button onClick={load} title="Refresh data" className="hidden items-center gap-1 rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-xs text-slate-500 dark:border-white/5 dark:bg-dcard dark:text-slate-300 sm:flex">↻ {updated ? updated.toLocaleTimeString() : "…"}</button>
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} className="rounded-xl bg-white px-3 py-2 text-sm shadow-sm outline-none dark:bg-dcard md:hidden">
              {ROLES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} className="hidden rounded-xl bg-white px-3 py-2 text-sm shadow-sm outline-none dark:bg-dcard md:block">
              {ROLES.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.sub}</option>)}
            </select>
            <button onClick={() => setDark(!dark)} className="rounded-xl bg-white px-3 py-2 text-sm shadow-sm dark:bg-dcard md:hidden">{dark ? "☀" : "☾"}</button>
            <button onClick={runNow} disabled={running} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-brand/30 transition hover:opacity-90 disabled:opacity-60">
              {running ? "Running…" : "▶ Run Cycle Now"}
            </button>
          </div>
        </header>

        <main className="space-y-5 px-6 pb-10">
          {runMsg && <div className="rounded-xl bg-brand/10 px-4 py-3 text-sm text-brand">{runMsg}</div>}
          {data?.warnings?.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-600 dark:text-amber-400">{data.warnings.join(" · ")}</div>
          )}
          {!data ? <Skeleton /> : role === "owner" ? <Owner m={m} /> : role === "head" ? <Head m={m} d={data} query={query} /> : <Family m={m} family={family} setFamily={setFamily} />}
        </main>
      </div>
    </div>
  );
}

function Owner({ m }: { m: any }) {
  const alloc = [...m.positions.map((p: any) => ({ name: p.symbol, value: p.market_value })), { name: "Cash", value: m.cash }];
  const feed = [...m.trades].slice(0, 8);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Portfolio Equity" value={usd(m.equity)} sub={`${usd(m.equity - START_EQUITY)} since start`} trend={m.equity - START_EQUITY} data={m.eqSeries} color="#6C5DD3" />
        <Kpi label="Total Return" value={pct(m.ret)} sub={`${m.closed.length} closed trades`} trend={m.ret} data={m.eqSeries.map((v: number) => ((v - START_EQUITY) / START_EQUITY) * 100)} color={m.ret >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Cash Available" value={usd(m.cash)} sub={`${((m.cash / m.equity) * 100).toFixed(1)}% of equity`} data={m.cashSeries} color="#3FD5E6" />
        <Kpi label="Win Rate" value={m.closed.length ? `${m.winRate.toFixed(0)}%` : "—"} sub={`${m.wins}/${m.closed.length} winners`} trend={m.closed.length ? m.winRate - 50 : undefined} data={m.winSeries} color="#FF754C" />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Equity Curve" className="xl:col-span-2"><EquityChart data={m.history} /></Card>
        <Card title="Allocation"><Donut data={alloc} center="Equity" /></Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Open Positions" className="xl:col-span-2">
          {m.open.length === 0 ? <Empty text="No open positions right now." /> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-400"><tr><th className="pb-2">Symbol</th><th>Entry</th><th>Now</th><th className="text-right">Unrealized</th></tr></thead>
              <tbody className="divide-y divide-slate-500/10">
                {m.open.map((t: any) => (
                  <tr key={t.id}>
                    <td className="py-2 font-bold">{t.symbol}</td>
                    <td>{t.entry_price ? usd(n(t.entry_price)) : <span className="text-xs text-slate-400">awaiting fill</span>}</td>
                    <td>{t.current_price ? usd(n(t.current_price)) : "—"}</td>
                    <td className={`text-right font-semibold ${n(t.unrealized_pl) >= 0 ? "text-emerald-500" : "text-rose-500"}`}>{t.unrealized_pl != null ? usd(n(t.unrealized_pl)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Pilot Progress">
          <div className="space-y-4">
            <Progress value={m.closed.length} max={20} label="Completed trades (goal 20)" />
            <div className="grid grid-cols-2 gap-3 text-center text-xs text-slate-500">
              <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-lg font-bold text-slate-900 dark:text-white">{m.open.length}</div>open now</div>
              <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-lg font-bold text-slate-900 dark:text-white">{usd(m.realized)}</div>realized P&amp;L</div>
            </div>
          </div>
        </Card>
      </div>
      <Card title="Recent Activity">
        {feed.length === 0 ? <Empty text="No trades yet. The agent runs automatically each US trading day." /> : (
          <ul className="divide-y divide-slate-500/10 text-sm">
            {feed.map((t: any) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span><b>{t.symbol}</b> <Badge tone={t.status === "OPEN" ? "purple" : n(t.pnl) > 0 ? "green" : "red"}>{t.status}</Badge> <span className="ml-1 text-slate-500">{t.news_headline}</span></span>
                <span className="text-xs text-slate-400">{t.status === "CLOSED" ? `${usd(n(t.pnl))} · ` : ""}{new Date(t.status === "CLOSED" ? t.closed_at : t.opened_at).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Head({ m, d, query }: { m: any; d: any; query: string }) {
  const [filter, setFilter] = useState<"ALL" | "OPEN" | "CLOSED">("ALL");
  const shown = m.trades.filter((t: any) => (filter === "ALL" || t.status === filter) && (!query || String(t.symbol).toLowerCase().includes(query.toLowerCase())));
  const costs: any[] = d.costs || [];
  const total = costs.reduce((s, c) => s + n(c.cost), 0);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Closed Trades (goal ≥ 20)" value={String(m.closed.length)} sub={`${m.open.length} open`} data={m.cumPnl} color="#6C5DD3" />
        <Kpi label="Realized P&L" value={usd(m.realized)} trend={m.closed.length ? m.realized : undefined} sub={!m.closed.length ? "no closed trades yet" : m.realized > 0 ? "net gain" : m.realized < 0 ? "net loss" : "break-even"} data={m.cumPnl} color={m.realized >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Win Rate" value={m.closed.length ? `${m.winRate.toFixed(0)}%` : "—"} data={m.winSeries} color="#FF754C" />
        <Kpi label="AI Cost to Date" value={`$${total.toFixed(4)}`} sub={`${costs.length} day(s)`} data={costs.map((c) => n(c.cost))} color="#3FD5E6" />
      </div>

      <Card title="Trade Audit Table" right={
        <div className="flex gap-1 rounded-xl bg-slate-500/10 p-1 text-xs">
          {(["ALL", "OPEN", "CLOSED"] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded-lg px-3 py-1 font-semibold ${filter === f ? "bg-brand text-white" : "text-slate-500"}`}>{f}</button>)}
        </div>
      }>
        <div className="mb-4"><Progress value={m.closed.length} max={20} label="Completed trades toward the committee goal" /></div>
        {shown.length === 0 ? <Empty text="No trades recorded yet." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="text-slate-400">
                <tr>{["Symbol", "Status", "Entry", "Now / Exit", "P&L", "Days", "Written Thesis", "News", "Source Trust"].map((h) => <th key={h} className="pb-2 pr-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-500/10">
                {shown.map((t: any) => (
                  <tr key={t.id} className="align-top">
                    <td className="py-2.5 pr-3 font-bold">{t.symbol}</td>
                    <td className="pr-3"><Badge tone={t.status === "OPEN" ? "purple" : t.status === "CLOSED" ? "gray" : "red"}>{t.status}</Badge></td>
                    <td className="pr-3">{t.entry_price ? usd(n(t.entry_price)) : t.notional ? <span className="text-slate-400">awaiting fill<br />{usd(n(t.notional), 0)} order</span> : "—"}</td>
                    <td className="pr-3">{t.exit_price ? usd(n(t.exit_price)) : t.current_price ? usd(n(t.current_price)) : "—"}</td>
                    <td className={`pr-3 font-semibold ${n(t.pnl) > 0 ? "text-emerald-500" : n(t.pnl) < 0 ? "text-rose-500" : ""}`}>{t.pnl != null ? usd(n(t.pnl)) : t.unrealized_pl != null ? <span className={n(t.unrealized_pl) >= 0 ? "text-emerald-500" : "text-rose-500"}>{usd(n(t.unrealized_pl))}<br /><span className="font-normal text-slate-400">unrealized</span></span> : "—"}</td>
                    <td className="pr-3">{t.trading_days_held}</td>
                    <td className="max-w-sm pr-3 text-slate-600 dark:text-slate-300">{t.reasoning}{t.exit_reason && <div className="mt-1 text-slate-400">Exit: {t.exit_reason}</div>}</td>
                    <td className="pr-3">{t.news_url ? <a href={t.news_url} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">News URL ↗</a> : "—"}<div className="text-slate-400">{t.news_source}</div></td>
                    <td className="pr-3 font-semibold">{n(t.trust_score).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Active Pilot Rules">
          <ul className="space-y-2 text-sm">
            {(d.rules || []).map((r: any) => (
              <li key={r.rule_key} className="flex items-start justify-between gap-3">
                <span className="font-mono text-xs text-slate-500">{r.rule_key}</span>
                <span className="text-right font-semibold">{r.rule_value || "—"}</span>
              </li>
            ))}
          </ul>
          <h4 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Source Trust</h4>
          {(d.trust || []).length === 0 ? <p className="text-xs text-slate-400">Scores appear after trades close (default 1.00).</p> : (
            <ul className="space-y-1 text-xs">{d.trust.map((s: any) => <li key={s.source_name} className="flex justify-between"><span>{s.source_name}</span><span>{n(s.trust_score).toFixed(2)} · {s.winning_trades}/{s.total_trades} wins</span></li>)}</ul>
          )}
        </Card>
        <Card title="Email Instruction Log">
          {(d.emails || []).length === 0 ? <Empty text="No emails yet." /> : (
            <ul className="max-h-96 space-y-3 overflow-y-auto text-xs">
              {d.emails.map((e: any) => (
                <li key={e.id} className="rounded-xl bg-slate-500/10 p-3">
                  <div className="flex items-center justify-between"><Badge tone={e.direction === "INBOUND" ? "purple" : "gray"}>{e.direction}</Badge><span className="text-slate-400">{new Date(e.created_at).toLocaleString()}</span></div>
                  <div className="mt-1 font-semibold">{e.subject}</div>
                  <div className="mt-1 line-clamp-3 text-slate-500">{e.body}</div>
                  {e.direction === "INBOUND" && e.parsed_action && <div className="mt-1 font-mono text-[11px] text-brand">{e.parsed_action}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Recent Agent Runs">
        {(d.runs || []).length === 0 ? <Empty text="No runs yet." /> : (
          <table className="w-full text-xs">
            <thead className="text-left text-slate-400"><tr><th className="pb-2">Time</th><th>Result</th><th>Tokens in/out</th><th className="text-right">Cost</th></tr></thead>
            <tbody className="divide-y divide-slate-500/10">{d.runs.map((r: any) => <tr key={r.id}><td className="py-2 pr-3">{new Date(r.created_at).toLocaleString()}</td><td className="pr-3">{r.summary}</td><td className="pr-3">{r.input_tokens}/{r.output_tokens}</td><td className="text-right">${n(r.cost).toFixed(4)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>

      <Card title="Daily API Cost (USD)">
        <Bars data={costs.map((c) => ({ date: c.run_date, cost: n(c.cost) }))} dataKey="cost" xKey="date" fmt={(v) => `$${v.toFixed(4)}`} color="#3FD5E6" />
        {costs.length > 0 && (
          <table className="mt-3 w-full text-xs">
            <thead className="text-left text-slate-400"><tr><th>Date</th><th>Runs</th><th>Input tok</th><th>Output tok</th><th className="text-right">Cost</th></tr></thead>
            <tbody>{[...costs].reverse().map((c) => <tr key={c.run_date}><td>{c.run_date}</td><td>{c.runs}</td><td>{c.input_tokens}</td><td>{c.output_tokens}</td><td className="text-right">${n(c.cost).toFixed(4)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function Family({ m, family, setFamily }: { m: any; family: number; setFamily: (n: number) => void }) {
  const share = 1 / 14;
  const holdings = m.positions.map((p: any) => ({ name: p.symbol, value: p.market_value * share, pl: p.unrealized_pl * share, qty: p.qty * share }));
  const fEquity = m.equity * share;
  const fCash = m.cash * share;
  const net = (m.equity - START_EQUITY) * share;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-500">Select family</label>
        <select value={family} onChange={(e) => setFamily(Number(e.target.value))} className="rounded-xl bg-white px-3 py-2 text-sm font-semibold shadow-sm outline-none dark:bg-dcard">
          {Array.from({ length: 14 }, (_, i) => <option key={i + 1} value={i + 1}>Family {String(i + 1).padStart(2, "0")}</option>)}
        </select>
        <Badge tone="purple">1/14 share of the portfolio</Badge>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Family ${String(family).padStart(2, "0")} Value`} value={usd(fEquity)} sub={`started at ${usd(START_EQUITY * share)}`} data={m.eqSeries.map((v: number) => v * share)} color="#6C5DD3" />
        <Kpi label="Net P&L" value={usd(net)} sub={pct(m.ret)} trend={net} data={m.eqSeries.map((v: number) => (v - START_EQUITY) * share)} color={net >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Cash Share" value={usd(fCash)} data={m.cashSeries.map((v: number) => v * share)} color="#3FD5E6" />
        <Kpi label="Realized P&L" value={usd(m.realized * share)} sub={`${m.closed.length} closed trades`} trend={m.realized} data={m.cumPnl.map((v: number) => v * share)} color="#FF754C" />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Holdings Breakdown" className="xl:col-span-2">
          {holdings.length === 0 ? <Empty text="This family is fully in cash right now." /> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-400"><tr><th className="pb-2">Symbol</th><th>Shares</th><th>Value</th><th className="text-right">Unrealized P&L</th></tr></thead>
              <tbody className="divide-y divide-slate-500/10">
                {holdings.map((h: any) => (
                  <tr key={h.name}><td className="py-2 font-bold">{h.name}</td><td>{h.qty.toFixed(3)}</td><td>{usd(h.value)}</td><td className={`text-right font-semibold ${h.pl >= 0 ? "text-emerald-500" : "text-rose-500"}`}>{usd(h.pl)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Allocation"><Donut data={[...holdings, { name: "Cash", value: fCash }]} center="Family value" /></Card>
      </div>
      <Card title="Family Equity Curve"><EquityChart data={m.history.map((h: any) => ({ date: h.date, equity: h.equity * share }))} /></Card>
    </>
  );
}
