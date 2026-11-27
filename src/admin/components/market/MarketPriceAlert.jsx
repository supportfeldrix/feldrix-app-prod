/**
 * Dashboard warning for market prices: failed or stale automatic imports
 * and imported prices waiting for review. Only shown to staff who can
 * manage market prices; renders nothing when everything is fine.
 */
import { useEffect, useState } from "react";
import { Alert, Button } from "@mui/material";
import { useNavigate } from "react-router-dom";
import { useAdminContext } from "../../context/AdminContext";
import { getMarketPriceWarnings } from "../../../services/marketPriceService";

export default function MarketPriceAlert() {
  const { permissions } = useAdminContext();
  const navigate = useNavigate();
  const allowed = !!permissions?.canManageMarketPrices;
  const [warnings, setWarnings] = useState([]);

  useEffect(() => {
    if (!allowed) return undefined;
    let active = true;
    getMarketPriceWarnings().then((w) => { if (active) setWarnings(w); });
    return () => { active = false; };
  }, [allowed]);

  if (!allowed || warnings.length === 0) return null;
  return (
    <Alert
      severity="warning"
      action={<Button color="inherit" size="small" onClick={() => navigate("/market-prices")}>Open Market Prices</Button>}
    >
      <strong>Market prices need attention.</strong>
      {warnings.map((w) => <div key={w}>{w}</div>)}
    </Alert>
  );
}
