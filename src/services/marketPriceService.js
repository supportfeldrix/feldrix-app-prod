import { supabase } from "./supabase";
import { commodityByKey } from "../constants/marketCommodities";

/**
 * Feldrix — market prices (staff-entered reference prices).
 * Reads are open to every logged-in user; writes are limited to admin /
 * support staff by RLS (see migration 20260923000000_market_prices).
 */

/**
 * Latest and previous price per commodity for one currency.
 * Returns { [commodity_key]: { latest, previous, changePct } }.
 * Fails soft to {} so the Livestock / Crops pages always load.
 */
export async function getLatestMarketPrices(currency = "ZAR") {
  try {
    // A year of history is plenty to find the latest two per commodity.
    const since = new Date(Date.now() - 366 * 86400000).toISOString().slice(0, 10);
    const { data, error } = await supabase
      .from("market_prices")
      .select("*")
      .eq("currency", currency)
      .eq("status", "published") // pending imports are only shown once approved
      .gte("price_date", since)
      .order("price_date", { ascending: false });
    if (error) throw error;
    const out = {};
    for (const row of data || []) {
      const entry = out[row.commodity_key] || (out[row.commodity_key] = { latest: null, previous: null, changePct: null });
      if (!entry.latest) entry.latest = row;
      else if (!entry.previous) entry.previous = row;
    }
    for (const entry of Object.values(out)) {
      const a = Number(entry.latest?.price);
      const b = Number(entry.previous?.price);
      entry.changePct = a > 0 && b > 0 ? ((a - b) / b) * 100 : null;
    }
    return out;
  } catch (e) {
    console.warn("getLatestMarketPrices failed:", e.message || e);
    return {};
  }
}

// ── Staff (admin portal) ───────────────────────────────────

export async function listMarketPrices({ currency = null, limit = 200 } = {}) {
  let q = supabase
    .from("market_prices")
    .select("*")
    .order("price_date", { ascending: false })
    .order("commodity_key", { ascending: true })
    .limit(limit);
  if (currency) q = q.eq("currency", currency);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data || [];
}

/** Insert, or update the existing price for the same commodity/currency/date. */
export async function saveMarketPrice({ commodity_key, price, currency, price_date, source, source_url, notes }) {
  const commodity = commodityByKey(commodity_key);
  if (!commodity) throw new Error("Unknown commodity.");
  const amount = Number(price);
  if (!(amount > 0)) throw new Error("Price must be more than 0.");
  if (!price_date) throw new Error("Price date is required.");
  if (!String(source || "").trim()) throw new Error("Source is required (e.g. RPO weekly report, SAFEX close).");
  const url = String(source_url || "").trim();
  if (url && !/^https?:\/\//i.test(url)) throw new Error("Source link must start with http:// or https://");
  const { error } = await supabase
    .from("market_prices")
    .upsert([{
      commodity_key,
      price: amount,
      currency: String(currency || "ZAR").toUpperCase(),
      unit: commodity.unit,
      price_date,
      source: String(source).trim(),
      source_url: url || null,
      notes: String(notes || "").trim() || null,
    }], { onConflict: "commodity_key,currency,price_date" });
  if (error) throw new Error(error.message);
}

export async function deleteMarketPrice(id) {
  const { error } = await supabase.from("market_prices").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ── Automatic import (SAGIS / RPO / AMT) ───────────────────

/** Latest import log rows (newest first). */
export async function listMarketImports(limit = 30) {
  const { data, error } = await supabase
    .from("market_price_imports")
    .select("*")
    .order("ran_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data || [];
}

/** Imported prices waiting for staff review. */
export async function listPendingMarketPrices() {
  const { data, error } = await supabase
    .from("market_prices")
    .select("*")
    .eq("status", "pending")
    .order("price_date", { ascending: false });
  if (error) throw new Error(error.message);
  return data || [];
}

export async function approveMarketPrice(id) {
  const { error } = await supabase.from("market_prices").update({ status: "published", review_reason: null }).eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * Ask the server to run the import now. The endpoint lives on the farmer
 * app deployment (it holds the service key); override with
 * VITE_MARKET_IMPORT_URL if needed.
 */
export async function runMarketImportNow({ force = false } = {}) {
  const base = import.meta.env.VITE_MARKET_IMPORT_URL || "https://app.feldrix.com/api/import-market-prices";
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("You must be logged in.");
  const res = await fetch(`${base}${force ? "?force=1" : ""}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Import request failed (HTTP ${res.status}).`);
  return body.results || [];
}

/** Sources and how stale they may get before staff are warned (days). */
export const IMPORT_SOURCES = [
  { key: "sagis", name: "SAGIS (grain)" },
  { key: "rpo", name: "RPO (beef, lamb, pork)" },
  { key: "amt", name: "AMT (weaners)" },
  // Monthly reports: warn later. SAPA publishes months in arrears, irregularly.
  { key: "elsenburg", name: "Elsenburg (chicken, monthly)", staleDays: 45 },
  { key: "sapa", name: "SAPA (eggs, monthly)", staleDays: 75 },
];
// Weekly reports plus a few days' publishing delay (the RPO sheet appears
// up to ~12 days after its week ends; the check is on when WE imported it).
export const STALE_AFTER_DAYS = 10;

/**
 * Problems staff should know about: a source whose last run failed, a
 * source with no successful import in STALE_AFTER_DAYS, and pending prices.
 * Fails soft to [] (e.g. before the migration is applied).
 */
export async function getMarketPriceWarnings() {
  try {
    const [imports, pending] = await Promise.all([listMarketImports(60), listPendingMarketPrices()]);
    const warnings = [];
    const now = Date.now();
    if (imports.length === 0) {
      warnings.push("Automatic import has not run yet. Check the Vercel settings (SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET), or use Run import now.");
    }
    for (const s of IMPORT_SOURCES) {
      const runs = imports.filter((r) => r.source_key === s.key);
      if (runs.length === 0) continue;
      const last = runs[0];
      const lastOk = runs.find((r) => r.status === "ok");
      if (last.status === "failed") {
        warnings.push(`${s.name}: last import failed (${last.message}).`);
      } else if (!lastOk || now - new Date(lastOk.ran_at) > (s.staleDays || STALE_AFTER_DAYS) * 86400000) {
        // Runs keep finding the same old report: the source may have
        // stopped publishing or changed its file names.
        warnings.push(`${s.name}: no new report imported in ${s.staleDays || STALE_AFTER_DAYS}+ days. Check the source or enter prices manually.`);
      }
    }
    if (pending.length) warnings.push(`${pending.length} imported price${pending.length === 1 ? "" : "s"} waiting for review.`);
    return warnings;
  } catch {
    return [];
  }
}
