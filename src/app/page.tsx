"use client";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Bars, Card, Donut, EquityChart, InfoTip, Kpi, Progress, Skeleton, usd, pct, Empty } from "@/components/ui";

type Role = "owner" | "head" | "family";
const ROLES: { id: Role; name: string; sub: string; blurb: string; icon: string }[] = [
  { id: "owner", name: "Mr. Anand", sub: "Owner View", blurb: "How is the whole portfolio doing? Simple numbers, no jargon.", icon: "M3 12l9-9 9 9M5 10v10h14V10" },
  { id: "head", name: "Karthik", sub: "Investment Head", blurb: "Every trade and the reason behind it, the rules in force, and what the AI costs each day.", icon: "M4 19V5m0 14h16M8 15l3-4 3 3 5-7" },
  { id: "family", name: "Client Family", sub: "Family Portal", blurb: "Your family's own 1/14 share of the portfolio: its value, profit and holdings.", icon: "M17 20v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2m18 0v-2a4 4 0 00-3-3.9M16 4a4 4 0 010 7.8M10 11a4 4 0 100-8 4 4 0 000 8z" },
];
const START_EQUITY = 100000;
const n = (v: any) => (v == null ? 0 : Number(v));

function Icon({ d, className = "h-4 w-4" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/* ---------- time helpers ---------- */
const RUN_TIMES_UTC: [number, number][] = [[13, 30], [14, 45]];
function nextRunAfter(now: Date): Date {
  for (let add = 0; add < 10; add++) {
    for (const [h, m] of RUN_TIMES_UTC) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + add, h, m));
      const dow = d.getUTCDay();
      if (dow >= 1 && dow <= 5 && d > now) return d;
    }
  }
  return now;
}
function marketOpenNow(now: Date) {
  const dow = now.getUTCDay();
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return dow >= 1 && dow <= 5 && mins >= 14 * 60 + 30 && mins < 21 * 60;
}
function ago(iso?: string) {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
const fmtWhen = (d: Date) => d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
function pilotLabel(now: Date, endDate?: string) {
  const day = now.toISOString().slice(0, 10);
  if (day < "2026-12-14") return "Pilot starts Mon 14 Dec";
  if (day <= "2026-12-18") {
    let k = 0;
    for (let d = 14; d <= Number(day.slice(8)); d++) {
      const dow = new Date(Date.UTC(2026, 11, d)).getUTCDay();
      if (dow >= 1 && dow <= 5) k++;
    }
    return `Pilot day ${k} of 5`;
  }
  return endDate ? `Test window done · agent runs until ${endDate}` : "Test window complete";
}

/* ---------- plain-language labels ---------- */
function tradeStatus(t: any): { label: string; tone: "green" | "red" | "purple" | "gray" } {
  if (t.status === "OPEN") return t.entry_price ? { label: "Holding", tone: "purple" } : { label: "Waiting for market open", tone: "gray" };
  if (t.status === "CLOSED") return n(t.pnl) > 0 ? { label: "Sold · profit", tone: "green" } : { label: "Sold · loss", tone: "red" };
  return { label: "Cancelled", tone: "red" };
}
const RULE_LABELS: Record<string, { label: string; fmt?: (v: string) => string; hint: string }> = {
  max_position_pct: { label: "Max per stock", fmt: (v) => `${(Number(v) * 100).toFixed(0)}% of portfolio`, hint: "No single stock may be bigger than this share of the whole portfolio (also capped at $4,500)." },
  max_hold_days: { label: "Longest we hold a stock", fmt: (v) => `${v} trading days`, hint: "Every position is sold by this many trading days after buying." },
  target_hold_days: { label: "Normal holding time", fmt: (v) => `${v} trading day${v === "1" ? "" : "s"}`, hint: "How long the system normally holds a stock before selling (never longer than the maximum)." },
  min_cash_reserve_pct: { label: "Cash always kept", fmt: (v) => `${(Number(v) * 100).toFixed(0)}% of portfolio`, hint: "The account is never allowed to spend below this cash cushion." },
  max_new_trades_per_run: { label: "Max new buys per run", hint: "Upper limit of new purchases each time the agent runs." },
  take_profit_pct: { label: "Sell early if up", fmt: (v) => `${(Number(v) * 100).toFixed(0)}%`, hint: "A stock is sold early once it gains this much." },
  stop_loss_pct: { label: "Sell early if down", fmt: (v) => `${(Number(v) * 100).toFixed(0)}%`, hint: "A stock is sold early if it falls this much, to limit losses." },
  blocked_symbols: { label: "Not allowed to buy", hint: "Stocks or sectors Karthik has banned by email." },
  custom_constraints: { label: "Special instructions", hint: "Extra instructions in plain English that the AI must follow." },
  force_close: { label: "Sell-now order", hint: "Positions Karthik ordered sold immediately. Clears itself once done." },
  pilot_end_date: { label: "Agent stops after", hint: "After this date the agent sells everything and stops trading." },
};

export default function Page() {
  const [role, setRole] = useState<Role>("owner");
  const [dark, setDark] = useState(true);
  const [data, setData] = useState<any>(null);
  const [family, setFamily] = useState(1);
  const [running, setRunning] = useState(false);
  const [confirmRun, setConfirmRun] = useState(false);
  const [runMsg, setRunMsg] = useState<string>("");
  const [updated, setUpdated] = useState<Date | null>(null);
  const [query, setQuery] = useState("");
  const [howOpen, setHowOpen] = useState(true);
  const [now, setNow] = useState<Date>(new Date());
  const [mounted, setMounted] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/data", { cache: "no-store" });
      setData(await res.json());
      setUpdated(new Date());
    } catch {
      setData({ warnings: ["Could not reach the data service. Retrying automatically."], trades: [], positions: [], history: [], rules: [], emails: [], costs: [], runs: [], trust: [] });
    }
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("anchorline-theme");
    if (saved) setDark(saved === "dark");
    if (localStorage.getItem("anchorline-how-seen")) setHowOpen(false);
    setNow(new Date());
    setMounted(true);
    load();
    const t = setInterval(load, 60000);
    const c = setInterval(() => setNow(new Date()), 30000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [load]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("anchorline-theme", dark ? "dark" : "light");
  }, [dark]);

  function toggleHow(open: boolean) {
    setHowOpen(open);
    if (!open) localStorage.setItem("anchorline-how-seen", "1");
  }

  async function runNow() {
    setConfirmRun(false);
    setRunning(true);
    setRunMsg("");
    try {
      const res = await fetch("/api/cron/run", { method: "POST" });
      const j = await res.json();
      setRunMsg(
        res.ok
          ? `${j.ok ? "Run complete" : "Run finished with problems"}: ${j.opened?.length ?? 0} bought, ${j.closed?.length ?? 0} sold${j.emailed ? ", report emailed to Karthik" : ""}.${j.ok ? "" : " " + (j.log || []).filter((l: string) => l.startsWith("✗")).join(" | ")}`
          : res.status === 429
            ? "The agent just ran a moment ago. Please wait a minute and try again."
            : `Something went wrong: ${j.error || res.status}`
      );
    } catch (e) {
      setRunMsg(`Something went wrong: ${(e as Error).message}`);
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
    const unrealized = open.reduce((s, t) => s + n(t.unrealized_pl), 0);
    const history: { date: string; equity: number }[] = d.history || [];
    const eqSeries = history.map((h) => h.equity);
    const closedAsc = [...closed].sort((a, b) => +new Date(a.closed_at) - +new Date(b.closed_at));
    let run = 0;
    const cumPnl = closedAsc.map((t) => (run += n(t.pnl)));
    return {
      trades, closed, open, wins, equity, cash, realized, unrealized,
      ret: ((equity - START_EQUITY) / START_EQUITY) * 100,
      winRate: closed.length ? (wins / closed.length) * 100 : 0,
      history, eqSeries,
      cashSeries: eqSeries.map(() => cash),
      cumPnl,
      winSeries: closedAsc.map((_, i) => (closedAsc.slice(0, i + 1).filter((t) => n(t.pnl) > 0).length / (i + 1)) * 100),
      positions: (d.positions || []) as any[],
    };
  }, [data]);

  const cur = ROLES.find((r) => r.id === role)!;
  const endDate = (data?.rules || []).find((r: any) => r.rule_key === "pilot_end_date")?.rule_value;
  const lastRun = data?.runs?.[0]?.created_at as string | undefined;
  const isOpen = marketOpenNow(now);
  const nextRun = nextRunAfter(now);

  return (
    <div className="min-h-screen overflow-x-clip bg-lbg text-slate-800 dark:bg-dbg dark:text-slate-100">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col bg-white p-5 dark:bg-[#1A1F36] md:flex">
        <div className="text-lg font-extrabold tracking-tight text-brand">ANCHORLINE<span className="block text-[10px] font-semibold tracking-[0.3em] text-slate-400">CAPITAL</span></div>
        <p className="mt-6 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Choose your view</p>
        <nav className="mt-2 space-y-1">
          {ROLES.map((r) => (
            <button key={r.id} onClick={() => setRole(r.id)} aria-current={role === r.id}
              className={`flex w-full flex-col rounded-xl px-4 py-2.5 text-left text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${role === r.id ? "bg-brand text-white shadow-lg shadow-brand/30" : "text-slate-500 hover:bg-slate-500/10 dark:text-slate-300"}`}>
              <span className="flex items-center gap-2 font-semibold"><Icon d={r.icon} />{r.name}</span>
              <span className={`pl-6 text-xs ${role === r.id ? "text-white/80" : "text-slate-400"}`}>{r.sub}</span>
            </button>
          ))}
        </nav>
        <div className="mb-3 mt-auto rounded-xl bg-brand/10 p-3 text-xs text-brand">
          <div className="font-semibold">Paper trading only</div>
          <div className="mt-0.5 text-slate-500 dark:text-slate-300">Practice money at real market prices. Nothing here is real money or investment advice.</div>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-slate-500/10 px-3 py-2 text-sm">
          <span className="text-slate-500 dark:text-slate-300">{dark ? "Dark mode" : "Light mode"}</span>
          <button aria-label="Toggle dark or light mode" onClick={() => setDark(!dark)} className={`relative h-6 w-11 rounded-full transition ${dark ? "bg-brand" : "bg-slate-300"}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${dark ? "left-5" : "left-0.5"}`} />
          </button>
        </div>
      </aside>

      <div className="md:ml-60">
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-lbg/90 px-4 py-4 backdrop-blur dark:bg-dbg/90 sm:px-6">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">{role === "owner" ? "Portfolio Overview" : role === "head" ? "Investment Head Console" : "Client Family Portal"}</h1>
            <p className="max-w-xl text-xs text-slate-500">{cur.blurb}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {role === "head" && (
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a stock (e.g. AAPL)" aria-label="Find a stock in the trade table" className="w-44 rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-sm outline-none focus:border-brand dark:border-white/5 dark:bg-dcard" />
            )}
            <button onClick={load} title="Reload the latest numbers" className="rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-xs text-slate-500 dark:border-white/5 dark:bg-dcard dark:text-slate-300">↻ Updated {mounted && updated ? updated.toLocaleTimeString() : "…"}</button>
            <button onClick={() => setDark(!dark)} aria-label="Toggle dark or light mode" className="rounded-xl bg-white px-3 py-2 text-sm shadow-sm dark:bg-dcard md:hidden">{dark ? "☀" : "☾"}</button>
            <button onClick={() => setConfirmRun(true)} disabled={running} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-brand/30 transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-60">
              {running ? "Agent is working…" : "▶ Run Cycle Now"}
            </button>
          </div>
        </header>

        <main className="space-y-5 px-4 pb-12 sm:px-6">
          {/* view switcher: always visible, including on phones */}
          <div role="tablist" aria-label="Choose your view" className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200/70 bg-white p-1 dark:border-white/5 dark:bg-dcard md:hidden">
            {ROLES.map((r) => (
              <button key={r.id} role="tab" aria-selected={role === r.id} onClick={() => setRole(r.id)} className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold ${role === r.id ? "bg-brand text-white" : "text-slate-500"}`}>{r.name}</button>
            ))}
          </div>

          {/* live status strip */}
          {mounted && <div className="flex flex-wrap gap-2 text-xs">
            <Chip dot={isOpen ? "bg-emerald-500" : "bg-slate-400"} label={isOpen ? "US market is open" : "US market is closed"} tip="The US stock market is open Mon–Fri, 8:00 pm to 2:30 am Indian time. Orders placed while it is closed wait for the next open." />
            <Chip dot="bg-brand" label={pilotLabel(now, endDate)} tip="The committee's test window is 14–18 December 2026. The agent keeps running after that until its end date." />
            <Chip dot="bg-sky-400" label={`Agent last ran ${ago(lastRun)}`} tip="The AI agent wakes up automatically twice every US trading day. You can also run it by hand with the purple button." />
            <Chip dot="bg-amber-400" label={`Next automatic run: ${fmtWhen(nextRun)}`} tip="Shown in your local time. It reads the news, decides, trades and emails Karthik a short report." />
          </div>}

          {runMsg && <div role="status" className="rounded-xl bg-brand/10 px-4 py-3 text-sm text-brand">{runMsg}</div>}
          {data?.warnings?.length > 0 && (
            <div role="alert" className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-600 dark:text-amber-400">⚠ {data.warnings.join(" · ")}</div>
          )}

          <HowItWorks open={howOpen} setOpen={toggleHow} />

          {!data ? <Skeleton /> : role === "owner" ? <Owner m={m} /> : role === "head" ? <Head m={m} d={data} query={query} /> : <Family m={m} family={family} setFamily={setFamily} />}
        </main>
      </div>

      {confirmRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="run-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-dcard">
            <h2 id="run-title" className="text-lg font-bold text-slate-900 dark:text-white">Run the agent now?</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">The agent will read today's news and SEC filings, sell anything that is due, and may buy up to 6 new stocks with practice money (nothing is real). It also emails Karthik a report. This takes about a minute.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setConfirmRun(false)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-500/10">Cancel</button>
              <button onClick={runNow} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-brand/30">Yes, run it</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({ dot, label, tip }: { dot: string; label: string; tip: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-slate-200/70 bg-white px-3 py-1.5 font-medium text-slate-600 dark:border-white/5 dark:bg-dcard dark:text-slate-300">
      <span className={`h-2 w-2 rounded-full ${dot}`} />
      {label}
      <InfoTip text={tip} />
    </span>
  );
}

function HowItWorks({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const steps = [
    { t: "1 · Read", d: "Every trading day the AI reads fresh company news and official SEC filings for 35 big US stocks." },
    { t: "2 · Decide", d: "It picks up to 6 stocks with a clear news reason and writes down why. On a quiet day it buys nothing." },
    { t: "3 · Stay safe", d: "Hard limits: no stock above 10% of the portfolio (max $4,500), 15% always kept in cash, sold within 3 trading days." },
    { t: "4 · Learn & report", d: "After each sale it trusts good news sources more and bad ones less, then emails Karthik what it did and why." },
  ];
  if (!open) {
    return <button onClick={() => setOpen(true)} className="text-xs font-semibold text-brand hover:underline">ⓘ How does this system work?</button>;
  }
  return (
    <section aria-label="How the system works" className="rounded-2xl border border-brand/20 bg-brand/5 p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">How this system works, in 30 seconds</h2>
          <p className="text-xs text-slate-500">An AI agent trades a $100,000 practice portfolio for Anchorline Capital's 14 families, fully on its own.</p>
        </div>
        <button onClick={() => setOpen(false)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-500/10">Got it ✕</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s) => (
          <div key={s.t} className="rounded-xl bg-white p-3 text-xs text-slate-600 dark:bg-dcard dark:text-slate-300">
            <div className="mb-1 text-sm font-bold text-brand">{s.t}</div>
            {s.d}
          </div>
        ))}
      </div>
    </section>
  );
}

function Owner({ m }: { m: any }) {
  const alloc = [...m.positions.map((p: any) => ({ name: p.symbol, value: p.market_value })), { name: "Cash", value: m.cash }];
  const feed = [...m.trades].slice(0, 8);
  const gain = m.equity - START_EQUITY;
  return (
    <>
      <Card className="!p-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {m.trades.length === 0
            ? "The agent has not traded yet. It starts automatically on the next US trading day."
            : m.closed.length === 0
              ? `The agent is holding ${m.open.length} stock${m.open.length === 1 ? "" : "s"} and has not sold any yet. The portfolio is worth ${usd(m.equity)}, which is ${gain >= 0 ? "up" : "down"} ${usd(Math.abs(gain))} (${pct(m.ret)}) since the start.`
              : `The portfolio is worth ${usd(m.equity)}, ${gain >= 0 ? "up" : "down"} ${usd(Math.abs(gain))} (${pct(m.ret)}) since the start. ${m.wins} of ${m.closed.length} finished trades made money.`}
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Portfolio value" hint="Cash plus the current value of every stock held, in practice dollars. The portfolio started at $100,000." value={usd(m.equity)} sub={`${usd(gain)} since start`} trend={gain} data={m.eqSeries} color="#6C5DD3" />
        <Kpi label="Total return" hint="How much the portfolio has grown or shrunk since the start, as a percentage." value={pct(m.ret)} sub={`${m.closed.length} finished trades`} trend={m.ret} data={m.eqSeries.map((v: number) => ((v - START_EQUITY) / START_EQUITY) * 100)} color={m.ret >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Cash on hand" hint="Money not invested right now. The system always keeps at least 15% of the portfolio here as a safety cushion." value={usd(m.cash)} sub={`${((m.cash / m.equity) * 100).toFixed(1)}% of portfolio`} data={m.cashSeries} color="#3FD5E6" />
        <Kpi label="Trades that made money" hint="Of the trades that have been bought AND sold, the share that ended in profit." value={m.closed.length ? `${m.winRate.toFixed(0)}%` : "—"} sub={m.closed.length ? `${m.wins} of ${m.closed.length}` : "No finished trades yet"} trend={m.closed.length ? m.winRate - 50 : undefined} data={m.winSeries} color="#FF754C" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Portfolio value over time" className="xl:col-span-2"><EquityChart data={m.history} /></Card>
        <Card title="Where the money is"><Donut data={alloc} center="Portfolio" /></Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Stocks held right now" right={<InfoTip text="Stocks bought and not yet sold. 'Unrealized' is the profit or loss if they were sold at the current price." />} className="xl:col-span-2">
          {m.open.length === 0 ? <Empty text="Nothing held right now. The agent buys when it finds a strong news reason." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="text-left text-xs text-slate-400"><tr><th className="pb-2">Stock</th><th>Bought at</th><th>Price now</th><th className="text-right">Profit / loss so far</th></tr></thead>
                <tbody className="divide-y divide-slate-500/10">
                  {m.open.map((t: any) => (
                    <tr key={t.id}>
                      <td className="py-2 font-bold">{t.symbol}</td>
                      <td>{t.entry_price ? usd(n(t.entry_price)) : <span className="text-xs text-slate-400">waiting for market open</span>}</td>
                      <td>{t.current_price ? usd(n(t.current_price)) : "—"}</td>
                      <td className={`text-right font-semibold ${n(t.unrealized_pl) >= 0 ? "text-emerald-500" : "text-rose-500"}`}>{t.unrealized_pl != null ? usd(n(t.unrealized_pl)) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Pilot progress" right={<InfoTip text="The oversight committee wants at least 20 completed trades (bought and sold) before it can judge the pilot." />}>
          <div className="space-y-4">
            <Progress value={m.closed.length} max={20} label="Completed trades (goal: 20)" />
            <div className="grid grid-cols-2 gap-3 text-center text-xs text-slate-500">
              <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-lg font-bold text-slate-900 dark:text-white">{m.open.length}</div>held now</div>
              <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-lg font-bold text-slate-900 dark:text-white">{usd(m.realized)}</div>locked-in profit</div>
            </div>
          </div>
        </Card>
      </div>

      <Card title="What the agent did recently">
        {feed.length === 0 ? <Empty text="No activity yet. When the agent buys or sells, it shows up here with the reason." /> : (
          <ul className="divide-y divide-slate-500/10 text-sm">
            {feed.map((t: any) => {
              const sold = t.status === "CLOSED";
              return (
                <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <div>
                      <span className="font-semibold">{sold ? "Sold" : "Bought"} {t.symbol}</span>{" "}
                      {sold ? <Badge tone={n(t.pnl) > 0 ? "green" : "red"}>{usd(n(t.pnl))} {n(t.pnl) > 0 ? "profit" : "loss"}</Badge> : <Badge tone="purple">{tradeStatus(t).label}</Badge>}
                    </div>
                    <div className="mt-0.5 text-slate-500">{t.news_headline}</div>
                  </div>
                  <span className="text-xs text-slate-400">{ago(sold ? t.closed_at : t.opened_at)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}

function Head({ m, d, query }: { m: any; d: any; query: string }) {
  const [filter, setFilter] = useState<"ALL" | "OPEN" | "CLOSED">("ALL");
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const costs: any[] = d.costs || [];
  const total = costs.reduce((s, c) => s + n(c.cost), 0);
  const shown = m.trades.filter((t: any) => (filter === "ALL" || t.status === filter) && (!query || String(t.symbol).toLowerCase().includes(query.toLowerCase())));
  const toggle = (id: number) => setExpanded((s) => { const x = new Set(s); x.has(id) ? x.delete(id) : x.add(id); return x; });
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Finished trades" hint="Trades that were bought and then sold. The committee needs at least 20." value={String(m.closed.length)} sub={`${m.open.length} still held`} data={m.cumPnl} color="#6C5DD3" />
        <Kpi label="Locked-in profit" hint="Profit or loss from trades that are finished (sold)." value={usd(m.realized)} trend={m.closed.length ? m.realized : undefined} sub={!m.closed.length ? "no finished trades yet" : m.realized > 0 ? "net gain" : m.realized < 0 ? "net loss" : "break-even"} data={m.cumPnl} color={m.realized >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Trades that made money" hint="Share of finished trades that ended in profit." value={m.closed.length ? `${m.winRate.toFixed(0)}%` : "—"} data={m.winSeries} color="#FF754C" />
        <Kpi label="AI running cost" hint="What the AI has cost so far (Gemini usage). Charged per word read and written." value={`$${total.toFixed(4)}`} sub={`${costs.length} day(s) of runs`} data={costs.map((c) => n(c.cost))} color="#3FD5E6" />
      </div>

      <Card
        title="Every trade, and why it was made"
        right={
          <div className="flex gap-1 rounded-xl bg-slate-500/10 p-1 text-xs" role="group" aria-label="Filter trades">
            {([["ALL", "All"], ["OPEN", "Held now"], ["CLOSED", "Sold"]] as const).map(([f, label]) => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`rounded-lg px-3 py-1 font-semibold ${filter === f ? "bg-brand text-white" : "text-slate-500"}`}>{label}</button>
            ))}
          </div>
        }
      >
        <div className="mb-4"><Progress value={m.closed.length} max={20} label="Finished trades toward the committee's goal" /></div>
        {shown.length === 0 ? <Empty text={m.trades.length ? "No trades match this filter." : "No trades yet. The agent only buys when it has a clear news reason, so quiet days pass without a trade."} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead className="text-slate-400">
                <tr>
                  <th className="pb-2 pr-3 font-medium">Stock</th>
                  <th className="pb-2 pr-3 font-medium">Status</th>
                  <th className="pb-2 pr-3 font-medium">Bought at</th>
                  <th className="pb-2 pr-3 font-medium">Now / sold at</th>
                  <th className="pb-2 pr-3 font-medium">Profit / loss</th>
                  <th className="pb-2 pr-3 font-medium">Held</th>
                  <th className="pb-2 pr-3 font-medium">News source <InfoTip text="The website the news came from. Trust starts at 1.00. It rises 0.10 after a winning trade and falls 0.15 after a losing one (range 0.2 to 2.0). The AI prefers sources with higher trust." /></th>
                  <th className="pb-2 font-medium"><span className="sr-only">Details</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-500/10">
                {shown.map((t: any) => {
                  const st = tradeStatus(t);
                  const isOpen = expanded.has(t.id);
                  return (
                    <Fragment key={t.id}>
                      <tr className="align-top">
                        <td className="py-2.5 pr-3 text-sm font-bold">{t.symbol}</td>
                        <td className="pr-3"><Badge tone={st.tone}>{st.label}</Badge></td>
                        <td className="pr-3">{t.entry_price ? usd(n(t.entry_price)) : t.notional ? <span className="text-slate-400">order for {usd(n(t.notional), 0)}</span> : "—"}</td>
                        <td className="pr-3">{t.exit_price ? usd(n(t.exit_price)) : t.current_price ? usd(n(t.current_price)) : "—"}</td>
                        <td className={`pr-3 font-semibold ${n(t.pnl) > 0 ? "text-emerald-500" : n(t.pnl) < 0 ? "text-rose-500" : ""}`}>
                          {t.pnl != null ? usd(n(t.pnl)) : t.unrealized_pl != null ? <span className={n(t.unrealized_pl) >= 0 ? "text-emerald-500" : "text-rose-500"}>{usd(n(t.unrealized_pl))}<span className="block font-normal text-slate-400">so far</span></span> : "—"}
                        </td>
                        <td className="pr-3">{t.status === "OPEN" ? `day ${t.trading_days_held}` : `${t.trading_days_held} day(s)`}</td>
                        <td className="pr-3">{t.news_source}<span className="block text-slate-400">trust {n(t.trust_score).toFixed(2)}</span></td>
                        <td className="whitespace-nowrap text-right">
                          <button onClick={() => toggle(t.id)} aria-expanded={isOpen} className="rounded-lg px-2 py-1 font-semibold text-brand hover:bg-brand/10">{isOpen ? "Hide reason ▴" : "Why? ▾"}</button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-500/5">
                          <td colSpan={8} className="px-4 py-3">
                            <div className="grid gap-3 text-sm sm:grid-cols-2">
                              <div>
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">The news that triggered it</div>
                                <div className="mt-1 text-slate-700 dark:text-slate-200">{t.news_headline}</div>
                                {t.news_url && <a href={t.news_url} target="_blank" rel="noreferrer" className="mt-1 inline-block font-semibold text-brand hover:underline">Open the news article ↗</a>}
                              </div>
                              <div>
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">The AI's written reason</div>
                                <div className="mt-1 text-slate-700 dark:text-slate-200">{t.reasoning}</div>
                                {t.exit_reason && <div className="mt-2 text-slate-500"><b>Why it was sold:</b> {t.exit_reason}</div>}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                      {!isOpen && (
                        <tr><td colSpan={8} className="pb-3 pr-3 text-slate-500"><span className="line-clamp-1">{t.reasoning}</span></td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Rules the system is following" right={<InfoTip text="The safety limits and any instructions Karthik has sent by email. Emailed changes are picked up at the agent's next run." />}>
          <ul className="space-y-2.5 text-sm">
            {(d.rules || []).map((r: any) => {
              const meta = RULE_LABELS[r.rule_key];
              const raw = String(r.rule_value ?? "");
              const byEmail = r.raw_instruction && r.raw_instruction !== "default" && r.raw_instruction !== "executed and cleared";
              return (
                <li key={r.rule_key} className="flex items-start justify-between gap-3">
                  <span className="flex items-center gap-1 text-slate-500">{meta?.label || r.rule_key}{meta && <InfoTip text={meta.hint} />}</span>
                  <span className="text-right font-semibold">
                    {raw ? (meta?.fmt ? meta.fmt(raw) : raw) : "—"}
                    {byEmail && <span className="ml-2 align-middle"><Badge tone="purple">set by email</Badge></span>}
                  </span>
                </li>
              );
            })}
          </ul>
          <h4 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">How much each news source is trusted</h4>
          {(d.trust || []).length === 0 ? <p className="text-xs text-slate-400">Every source starts at 1.00. Scores change after trades are sold: up if the trade made money, down if it lost.</p> : (
            <ul className="space-y-1 text-xs">{d.trust.map((s: any) => <li key={s.source_name} className="flex justify-between"><span>{s.source_name}</span><span>{n(s.trust_score).toFixed(2)} · {s.winning_trades} of {s.total_trades} trades won</span></li>)}</ul>
          )}
        </Card>

        <Card title="Emails" right={<InfoTip text="Instructions received from Karthik and the daily reports the system sent back." />}>
          {(d.emails || []).length === 0 ? <Empty text="No emails yet. Karthik's instructions and the system's daily reports will appear here." /> : (
            <ul className="max-h-96 space-y-3 overflow-y-auto text-xs">
              {d.emails.map((e: any) => (
                <li key={e.id} className="rounded-xl bg-slate-500/10 p-3">
                  <div className="flex items-center justify-between"><Badge tone={e.direction === "INBOUND" ? "purple" : "gray"}>{e.direction === "INBOUND" ? "Received" : "Report sent"}</Badge><span className="text-slate-400">{new Date(e.created_at).toLocaleString()}</span></div>
                  <div className="mt-1 font-semibold">{e.subject}</div>
                  <div className="mt-1 line-clamp-3 text-slate-500">{e.body}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Agent runs" right={<InfoTip text="One row each time the agent woke up, with how much AI it used and what it cost." />}>
        {(d.runs || []).length === 0 ? <Empty text="No runs yet." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-xs">
              <thead className="text-left text-slate-400"><tr><th className="pb-2">When</th><th>What happened</th><th>AI usage (in / out)</th><th className="text-right">Cost</th></tr></thead>
              <tbody className="divide-y divide-slate-500/10">{d.runs.map((r: any) => <tr key={r.id}><td className="py-2 pr-3">{new Date(r.created_at).toLocaleString()}</td><td className="pr-3">{r.summary}</td><td className="pr-3">{r.input_tokens} / {r.output_tokens}</td><td className="text-right">${n(r.cost).toFixed(4)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Daily AI cost" right={<InfoTip text="What it costs per day to run the AI: $0.75 per million words read and $3.75 per million words written." />}>
        <Bars data={costs.map((c) => ({ date: c.run_date, cost: n(c.cost) }))} dataKey="cost" xKey="date" fmt={(v) => `$${v.toFixed(4)}`} color="#3FD5E6" />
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
  const label = `Family ${String(family).padStart(2, "0")}`;
  return (
    <>
      <Card className="!p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="fam" className="text-sm font-semibold text-slate-600 dark:text-slate-300">Choose your family:</label>
          <select id="fam" value={family} onChange={(e) => setFamily(Number(e.target.value))} className="rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-sm font-semibold outline-none focus:border-brand dark:border-white/5 dark:bg-[#252B47]">
            {Array.from({ length: 14 }, (_, i) => <option key={i + 1} value={i + 1}>Family {String(i + 1).padStart(2, "0")}</option>)}
          </select>
          <InfoTip text="The portfolio is shared equally by the 14 client families. Each family owns exactly 1/14 of everything shown, so every number here is the whole portfolio divided by 14." />
        </div>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
          {label}'s share is worth <b>{usd(fEquity)}</b>, which is {net >= 0 ? "up" : "down"} <b>{usd(Math.abs(net))}</b> ({pct(m.ret)}) since the start of the pilot.
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`${label} value`} hint="Your family's 1/14 share of the portfolio, in practice dollars." value={usd(fEquity)} sub={`started at ${usd(START_EQUITY * share)}`} data={m.eqSeries.map((v: number) => v * share)} color="#6C5DD3" />
        <Kpi label="Profit / loss" hint="How much your family's share has gained or lost since the start." value={usd(net)} sub={pct(m.ret)} trend={net} data={m.eqSeries.map((v: number) => (v - START_EQUITY) * share)} color={net >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Cash share" hint="The part of your family's share not invested right now." value={usd(fCash)} data={m.cashSeries.map((v: number) => v * share)} color="#3FD5E6" />
        <Kpi label="Locked-in profit" hint="Profit or loss from trades that have been bought and sold." value={usd(m.realized * share)} sub={`${m.closed.length} finished trades`} trend={m.closed.length ? m.realized : undefined} data={m.cumPnl.map((v: number) => v * share)} color="#FF754C" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="What your family owns" className="xl:col-span-2">
          {holdings.length === 0 ? <Empty text="Your family's money is fully in cash right now. The agent invests when it finds a strong news reason." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[380px] text-sm">
                <thead className="text-left text-xs text-slate-400"><tr><th className="pb-2">Stock</th><th>Shares</th><th>Value</th><th className="text-right">Profit / loss so far</th></tr></thead>
                <tbody className="divide-y divide-slate-500/10">
                  {holdings.map((h: any) => (
                    <tr key={h.name}><td className="py-2 font-bold">{h.name}</td><td>{h.qty.toFixed(3)}</td><td>{usd(h.value)}</td><td className={`text-right font-semibold ${h.pl >= 0 ? "text-emerald-500" : "text-rose-500"}`}>{usd(h.pl)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Where your family's money is"><Donut data={[...holdings, { name: "Cash", value: fCash }]} center={label} /></Card>
      </div>
      <Card title={`${label} value over time`}><EquityChart data={m.history.map((h: any) => ({ date: h.date, equity: h.equity * share }))} /></Card>
    </>
  );
}
