/**
 * Top-row KPI card on Livestock / Crops: shows one headline market price
 * and scrolls down to the full Market Prices section when clicked.
 */
import { useEffect, useState } from "react";
import StorefrontIcon from "@mui/icons-material/Storefront";
import { PremiumStatCard } from "../../design";
import useFarmContext from "../../hooks/useFarmContext";
import { formatCurrency } from "../../utils/currency";
import { commoditiesForSection, marketPricesAnchor } from "../../constants/marketCommodities";
import { getLatestMarketPrices } from "../../services/marketPriceService";
import useFarmRole from "../../hooks/useFarmRole";

// Preferred headline per page (falls back to the first commodity with a price).
const HEADLINE = { crops: "maize_white", livestock: "weaner_calves" };

function scrollToPrices(section) {
  const el = document.getElementById(marketPricesAnchor(section));
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  // Brief highlight so the farmer sees where they landed.
  el.animate?.(
    [{ boxShadow: "0 0 0 3px rgba(46,125,50,0.45)" }, { boxShadow: "0 0 0 0 rgba(46,125,50,0)" }],
    { duration: 1600, easing: "ease-out" }
  );
}

/** Market prices are money: managers only. */
export default function MarketPriceStatCard(props) {
  const { ready, isManager } = useFarmRole();
  if (!ready || !isManager) return null;
  return <MarketPriceStatCardInner {...props} />;
}

function MarketPriceStatCardInner({ section = "crops" }) {
  const farmCtx = useFarmContext();
  const currency = (farmCtx?.currency || "ZAR").toUpperCase();
  const [prices, setPrices] = useState(null);

  useEffect(() => {
    let active = true;
    getLatestMarketPrices(currency).then((p) => { if (active) setPrices(p); });
    return () => { active = false; };
  }, [currency]);

  const commodities = commoditiesForSection(section);
  const withPrice = commodities.filter((c) => prices?.[c.key]?.latest);
  const headline = withPrice.find((c) => c.key === HEADLINE[section]) || withPrice[0] || null;
  const latest = headline ? prices[headline.key].latest : null;
  const change = headline ? prices[headline.key].changePct : null;

  let subtitle = "Tap to see market prices";
  if (latest) {
    const trend = change == null ? "" : ` · ${change > 0 ? "▲" : change < 0 ? "▼" : ""}${Math.abs(change).toFixed(1)}%`;
    subtitle = `${headline.label} / ${latest.unit}${trend} · tap for all ${withPrice.length}`;
  } else if (prices) {
    subtitle = "No prices published yet";
  }

  return (
    <PremiumStatCard
      label="Market Prices"
      value={latest ? formatCurrency(latest.price, farmCtx || currency) : "\u2014"}
      subtitle={subtitle}
      icon={<StorefrontIcon sx={{ fontSize: 28 }} />}
      iconBg="rgba(46,125,50,0.12)"
      iconColor="#2E7D32"
      onClick={() => scrollToPrices(section)}
    />
  );
}
