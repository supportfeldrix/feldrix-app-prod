/**
 * Feldrix — machine usage meter: hour meter vs odometer.
 *
 * One column (machinery.hour_meter, and the same-named columns on services
 * and maintenance plans) holds the reading for every machine:
 *   - Vehicles   → ODOMETER, stored canonically in KILOMETRES.
 *                  Shown in km (metric farms) or miles (US farms).
 *   - Everything else → HOUR METER, in operating hours.
 * The meter kind follows the machine's category, so no migration is needed.
 *
 * All comparisons (due / overdue) run on the stored canonical values;
 * conversion only happens at input and display.
 */
import { isUsCustomary, kmToMiles, milesToKm } from "./units";

/** Categories whose reading is an odometer (distance), not engine hours. */
export const ODOMETER_CATEGORIES = ["Vehicle"];

export const usesOdometer = (machineOrCategory) => {
  const category = typeof machineOrCategory === "string" ? machineOrCategory : machineOrCategory?.category;
  return ODOMETER_CATEGORIES.includes(category);
};

/** "Due soon" thresholds in canonical units (hours / km). */
const DUE_SOON = {
  hours: { recommendation: 20, insight: 50 },
  distance: { recommendation: 500, insight: 1000 },
};

/**
 * Label, unit and conversion for a machine's meter.
 * @param machineOrCategory machine row or category string
 * @param ctx farm context (null = metric)
 */
export function meterInfo(machineOrCategory, ctx = null) {
  if (!usesOdometer(machineOrCategory)) {
    return {
      kind: "hours",
      unit: "hrs",
      unitLong: "hours",
      label: "Hour meter",
      currentLabel: "Current hour meter",
      intervalLabel: "Interval (hours)",
      toDisplay: (v) => Math.round(Number(v) || 0),
      fromInput: (v) => Math.round(Number(v)),
      defaultInterval: 250,
      dueSoon: DUE_SOON.hours,
    };
  }
  const us = isUsCustomary(ctx);
  const unit = us ? "mi" : "km";
  return {
    kind: "distance",
    unit,
    unitLong: us ? "miles" : "km",
    label: "Odometer",
    currentLabel: "Current odometer",
    intervalLabel: `Interval (${unit})`,
    toDisplay: (km) => Math.round(us ? kmToMiles(Number(km) || 0) : Number(km) || 0),
    fromInput: (v) => Math.round(us ? milesToKm(Number(v)) : Number(v)),
    // 10 000 km for metric farms, 5 000 mi for US farms (stored in km).
    defaultInterval: us ? Math.round(milesToKm(5000)) : 10000,
    dueSoon: DUE_SOON.distance,
  };
}

/** "12 345 km" / "1 250 hrs" from a canonical stored value. */
export function formatMeter(value, info) {
  return `${info.toDisplay(value).toLocaleString()} ${info.unit}`;
}
