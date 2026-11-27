/**
 * Feldrix — farm team management (server side, service role).
 *
 * Managers invite managers / workers, change roles, disable / enable,
 * resend invites and remove members. The database trigger on
 * farm_members enforces plan limits (Starter: 1 manager incl. the owner
 * + 2 workers); this module adds the checks that need the auth system.
 *
 * `db` is a Supabase client created with the service role key.
 * `send(email)` delivers { to, subject, text }; failures don't block an
 * invite because the manager also gets the link to share directly.
 */

const ROLES = ["manager", "worker"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Tables that mean an account already runs its own farm.
const OWN_DATA_TABLES = ["livestock", "livestock_flocks", "crops", "finance_records", "machinery",
  "planner_tasks", "animal_health", "rainfall_logs", "ground_samples"];

export class TeamError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const clean = (v, max = 120) => String(v ?? "").trim().slice(0, max);

/** The caller's farm and role, from the service-role view of farm_members. */
export async function resolveCaller(db, userId) {
  const { data: m, error } = await db.from("farm_members").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new TeamError(`Could not check your access: ${error.message}`, 500);
  if (!m) return { farmId: userId, role: "manager", isOwner: true };
  if (m.status !== "active") throw new TeamError("Your access to this farm has been disabled.", 403);
  return { farmId: m.farm_id, role: m.role, isOwner: false, memberId: m.id };
}

async function farmInfo(db, farmId) {
  const [{ data: profile }, { data: pro }, { data: owner }] = await Promise.all([
    db.from("profiles").select("full_name, email, farm_name").eq("id", farmId).maybeSingle(),
    db.rpc("farm_has_pro", { p_farm: farmId }),
    db.auth.admin.getUserById(farmId),
  ]);
  return {
    name: profile?.farm_name || "your farm",
    ownerName: profile?.full_name || "",
    ownerEmail: (owner?.user?.email || profile?.email || "").toLowerCase(),
    isPro: !!pro,
  };
}

async function memberRow(db, farmId, memberId) {
  const { data, error } = await db.from("farm_members").select("*").eq("id", memberId).eq("farm_id", farmId).maybeSingle();
  if (error) throw new TeamError(error.message, 500);
  if (!data) throw new TeamError("That person is not on your farm team.", 404);
  return data;
}

async function hasOwnFarmData(db, userId) {
  const checks = await Promise.all([
    ...OWN_DATA_TABLES.map((t) => db.from(t).select("id", { count: "exact", head: true }).eq("user_id", userId)),
    db.from("farm_members").select("id", { count: "exact", head: true }).eq("farm_id", userId),
  ]);
  return checks.some((r) => (r.count || 0) > 0);
}

/** A friendly message from the plan-limit trigger, or the raw error. */
function limitMessage(error) {
  const msg = String(error?.message || error || "");
  const m = msg.match(/The Starter plan allows[^.]*\.[^.]*\./);
  return m ? m[0] : msg;
}

function inviteEmail({ to, name, farm, role, link, invitedBy, existing }) {
  const roleText = role === "manager" ? "a manager (full access, including finance)" : "a worker";
  const lines = [
    `Hi ${name || "there"},`,
    "",
    `${invitedBy || "Your farm manager"} has added you to ${farm} on Feldrix as ${roleText}.`,
    "",
    existing
      ? "Log in with your existing Feldrix email and password:"
      : "Click the link below to set your password and open the farm:",
    link,
    "",
    existing ? "" : "The link works once and expires after 24 hours. If it has expired, ask your manager to resend the invite.",
    "",
    "Feldrix — the smart farm operating system",
  ];
  return { to, subject: `You've been added to ${farm} on Feldrix`, text: lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n") };
}

// ── Actions ───────────────────────────────────────────────

export async function listTeam(db, caller) {
  const farm = await farmInfo(db, caller.farmId);
  const { data: rows, error } = await db.from("farm_members").select("*").eq("farm_id", caller.farmId).order("created_at");
  if (error) throw new TeamError(error.message, 500);
  const withLogin = await Promise.all((rows || []).map(async (r) => {
    const { data } = await db.auth.admin.getUserById(r.user_id);
    return { ...r, last_sign_in_at: data?.user?.last_sign_in_at || null };
  }));
  const active = withLogin.filter((r) => r.status === "active");
  const managersUsed = 1 + active.filter((r) => r.role === "manager").length;
  const workersUsed = active.filter((r) => r.role === "worker").length;
  return {
    farm: { id: caller.farmId, name: farm.name, isPro: farm.isPro },
    me: { role: caller.role, isOwner: caller.isOwner, memberId: caller.memberId || null },
    limits: {
      managers: { used: managersUsed, max: farm.isPro ? null : 1 },
      workers: { used: workersUsed, max: farm.isPro ? null : 2 },
    },
    members: [
      { id: "owner", user_id: caller.farmId, display_name: farm.ownerName || "Farm owner", email: farm.ownerEmail, role: "manager", status: "active", is_owner: true },
      ...withLogin.map((r) => ({
        id: r.id, user_id: r.user_id, display_name: r.display_name, email: r.email, role: r.role,
        status: r.status, is_owner: false, invited_pending: !r.last_sign_in_at, created_at: r.created_at,
      })),
    ],
  };
}

export async function inviteMember(db, caller, { email, name, role }, { appUrl, send, inviterName }) {
  const to = clean(email, 254).toLowerCase();
  const displayName = clean(name, 80);
  if (!EMAIL_RE.test(to)) throw new TeamError("Enter a valid email address.");
  if (!displayName) throw new TeamError("Enter the person's name.");
  if (!ROLES.includes(role)) throw new TeamError("Choose manager or worker.");
  const farm = await farmInfo(db, caller.farmId);
  if (to === farm.ownerEmail) throw new TeamError("That is the farm owner's email.");

  // Is there already an account with this email?
  const { data: existingProfile } = await db.from("profiles").select("id").ilike("email", to).maybeSingle();
  if (existingProfile) {
    const uid = existingProfile.id;
    if (uid === caller.farmId) throw new TeamError("That is the farm owner's email.");
    const { data: m } = await db.from("farm_members").select("farm_id").eq("user_id", uid).maybeSingle();
    if (m?.farm_id === caller.farmId) throw new TeamError("That person is already on your team.");
    if (m) throw new TeamError("That email belongs to someone on another farm.");
    if (await hasOwnFarmData(db, uid)) {
      throw new TeamError("That email already runs its own Feldrix farm, so it can't join yours. Ask them to use a different email.");
    }
    const { data: row, error } = await db.from("farm_members").insert([{
      farm_id: caller.farmId, user_id: uid, role, display_name: displayName, email: to,
    }]).select().single();
    if (error) throw new TeamError(limitMessage(error));
    const link = `${appUrl}/login`;
    const sent = await send(inviteEmail({ to, name: displayName, farm: farm.name, role, link, invitedBy: inviterName, existing: true }));
    return { member: row, link, emailSent: sent, existingAccount: true };
  }

  // New login: create it with a one-time invite link (no Supabase email).
  const { data: gen, error: genError } = await db.auth.admin.generateLink({
    type: "invite",
    email: to,
    options: { data: { full_name: displayName, invited_to_farm: caller.farmId }, redirectTo: `${appUrl}/set-password` },
  });
  if (genError || !gen?.user) throw new TeamError(`Could not create the invite: ${genError?.message || "unknown error"}`, 500);
  const { data: row, error } = await db.from("farm_members").insert([{
    farm_id: caller.farmId, user_id: gen.user.id, role, display_name: displayName, email: to,
  }]).select().single();
  if (error) {
    await db.auth.admin.deleteUser(gen.user.id); // undo the login: no half-created invites
    throw new TeamError(limitMessage(error));
  }
  const link = gen.properties?.action_link;
  const sent = await send(inviteEmail({ to, name: displayName, farm: farm.name, role, link, invitedBy: inviterName }));
  return { member: row, link, emailSent: sent, existingAccount: false };
}

export async function updateMember(db, caller, { memberId, role, status }) {
  const row = await memberRow(db, caller.farmId, memberId);
  if (row.user_id === caller.userId) throw new TeamError("You can't change your own access. Ask another manager.");
  const patch = {};
  if (role !== undefined) {
    if (!ROLES.includes(role)) throw new TeamError("Choose manager or worker.");
    patch.role = role;
  }
  if (status !== undefined) {
    if (!["active", "disabled"].includes(status)) throw new TeamError("Unknown status.");
    patch.status = status;
  }
  if (!Object.keys(patch).length) throw new TeamError("Nothing to change.");
  const { data, error } = await db.from("farm_members").update(patch).eq("id", row.id).select().single();
  if (error) throw new TeamError(limitMessage(error));
  return { member: data };
}

export async function resendInvite(db, caller, { memberId }, { appUrl, send, inviterName }) {
  const row = await memberRow(db, caller.farmId, memberId);
  const farm = await farmInfo(db, caller.farmId);
  // A recovery link lets them (re)set their password and sign in.
  const { data: gen, error } = await db.auth.admin.generateLink({
    type: "recovery", email: row.email, options: { redirectTo: `${appUrl}/set-password` },
  });
  if (error) throw new TeamError(`Could not create a new link: ${error.message}`, 500);
  const link = gen?.properties?.action_link;
  const sent = await send(inviteEmail({ to: row.email, name: row.display_name, farm: farm.name, role: row.role, link, invitedBy: inviterName }));
  return { link, emailSent: sent };
}

export async function removeMember(db, caller, { memberId }) {
  const row = await memberRow(db, caller.farmId, memberId);
  if (row.user_id === caller.userId) throw new TeamError("You can't remove yourself. Ask another manager.");
  // Their records belong to the farm, so nothing is lost. Delete the login
  // when it has no farm of its own; otherwise just end the membership.
  if (await hasOwnFarmData(db, row.user_id)) {
    const { error } = await db.from("farm_members").delete().eq("id", row.id);
    if (error) throw new TeamError(error.message, 500);
    return { removed: true, loginDeleted: false };
  }
  const { error } = await db.auth.admin.deleteUser(row.user_id); // cascades the membership
  if (error) throw new TeamError(`Could not remove the login: ${error.message}`, 500);
  return { removed: true, loginDeleted: true };
}
