import { supabase } from "./supabase";
import { clearFarmCache } from "./farmSession";

/**
 * Feldrix — farm team (managers only). Calls the server endpoint
 * /api/farm-team, which holds the service key, sends invite emails and
 * enforces the plan limits.
 *
 * In local development (Vite has no /api), requests go to the live
 * endpoint unless VITE_TEAM_API_URL is set.
 */
function endpoint() {
  if (import.meta.env.VITE_TEAM_API_URL) return import.meta.env.VITE_TEAM_API_URL;
  const local = typeof window !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  return `${local ? "https://app.feldrix.com" : ""}/api/farm-team`;
}

async function call(action, payload = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Please log in again.");
  const res = await fetch(endpoint(), {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (HTTP ${res.status}).`);
  return body;
}

export const listTeam = () => call("list");
export const inviteMember = ({ name, email, role }) => call("invite", { name, email, role });
export async function updateMember(memberId, changes) {
  const r = await call("update", { memberId, ...changes });
  clearFarmCache();
  return r;
}
export const resendInvite = (memberId) => call("resend", { memberId });
export const removeMember = (memberId) => call("remove", { memberId });

/** WhatsApp share link for an invite. */
export function whatsappInviteUrl({ name, farmName, link }) {
  const text = `Hi ${name || ""}, you've been added to ${farmName || "our farm"} on Feldrix. Open this link to set your password: ${link}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
