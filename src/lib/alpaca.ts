const TRADE_BASE = "https://paper-api.alpaca.markets";
const DATA_BASE = "https://data.alpaca.markets";

export const UNIVERSE = [
  "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "JPM", "V", "UNH", "LLY", "XOM",
  "JNJ", "WMT", "PG", "MA", "HD", "CVX", "MRK", "ABBV", "KO", "PEP", "COST", "AVGO", "AMD",
  "NFLX", "CRM", "DIS", "BA", "CAT", "GS", "MS", "NKE", "INTC", "UBER",
];

export const SECTORS: Record<string, string> = {
  AAPL: "Technology", MSFT: "Technology", NVDA: "Technology", AVGO: "Technology", AMD: "Technology", INTC: "Technology", CRM: "Technology",
  GOOGL: "Communication", META: "Communication", NFLX: "Communication", DIS: "Communication",
  AMZN: "Consumer Discretionary", TSLA: "Consumer Discretionary", HD: "Consumer Discretionary", NKE: "Consumer Discretionary", UBER: "Consumer Discretionary",
  WMT: "Consumer Staples", PG: "Consumer Staples", KO: "Consumer Staples", PEP: "Consumer Staples", COST: "Consumer Staples",
  UNH: "Healthcare", LLY: "Healthcare", JNJ: "Healthcare", MRK: "Healthcare", ABBV: "Healthcare",
  JPM: "Financials", V: "Financials", MA: "Financials", GS: "Financials", MS: "Financials",
  XOM: "Energy", CVX: "Energy", BA: "Industrials", CAT: "Industrials",
};

/** true if the symbol matches a blocked ticker or a blocked sector name (e.g. "energy", "tech"). */
export function sectorBlocked(symbol: string, tokens: string[]) {
  const sector = (SECTORS[symbol] || "").toLowerCase();
  return tokens.some((t) => {
    const x = t.toLowerCase().trim();
    return x.length >= 3 && sector && (sector.includes(x) || x.includes(sector.split(" ")[0]));
  });
}

export function hostOf(url: string, fallback = "unknown") {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return fallback;
  }
}

export function hasAlpaca() {
  return !!(process.env.ALPACA_API_KEY && process.env.ALPACA_SECRET_KEY);
}

function headers() {
  return {
    "APCA-API-KEY-ID": process.env.ALPACA_API_KEY || "",
    "APCA-API-SECRET-KEY": process.env.ALPACA_SECRET_KEY || "",
    "Content-Type": "application/json",
  };
}

async function call<T>(base: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(base + path, { ...init, headers: headers(), cache: "no-store" });
  const text = await res.text();
  if (!res.ok) throw new Error(`Alpaca ${init.method || "GET"} ${path} ${res.status}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export interface Account { equity: string; cash: string; buying_power: string; last_equity: string; status: string }
export interface Position { symbol: string; qty: string; avg_entry_price: string; current_price: string; market_value: string; unrealized_pl: string; unrealized_plpc: string }
export interface Order { id: string; symbol: string; status: string; side: string; qty: string | null; notional: string | null; filled_qty: string; filled_avg_price: string | null }
export interface NewsItem { id: number; headline: string; summary: string; url: string; source: string; symbols: string[]; created_at: string; author: string }

export const getAccount = () => call<Account>(TRADE_BASE, "/v2/account");
export const getPositions = () => call<Position[]>(TRADE_BASE, "/v2/positions");
export const getOrder = (id: string) => call<Order>(TRADE_BASE, `/v2/orders/${id}`);
export const getOpenOrders = () => call<Order[]>(TRADE_BASE, "/v2/orders?status=open&limit=200");
export const getClock = () => call<{ is_open: boolean; timestamp: string; next_open: string }>(TRADE_BASE, "/v2/clock");

export const getCalendar = (start: string, end: string) =>
  call<{ date: string }[]>(TRADE_BASE, `/v2/calendar?start=${start}&end=${end}`);

export const getPortfolioHistory = () =>
  call<{ timestamp: number[]; equity: (number | null)[]; profit_loss_pct: (number | null)[] }>(
    TRADE_BASE,
    "/v2/account/portfolio/history?period=1M&timeframe=1D&intraday_reporting=market_hours"
  );

export function submitNotionalBuy(symbol: string, notional: number) {
  return call<Order>(TRADE_BASE, "/v2/orders", {
    method: "POST",
    body: JSON.stringify({
      symbol,
      notional: notional.toFixed(2),
      side: "buy",
      type: "market",
      time_in_force: "day",
    }),
  });
}

export function closePosition(symbol: string) {
  return call<Order>(TRADE_BASE, `/v2/positions/${encodeURIComponent(symbol)}`, { method: "DELETE" });
}

export async function getNews(limit = 30): Promise<NewsItem[]> {
  const params = new URLSearchParams({
    symbols: UNIVERSE.join(","),
    limit: String(limit),
    sort: "desc",
    include_content: "false",
    exclude_contentless: "true",
  });
  const data = await call<{ news: NewsItem[] }>(DATA_BASE, `/v1beta1/news?${params}`);
  return data.news || [];
}

/** YYYY-MM-DD in US/Eastern */
export function etDate(d: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
