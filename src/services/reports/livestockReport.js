import { supabase } from "../supabase";
import { inPeriod } from "./_period";
import { formatMass } from "../../utils/units";
import { getPoultryReport } from "./poultryReport";

/**
 * ============================================================
 * Livestock Performance Report — Phase 1
 *
 * The livestock schema is primarily current-state (status transitions
 * replace deletion: Active/Sold/Slaughtered/Deceased/Archived). We do
 * NOT fabricate monthly events the schema cannot support.
 *
 * PERIOD ACTIVITY that CAN be derived reliably:
 *   - Animals purchased in the period (purchase_date within range).
 * Everything else (herd composition, health status) is reported as a
 * clearly labelled CURRENT-STATE snapshot.
 *
 * No financial totals are produced here — purchase cost belongs to
 * Finance (autoFinanceService already mirrors purchase_price into
 * finance_records as [auto:purchase-*]); summing purchase_price here
 * would double-count, so we do not.
 * ============================================================
 */

export async function generateLivestockReport({ from, to, farmContext } = {}) {
  const ctx = farmContext || null;
  const [{ data: animals }, poultry] = await Promise.all([
    supabase.from("livestock").select("*"),
    // Coops / flocks (head counts). Fails soft to an empty section.
    getPoultryReport({ from, to, ctx }).catch(() => ({ sections: [], data: { hasPoultry: false, birdsNow: 0 } })),
  ]);
  const list = animals || [];
  const p = poultry.data;

  // ── Period activity ────────────────────────────────────────────
  const purchasedInPeriod = list.filter((a) => a.purchase_date && inPeriod(a.purchase_date, from, to));

  // ── Current state (snapshot) ───────────────────────────────────
  const active = list.filter((a) => a.status === "Active" || a.status === "Healthy").length;
  const pregnant = list.filter((a) => a.status === "Pregnant").length;
  const sold = list.filter((a) => a.status === "Sold").length;
  const avgWeight = list.length > 0 ? Math.round(list.reduce((s, a) => s + Number(a.weight || 0), 0) / list.length) : 0;

  return {
    title: "Livestock Performance Report",
    statistics: {
      animalsPurchasedThisPeriod: purchasedInPeriod.length,
      currentHerdSize: list.length,
      activeNow: active,
      averageWeight: formatMass(avgWeight, ctx),
      ...(p.hasPoultry ? {
        poultryBirdsNow: p.birdsNow.toLocaleString(),
        totalAnimalsInclPoultry: (list.length + p.birdsNow).toLocaleString(),
      } : {}),
    },
    sections: [
      {
        title: "Livestock Activity (this period)",
        items: [
          { label: "Animals purchased", value: purchasedInPeriod.length },
        ],
      },
      {
        title: "Current State (snapshot)",
        items: [
          { label: p.hasPoultry ? "Individual animals" : "Current herd size", value: list.length },
          ...(p.hasPoultry ? [
            { label: "Poultry birds (in coops)", value: p.birdsNow.toLocaleString() },
            { label: "Total animals incl. poultry", value: (list.length + p.birdsNow).toLocaleString() },
          ] : []),
          { label: "Active", value: active },
          { label: "Pregnant", value: pregnant },
          { label: "Sold (all-time)", value: sold },
          { label: p.hasPoultry ? "Average weight (individual animals)" : "Average weight", value: formatMass(avgWeight, ctx) },
        ],
      },
      ...poultry.sections,
    ],
    livestockData: {
      purchasedThisPeriod: purchasedInPeriod.length,
      currentHerdSize: list.length,
      activeNow: active,
      poultry: p,
    },
    aiSummary: [
      purchasedInPeriod.length > 0
        ? `${purchasedInPeriod.length} animal(s) purchased this period. Current herd: ${list.length}.`
        : `No animal purchases this period. Current herd: ${list.length}.`,
      p.hasPoultry
        ? `Poultry: ${p.birdsNow.toLocaleString()} birds in ${p.coopsNow} active coop(s), ${p.deathsThisPeriod.toLocaleString()} death(s) this period`
          + (p.eggsThisPeriod > 0 ? `, ${p.eggsThisPeriod.toLocaleString()} eggs collected.` : ".")
        : "",
    ].filter(Boolean).join(" "),
  };
}
