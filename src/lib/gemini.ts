import { GoogleGenAI, Type, type Schema } from "@google/genai";

export const MODEL = "gemini-3.8-flash";
export const INPUT_COST_PER_M = 0.75;
export const OUTPUT_COST_PER_M = 3.75;

export class TokenMeter {
  input = 0;
  output = 0;
  add(u?: { promptTokenCount?: number; candidatesTokenCount?: number }) {
    this.input += u?.promptTokenCount || 0;
    this.output += u?.candidatesTokenCount || 0;
  }
  get cost() {
    return (this.input / 1e6) * INPUT_COST_PER_M + (this.output / 1e6) * OUTPUT_COST_PER_M;
  }
}

let ai: GoogleGenAI | null = null;
function client() {
  if (!ai) {
    if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set");
    ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return ai;
}

async function askJson<T>(prompt: string, schema: Schema, meter: TokenMeter): Promise<T> {
  const res = await client().models.generateContent({
    model: MODEL,
    contents: prompt,
    config: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.2 },
  });
  meter.add(res.usageMetadata);
  return JSON.parse(res.text || "{}") as T;
}

export interface EmailParse {
  is_rule_change: boolean;
  updated_rules: { key: string; value: string }[];
  summary: string;
}

export function parseEmail(subject: string, body: string, rules: Record<string, string>, held: string[], meter: TokenMeter) {
  const prompt = `You are the compliance parser for Anchorline Capital's autonomous paper-trading pilot.
The investment head (Karthik) may email changes to the pilot's conditions. Decide whether this email changes any trading rule.

Current rules (key = value):
${Object.entries(rules).map(([k, v]) => `- ${k} = ${v}`).join("\n")}

Rule key meanings:
- max_position_pct: max fraction of equity in one stock (e.g. "0.10")
- max_hold_days: max US trading days to hold a position (integer)
- min_cash_reserve_pct: fraction of equity always kept as cash (e.g. "0.15")
- take_profit_pct / stop_loss_pct: early exit thresholds as fractions
- blocked_symbols: comma-separated tickers or sector names the system must not buy (sectors used: Technology, Communication, Consumer Discretionary, Consumer Staples, Healthcare, Financials, Energy, Industrials). Merge with the existing list unless told to replace it.
- target_hold_days: integer, how many trading days the system normally holds a position before selling (never above max_hold_days)
- force_close: tickers to SELL IMMEDIATELY (comma-separated) or ALL to liquidate everything; use only when the email explicitly orders selling now. Consider the open positions listed below.
- max_new_trades_per_run: integer cap of new buys per run
- custom_constraints: any other instruction in plain English (e.g. "no energy stocks", "only buy on earnings news"). Merge with existing custom constraints rather than dropping them unless the email says to replace them.

Use ONLY these keys. Express percentages as decimal fractions. If the email is not an instruction (e.g. a greeting, question, spam), set is_rule_change=false and updated_rules=[].
In summary, write one or two sentences describing what was asked and what you changed.

OPEN POSITIONS RIGHT NOW: ${held.join(", ") || "none"}

EMAIL SUBJECT: ${subject}
EMAIL BODY:
${body.slice(0, 6000)}`;
  return askJson<EmailParse>(
    prompt,
    {
      type: Type.OBJECT,
      properties: {
        is_rule_change: { type: Type.BOOLEAN },
        updated_rules: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: { key: { type: Type.STRING }, value: { type: Type.STRING } },
            required: ["key", "value"],
          },
        },
        summary: { type: Type.STRING },
      },
      required: ["is_rule_change", "updated_rules", "summary"],
    },
    meter
  );
}

export interface Pick {
  symbol: string;
  news_url: string;
  news_source: string;
  headline: string;
  thesis: string;
  conviction: number;
}

export interface SelectionResult {
  picks: Pick[];
  market_view: string;
}

export function selectTrades(
  news: { headline: string; summary: string; url: string; source: string; symbols: string[]; created_at: string }[],
  trust: Record<string, number>,
  rules: Record<string, string>,
  heldSymbols: string[],
  maxPicks: number,
  meter: TokenMeter
) {
  const prompt = `You are the news-driven portfolio manager for Anchorline Capital's $100k paper-trading pilot.
Pick up to ${maxPicks} high-conviction LONG (BUY) setups that will be held at most ${rules.max_hold_days} US trading days.

Hard requirements:
- Every pick MUST be triggered by one specific article below. Copy its exact url, source and headline.
- Only pick tickers that the article is actually about and that appear in its symbols list.
- A trade without a good reason is worse than no trade. If no article is a strong, fresh, positive catalyst (earnings beat, upgrade, major contract, product approval, buyback, guidance raise), return an empty picks array and explain why in market_view.
- Articles with source=sec.gov are raw SEC Form 8-K filings: they state facts without sentiment. Pick one only if the disclosed item (see its excerpt) clearly supports a rise, e.g. a material agreement, acquisition, buyback or clearly strong results. Routine items (5.07 vote results, 7.01 only, 5.02 officer changes, bare 9.01) are not catalysts. A filing that confirms news already in the list is stronger evidence for that news.
- Skip tickers already held: ${heldSymbols.join(", ") || "none"}.
- Weigh each article by its source trust score (0.2 = has led us wrong, 2.0 = very reliable; unseen sources = 1.0). Prefer higher-trust sources.
- Obey these active pilot rules: ${JSON.stringify(rules)}
- thesis: 2-3 sentences a reviewer can check: what happened, why it should move the stock up within days, and the main risk.
- conviction: 1-10.

Source trust scores: ${JSON.stringify(trust)}

News articles (newest first):
${news
  .map(
    (n, i) =>
      `[${i + 1}] ${n.created_at} | source=${n.source} | symbols=${n.symbols.join(",")}\nheadline: ${n.headline}\nsummary: ${(n.summary || "").slice(0, 400)}\nurl: ${n.url}`
  )
  .join("\n\n")}`;
  return askJson<SelectionResult>(
    prompt,
    {
      type: Type.OBJECT,
      properties: {
        picks: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              symbol: { type: Type.STRING },
              news_url: { type: Type.STRING },
              news_source: { type: Type.STRING },
              headline: { type: Type.STRING },
              thesis: { type: Type.STRING },
              conviction: { type: Type.NUMBER },
            },
            required: ["symbol", "news_url", "news_source", "headline", "thesis", "conviction"],
          },
        },
        market_view: { type: Type.STRING },
      },
      required: ["picks", "market_view"],
    },
    meter
  );
}
