import { supabase } from "../supabase";
import { inPeriod } from "./_period";
import { formatMass, formatVolume } from "../../utils/units";
import { isBroiler, isClosed, cycleStats } from "../../utils/broilerCycle";
import { isLayer, trays } from "../../utils/eggProduction";

/**
 * ============================================================
 * Poultry section for the Livestock report and Farm Summary.
 *
 * Poultry is tracked per coop (head count), not per animal, so it is
 * reported separately from individual animals and then added to the
 * livestock totals.
 *
 * PERIOD ACTIVITY (dated records inside the report period):
 *   flocks placed, deaths, feed, water, eggs, broiler cycles ended.
 * CURRENT STATE (snapshot): active coops and live birds by purpose.
 *
 * No money is summed here. Flock purchases and broiler sales are already
 * in Finance ([auto:flock-*], [auto:flock-sale-*]); the Finance report
 * covers them.
 * Lay % uses each coop's CURRENT bird count, so it is an estimate.
 * ============================================================
 */

async function rows(table) {
  try {
    const { data, error } = await supabase.from(table).select("*");
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

const sum = (list, f) => list.reduce((s, r) => s + (Number(f(r)) || 0), 0);
const laid = (e) => (Number(e.eggs_collected) || 0) + (Number(e.eggs_damaged) || 0);
const purposeLabel = (f) => (isLayer(f) ? "Layers" : isBroiler(f) ? "Broilers" : f.purpose || "Poultry");

/** Pure calculation (no database), exported for testing. */
export function buildPoultryReport({ flocks = [], logs = [], deaths = [], eggs = [], weighings = [] }, { from, to, ctx = null } = {}) {
  const active = flocks.filter((f) => !isClosed(f));
  const byFlock = (list, id) => list.filter((r) => r.flock_id === id);
  const periodLogs = logs.filter((l) => inPeriod(l.log_date, from, to));
  const periodDeaths = deaths.filter((d) => inPeriod(d.log_date, from, to));
  const periodEggs = eggs.filter((e) => inPeriod(e.log_date, from, to));

  const placed = flocks.filter((f) => f.placed_date && inPeriod(f.placed_date, from, to));
  const closed = flocks.filter((f) => isClosed(f) && f.closed_date && inPeriod(f.closed_date, from, to));

  const birdsNow = sum(active, (f) => f.bird_count);
  const layersNow = sum(active.filter(isLayer), (f) => f.bird_count);
  const broilersNow = sum(active.filter(isBroiler), (f) => f.bird_count);
  const deathsInPeriod = sum(periodDeaths, (d) => d.quantity);
  const feedKg = sum(periodLogs, (l) => l.feed_kg);
  const waterL = sum(periodLogs, (l) => l.water_l);
  const goodEggs = sum(periodEggs, (e) => e.eggs_collected);
  const damagedEggs = sum(periodEggs, (e) => e.eggs_damaged);
  const eggDays = new Set(periodEggs.map((e) => e.log_date)).size;

  // ── Per active coop ──────────────────────────────────────
  const coopItems = active.map((f) => {
    const d = sum(byFlock(periodDeaths, f.id), (x) => x.quantity);
    const parts = [`${(Number(f.bird_count) || 0).toLocaleString()} birds`, `${d.toLocaleString()} deaths`];
    if (isLayer(f)) {
      const fe = byFlock(periodEggs, f.id);
      const good = sum(fe, (x) => x.eggs_collected);
      const birds = Number(f.bird_count) || 0;
      const lay = fe.length > 0 && birds > 0 ? (sum(fe, laid) / fe.length / birds) * 100 : null;
      parts.push(`${good.toLocaleString()} eggs`);
      if (lay != null) parts.push(`lay ${lay.toFixed(1)}% est.`);
    }
    if (isBroiler(f)) {
      const s = cycleStats(f, { logs: byFlock(logs, f.id), deaths: byFlock(deaths, f.id), weighings: byFlock(weighings, f.id) });
      if (s.age != null) parts.push(s.target ? `day ${s.age} of ${s.target}` : `day ${s.age}`);
    }
    const feed = sum(byFlock(periodLogs, f.id), (x) => x.feed_kg);
    if (feed > 0) parts.push(`feed ${formatMass(feed, ctx)}`);
    return { label: `${f.coop_name} (${purposeLabel(f)})`, value: parts.join(" · ") };
  });

  // ── Broiler cycles ended in the period ───────────────────
  const cycleItems = closed.map((f) => {
    const s = cycleStats(f, { logs: byFlock(logs, f.id), deaths: byFlock(deaths, f.id), weighings: byFlock(weighings, f.id) });
    const parts = [
      `${s.age ?? "?"} days`,
      `${s.birdsSold.toLocaleString()} sold`,
      `mortality ${s.mortalityPct == null ? "\u2014" : `${s.mortalityPct.toFixed(1)}%`}`,
    ];
    if (s.avgSoldWeightKg) parts.push(`avg ${formatMass(s.avgSoldWeightKg, ctx)}`);
    if (s.fcr) parts.push(`FCR ${s.fcr.toFixed(2)}`);
    return { label: `${f.coop_name} cycle ${f.cycle_number || 1} (ended ${f.closed_date})`, value: parts.join(" · ") };
  });

  const sections = [];
  if (flocks.length > 0) {
    sections.push({
      title: "Poultry Activity (this period)",
      items: [
        { label: "Flocks placed", value: `${placed.length} (${sum(placed, (f) => f.initial_count ?? f.bird_count).toLocaleString()} birds)` },
        { label: "Bird deaths", value: deathsInPeriod.toLocaleString() },
        { label: "Feed given", value: formatMass(feedKg, ctx) },
        { label: "Water given", value: formatVolume(waterL, ctx) },
        ...(eggs.length > 0 || layersNow > 0 ? [
          { label: "Eggs collected (good)", value: `${goodEggs.toLocaleString()} (${trays(goodEggs).toLocaleString()} trays of 30)` },
          { label: "Eggs damaged", value: `${damagedEggs.toLocaleString()}${goodEggs + damagedEggs > 0 ? ` (${((damagedEggs / (goodEggs + damagedEggs)) * 100).toFixed(1)}%)` : ""}` },
          { label: "Average eggs per counted day", value: eggDays > 0 ? Math.round(goodEggs / eggDays).toLocaleString() : "\u2014" },
        ] : []),
        { label: "Broiler cycles ended", value: closed.length },
      ],
    });
    sections.push({
      title: "Poultry Now (snapshot)",
      items: [
        { label: "Active coops", value: active.length },
        { label: "Birds alive", value: birdsNow.toLocaleString() },
        { label: "Layers", value: layersNow.toLocaleString() },
        { label: "Broilers", value: broilersNow.toLocaleString() },
        ...(birdsNow - layersNow - broilersNow > 0
          ? [{ label: "Other poultry", value: (birdsNow - layersNow - broilersNow).toLocaleString() }] : []),
      ],
    });
    if (coopItems.length > 0) sections.push({ title: "Poultry by Coop", items: coopItems });
    if (cycleItems.length > 0) sections.push({ title: "Broiler Cycles Ended", items: cycleItems });
  }

  return {
    sections,
    data: {
      hasPoultry: flocks.length > 0,
      coopsNow: active.length,
      birdsNow,
      layersNow,
      broilersNow,
      deathsThisPeriod: deathsInPeriod,
      feedKgThisPeriod: feedKg,
      eggsThisPeriod: goodEggs,
      cyclesEndedThisPeriod: closed.length,
    },
  };
}

export async function getPoultryReport({ from, to, ctx = null } = {}) {
  const [flocks, logs, deaths, eggs, weighings] = await Promise.all([
    rows("livestock_flocks"), rows("flock_daily_logs"), rows("flock_mortality"),
    rows("flock_egg_logs"), rows("flock_weighings"),
  ]);
  return buildPoultryReport({ flocks, logs, deaths, eggs, weighings }, { from, to, ctx });
}
