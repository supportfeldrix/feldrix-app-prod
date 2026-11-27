import { supabase } from "./supabase";

/**
 * Feldrix — the signed-in user's FARM and role.
 *
 * Farm data (animals, crops, finance, …) belongs to the farm, which is the
 * original farm account. Managers and workers invited onto a farm save and
 * read records under that farm's id, never their own login id.
 *
 * Comes from the database function get_my_farm() (migration
 * 20260925000000_farm_members). If that function isn't there yet, every
 * account is treated as its own farm with full access, i.e. today's
 * behaviour, so this code is safe to deploy before the migration.
 *
 * Cached per signed-in user; cleared on sign-in / sign-out.
 */
let cache = { userId: null, promise: null };

supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
    cache = { userId: null, promise: null };
  }
});

async function loadFarm(user) {
  const { data, error } = await supabase.rpc("get_my_farm");
  if (error || !data) {
    // Migration not applied (or network hiccup): behave exactly as before.
    if (error) console.warn("get_my_farm unavailable, using personal farm:", error.message);
    return { userId: user.id, farmId: user.id, role: "manager", isOwner: true, isPro: null, managers: 1, workers: 0, fallback: true };
  }
  return {
    userId: user.id,
    farmId: data.farm_id, // null = membership disabled → no access
    role: data.role,
    isOwner: !!data.is_owner,
    isPro: !!data.is_pro,
    managers: Number(data.managers) || 1,
    workers: Number(data.workers) || 0,
    fallback: false,
  };
}

/** { userId, farmId, role: "manager"|"worker"|null, isOwner, isPro, managers, workers } or null when signed out. */
export async function getMyFarm() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  if (cache.userId !== user.id || !cache.promise) {
    cache = { userId: user.id, promise: loadFarm(user) };
    // Don't keep a failed lookup forever.
    cache.promise.catch(() => { cache = { userId: null, promise: null }; });
  }
  return cache.promise;
}

/** The farm id to save and filter farm records with. Throws when there is no access. */
export async function getFarmId() {
  const farm = await getMyFarm();
  if (!farm) throw new Error("You must be logged in.");
  if (!farm.farmId) throw new Error("Your access to this farm has been disabled. Ask the farm manager.");
  return farm.farmId;
}

export async function isFarmManager() {
  const farm = await getMyFarm();
  return farm?.role === "manager";
}

/** Forget the cached farm (e.g. after a role change). */
export function clearFarmCache() {
  cache = { userId: null, promise: null };
}
