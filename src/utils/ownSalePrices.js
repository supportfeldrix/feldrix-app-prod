/**
 * Feldrix — the farmer's own average sale prices, from their own records.
 *
 * Source: Finance INCOME entries that have a quantity + unit, plus closed
 * broiler cycles (sale amount ÷ live weight sold). Weighted average =
 * total amount ÷ total quantity, over the last `months` months.
 *
 * Units are normalised to metric so they line up with the market prices:
 *   mass → per kg (per ton for crop / hay sales), volume → per litre,
 *   eggs counted per egg → per tray of 30, head / unit / bag / bale as-is.
 * Automatic broiler-sale Finance entries ([auto:flock-sale-…]) are skipped
 * because the cycle itself is used (it has the weight); counting both would
 * double up.
 */
const KG_PER = { kg: 1, lb: 0.45359237, tonne: 1000, ton: 907.18474 };
const L_PER = { litre: 1, gallon: 3.785411784 };
const PER_TON_TYPES = ["Crop Sale", "Hay Sale"];
const CROP_TYPES = ["Crop Sale", "Hay Sale"];

const withinMonths = (date, months) => {
  if (!date) return false;
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - months);
  return String(date).slice(0, 10) >= cutoff.toISOString().slice(0, 10);
};

/** Quantity in the comparable basis, and the label for "per …". */
function basisFor(record) {
  const qty = Number(record.quantity);
  const unit = record.unit;
  if (!(qty > 0) || !unit) return null;
  if (KG_PER[unit]) {
    const kg = qty * KG_PER[unit];
    return PER_TON_TYPES.includes(record.transaction_type)
      ? { qty: kg / 1000, per: "ton" }
      : { qty: kg, per: "kg" };
  }
  if (L_PER[unit]) return { qty: qty * L_PER[unit], per: "litre" };
  if (record.transaction_type === "Eggs" && unit === "unit") return { qty: qty / 30, per: "tray of 30" };
  return { qty, per: unit }; // head, unit, bag, bale, …
}

/**
 * @param financeRecords finance_records rows
 * @param animalsById    { [livestock.id]: livestock row } for species names
 * @param flocks         livestock_flocks rows (closed broiler cycles are used)
 * @returns { livestock: [...], crops: [...] } each item:
 *   { key, label, per, price, quantity, count, matchKey }
 *   matchKey links an item to a market commodity when it is directly comparable.
 */
export function computeOwnSalePrices({ financeRecords = [], animalsById = {}, flocks = [], months = 12 } = {}) {
  const groups = {};
  for (const r of financeRecords) {
    if (r.category !== "Income") continue;
    if (!withinMonths(r.transaction_date, months)) continue;
    if (String(r.description || "").includes("[auto:flock-sale-")) continue;
    const basis = basisFor(r);
    if (!basis) continue;
    const species = r.transaction_type === "Animal Sale"
      ? (animalsById[r.animal_id]?.category || animalsById[r.animal_id]?.animal_type || null)
      : null;
    const label = species ? `${species} sales` : r.transaction_type;
    const key = `${label}|${basis.per}`;
    const g = groups[key] || (groups[key] = {
      key, label, per: basis.per, amount: 0, quantity: 0, count: 0,
      section: CROP_TYPES.includes(r.transaction_type) ? "crops" : "livestock",
      matchKey: r.transaction_type === "Eggs" && basis.per === "tray of 30" ? "eggs_large" : null,
    });
    g.amount += Number(r.amount) || 0;
    g.quantity += basis.qty;
    g.count += 1;
  }

  // Broilers from closed cycles: sale amount ÷ live weight sold.
  const broilerCycles = flocks.filter((f) => f.status === "Closed"
    && withinMonths(f.closed_date, months)
    && Number(f.sale_amount) > 0 && Number(f.total_weight_sold_kg) > 0);
  if (broilerCycles.length > 0) {
    groups["broilers|kg"] = {
      key: "broilers|kg", label: "Broiler sales (live)", per: "kg", section: "livestock", matchKey: "broiler_live",
      amount: broilerCycles.reduce((s, f) => s + Number(f.sale_amount), 0),
      quantity: broilerCycles.reduce((s, f) => s + Number(f.total_weight_sold_kg), 0),
      count: broilerCycles.length,
    };
  }

  const items = Object.values(groups)
    .filter((g) => g.quantity > 0)
    .map((g) => ({ ...g, price: g.amount / g.quantity }))
    .sort((a, b) => b.amount - a.amount);
  return {
    livestock: items.filter((i) => i.section === "livestock"),
    crops: items.filter((i) => i.section === "crops"),
  };
}
