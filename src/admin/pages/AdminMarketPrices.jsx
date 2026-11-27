/**
 * Feldrix Control Centre — Market Prices.
 * Staff (admin / support) enter weekly reference prices that every farmer
 * sees on the Livestock and Crops pages. Each price needs a date and a
 * source; re-entering the same commodity + date updates it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, Grid, IconButton, Link, MenuItem, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import { FxCard, semantic, typography as typo } from "../../shared/design";
import { useAdminContext } from "../context/AdminContext";
import { MARKET_COMMODITIES, commodityByKey } from "../../constants/marketCommodities";
import {
  listMarketPrices, saveMarketPrice, deleteMarketPrice,
  listMarketImports, listPendingMarketPrices, approveMarketPrice, runMarketImportNow,
  getMarketPriceWarnings, IMPORT_SOURCES,
} from "../../services/marketPriceService";
import { logAuditEvent } from "../services/adminAuditService";
import { formatCurrency } from "../../utils/currency";

const CURRENCIES = ["ZAR", "USD"];
const todayStr = () => new Date().toISOString().slice(0, 10);
const EMPTY = { commodity_key: MARKET_COMMODITIES[0].key, price: "", price_date: todayStr(), source: "", source_url: "", notes: "" };

export default function AdminMarketPrices() {
  const { admin, permissions } = useAdminContext();
  const canEdit = !!permissions?.canManageMarketPrices;
  const [currency, setCurrency] = useState("ZAR");
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [imports, setImports] = useState([]);
  const [pending, setPending] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [running, setRunning] = useState(false);

  const loadImportState = useCallback(async () => {
    const [i, p, w] = await Promise.all([
      listMarketImports(60).catch(() => []),
      listPendingMarketPrices().catch(() => []),
      getMarketPriceWarnings(),
    ]);
    setImports(i);
    setPending(p);
    setWarnings(w);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      listMarketImports(60).catch(() => []),
      listPendingMarketPrices().catch(() => []),
      getMarketPriceWarnings(),
    ]).then(([i, p, w]) => { if (active) { setImports(i); setPending(p); setWarnings(w); } });
    return () => { active = false; };
  }, []);

  async function runNow(force = false) {
    setRunning(true);
    try {
      const results = await runMarketImportNow({ force });
      const summary = results.map((r) => {
        const name = IMPORT_SOURCES.find((x) => x.key === r.source_key)?.name || r.source_key;
        return `${name}: ${r.status}${r.prices_published ? `, ${r.prices_published} published` : ""}${r.prices_pending ? `, ${r.prices_pending} for review` : ""}${r.status !== "ok" || r.message !== "Imported." ? ` (${r.message})` : ""}`;
      }).join("\n");
      alert(`Import finished:\n${summary}`);
      logAuditEvent({ adminId: admin?.id, action: "market_price_import_run", targetType: "market_price", details: { force, results } });
    } catch (err) {
      alert(err.message);
    }
    await Promise.all([load(), loadImportState()]);
    setRunning(false);
  }

  async function approve(row) {
    try {
      await approveMarketPrice(row.id);
      logAuditEvent({ adminId: admin?.id, action: "market_price_approved", targetType: "market_price", targetId: String(row.id),
        details: { commodity: commodityByKey(row.commodity_key)?.label, price: Number(row.price), price_date: row.price_date, reason: row.review_reason } });
      await Promise.all([load(), loadImportState()]);
    } catch (err) {
      alert(err.message);
    }
  }
  const load = useCallback(async () => {
    try {
      setRows(await listMarketPrices({ currency }));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [currency]);

  useEffect(() => {
    let active = true;
    listMarketPrices({ currency })
      .then((r) => { if (active) { setRows(r); setError(""); } })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [currency]);

  // Latest price per commodity for the overview.
  const latest = useMemo(() => {
    const m = {};
    // Published only, i.e. what farmers currently see.
    for (const r of rows) if (r.status !== "pending" && !m[r.commodity_key]) m[r.commodity_key] = r;
    return m;
  }, [rows]);

  const set = (name) => (e) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, [name]: value };
      // Choosing a commodity pre-fills the source used last time for it.
      if (name === "commodity_key" && latest[value]) {
        next.source = latest[value].source || "";
        next.source_url = latest[value].source_url || "";
      }
      return next;
    });
  };

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      await saveMarketPrice({ ...form, currency });
      const c = commodityByKey(form.commodity_key);
      logAuditEvent({
        adminId: admin?.id,
        action: "market_price_saved",
        targetType: "market_price",
        targetId: form.commodity_key,
        details: { commodity: c?.label, price: Number(form.price), currency, price_date: form.price_date, source: form.source },
      });
      setMessage(`Saved ${c?.label}: ${formatCurrency(Number(form.price), currency)} / ${c?.unit} for ${form.price_date}.`);
      setForm((f) => ({ ...f, price: "", notes: "" }));
      await load();
    } catch (err) {
      alert(err.message);
    }
    setSaving(false);
  }

  async function remove(row) {
    const c = commodityByKey(row.commodity_key);
    if (!window.confirm(`Delete ${c?.label || row.commodity_key} price for ${row.price_date}? Farmers will no longer see it.`)) return;
    try {
      await deleteMarketPrice(row.id);
      loadImportState();
      logAuditEvent({
        adminId: admin?.id,
        action: "market_price_deleted",
        targetType: "market_price",
        targetId: String(row.id),
        details: { commodity: c?.label, price: Number(row.price), currency: row.currency, price_date: row.price_date },
      });
      await load();
    } catch (err) {
      alert(err.message);
    }
  }

  const unit = commodityByKey(form.commodity_key)?.unit;

  return (
    <Stack spacing={4}>
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={1.5}>
        <Box>
          <Typography sx={{ ...typo.pageTitle, color: semantic.text }}>Market Prices</Typography>
          <Typography sx={{ ...typo.pageSubtitle, color: semantic.textSecondary, mt: 0.25 }}>
            Reference prices farmers see on the Livestock and Crops pages. Enter the source and date with every price.
          </Typography>
        </Box>
        <TextField select size="small" label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} sx={{ minWidth: 120 }}>
          {CURRENCIES.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </TextField>
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}
      {warnings.length > 0 && (
        <Alert severity="warning">
          {warnings.map((w) => <div key={w}>{w}</div>)}
        </Alert>
      )}

      <FxCard>
        <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={1} sx={{ mb: 1.5 }}>
          <Box>
            <Typography sx={{ ...typo.sectionTitle, color: semantic.text }}>Automatic import (ZAR)</Typography>
            <Typography variant="caption" color="text.secondary">
              Checks the SAGIS, RPO and AMT weekly reports every weekday at 08:00. Prices more than 25% from the previous one wait for review below.
            </Typography>
          </Box>
          {canEdit && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" size="small" disabled={running} onClick={() => runNow(false)}>{running ? "Running..." : "Run import now"}</Button>
              <Tooltip title="Read the latest reports again even if already imported. Existing prices are never overwritten.">
                <span><Button size="small" disabled={running} onClick={() => runNow(true)}>Re-check</Button></span>
              </Tooltip>
            </Stack>
          )}
        </Stack>
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Source</TableCell>
                <TableCell>Last run</TableCell>
                <TableCell>Result</TableCell>
                <TableCell>Report</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {IMPORT_SOURCES.map((src) => {
                const last = imports.find((r) => r.source_key === src.key);
                const color = !last ? "text.secondary" : last.status === "failed" ? "error.main" : last.status === "ok" ? "success.main" : "text.secondary";
                return (
                  <TableRow key={src.key}>
                    <TableCell>{src.name}</TableCell>
                    <TableCell>{last ? new Date(last.ran_at).toLocaleString() : "never"}</TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ color }}>
                        {last ? `${last.status}${last.prices_published ? ` · ${last.prices_published} published` : ""}${last.prices_pending ? ` · ${last.prices_pending} for review` : ""}` : "\u2014"}
                      </Typography>
                      {last?.message && last.message !== "Imported." && <Typography variant="caption" color="text.secondary">{last.message}</Typography>}
                    </TableCell>
                    <TableCell>
                      {last?.report_url ? <Link href={last.report_url} target="_blank" rel="noopener noreferrer">{last.report_url.split("/").pop()}</Link> : ""}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      </FxCard>

      {pending.length > 0 && (
        <FxCard>
          <Typography sx={{ ...typo.sectionTitle, color: semantic.text, mb: 1.5 }}>Needs review ({pending.length})</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
            These imported prices changed more than 25%. Check them against the report before farmers see them.
          </Typography>
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Date</TableCell>
                  <TableCell>Commodity</TableCell>
                  <TableCell align="right">Imported price</TableCell>
                  <TableCell>Change</TableCell>
                  <TableCell>Report</TableCell>
                  {canEdit && <TableCell align="right">Action</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {pending.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.price_date}</TableCell>
                    <TableCell>{commodityByKey(r.commodity_key)?.label || r.commodity_key}</TableCell>
                    <TableCell align="right">{formatCurrency(Number(r.price), r.currency)} / {r.unit}</TableCell>
                    <TableCell>{r.review_reason}</TableCell>
                    <TableCell>{r.source_url ? <Link href={r.source_url} target="_blank" rel="noopener noreferrer">open</Link> : r.source}</TableCell>
                    {canEdit && (
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        <Button size="small" color="success" onClick={() => approve(r)}>Approve</Button>
                        <Button size="small" color="error" onClick={() => remove(r)}>Reject</Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </FxCard>
      )}
      <FxCard>
        <Typography sx={{ ...typo.sectionTitle, color: semantic.text, mb: 1.5 }}>Latest prices ({currency})</Typography>
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Commodity</TableCell>
                <TableCell align="right">Price</TableCell>
                <TableCell>Date</TableCell>
                <TableCell>Source</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {MARKET_COMMODITIES.map((c) => {
                const r = latest[c.key];
                return (
                  <TableRow key={c.key}>
                    <TableCell>{c.label}</TableCell>
                    <TableCell align="right">{r ? `${formatCurrency(Number(r.price), currency)} / ${r.unit}` : "\u2014"}</TableCell>
                    <TableCell>{r?.price_date || <Typography variant="caption" color="warning.main">not entered</Typography>}</TableCell>
                    <TableCell>{r ? (r.source_url ? <Link href={r.source_url} target="_blank" rel="noopener noreferrer">{r.source}</Link> : r.source) : ""}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      </FxCard>

      {canEdit ? (
        <FxCard>
          <Typography sx={{ ...typo.sectionTitle, color: semantic.text, mb: 1.5 }}>Add or update a price</Typography>
          <Box component="form" onSubmit={submit}>
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, md: 4 }}>
                <TextField select fullWidth size="small" label="Commodity" value={form.commodity_key} onChange={set("commodity_key")}>
                  {MARKET_COMMODITIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label} ({c.section})</MenuItem>)}
                </TextField>
              </Grid>
              <Grid size={{ xs: 6, md: 2 }}>
                <TextField required fullWidth size="small" type="number" label={`Price (${currency} / ${unit})`} value={form.price}
                  onChange={set("price")} slotProps={{ htmlInput: { min: 0, step: "any" } }} />
              </Grid>
              <Grid size={{ xs: 6, md: 2 }}>
                <TextField required fullWidth size="small" type="date" label="Price date" value={form.price_date}
                  onChange={set("price_date")} slotProps={{ inputLabel: { shrink: true } }} />
              </Grid>
              <Grid size={{ xs: 12, md: 4 }}>
                <TextField required fullWidth size="small" label="Source" placeholder="e.g. RPO weekly report, SAFEX close"
                  value={form.source} onChange={set("source")} />
              </Grid>
              <Grid size={{ xs: 12, md: 6 }}>
                <TextField fullWidth size="small" label="Source link (optional)" placeholder="https://…"
                  value={form.source_url} onChange={set("source_url")} />
              </Grid>
              <Grid size={{ xs: 12, md: 6 }}>
                <TextField fullWidth size="small" label="Notes (optional)" value={form.notes} onChange={set("notes")} />
              </Grid>
            </Grid>
            <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 2 }}>
              <Button type="submit" variant="contained" disabled={saving}>{saving ? "Saving..." : "Save price"}</Button>
              {message && <Typography variant="body2" color="success.main">{message}</Typography>}
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
              Saving the same commodity and date again replaces that price. Only publish figures you are allowed to share.
            </Typography>
          </Box>
        </FxCard>
      ) : (
        <Alert severity="info">Your role can view prices but not change them. Ask an administrator or support user.</Alert>
      )}

      <FxCard>
        <Typography sx={{ ...typo.sectionTitle, color: semantic.text, mb: 1.5 }}>History ({currency})</Typography>
        {rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">No prices entered yet.</Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Date</TableCell>
                  <TableCell>Commodity</TableCell>
                  <TableCell align="right">Price</TableCell>
                  <TableCell>Source</TableCell>
                  <TableCell>Notes</TableCell>
                  {canEdit && <TableCell />}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.price_date}</TableCell>
                    <TableCell>{commodityByKey(r.commodity_key)?.label || r.commodity_key}</TableCell>
                    <TableCell align="right">{formatCurrency(Number(r.price), r.currency)} / {r.unit}</TableCell>
                    <TableCell>
                      {r.source}
                      {r.status === "pending" && <Typography component="span" variant="caption" color="warning.main"> (needs review)</Typography>}
                    </TableCell>
                    <TableCell>{r.notes || ""}</TableCell>
                    {canEdit && (
                      <TableCell align="right">
                        <Tooltip title="Delete">
                          <IconButton size="small" color="error" onClick={() => remove(r)}><DeleteOutlinedIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </FxCard>
    </Stack>
  );
}
