/* global process, Buffer */
/**
 * POST/GET /api/import-market-prices
 *
 * Imports this week's South African market prices from the SAGIS, RPO and
 * AMT weekly reports (see api/_lib). Called by:
 *   - Vercel Cron (weekday mornings) with "Authorization: Bearer <CRON_SECRET>"
 *   - the admin portal "Run import now" button with the signed-in staff
 *     member's Supabase access token (role admin or support), ?force=1 to
 *     re-import a report that was already imported.
 *
 * Server environment (Vercel project settings, NOT VITE_ variables):
 *   SUPABASE_SERVICE_ROLE_KEY  required
 *   SUPABASE_URL               optional (falls back to VITE_SUPABASE_URL)
 *   CRON_SECRET                required for the scheduled run
 *   MARKET_IMPORT_ALLOWED_ORIGINS  optional, comma-separated extra origins
 */
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { runMarketImport } from "./_lib/runMarketImport.js";

const DEFAULT_ORIGINS = ["https://admin.feldrix.com", "http://localhost:5174"];

function sameSecret(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function cors(req, res) {
  const extra = String(process.env.MARKET_IMPORT_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (origin && [...DEFAULT_ORIGINS, ...extra].includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  }
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return res.status(503).json({ error: "Market price import is not configured on this deployment." });
  }
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // ── Who is calling? ──
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const cronSecret = process.env.CRON_SECRET;
  let triggeredBy = null;
  if (cronSecret && token && sameSecret(token, cronSecret)) {
    triggeredBy = "schedule";
  } else if (token) {
    let user = null;
    try {
      const { data: userData } = await db.auth.getUser(token);
      user = userData?.user || null;
    } catch { /* invalid token → not authorised */ }
    if (user) {
      const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).single();
      if (["admin", "support"].includes(profile?.role)) triggeredBy = `staff:${user.email || user.id}`;
    }
  }
  if (!triggeredBy) return res.status(401).json({ error: "Not authorised." });

  const force = triggeredBy !== "schedule" && String(req.query?.force || "") === "1";
  try {
    const results = await runMarketImport(db, { force, triggeredBy });
    return res.status(200).json({ ok: true, results });
  } catch (e) {
    console.error("Market price import crashed:", e);
    return res.status(500).json({ error: "Import failed unexpectedly." });
  }
}
