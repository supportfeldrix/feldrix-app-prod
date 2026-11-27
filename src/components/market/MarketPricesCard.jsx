/**
 * Feldrix — Market Prices card (Livestock and Crops pages).
 *   - Market prices: latest staff-entered price per commodity, change since
 *     the previous entry, date and source.
 *   - Your sale prices: the farmer's own averages from Finance (last 12
 *     months), shown next to the matching market price where comparable.
 */
import { useEffect, useState } from "react";
import {
  Box, Chip, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography,
} from "@mui/material";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import TrendingDownIcon from "@mui/icons-material/TrendingDown";
import TrendingFlatIcon from "@mui/icons-material/TrendingFlat";
import { PremiumDashboardSection } from "../../design";
import useFarmContext from "../../hooks/useFarmContext";
import { formatCurrency } from "../../utils/currency";
import { commoditiesForSection, marketPricesAnchor } from "../../constants/marketCommodities";
import { getLatestMarketPrices } from "../../services/marketPriceService";
import { getFinanceRecords } from "../../services/financeService";
import { getAnimals } from "../../services/livestockService";
import { getFlocks } from "../../services/flockService";
import { computeOwnSalePrices } from "../../utils/ownSalePrices";
import useFarmRole from "../../hooks/useFarmRole";

const STALE_DAYS = 14;
const daysAgo = (date) => Math.floor((Date.now() - new Date(`${String(date).slice(0, 10)}T00:00:00Z`)) / 86400000);
const ageLabel = (date) => {
  const n = daysAgo(date);
  if (n <= 0) return "today";
  if (n === 1) return "yesterday";
  if (n < 14) return `${n} days ago`;
  return `${Math.floor(n / 7)} weeks ago`;
};

function Change({ pct }) {
  if (pct == null) return <Typography variant="caption" color="text.disabled">{"\u2014"}</Typography>;
  const flat = Math.abs(pct) < 0.05;
  const up = pct > 0;
  const Icon = flat ? TrendingFlatIcon : up ? TrendingUpIcon : TrendingDownIcon;
  const color = flat ? "text.secondary" : up ? "success.main" : "error.main";
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color }}>
      <Icon sx={{ fontSize: 16 }} />
      <Typography variant="body2" fontWeight={600}>{flat ? "0.0%" : `${up ? "+" : ""}${pct.toFixed(1)}%`}</Typography>
    </Stack>
  );
}

/** Market prices are money: managers only. */
export default function MarketPricesCard(props) {
  const { ready, isManager } = useFarmRole();
  if (!ready || !isManager) return null;
  return <MarketPricesCardInner {...props} />;
}

function MarketPricesCardInner({ section = "livestock" }) {
  const farmCtx = useFarmContext();
  const currency = (farmCtx?.currency || "ZAR").toUpperCase();
  const [prices, setPrices] = useState({});
  const [own, setOwn] = useState({ livestock: [], crops: [] });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      getLatestMarketPrices(currency),
      getFinanceRecords().catch(() => []),
      section === "livestock" ? getAnimals().catch(() => []) : Promise.resolve([]),
      section === "livestock" ? getFlocks().catch(() => []) : Promise.resolve([]),
    ]).then(([p, finance, animals, flocks]) => {
      if (!active) return;
      const animalsById = Object.fromEntries((animals || []).map((a) => [a.id, a]));
      setPrices(p);
      setOwn(computeOwnSalePrices({ financeRecords: finance || [], animalsById, flocks: flocks || [] }));
      setLoaded(true);
    });
    return () => { active = false; };
  }, [currency, section]);

  const money = (v) => formatCurrency(v, farmCtx || currency);
  const commodities = commoditiesForSection(section);
  const rows = commodities.filter((c) => prices[c.key]?.latest);
  const ownItems = own[section] || [];
  const ownByMatch = Object.fromEntries(ownItems.filter((i) => i.matchKey).map((i) => [i.matchKey, i]));
  const newest = rows.map((c) => prices[c.key].latest.price_date).sort().pop();

  return (
    // Anchor for the "Market Prices" card in the page's top row.
    <Box id={marketPricesAnchor(section)} sx={{ scrollMarginTop: 80, borderRadius: 3 }}>
    <PremiumDashboardSection
      title="Market Prices"
      description={
        newest
          ? `Reference prices entered by Feldrix, last updated ${ageLabel(newest)}. Your own average sale prices come from your Finance records.`
          : "Reference prices entered by Feldrix, with your own average sale prices from Finance."
      }
    >
      {loaded && rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          No market prices have been published yet. They will appear here once Feldrix adds them.
        </Typography>
      ) : (
        <Box sx={{ overflowX: "auto", mb: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Commodity</TableCell>
                <TableCell align="right">Market price</TableCell>
                <TableCell>Change</TableCell>
                <TableCell>Date &amp; source</TableCell>
                <TableCell align="right">Your average</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((c) => {
                const { latest, changePct } = prices[c.key];
                const mine = ownByMatch[c.key];
                const stale = daysAgo(latest.price_date) > STALE_DAYS;
                return (
                  <TableRow key={c.key} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{c.label}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      <b>{money(latest.price)}</b>
                      <Typography component="span" variant="caption" color="text.secondary"> / {latest.unit}</Typography>
                    </TableCell>
                    <TableCell><Change pct={changePct} /></TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="caption" color="text.secondary">{latest.price_date}</Typography>
                        {stale && <Chip size="small" label="older" variant="outlined" sx={{ height: 18, fontSize: "0.65rem" }} />}
                      </Stack>
                      {latest.source_url ? (
                        <Link href={latest.source_url} target="_blank" rel="noopener noreferrer" variant="caption">{latest.source}</Link>
                      ) : (
                        <Typography variant="caption" color="text.secondary" component="div">{latest.source}</Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      {mine ? (
                        <Tooltip title={`${mine.count} sale${mine.count === 1 ? "" : "s"} in the last 12 months`}>
                          <span>{money(mine.price)} <Typography component="span" variant="caption" color="text.secondary">/ {mine.per}</Typography></span>
                        </Tooltip>
                      ) : (
                        <Typography variant="caption" color="text.disabled">{"\u2014"}</Typography>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      )}

      <Typography variant="subtitle2" sx={{ mb: 1 }}>Your sale prices (last 12 months)</Typography>
      {loaded && ownItems.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No sales with a quantity yet. When you record income in Finance, add the quantity and unit
          (for example 220 kg, 10 tonne or 300 eggs) to see your average price here.
        </Typography>
      ) : (
        <Stack spacing={0.75}>
          {ownItems.map((i) => (
            <Stack key={i.key} direction="row" justifyContent="space-between"
              sx={{ py: 0.5, borderBottom: "1px solid", borderColor: "divider" }}>
              <Typography variant="body2">{i.label}</Typography>
              <Typography variant="body2">
                <b>{money(i.price)}</b> / {i.per}
                <Typography component="span" variant="caption" color="text.secondary">
                  {" "}· {i.count} sale{i.count === 1 ? "" : "s"}
                </Typography>
              </Typography>
            </Stack>
          ))}
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
        Market prices are reference figures from the source shown, not an offer to buy. Prices you get depend on grade, weight, region and buyer.
      </Typography>
    </PremiumDashboardSection>
    </Box>
  );
}
