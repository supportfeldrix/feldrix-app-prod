/* global process */
/**
 * POST /api/farm-team   { action, ... }  — farm managers only
 *
 *   list                                  team, plan limits
 *   invite   { email, name, role }        create login + invite link, email it
 *   update   { memberId, role?, status? } change role / disable / enable
 *   resend   { memberId }                 new set-password link, email it
 *   remove   { memberId }                 remove from the farm
 *
 * Auth: the signed-in user's Supabase access token (Authorization: Bearer).
 * Server environment (Vercel): SUPABASE_SERVICE_ROLE_KEY (required),
 * SUPABASE_URL (falls back to VITE_SUPABASE_URL), APP_URL (default
 * https://app.feldrix.com). Emails go through the project's own
 * email-send function (Feldrix SMTP), not Supabase's built-in sender.
 */
import { createClient } from "@supabase/supabase-js";
import {
  TeamError, resolveCaller, listTeam, inviteMember, updateMember, resendInvite, removeMember,
} from "./_lib/farmTeam.js";

const ALLOWED_ORIGINS = ["https://app.feldrix.com", "http://localhost:5173"];

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
}

function makeSender(url, serviceKey) {
  return async ({ to, subject, text }) => {
    try {
      const r = await fetch(`${url}/functions/v1/email-send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ to, subject, text }),
        signal: AbortSignal.timeout(20000),
      });
      const body = await r.json().catch(() => ({}));
      return r.ok && body.success !== false;
    } catch (e) {
      console.error("Invite email failed:", e.message);
      return false;
    }
  };
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return res.status(503).json({ error: "Team management is not configured on this deployment." });
  const appUrl = String(process.env.APP_URL || "https://app.feldrix.com").replace(/\/+$/, "");
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  let user = null;
  if (token) {
    try {
      const { data } = await db.auth.getUser(token);
      user = data?.user || null;
    } catch { /* invalid token */ }
  }
  if (!user) return res.status(401).json({ error: "Please log in again." });

  try {
    const caller = { ...(await resolveCaller(db, user.id)), userId: user.id };
    if (caller.role !== "manager") throw new TeamError("Only farm managers can manage the team.", 403);

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { data: me } = await db.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
    const ctx = { appUrl, send: makeSender(url, serviceKey), inviterName: me?.full_name || user.email };

    let result;
    switch (body.action) {
      case "list": result = await listTeam(db, caller); break;
      case "invite": result = await inviteMember(db, caller, body, ctx); break;
      case "update": result = await updateMember(db, caller, body); break;
      case "resend": result = await resendInvite(db, caller, body, ctx); break;
      case "remove": result = await removeMember(db, caller, body); break;
      default: throw new TeamError("Unknown action.");
    }
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    const status = e instanceof TeamError ? e.status : 500;
    if (status >= 500) console.error("farm-team error:", e);
    return res.status(status).json({ error: e instanceof TeamError ? e.message : "Something went wrong." });
  }
}
