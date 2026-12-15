"use client";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const usd = (n: number | null | undefined, d = 2) =>
  n == null || Number.isNaN(n) ? "—" : (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const pct = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);
export const PALETTE = ["#6C5DD3", "#FF754C", "#3FD5E6", "#EA3E50", "#4F8BFF", "#F5B83D", "#2FCB8E", "#B06AB3"];

export function Card({ title, desc, id, children, className = "", right }: { title?: string; desc?: string; id?: string; children: React.ReactNode; className?: string; right?: React.ReactNode }) {
  return (
    <div id={id} className={`min-w-0 scroll-mt-28 rounded-3xl border border-white/80 bg-white/80 p-5 shadow-lg shadow-brand/5 backdrop-blur dark:border-white/10 dark:bg-white/[0.04] dark:shadow-none ${className}`}>
      {(title || right) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white"><span className="h-5 w-1.5 shrink-0 rounded-full bg-brand" />{title}</h3>
            {desc && <p className="mt-1 pl-3.5 text-xs text-slate-500">{desc}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

export function Kpi({ label, value, sub, trend, data, color, hint }: { label: string; value: string; sub?: string; trend?: number; data: number[]; color: string; hint?: string }) {
  const pts = data.length > 1 ? data.map((v, i) => ({ i, v })) : [{ i: 0, v: 0 }, { i: 1, v: 0 }];
  const id = `g${color.replace("#", "")}${label.replace(/\W/g, "")}`;
  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">{label}{hint && <InfoTip text={hint} />}</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">{value}</div>
          {sub && (
            <div className={`mt-1 text-xs font-medium ${!trend ? "text-slate-500" : trend > 0 ? "text-emerald-500" : "text-rose-500"}`}>
              {!!trend && (trend > 0 ? "▲ " : "▼ ")}
              {sub}
            </div>
          )}
        </div>
        <div className="h-14 w-28">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={pts}>
              <defs>
                <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.45} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area type="monotone" dataKey="v" stroke={color} strokeWidth={2} fill={`url(#${id})`} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </Card>
  );
}

export function EquityChart({ data }: { data: { date: string; equity: number }[] }) {
  if (data.length < 1) return <Empty text="Equity history appears after the first trading day." />;
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="eq" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6C5DD3" stopOpacity={0.5} />
              <stop offset="100%" stopColor="#6C5DD3" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} />
          <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => "$" + Math.round(Number(v)).toLocaleString()} />
          <Tooltip formatter={(v) => usd(Number(v))} contentStyle={{ borderRadius: 12, border: "none", background: "#1B1E3A", color: "#fff", boxShadow: "0 8px 24px rgba(0,0,0,.25)" }} labelStyle={{ color: "#cbd5e1", fontWeight: 600 }} itemStyle={{ color: "#fff" }} />
          <Area type="monotone" dataKey="equity" stroke="#6C5DD3" strokeWidth={2.5} fill="url(#eq)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Donut({ data, center }: { data: { name: string; value: number }[]; center?: string }) {
  const clean = data.filter((d) => d.value > 0);
  if (!clean.length) return <Empty text="Nothing allocated yet." />;
  const total = clean.reduce((s, d) => s + d.value, 0);
  return (
    <div>
      <div className="relative h-48">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={clean} dataKey="value" nameKey="name" innerRadius={58} outerRadius={82} paddingAngle={2} stroke="none">
              {clean.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
            </Pie>
            <Tooltip formatter={(v) => usd(Number(v))} contentStyle={{ borderRadius: 12, border: "none", background: "#1B1E3A", color: "#fff", boxShadow: "0 8px 24px rgba(0,0,0,.25)" }} labelStyle={{ color: "#cbd5e1", fontWeight: 600 }} itemStyle={{ color: "#fff" }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xs text-slate-500">{center ?? "Total"}</span>
          <span className="text-lg font-bold text-slate-900 dark:text-white">{usd(total, 0)}</span>
        </div>
      </div>
      <ul className="mt-2 space-y-1 text-xs">
        {clean.map((d, i) => (
          <li key={d.name} className="flex items-center justify-between text-slate-600 dark:text-slate-300">
            <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />{d.name}</span>
            <span>{usd(d.value, 0)} · {((d.value / total) * 100).toFixed(0)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Bars({ data, dataKey, xKey, fmt, color = "#6C5DD3" }: { data: any[]; dataKey: string; xKey: string; fmt?: (v: number) => string; color?: string }) {
  if (!data.length) return <Empty text="No data yet." />;
  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} />
          <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} width={56} tickFormatter={(v) => (fmt ? fmt(Number(v)) : String(v))} />
          <Tooltip cursor={{ fill: "rgba(108,93,211,0.07)", stroke: "rgba(108,93,211,0.35)", strokeWidth: 1, radius: 10 }} formatter={(v) => (fmt ? fmt(Number(v)) : String(v))} contentStyle={{ borderRadius: 12, border: "none", background: "#1B1E3A", color: "#fff", boxShadow: "0 8px 24px rgba(0,0,0,.25)" }} labelStyle={{ color: "#cbd5e1", fontWeight: 600 }} itemStyle={{ color: "#fff" }} />
          <Bar dataKey={dataKey} radius={[6, 6, 0, 0]}>
            {data.map((d, i) => <Cell key={i} fill={dataKey === "pnl" && d.pnl < 0 ? "#EA3E50" : color} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="flex h-32 items-center justify-center text-center text-sm text-slate-400">{text}</div>;
}

export function Badge({ children, tone }: { children: React.ReactNode; tone: "green" | "red" | "purple" | "gray" }) {
  const t = { green: "bg-emerald-500/15 text-emerald-500", red: "bg-rose-500/15 text-rose-500", purple: "bg-brand/15 text-brand", gray: "bg-slate-500/15 text-slate-500" }[tone];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${t}`}>{children}</span>;
}

export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const pctDone = Math.min(100, (value / max) * 100);
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-slate-500 dark:text-slate-400">
        <span>{label}</span>
        <span className="font-semibold text-slate-700 dark:text-slate-200">{value} / {max}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-500/15">
        <div className="h-full rounded-full bg-gradient-to-r from-brand to-[#3FD5E6] transition-all" style={{ width: pctDone + "%" }} />
      </div>
    </div>
  );
}

export function Skeleton() {
  return (
    <div className="animate-pulse space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-28 rounded-2xl bg-slate-500/10" />)}</div>
      <div className="grid gap-4 xl:grid-cols-3"><div className="h-72 rounded-2xl bg-slate-500/10 xl:col-span-2" /><div className="h-72 rounded-2xl bg-slate-500/10" /></div>
    </div>
  );
}

export function InfoTip({ text }: { text: string }) {
  return (
    <span className="group relative inline-flex" tabIndex={0} aria-label={text}>
      <span className="flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-slate-400/60 text-[10px] font-bold text-slate-400 group-hover:border-brand group-hover:text-brand group-focus:border-brand group-focus:text-brand">i</span>
      <span role="tooltip" className="pointer-events-none absolute left-1/2 top-5 z-30 hidden w-56 -translate-x-1/2 rounded-xl bg-slate-900 p-3 text-left text-xs font-normal leading-snug text-slate-100 shadow-xl group-hover:block group-focus:block dark:bg-slate-700">{text}</span>
    </span>
  );
}
