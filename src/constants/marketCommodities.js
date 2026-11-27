/**
 * Feldrix — commodities shown on the Market Prices card.
 *
 * `key` is stored in market_prices.commodity_key, so never rename a key;
 * add a new one instead. `unit` is what the price is per; `section` decides
 * whether it shows on the Livestock or the Crops page.
 * The list is the starting set; staff can only enter prices for these keys.
 */
export const MARKET_COMMODITIES = [
  // ── Livestock ───────────────────────────────────────────
  { key: "weaner_calves", label: "Weaner calves (live)", section: "livestock", unit: "kg" },
  { key: "beef_class_a", label: "Beef Class A (carcass)", section: "livestock", unit: "kg" },
  { key: "lamb_a2a3", label: "Lamb A2/A3 (carcass)", section: "livestock", unit: "kg" },
  { key: "pork_porker", label: "Pork, porker (carcass)", section: "livestock", unit: "kg" },
  { key: "broiler_live", label: "Broilers (live)", section: "livestock", unit: "kg" },
  { key: "chicken_fresh", label: "Chicken, fresh (processor price)", section: "livestock", unit: "kg" },
  { key: "chicken_frozen", label: "Chicken, frozen (processor price)", section: "livestock", unit: "kg" },
  // Key kept for existing prices; filled from SAPA graded-egg producer prices.
  { key: "eggs_large", label: "Eggs, graded (producer price)", section: "livestock", unit: "tray of 30" },
  // ── Crops ───────────────────────────────────────────────
  { key: "maize_white", label: "White maize", section: "crops", unit: "ton" },
  { key: "maize_yellow", label: "Yellow maize", section: "crops", unit: "ton" },
  { key: "wheat", label: "Wheat", section: "crops", unit: "ton" },
  { key: "soybeans", label: "Soybeans", section: "crops", unit: "ton" },
  { key: "sunflower", label: "Sunflower seed", section: "crops", unit: "ton" },
];

export const commodityByKey = (key) => MARKET_COMMODITIES.find((c) => c.key === key) || null;
export const commoditiesForSection = (section) => MARKET_COMMODITIES.filter((c) => c.section === section);

/** Element id of the Market Prices section on a page (for the top-row card link). */
export const marketPricesAnchor = (section) => `market-prices-${section}`;
