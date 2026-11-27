/**
 * Runs the automatic market price import for every source and writes
 * prices + a log row per source. `db` is a Supabase client with the
 * service role (server only).
 *
 * Rules:
 *   - A report already imported successfully is skipped (unless force).
 *   - Prices outside BOUNDS are rejected (never saved).
 *   - More than MAX_CHANGE from the previous published price → saved as
 *     'pending' for staff review; otherwise published.
 *   - Existing prices for the same commodity + date are never overwritten
 *     (staff corrections win).
 */
import { SOURCES, BOUNDS, findLatestReport, downloadPdf, pdfPages } from "./marketImport.js";
import { commodityByKey } from "../../src/constants/marketCommodities.js";

export const MAX_CHANGE = 0.25; // ±25 %
const CURRENCY = "ZAR";

async function previousPublished(db, commodityKey, beforeDate) {
  const { data } = await db
    .from("market_prices")
    .select("price, price_date")
    .eq("commodity_key", commodityKey)
    .eq("currency", CURRENCY)
    .eq("status", "published")
    .lt("price_date", beforeDate)
    .order("price_date", { ascending: false })
    .limit(1);
  return data?.[0] || null;
}

async function log(db, row) {
  const { error } = await db.from("market_price_imports").insert([row]);
  if (error) console.error("market_price_imports insert failed:", error.message);
}

export async function importSource(db, source, { force = false, triggeredBy = "schedule", deps = {} } = {}) {
  const find = deps.findLatestReport || findLatestReport;
  const download = deps.downloadPdf || downloadPdf;
  const pagesOf = deps.pdfPages || pdfPages;
  let report = null;
  try {
    report = await find(source);

    if (!force) {
      const { data: done } = await db
        .from("market_price_imports")
        .select("id")
        .eq("source_key", source.key)
        .eq("report_url", report.url)
        .eq("status", "ok")
        .limit(1);
      if (done?.length) {
        const row = { source_key: source.key, report_url: report.url, status: "skipped", message: "Latest report already imported.", triggered_by: triggeredBy };
        await log(db, row);
        return row;
      }
    }

    const parsed = source.parse(await pagesOf(await download(report.url), source.maxPages), report.url);
    const label = source.label(report.url);
    const rejected = [];
    const toSave = [];
    for (const item of parsed.items) {
      const commodity = commodityByKey(item.commodity_key);
      const [lo, hi] = BOUNDS[item.commodity_key] || [0, Infinity];
      if (!commodity || !(item.price >= lo && item.price <= hi)) {
        rejected.push(`${item.commodity_key} ${item.price}`);
        continue;
      }
      const prev = await previousPublished(db, item.commodity_key, parsed.reportDate);
      const change = prev ? (item.price - Number(prev.price)) / Number(prev.price) : 0;
      const pending = prev && Math.abs(change) > MAX_CHANGE;
      toSave.push({
        commodity_key: item.commodity_key,
        price: item.price,
        currency: CURRENCY,
        unit: commodity.unit,
        price_date: parsed.reportDate,
        source: `${label} (${item.detail})`,
        source_url: report.url,
        source_key: source.key,
        status: pending ? "pending" : "published",
        review_reason: pending
          ? `${change > 0 ? "+" : ""}${(change * 100).toFixed(1)}% vs ${prev.price_date} (${prev.price})`
          : null,
        created_by: null,
      });
    }

    let saved = [];
    if (toSave.length) {
      const { data, error } = await db
        .from("market_prices")
        .upsert(toSave, { onConflict: "commodity_key,currency,price_date", ignoreDuplicates: true })
        .select("commodity_key, status");
      if (error) throw new Error(`Saving prices failed: ${error.message}`);
      saved = data || [];
    }
    const published = saved.filter((r) => r.status === "published").length;
    const pendingCount = saved.filter((r) => r.status === "pending").length;
    const notes = [];
    if (toSave.length - saved.length > 0) notes.push(`${toSave.length - saved.length} already existed for ${parsed.reportDate}`);
    if (pendingCount) notes.push(`${pendingCount} held for review (more than ${MAX_CHANGE * 100}% change)`);
    if (rejected.length) notes.push(`rejected (out of range): ${rejected.join(", ")}`);
    const row = {
      source_key: source.key,
      report_url: report.url,
      report_date: parsed.reportDate,
      status: "ok",
      message: notes.join("; ") || "Imported.",
      prices_published: published,
      prices_pending: pendingCount,
      triggered_by: triggeredBy,
    };
    await log(db, row);
    return row;
  } catch (e) {
    const row = {
      source_key: source.key,
      report_url: report?.url || null,
      status: "failed",
      message: String(e?.message || e).slice(0, 500),
      triggered_by: triggeredBy,
    };
    await log(db, row);
    return row;
  }
}

export async function runMarketImport(db, options = {}) {
  const results = [];
  for (const source of SOURCES) {
    results.push(await importSource(db, source, options));
  }
  return results;
}
