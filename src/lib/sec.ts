import { UNIVERSE, type NewsItem } from "./alpaca";

// SEC asks automated clients to identify themselves; a generic name is used on purpose.
const UA = "AnchorlinePilot/1.0 (educational paper-trading research)";

const ITEM_LABELS: Record<string, string> = {
  "1.01": "Entry into a material definitive agreement",
  "1.02": "Termination of a material agreement",
  "1.03": "Bankruptcy or receivership",
  "2.01": "Completion of acquisition or disposition of assets",
  "2.02": "Results of operations and financial condition (earnings)",
  "2.03": "Creation of a direct financial obligation",
  "2.05": "Costs associated with exit or disposal activities",
  "2.06": "Material impairments",
  "3.01": "Delisting or listing-standard notice",
  "4.02": "Non-reliance on previously issued financial statements",
  "5.01": "Change in control",
  "5.02": "Departure or appointment of directors or officers",
  "5.07": "Shareholder vote results",
  "7.01": "Regulation FD disclosure",
  "8.01": "Other events",
};

let cikCache: Record<string, string> | null = null;

async function sec<T>(url: string, text = false): Promise<T> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`SEC ${res.status} ${url}`);
  return (text ? await res.text() : await res.json()) as T;
}

async function cikMap() {
  if (cikCache) return cikCache;
  const raw = await sec<Record<string, { cik_str: number; ticker: string }>>("https://www.sec.gov/files/company_tickers.json");
  const map: Record<string, string> = {};
  for (const v of Object.values(raw)) map[v.ticker.toUpperCase()] = String(v.cik_str).padStart(10, "0");
  cikCache = map;
  return map;
}

function stripHtml(html: string) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#\d+;|&[a-z]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Recent 8-K filings (last `hours`) for the watchlist, shaped like news articles. */
export async function getRecentFilings(hours = 40, max = 12): Promise<NewsItem[]> {
  const ciks = await cikMap();
  const cutoff = Date.now() - hours * 3600 * 1000;
  const found: (NewsItem & { _t: number })[] = [];

  await Promise.all(
    UNIVERSE.map(async (ticker) => {
      const cik = ciks[ticker];
      if (!cik) return;
      try {
        const j = await sec<any>(`https://data.sec.gov/submissions/CIK${cik}.json`);
        const r = j?.filings?.recent;
        if (!r?.form) return;
        for (let i = 0; i < r.form.length && i < 25; i++) {
          if (r.form[i] !== "8-K") continue;
          const t = Date.parse(r.acceptanceDateTime?.[i] || `${r.filingDate[i]}T00:00:00Z`);
          if (!(t >= cutoff)) continue;
          const acc: string = r.accessionNumber[i];
          const items: string[] = String(r.items?.[i] || "").split(",").map((x) => x.trim()).filter(Boolean);
          const meaningful = items.filter((x) => x !== "9.01");
          const labels = meaningful.map((x) => `Item ${x}: ${ITEM_LABELS[x] || "see filing"}`);
          found.push({
            id: Number(acc.replace(/-/g, "").slice(-9)),
            headline: `${j.name || ticker} (${ticker}) files 8-K — ${labels.join("; ") || "current report"}`,
            summary: `Form 8-K filed with the SEC on ${r.filingDate[i]}. ${labels.join(". ")}.`,
            url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc.replace(/-/g, "")}/${r.primaryDocument[i]}`,
            source: "sec.gov",
            symbols: [ticker],
            created_at: new Date(t).toISOString(),
            author: "SEC EDGAR",
            _t: t,
          });
        }
      } catch {
        /* skip a ticker on SEC error */
      }
    })
  );

  const latest = found.sort((a, b) => b._t - a._t).slice(0, max);
  // enrich the newest filings with a short excerpt of the filing text
  await Promise.all(
    latest.slice(0, 8).map(async (f) => {
      try {
        const html = await sec<string>(f.url, true);
        const text = stripHtml(html);
        const at = text.search(/Item\s+\d\.\d\d/i);
        f.summary += " Excerpt: " + text.slice(at >= 0 ? at : 0, (at >= 0 ? at : 0) + 700);
      } catch {
        /* keep the item-label summary */
      }
    })
  );
  return latest.map(({ _t, ...rest }) => rest);
}
