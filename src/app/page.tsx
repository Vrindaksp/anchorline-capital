"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Bars, Card, Donut, EquityChart, InfoTip, Kpi, Progress, Skeleton, usd, pct, Empty } from "@/components/ui";

type Role = "owner" | "head" | "family";
const ROLES: { id: Role; name: string; sub: string; blurb: string; icon: string }[] = [
  { id: "owner", name: "Mr. Anand", sub: "Owner View", blurb: "How is the whole portfolio doing? Simple numbers, no jargon.", icon: "M3 12l9-9 9 9M5 10v10h14V10" },
  { id: "head", name: "Karthik", sub: "Investment Head", blurb: "Every trade and the reason behind it, the rules in force, and what the AI costs each day.", icon: "M4 19V5m0 14h16M8 15l3-4 3 3 5-7" },
  { id: "family", name: "Client Family", sub: "Family Portal", blurb: "Your family's own stake in the portfolio: its value, profit and holdings.", icon: "M17 20v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2m18 0v-2a4 4 0 00-3-3.9M16 4a4 4 0 010 7.8M10 11a4 4 0 100-8 4 4 0 000 8z" },
];
const START_EQUITY = 100000;
// Example stakes of the 14 families in the pooled portfolio (the brief gives no real ones). Sum = 100%.
const FAMILY_SHARES = [0.12, 0.10, 0.09, 0.09, 0.08, 0.08, 0.07, 0.07, 0.06, 0.06, 0.06, 0.05, 0.04, 0.03];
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
  const [role, setRole] = useState<Role | null>(null);
  const [dark, setDark] = useState(true);
  const [data, setData] = useState<any>(null);
  const [family, setFamily] = useState(1);
  const [running, setRunning] = useState(false);
  const [confirmRun, setConfirmRun] = useState(false);
  const [runMsg, setRunMsg] = useState<string>("");
  const [updated, setUpdated] = useState<Date | null>(null);
  const [query, setQuery] = useState("");
  const [howOpen, setHowOpen] = useState(false);
  const [now, setNow] = useState<Date>(new Date());
  const [mounted, setMounted] = useState(false);
  const [intro, setIntro] = useState(true);
  const [tour, setTour] = useState(false);
  const [tourI, setTourI] = useState(0);
  const startTour = useCallback(() => { setTourI(0); setTour(true); }, []);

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
    if (sessionStorage.getItem("anchorline-intro") || location.hash.length > 1 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) setIntro(false);
    setNow(new Date());
    setMounted(true);
    load();
    const t = setInterval(load, 60000);
    const c = setInterval(() => setNow(new Date()), 30000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [load]);

  const goto = useCallback((r: Role | null) => {
    setRole(r);
    history.pushState(null, "", r ? `#${r}` : location.pathname + location.search);
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const read = () => {
      const h = location.hash.slice(1);
      if (h === "owner" || h === "head" || h === "family") setRole(h);
      else if (h === "") setRole(null);
    };
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => { window.removeEventListener("hashchange", read); window.removeEventListener("popstate", read); };
  }, []);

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

  const endDate = (data?.rules || []).find((r: any) => r.rule_key === "pilot_end_date")?.rule_value;
  const lastRun = data?.runs?.[0]?.created_at as string | undefined;
  const isOpen = marketOpenNow(now);
  const nextRun = nextRunAfter(now);

  const HERO: Record<Role, [string, string, string]> = {
    owner: ["Your portfolio, run by an ", "AI analyst", "A $100,000 practice portfolio, traded on its own from the day's news. Simple numbers, no jargon."],
    head: ["Every trade, ", "explained", "See each trade with its news reason, the rules in force, Karthik's emails, and what the AI costs per day."],
    family: ["Your family's share, ", "at a glance", "The 14 families each hold their own stake in the portfolio. Pick yours to see its value, profit and holdings."],
  };
  const hero = HERO[role ?? "owner"];

  const tourEl = <Tour i={tourI} setI={setTourI} role={role} goto={goto} onClose={(done: boolean) => { localStorage.setItem("anchorline-tour", "1"); setTour(false); if (done) goto(null); }} />;

  if (!role) return (
    <>
      <Cover m={m} d={data} dark={dark} setDark={setDark} goto={goto} mounted={mounted} isOpen={isOpen} lastRun={lastRun} nextRun={nextRun} onReplay={() => setIntro(true)} onTour={() => startTour()} />
      {intro && <Intro onDone={() => { sessionStorage.setItem("anchorline-intro", "1"); setIntro(false); if (!localStorage.getItem("anchorline-tour")) startTour(); }} />}
      {tour && !intro && tourEl}
    </>
  );

  return (
    <div className="min-h-screen overflow-x-clip text-slate-800 dark:text-slate-100">
      <div className="sticky top-0 z-30 bg-[#F4F1FF]/70 px-3 pb-3 pt-3 backdrop-blur-md dark:bg-[#070816]/70 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <button onClick={() => goto(null)} title="Back to the start page" className="text-base font-extrabold tracking-tight text-brand sm:text-lg">ANCHORLINE<span className="ml-1 text-[10px] font-semibold tracking-[0.3em] text-slate-400">CAPITAL</span></button>
          <nav data-tour="nav" role="tablist" aria-label="Choose your view" className="order-3 flex w-full gap-1 rounded-full border border-white/80 bg-white/80 p-1 shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.06] dark:shadow-none sm:order-none sm:w-auto">
            <button onClick={() => goto(null)} title="Back to the start page" aria-label="Home" className="rounded-full px-3 py-2 text-sm text-slate-500 hover:text-brand">⌂</button>
            {ROLES.map((r) => (
              <button key={r.id} role="tab" aria-selected={role === r.id} onClick={() => goto(r.id)} title={r.sub}
                className={`flex-1 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:flex-none ${role === r.id ? "bg-brand text-white shadow-md shadow-brand/30" : "text-slate-600 hover:text-brand dark:text-slate-300"}`}>{r.name}</button>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <button onClick={() => startTour()} aria-label="Take the tour" title="Take the tour" className="grid h-10 w-10 place-items-center rounded-full border border-white/80 bg-white/80 text-sm font-bold text-brand shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.06] dark:shadow-none">?</button>
            <button onClick={() => setDark(!dark)} aria-label="Toggle dark or light mode" title={dark ? "Switch to light mode" : "Switch to dark mode"} className="grid h-10 w-10 place-items-center rounded-full border border-white/80 bg-white/80 text-base shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.06] dark:shadow-none">{dark ? "☀" : "☾"}</button>
            <button data-tour="run" onClick={() => setConfirmRun(true)} disabled={running} className="rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-brand/40 transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-60">
              {running ? "Working…" : "▶ Run Now"}
            </button>
          </div>
        </div>
      </div>

      <div>
        <section>
          <div className="mx-auto max-w-4xl px-4 pb-4 pt-10 text-center sm:pt-14">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-1.5 text-xs font-semibold text-slate-700 shadow-sm dark:bg-white/10 dark:text-slate-200"><span className="h-2 w-2 rounded-full bg-brand" />AI-run paper trading pilot</span>
          <h1 className="mt-5 text-4xl font-bold leading-tight tracking-tight text-slate-900 dark:text-white sm:text-6xl">{hero[0]}<span className="text-brand">{hero[1]}</span></h1>
          <p className="mx-auto mt-4 max-w-xl text-sm text-slate-600 dark:text-slate-300 sm:text-base">{hero[2]}</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
            <div className="flex items-center gap-3 rounded-2xl bg-white/80 px-4 py-2 shadow-sm dark:bg-white/[0.06]">
              <span className="text-3xl font-bold text-slate-900 dark:text-white">{m.closed.length}<span className="text-base font-semibold text-slate-400"> / 20</span></span>
              <span className="text-left text-xs leading-tight text-slate-500">completed trades<br />toward the goal</span>
            </div>
            {role === "head" && (
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a stock (e.g. AAPL)" aria-label="Find a stock in the trade table" className="w-56 rounded-full border-2 border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-900 shadow-sm outline-none placeholder:text-slate-500 focus:border-brand dark:border-white/30 dark:bg-[#1B1E3A] dark:text-white dark:placeholder:text-slate-300" />
            )}
            <button onClick={load} title="Reload the latest numbers" className="rounded-full border border-white/80 bg-white/60 px-4 py-2.5 text-xs text-slate-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">↻ Updated {mounted && updated ? updated.toLocaleTimeString() : "…"}</button>
          </div>
          </div>
          <HeroDecor />
        </section>

        <main className="mx-auto max-w-7xl space-y-5 px-4 pb-8 sm:px-6">
          {/* live status strip */}
          {mounted && <div className="flex flex-wrap justify-center gap-2 text-xs">
            <Chip dot={isOpen ? "bg-emerald-500" : "bg-slate-400"} label={isOpen ? "US market is open" : "US market is closed"} tip="The US stock market is open Mon–Fri, 8:00 pm to 2:30 am Indian time. Orders placed while it is closed wait for the next open." />
            <Chip dot="bg-sky-400" label={`Agent last ran ${ago(lastRun)} · next run ${fmtWhen(nextRun)}`} tip="The AI agent wakes up automatically twice every US trading day (times shown in your local time). It reads the news, decides, trades and emails Karthik a short report. The committee test window is 14–18 Dec 2026." />
          </div>}

          {runMsg && <div role="status" className="rounded-xl bg-brand/10 px-4 py-3 text-sm text-brand">{runMsg}</div>}
          {data?.warnings?.length > 0 && (
            <div role="alert" className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-600 dark:text-amber-400">⚠ {data.warnings.join(" · ")}</div>
          )}

          <HowItWorks open={howOpen} setOpen={toggleHow} />

          {!data ? <Skeleton /> : role === "owner" ? <Owner m={m} /> : role === "head" ? <Head m={m} d={data} query={query} /> : <Family m={m} family={family} setFamily={setFamily} />}
        </main>
        <p className="mx-auto max-w-2xl px-6 pb-10 text-center text-xs text-slate-400">Paper trading only: practice money at real market prices. Nothing here is real money or investment advice.</p>
      </div>

      {tour && tourEl}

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

function HowItWorks({ open, setOpen, fixed = false }: { open: boolean; setOpen: (o: boolean) => void; fixed?: boolean }) {
  const steps = [
    { t: "1 · Read", d: "Every trading day the AI reads fresh company news and official SEC filings for 35 big US stocks." },
    { t: "2 · Decide", d: "It picks up to 6 stocks with a clear news reason and writes down why. On a quiet day it buys nothing." },
    { t: "3 · Stay safe", d: "Hard limits: no stock above 10% of the portfolio (max $4,500), 15% always kept in cash, sold within 3 trading days." },
    { t: "4 · Learn & report", d: "After each sale it trusts good news sources more and bad ones less, then emails Karthik what it did and why." },
  ];
  if (!open && !fixed) {
    return <button onClick={() => setOpen(true)} className="text-xs font-semibold text-brand hover:underline">ⓘ How does this system work?</button>;
  }
  return (
    <section aria-label="How the system works" className="rounded-2xl border border-brand/20 bg-brand/5 p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">How this system works, in 30 seconds</h2>
          <p className="text-xs text-slate-500">An AI agent trades a $100,000 practice portfolio for Anchorline Capital's 14 families, fully on its own.</p>
        </div>
        {!fixed && <button onClick={() => setOpen(false)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-500/10">Got it ✕</button>}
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

      <div data-tour="kpis" className="grid gap-4 sm:grid-cols-3">
        <Kpi label="Portfolio value" hint="Cash plus the current value of every stock held, in practice dollars. The portfolio started at $100,000." value={usd(m.equity)} sub={`${usd(gain)} since start`} trend={gain} data={m.eqSeries} color="#6C5DD3" />
        <Kpi label="Total return" hint="How much the portfolio has grown or shrunk since the start, as a percentage." value={pct(m.ret)} sub={`${m.closed.length} finished trades`} trend={m.ret} data={m.eqSeries.map((v: number) => ((v - START_EQUITY) / START_EQUITY) * 100)} color={m.ret >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Trades that made money" hint="Of the trades that have been bought AND sold, the share that ended in profit." value={m.closed.length ? `${m.winRate.toFixed(0)}%` : "—"} sub={m.closed.length ? `${m.wins} of ${m.closed.length}` : "No finished trades yet"} trend={m.closed.length ? m.winRate - 50 : undefined} data={m.winSeries} color="#FF754C" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Portfolio value over time" desc="Cash plus stocks, day by day." className="xl:col-span-3"><EquityChart data={m.history} /></Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Stocks held right now" desc="Bought and not sold yet." right={<InfoTip text="Stocks bought and not yet sold. 'Unrealized' is the profit or loss if they were sold at the current price." />} className="xl:col-span-2">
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
        <Card title="Pilot progress" desc="Goal: 20 completed trades." right={<InfoTip text="The oversight committee wants at least 20 completed trades (bought and sold) before it can judge the pilot." />}>
          <div className="space-y-4">
            <Progress value={m.closed.length} max={20} label="Completed trades (goal: 20)" />
            <div className="grid grid-cols-2 gap-3 text-center text-xs text-slate-500">
              <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-lg font-bold text-slate-900 dark:text-white">{m.open.length}</div>held now</div>
              <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-lg font-bold text-slate-900 dark:text-white">{usd(m.realized)}</div>locked-in profit</div>
            </div>
          </div>
        </Card>
      </div>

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
      <nav aria-label="Jump to a section" className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-slate-400">Jump to:</span>
        {([["emails", "Emails"], ["trades", "Trades"], ["rules", "Rules"], ["trust", "News trust"], ["cost", "AI cost"]] as const).map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-full bg-white/80 px-3 py-1.5 font-semibold text-brand shadow-sm hover:bg-brand hover:text-white dark:bg-white/[0.06]">{label}</a>
        ))}
      </nav>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Finished trades" hint="Trades that were bought and then sold. The committee needs at least 20." value={String(m.closed.length)} sub={`${m.open.length} still held`} data={m.cumPnl} color="#6C5DD3" />
        <Kpi label="Locked-in profit" hint="Profit or loss from trades that are finished (sold)." value={usd(m.realized)} trend={m.closed.length ? m.realized : undefined} sub={!m.closed.length ? "no finished trades yet" : m.realized > 0 ? "net gain" : m.realized < 0 ? "net loss" : "break-even"} data={m.cumPnl} color={m.realized >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Trades that made money" hint="Share of finished trades that ended in profit." value={m.closed.length ? `${m.winRate.toFixed(0)}%` : "—"} data={m.winSeries} color="#FF754C" />
        <Kpi label="AI running cost" hint="What the AI has cost so far (Gemini usage). Charged per word read and written." value={`$${total.toFixed(4)}`} sub={`${costs.length} day(s) of runs`} data={costs.map((c) => n(c.cost))} color="#3FD5E6" />
      </div>

      <EmailInbox emails={d.emails || []} />

      <Card
        id="trades"
        title="Every trade, and why it was made"
        desc="One line per trade. Click Why? to read the news, the AI's reason and why it was sold."
        right={
          <div className="flex gap-1 rounded-xl bg-slate-500/10 p-1 text-xs" role="group" aria-label="Filter trades">
            {([["ALL", "All"], ["OPEN", "Held now"], ["CLOSED", "Sold"]] as const).map(([f, label]) => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`rounded-lg px-3 py-1 font-semibold ${filter === f ? "bg-brand text-white" : "text-slate-500"}`}>{label}</button>
            ))}
          </div>
        }
      >
        {shown.length === 0 ? <Empty text={m.trades.length ? "No trades match this filter." : "No trades yet. The agent only buys when it has a clear news reason, so quiet days pass without a trade."} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="text-slate-400">
                <tr>
                  <th className="pb-2 pr-3 font-medium">Stock</th>
                  <th className="pb-2 pr-3 font-medium">Status</th>
                  <th className="pb-2 pr-3 font-medium">Bought at</th>
                  <th className="pb-2 pr-3 font-medium">Now / sold at</th>
                  <th className="pb-2 pr-3 font-medium">Profit / loss</th>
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
                        <td className="py-3.5 pr-3 text-sm font-bold">{t.symbol}</td>
                        <td className="pr-3"><Badge tone={st.tone}>{st.label}</Badge></td>
                        <td className="pr-3">{t.entry_price ? usd(n(t.entry_price)) : t.notional ? <span className="text-slate-400">order for {usd(n(t.notional), 0)}</span> : "—"}</td>
                        <td className="pr-3">{t.exit_price ? usd(n(t.exit_price)) : t.current_price ? usd(n(t.current_price)) : "—"}</td>
                        <td className={`pr-3 font-semibold ${n(t.pnl) > 0 ? "text-emerald-500" : n(t.pnl) < 0 ? "text-rose-500" : ""}`}>
                          {t.pnl != null ? usd(n(t.pnl)) : t.unrealized_pl != null ? <span className={n(t.unrealized_pl) >= 0 ? "text-emerald-500" : "text-rose-500"}>{usd(n(t.unrealized_pl))}<span className="block font-normal text-slate-400">so far</span></span> : "—"}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <button onClick={() => toggle(t.id)} aria-expanded={isOpen} className="rounded-lg px-2 py-1 font-semibold text-brand hover:bg-brand/10">{isOpen ? "Hide reason ▴" : "Why? ▾"}</button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-500/5">
                          <td colSpan={6} className="px-4 py-3">
                            <div className="grid gap-3 text-sm sm:grid-cols-2">
                              <div>
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">The news that triggered it</div>
                                <div className="mt-1 text-slate-700 dark:text-slate-200">{t.news_headline}</div>
                                {t.news_url && <a href={t.news_url} target="_blank" rel="noreferrer" className="mt-1 inline-block font-semibold text-brand hover:underline">Open the news article ↗</a>}
                              </div>
                              <div>
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">The AI's written reason</div>
                                <div className="mt-1 text-slate-700 dark:text-slate-200">{t.reasoning}</div>
                                <div className="mt-2 text-slate-500">Source: {t.news_source} (trust {n(t.trust_score).toFixed(2)}) · held {t.trading_days_held} trading day(s)</div>
                                {t.exit_reason && <div className="mt-1 text-slate-500"><b>Why it was sold:</b> {t.exit_reason}</div>}
                              </div>
                            </div>
                          </td>
                        </tr>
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
        <Card id="rules" title="Rules the system follows" desc="Safety limits, plus anything Karthik changed by email." right={<InfoTip text="Emailed changes are picked up at the agent's next run and show a purple 'set by email' tag." />}>
          <ul className="divide-y divide-slate-500/10 text-sm">
            {(d.rules || []).map((r: any) => {
              const meta = RULE_LABELS[r.rule_key];
              const raw = String(r.rule_value ?? "");
              const byEmail = r.raw_instruction && r.raw_instruction !== "default" && r.raw_instruction !== "executed and cleared";
              return (
                <li key={r.rule_key} className="flex items-start justify-between gap-3 py-2.5">
                  <span className="flex items-center gap-1 text-slate-500">{meta?.label || r.rule_key}{meta && <InfoTip text={meta.hint} />}</span>
                  <span className="text-right font-semibold">
                    {raw ? (meta?.fmt ? meta.fmt(raw) : raw) : "—"}
                    {byEmail && <span className="ml-2 align-middle"><Badge tone="purple">set by email</Badge></span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card id="trust" title="News source trust" desc="Sources that led to winning trades are trusted more, losing ones less.">
          {(d.trust || []).length === 0 ? <p className="text-sm text-slate-500">Every source starts at 1.00. Scores change after trades are sold: up 0.10 if the trade made money, down 0.15 if it lost.</p> : (
            <ul className="divide-y divide-slate-500/10 text-sm">{d.trust.map((s: any) => (
              <li key={s.source_name} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0 truncate font-semibold">{s.source_name}</span>
                <span className="shrink-0 text-xs text-slate-500">{s.winning_trades} of {s.total_trades} won <span className="ml-2 rounded-full bg-brand/10 px-2.5 py-1 text-sm font-bold text-brand">{n(s.trust_score).toFixed(2)}</span></span>
              </li>
            ))}</ul>
          )}
        </Card>
      </div>

      <Card id="cost" title="Daily AI cost" desc="What the AI costs per day to run." right={<InfoTip text="What it costs per day to run the AI: $0.75 per million words read and $3.75 per million words written." />}>
        <Bars data={costs.map((c) => ({ date: c.run_date, cost: n(c.cost) }))} dataKey="cost" xKey="date" fmt={(v) => `$${v.toFixed(4)}`} color="#3FD5E6" />
      </Card>

      <details className="group rounded-3xl border border-white/80 bg-white/80 p-5 shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white"><span className="h-5 w-1.5 rounded-full bg-brand" />Technical log: agent runs <span className="text-xs font-normal text-slate-400">({(d.runs || []).length})</span></span>
          <span className="text-xs font-semibold text-brand group-open:hidden">Show ▾</span><span className="hidden text-xs font-semibold text-brand group-open:inline">Hide ▴</span>
        </summary>
        <p className="mb-3 mt-1 pl-3.5 text-xs text-slate-500">One row each time the agent woke up, with the AI usage and cost of that run.</p>
        {(d.runs || []).length === 0 ? <Empty text="No runs yet." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-xs">
              <thead className="text-left text-slate-400"><tr><th className="pb-2">When</th><th>What happened</th><th>AI usage (in / out)</th><th className="text-right">Cost</th></tr></thead>
              <tbody className="divide-y divide-slate-500/10">{d.runs.map((r: any) => <tr key={r.id}><td className="py-2 pr-3">{new Date(r.created_at).toLocaleString()}</td><td className="pr-3">{r.summary}</td><td className="pr-3">{r.input_tokens} / {r.output_tokens}</td><td className="text-right">${n(r.cost).toFixed(4)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </details>
    </>
  );
}

function Family({ m, family, setFamily }: { m: any; family: number; setFamily: (n: number) => void }) {
  const share = FAMILY_SHARES[family - 1] ?? 1 / 14;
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
          <InfoTip text="The 14 families hold different stakes in the same pooled portfolio (from 3% to 12%). The brief does not give the real stakes, so these are example values. Every number here is the whole portfolio times this family's stake." />
          <span className="rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold text-brand">Stake {(share * 100).toFixed(0)}% · example value</span>
        </div>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
          {label}'s share is worth <b>{usd(fEquity)}</b>, which is {net >= 0 ? "up" : "down"} <b>{usd(Math.abs(net))}</b> ({pct(m.ret)}) since the start of the pilot.
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`${label} value`} hint="Your family's stake in the portfolio, in practice dollars." value={usd(fEquity)} sub={`started at ${usd(START_EQUITY * share)}`} data={m.eqSeries.map((v: number) => v * share)} color="#6C5DD3" />
        <Kpi label="Profit / loss" hint="How much your family's share has gained or lost since the start." value={usd(net)} sub={pct(m.ret)} trend={net} data={m.eqSeries.map((v: number) => (v - START_EQUITY) * share)} color={net >= 0 ? "#2FCB8E" : "#EA3E50"} />
        <Kpi label="Cash share" hint="The part of your family's share not invested right now." value={usd(fCash)} data={m.cashSeries.map((v: number) => v * share)} color="#3FD5E6" />
        <Kpi label="Locked-in profit" hint="Profit or loss from trades that have been bought and sold." value={usd(m.realized * share)} sub={`${m.closed.length} finished trades`} trend={m.closed.length ? m.realized : undefined} data={m.cumPnl.map((v: number) => v * share)} color="#FF754C" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="What your family owns" desc="Your stake in every stock held." className="xl:col-span-2">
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
        <Card title="Where your family's money is" desc="Stocks versus cash."><Donut data={[...holdings, { name: "Cash", value: fCash }]} center={label} /></Card>
      </div>
      <Card title={`${label} value over time`}><EquityChart data={m.history.map((h: any) => ({ date: h.date, equity: h.equity * share }))} /></Card>
    </>
  );
}

function HeroDecor({ compact = false }: { compact?: boolean }) {
  const [mx, setMx] = useState<number | null>(null);
  const sc = compact ? 0.7 : 1;
  const pins: [number, number, number][] = [[4, 40, 30], [10, 70, 70], [17, 34, 20], [24, 56, 56], [31, 80, 24], [38, 44, 64], [46, 66, 30], [54, 38, 58], [61, 84, 22], [69, 48, 62], [76, 72, 32], [83, 40, 54], [90, 62, 26], [96, 36, 60]];
  const tiles: [number, number, number, number][] = [[4, 55, 18, 16], [26, 30, 16, 14], [48, 62, 20, 16], [68, 24, 16, 14], [80, 58, 16, 16]];
  const labels: [string, number, number][] = [["+1.21%", 9, 100], ["+0.81%", 27, 118], ["+2.36%", 76, 104], ["+0.64%", 91, 120]];
  const fade = "linear-gradient(to top, black 40%, transparent 100%)";
  return (
    <div
      aria-hidden="true"
      onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMx(((e.clientX - r.left) / r.width) * 100); }}
      onMouseLeave={() => setMx(null)}
      className={`relative mx-auto max-w-7xl overflow-hidden ${compact ? "h-32" : "h-44"}`}
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      <div className="absolute inset-x-[-25%] bottom-[-20px] h-52 origin-bottom" style={{ transform: "perspective(520px) rotateX(62deg)", backgroundImage: "linear-gradient(rgba(108,93,211,.22) 1px, transparent 1px), linear-gradient(90deg, rgba(108,93,211,.22) 1px, transparent 1px)", backgroundSize: "70px 70px" }}>
        {tiles.map(([l, t, w, hh], k) => <div key={k} className="absolute bg-brand/20" style={{ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${hh}%` }} />)}
      </div>
      {pins.map(([l, hh, bt], k) => {
        const boost = mx == null ? 0 : Math.max(0, 1 - Math.abs(l - mx) / 12);
        const val = (((k * 37) % 30) / 10 + 0.2).toFixed(1);
        return (
          <span key={k} className="anim absolute w-px origin-bottom bg-gradient-to-b from-brand to-transparent" style={{ animation: `pinPulse ${3 + (k % 4) * 0.5}s ease-in-out ${k * 0.25}s infinite`, left: `${l}%`, bottom: bt * sc, height: hh * sc * (1 + boost * 0.9), opacity: 0.6 + boost * 0.4, transition: "height .25s ease, opacity .25s ease" }}>
            <span className="absolute -left-[2px] -top-[2px] rounded-full bg-brand" style={{ width: 5 + boost * 5, height: 5 + boost * 5, marginLeft: -boost * 2.5, marginTop: -boost * 2.5, boxShadow: boost > 0.3 ? "0 0 12px 3px rgba(108,93,211,.7)" : "none", transition: "all .2s" }} />
            {boost > 0.55 && <span className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-brand px-1.5 py-0.5 text-[10px] font-bold text-white shadow">+{val}%</span>}
          </span>
        );
      })}
      {labels.map(([t, l, bt]) => <span key={t} className="anim absolute text-xs font-semibold text-brand/40" style={{ left: `${l}%`, bottom: bt * sc, animation: "floatY 5s ease-in-out infinite" }}>{t}</span>)}
    </div>
  );
}

function Ticker({ trades }: { trades: any[] }) {
  const items = trades.slice(0, 12).map((t) => {
    const sold = t.status === "CLOSED";
    const v = sold ? n(t.pnl) : n(t.unrealized_pl);
    return { k: t.id, sym: t.symbol, txt: sold ? `sold ${v >= 0 ? "+" : "-"}${usd(Math.abs(v))}` : t.entry_price ? `holding ${v >= 0 ? "+" : "-"}${usd(Math.abs(v))}` : "queued", up: v >= 0 };
  });
  if (!items.length) return null;
  const row = items.map((i) => (
    <span key={i.k} className="mx-5 inline-flex items-center gap-2 text-xs"><b className="text-slate-800 dark:text-white">{i.sym}</b><span className={i.up ? "text-emerald-500" : "text-rose-500"}>{i.up ? "▲" : "▼"} {i.txt}</span></span>
  ));
  const edge = "linear-gradient(to right, transparent, black 8%, black 92%, transparent)";
  return (
    <div className="mx-auto max-w-4xl overflow-hidden rounded-full border border-white/80 bg-white/70 py-2 backdrop-blur dark:border-white/10 dark:bg-white/[0.05]" style={{ maskImage: edge, WebkitMaskImage: edge }} aria-label="Latest trades">
      <div className="anim flex w-max whitespace-nowrap hover:[animation-play-state:paused]" style={{ animation: `marquee ${Math.max(20, items.length * 4)}s linear infinite` }}>
        <div className="flex">{row}</div><div className="flex" aria-hidden="true">{row}</div>
      </div>
    </div>
  );
}

function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(0);
  const ref = useRef(0);
  useEffect(() => {
    const from = ref.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const val = from + (target - from) * (1 - Math.pow(1 - p, 3));
      ref.current = val;
      setV(val);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

const shortWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
function parseAction(e: any): { summary?: string; changes: { key: string; value: string }[]; counts?: { bought: number; sold: number } } {
  try {
    if (e.direction === "INBOUND") {
      const p = JSON.parse(e.parsed_action || "{}");
      return { summary: p.summary, changes: (p.updated_rules || []).map((u: any) => ({ key: u.key ?? u.rule_key, value: String(u.value ?? u.rule_value ?? "") })) };
    }
    const mm = /(\d+) opened, (\d+) closed/.exec(e.parsed_action || "");
    return { changes: [], counts: mm ? { bought: Number(mm[1]), sold: Number(mm[2]) } : undefined };
  } catch {
    return { changes: [] };
  }
}

function EmailInbox({ emails }: { emails: any[] }) {
  const [tab, setTab] = useState<"all" | "in" | "out">("all");
  const [sel, setSel] = useState<number | null>(null);
  const ins = emails.filter((e) => e.direction === "INBOUND");
  const outs = emails.filter((e) => e.direction !== "INBOUND");
  const list = tab === "in" ? ins : tab === "out" ? outs : emails;
  const open = list.find((e) => e.id === sel) || list[0];
  const act = open ? parseAction(open) : null;
  const tabs = [["all", "All", emails.length], ["in", "Karthik's instructions", ins.length], ["out", "Daily reports", outs.length]] as const;
  return (
    <Card id="emails" title="Emails" desc="What Karthik told the system, and the daily reports it sent back." right={<InfoTip text="Left: every email the system received from Karthik or sent as a daily report. Click one to read it. For Karthik's instructions you also see how the system understood them and which rules changed." />}>
      <div className="mb-3 flex flex-wrap gap-1 rounded-full bg-slate-500/10 p-1 text-xs" role="tablist" aria-label="Email filter">
        {tabs.map(([k, label, c]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setSel(null); }} className={`rounded-full px-3 py-1.5 font-semibold ${tab === k ? "bg-brand text-white shadow" : "text-slate-500"}`}>{label} <span className="opacity-70">{c}</span></button>
        ))}
      </div>
      {list.length === 0 ? (
        <div className="rounded-2xl bg-slate-500/5 px-4 py-8 text-center text-sm text-slate-500">
          {tab === "out" || emails.length === 0 && tab === "all" ? "No emails yet. The daily report is sent after every trading day." : (
            <>
              <div className="font-semibold text-slate-700 dark:text-slate-200">No instructions from Karthik yet</div>
              <div className="mt-1">When he emails a rule change, for example "sell all AVGO" or "no more than 5% in one stock", it shows up here with what the system understood. It is applied at the agent's next run.</div>
            </>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <ul className="max-h-72 space-y-1 overflow-y-auto lg:col-span-2 lg:max-h-96">
            {list.map((e) => {
              const inb = e.direction === "INBOUND";
              const on = open && open.id === e.id;
              return (
                <li key={e.id}>
                  <button onClick={() => setSel(e.id)} aria-current={on} className={`flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left transition ${on ? "bg-brand/10 ring-1 ring-brand/30" : "hover:bg-slate-500/10"}`}>
                    <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold ${inb ? "bg-brand text-white" : "bg-slate-500/15 text-slate-500"}`}>{inb ? "↓" : "↑"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2"><span className="truncate text-sm font-semibold">{inb ? e.subject : String(e.subject).replace(/^Anchorline Pilot Daily Report — /, "Daily report · ").replace(/^Daily report · (\d{4})-(\d{2})-(\d{2})/, (_m: string, y: string, mo: string, d: string) => `Daily report · ${d}/${mo}`)}</span><span className="shrink-0 text-[11px] text-slate-400">{shortWhen(e.created_at)}</span></span>
                      <span className="block truncate text-xs text-slate-500">{inb ? "From Karthik · " + String(e.body).replace(/\s+/g, " ").slice(0, 60) : (/Equity: (\$[\d,.]+)/.exec(e.body)?.[0] ?? "Sent by the system") + (/(\d+) bought, (\d+) sold/.exec(e.subject) ? " · " + /(\d+) bought, (\d+) sold/.exec(e.subject)![0] : "")}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {open && act && (
            <article className="rounded-2xl bg-slate-500/5 p-4 lg:col-span-3" aria-label="Selected email">
              <div className="flex flex-wrap items-center gap-2"><Badge tone={open.direction === "INBOUND" ? "purple" : "gray"}>{open.direction === "INBOUND" ? "Received from Karthik" : "Daily report sent"}</Badge><span className="text-xs text-slate-400">{new Date(open.created_at).toLocaleString()}</span></div>
              <h4 className="mt-2 text-base font-bold text-slate-900 dark:text-white">{open.subject}</h4>
              {open.direction === "INBOUND" ? (
                <div className="mt-3 rounded-xl border border-brand/20 bg-brand/5 p-3 text-sm">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-brand">What the system understood</div>
                  <p className="mt-1 text-slate-700 dark:text-slate-200">{act.summary || "No summary."}</p>
                  {act.changes.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-2">{act.changes.map((c) => { const meta = RULE_LABELS[c.key]; return <span key={c.key} className="rounded-full bg-brand px-3 py-1 text-xs font-semibold text-white">{meta?.label || c.key}: {meta?.fmt ? meta.fmt(c.value) : c.value || "cleared"}</span>; })}</div>
                  ) : <p className="mt-1 text-xs text-slate-500">No rules were changed.</p>}
                </div>
              ) : act.counts && (
                <div className="mt-3 flex gap-2 text-xs font-semibold"><span className="rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-600">{act.counts.bought} bought</span><span className="rounded-full bg-rose-500/15 px-3 py-1 text-rose-500">{act.counts.sold} sold</span></div>
              )}
              <pre className="mt-3 max-h-64 overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-600 dark:text-slate-300">{open.body}</pre>
            </article>
          )}
        </div>
      )}
    </Card>
  );
}

function Cover({ m, d, dark, setDark, goto, mounted, isOpen, lastRun, nextRun, onReplay, onTour }: any) {
  const emails = (d?.emails || []).length;
  const cEq = useCountUp(m.equity);
  const cClosed = useCountUp(m.closed.length, 700);
  const tilt = (e: React.MouseEvent<HTMLButtonElement>) => { const el = e.currentTarget; const r = el.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - 0.5; const y = (e.clientY - r.top) / r.height - 0.5; el.style.transform = `perspective(900px) rotateX(${-y * 7}deg) rotateY(${x * 9}deg) translateY(-4px)`; };
  const untilt = (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.transform = ""; };
  const stats: Record<Role, { big: string; small: string }> = {
    owner: { big: usd(cEq), small: `${pct(m.ret)} since the start` },
    head: { big: `${Math.round(cClosed)} / 20`, small: `trades completed · ${emails} emails` },
    family: { big: "14 families", small: "each with its own stake in the portfolio" },
  };
  const what: Record<Role, string> = {
    owner: "The big picture: how much the portfolio is worth, whether it is up or down, and what is held right now.",
    head: "The full detail: every trade with its news reason, Karthik's emails, the rules in force and the daily AI cost.",
    family: "Your family's own share: its value, profit or loss, and the stocks it owns. Choose from 14 families.",
  };
  return (
    <div className="min-h-screen overflow-x-clip text-slate-800 dark:text-slate-100">
      <div className="px-3 pt-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <div className="text-base font-extrabold tracking-tight text-brand sm:text-lg">ANCHORLINE<span className="ml-1 text-[10px] font-semibold tracking-[0.3em] text-slate-400">CAPITAL</span></div>
          <div className="flex items-center gap-2">
            <button onClick={onTour} className="rounded-full border border-white/80 bg-white/80 px-4 py-2 text-xs font-semibold text-brand shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.06] dark:shadow-none">? Take the tour</button>
            <button onClick={() => setDark(!dark)} aria-label="Toggle dark or light mode" title={dark ? "Switch to light mode" : "Switch to dark mode"} className="grid h-10 w-10 place-items-center rounded-full border border-white/80 bg-white/80 text-base shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.06] dark:shadow-none">{dark ? "☀" : "☾"}</button>
          </div>
        </div>
      </div>

      <section className="mx-auto max-w-4xl px-4 pb-8 pt-10 text-center sm:pt-16">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-1.5 text-xs font-semibold text-slate-700 shadow-sm dark:bg-white/10 dark:text-slate-200"><span className="h-2 w-2 rounded-full bg-brand" />AI-run paper trading pilot · 14–18 Dec 2026</span>
        <h1 className="mt-5 text-4xl font-bold leading-tight tracking-tight text-slate-900 dark:text-white sm:text-6xl">An AI that trades the news, <span className="text-brand">and shows its work</span></h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm text-slate-600 dark:text-slate-300 sm:text-base">Anchorline Capital's agent manages a $100,000 practice portfolio for 14 client families. Every trade has a written reason and a news link. Choose your view to begin.</p>
      </section>

      <HeroDecor compact />

      <main className="mx-auto max-w-6xl space-y-8 px-4 pb-4 sm:px-6">
        <Ticker trades={d?.trades || []} />
        <div data-tour="cards" className="grid gap-5 md:grid-cols-3">
          {ROLES.map((r, i) => (
            <button key={r.id} onClick={() => goto(r.id)} onMouseMove={tilt} onMouseLeave={untilt} className="group flex flex-col rounded-3xl border border-white/80 bg-white/80 p-6 text-left shadow-lg shadow-brand/5 backdrop-blur transition-[box-shadow,border-color] duration-200 hover:shadow-xl hover:shadow-brand/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none dark:hover:border-brand/50">
              <div className="flex items-start justify-between">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand text-white shadow-lg shadow-brand/30"><Icon d={r.icon} className="h-6 w-6" /></span>
                <span className="text-sm font-bold text-slate-300 dark:text-white/20">0{i + 1}</span>
              </div>
              <div className="mt-5 text-xl font-bold text-slate-900 dark:text-white">{r.name}</div>
              <div className="text-xs font-semibold uppercase tracking-wide text-brand">{r.sub}</div>
              <p className="mt-3 flex-1 text-sm text-slate-600 dark:text-slate-300">{what[r.id as Role]}</p>
              <div className="mt-5 rounded-2xl bg-slate-500/10 px-4 py-3">
                <div className="text-2xl font-bold text-slate-900 dark:text-white">{d ? stats[r.id as Role].big : "…"}</div>
                <div className="text-xs text-slate-500">{d ? stats[r.id as Role].small : "loading"}</div>
              </div>
              <span className="mt-4 text-sm font-semibold text-brand">Open this view <span className="inline-block transition group-hover:translate-x-1">→</span></span>
            </button>
          ))}
        </div>

        {mounted && (
          <div className="flex flex-wrap justify-center gap-2 text-xs">
            <Chip dot={isOpen ? "bg-emerald-500" : "bg-slate-400"} label={isOpen ? "US market is open" : "US market is closed"} tip="The US stock market is open Mon–Fri, 8:00 pm to 2:30 am Indian time." />
            <Chip dot="bg-sky-400" label={`Agent last ran ${ago(lastRun)} · next run ${fmtWhen(nextRun)}`} tip="The agent wakes up automatically twice every US trading day (times in your local time)." />
          </div>
        )}

        <HowItWorks open fixed setOpen={() => {}} />
      </main>

      <p className="mx-auto max-w-2xl px-6 pb-10 text-center text-xs text-slate-400">Paper trading only: practice money at real market prices. Nothing here is real money or investment advice. <button onClick={onReplay} className="font-semibold text-brand hover:underline">▶ Replay intro</button></p>
    </div>
  );
}

function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const t1 = setTimeout(() => setLeaving(true), 3000);
    const t2 = setTimeout(onDone, 3600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [onDone]);
  const skip = () => { setLeaving(true); setTimeout(onDone, 450); };
  const word = "ANCHORLINE".split("");
  return (
    <div role="presentation" onClick={skip} onKeyDown={skip} className="fixed inset-0 z-[100] flex cursor-pointer flex-col items-center justify-center bg-[#070816] text-white transition-all duration-500 ease-out" style={{ opacity: leaving ? 0 : 1, transform: leaving ? "scale(1.08)" : "none", backgroundColor: "#070816", backgroundImage: "radial-gradient(700px 420px at 50% 45%, rgba(108,93,211,0.35), rgba(108,93,211,0) 70%)" }}>
      <div className="relative flex flex-col items-center">
        <div className="w-px origin-top bg-gradient-to-b from-transparent via-[#8E80F0] to-[#8E80F0]" style={{ height: 130, animation: "introLine .8s cubic-bezier(.3,.7,.2,1) both" }} />
        <div className="relative -mt-[5px]">
          <span className="absolute left-1/2 top-1/2 -ml-4 -mt-4 h-8 w-8 rounded-full border border-[#8E80F0]" style={{ animation: "introRing 1.2s ease-out .85s both" }} />
          <span className="absolute left-1/2 top-1/2 -ml-4 -mt-4 h-8 w-8 rounded-full border border-[#8E80F0]" style={{ animation: "introRing 1.2s ease-out 1.1s both" }} />
          <span className="block h-[10px] w-[10px] rounded-full bg-[#8E80F0]" style={{ boxShadow: "0 0 24px 6px rgba(142,128,240,.8)", animation: "introDot .5s ease-out .75s both" }} />
        </div>
        <div className="mt-8 flex text-3xl font-extrabold tracking-[0.18em] sm:text-5xl" aria-label="Anchorline Capital">
          {word.map((ch, i) => <span key={i} style={{ animation: `introLetter .6s ease-out ${1.25 + i * 0.07}s both` }}>{ch}</span>)}
        </div>
        <div className="mt-3 text-xs font-semibold tracking-[0.55em] text-[#8E80F0] sm:text-sm" style={{ animation: "introFade .8s ease-out 2.1s both" }}>CAPITAL</div>
        <div className="mt-6 text-xs text-slate-400" style={{ animation: "introFade .8s ease-out 2.3s both" }}>An AI that trades the news</div>
      </div>
      <div className="absolute bottom-6 text-[11px] text-slate-500">Click anywhere to skip</div>
    </div>
  );
}

const TOUR: { role: Role | null; sel?: string; t: string; b: string }[] = [
  { role: null, t: "Welcome to Anchorline Capital", b: "A one-minute tour. We'll visit each view so you know where everything is. Press Next, or Skip any time." },
  { role: null, sel: '[data-tour="cards"]', t: "Pick your view", b: "Three views, one per person: the owner, the investment head and the client families. Click a card to open it." },
  { role: "owner", sel: '[data-tour="kpis"]', t: "Owner view: the big picture", b: "Portfolio value, total return and how many trades made money. Hover any ⓘ for a plain-English explanation." },
  { role: "owner", sel: '[data-tour="nav"]', t: "Switch views any time", b: "These tabs jump between the three views. The ⌂ icon takes you back to the start page." },
  { role: "owner", sel: '[data-tour="run"]', t: "Run the agent by hand", b: "The agent already runs twice every US trading day. This button runs it right now, after asking you to confirm." },
  { role: "head", sel: "#emails", t: "Karthik: emails", b: "Instructions from Karthik and the daily reports sent back. Click an email to read it and see how the system understood it." },
  { role: "head", sel: "#trades", t: "Every trade, with its reason", b: "One line per trade. Click Why? to see the news, the AI's reason and why it was sold." },
  { role: "family", sel: "#fam", t: "Client families", b: "Choose one of the 14 families to see its own stake: value, profit and holdings (stakes are example values)." },
  { role: null, t: "You're all set", b: "Replay this tour any time with the ? button or 'Take the tour' on the start page." },
];

function Tour({ i, setI, role, goto, onClose }: { i: number; setI: (n: number) => void; role: Role | null; goto: (r: Role | null) => void; onClose: (done: boolean) => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [glide, setGlide] = useState(true);
  const [ph, setPh] = useState(190);
  const box = useRef<HTMLDivElement>(null);
  const st = TOUR[i];
  const last = i === TOUR.length - 1;
  useEffect(() => { if (role !== st.role) goto(st.role); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setGlide(true);
    const g = setTimeout(() => setGlide(false), 800);
    if (box.current) setPh(box.current.offsetHeight);
    if (!st.sel) { setRect(null); return () => clearTimeout(g); }
    let raf = 0, stop = false, scrolled = false, el: HTMLElement | null = null;
    const loop = () => {
      if (stop) return;
      if (!el) el = document.querySelector(st.sel!) as HTMLElement | null;
      if (el) {
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight;
        if (!scrolled) {
          scrolled = true;
          const tall = r.height > vh * 0.4;
          const h = Math.min(r.height, vh * 0.32);
          window.scrollTo({ top: window.scrollY + r.top - (tall ? 150 : (vh - h) / 2), behavior: "smooth" });
        }
        setRect((p) => (p && Math.abs(p.top - r.top) < 0.5 && Math.abs(p.left - r.left) < 0.5 && Math.abs(p.width - r.width) < 0.5 && Math.abs(p.height - r.height) < 0.5 ? p : r));
      }
      raf = requestAnimationFrame(loop);
    };
    const t = setTimeout(() => { raf = requestAnimationFrame(loop); }, 350);
    return () => { stop = true; clearTimeout(t); clearTimeout(g); cancelAnimationFrame(raf); };
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (box.current) setPh(box.current.offsetHeight); });

  const vw = window.innerWidth, vh = window.innerHeight, small = vw < 640;
  const W = small ? vw - 24 : 340, H = ph;
  const hl = rect && st.sel
    ? { top: rect.top - 8, left: rect.left - 8, width: rect.width + 16, height: Math.min(rect.height, vh * 0.32) + 16 }
    : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
  let top: number, left: number;
  if (!rect || !st.sel) { top = (vh - H) / 2; left = (vw - W) / 2; }
  else {
    const cx = hl.left + hl.width / 2;
    const clampL = (x: number) => Math.min(Math.max(12, x), vw - W - 12);
    const fits = (t: number, l: number) => t >= 12 && l >= 12 && t + H <= vh - 12 && l + W <= vw - 12;
    const cand: [number, number][] = [[hl.top + hl.height + 14, clampL(cx - W / 2)], [hl.top - 14 - H, clampL(cx - W / 2)]];
    if (!small) {
      const mid = Math.min(Math.max(12, hl.top + hl.height / 2 - H / 2), vh - H - 12);
      cand.push([mid, hl.left + hl.width + 14], [mid, hl.left - 14 - W]);
    }
    const pick = cand.find(([t, l]) => fits(t, l));
    if (pick) [top, left] = pick;
    else { top = vh - (hl.top + hl.height) >= hl.top ? vh - H - 12 : 12; left = clampL(cx - W / 2); }
  }
  const ease = "cubic-bezier(.4,0,.2,1)";
  return (
    <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label="Guided tour">
      <div className="absolute inset-0" />
      <div className="pointer-events-none fixed rounded-3xl" style={{ top: hl.top, left: hl.left, width: hl.width, height: hl.height, boxShadow: "0 0 0 9999px rgba(7,8,22,.66)", border: rect && st.sel ? "2px solid #6C5DD3" : "2px solid transparent", transition: glide ? `all .5s ${ease}` : "none" }} />
      <div ref={box} className="fixed rounded-2xl bg-white p-5 text-slate-800 shadow-2xl dark:bg-[#1B1E3A] dark:text-slate-100" style={{ top, left, width: W, transition: `top .5s ${ease}, left .5s ${ease}` }}>
        <div key={i} style={{ animation: "introFade .35s ease-out both" }}>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-brand">Step {i + 1} of {TOUR.length}</div>
          <h2 className="mt-1 text-base font-bold">{st.t}</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{st.b}</p>
        </div>
        <div className="mt-4 flex items-center justify-between">
          <button onClick={() => onClose(false)} className="text-xs font-semibold text-slate-400 hover:text-slate-600">Skip</button>
          <div className="flex gap-2">
            {i > 0 && <button onClick={() => setI(i - 1)} className="rounded-full px-4 py-2 text-sm font-semibold text-slate-500 hover:bg-slate-500/10">Back</button>}
            <button onClick={() => (last ? onClose(true) : setI(i + 1))} className="rounded-full bg-brand px-5 py-2 text-sm font-semibold text-white shadow-lg shadow-brand/30">{last ? "Done" : "Next"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
