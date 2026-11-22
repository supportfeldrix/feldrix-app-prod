import { useEffect, useState } from "react";

import {
  Box,
  Chip,
  IconButton,
  InputAdornment,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";

import SearchIcon from "@mui/icons-material/Search";
import EditIcon from "@mui/icons-material/Edit";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import Badge from "@mui/material/Badge";
import { AttachmentsDialog } from "./FinanceAttachments";
import { getAttachmentCounts } from "../../services/financeAttachmentService";

import { deleteFinanceRecord } from "../../services/financeService";
import { getFarmContext } from "../../services/profileService";
import { radius, transitions } from "../../design/tokens";
import { formatQuantity } from "../../constants/financeUnits";
import { formatCurrency } from "../../utils/currency";

function getAppliesToLabel(record) {
  const scope = record.applies_to || (record.animal_id ? "animal" : "farm");
  if (scope === "farm") return "Entire Farm";
  if (scope === "livestock") return "Livestock";
  if (scope === "animal") return record.animal?.tag ? `Animal • ${record.animal.tag}` : "Deleted Animal";
  return "Entire Farm";
}

function formatDate(date) {
  if (!date) return "\u2014";
  try {
    return new Date(date).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
  } catch { return "\u2014"; }
}

// Farm-aware amount. A record's currency is its own (if ever set) else the
// farm operating currency; with no context it falls back to ZAR/en-ZA — the
// exact previous behaviour — so SA is unchanged.
function formatAmount(value, category, ctx, record) {
  const currencyCtx = record?.currency || ctx || undefined;
  const formatted = formatCurrency(Math.abs(Number(value || 0)), currencyCtx);
  return category === "Income" ? `+${formatted}` : `-${formatted}`;
}

export default function FinanceTable({ records = [], onEdit, refreshRecords }) {
  const [search, setSearch] = useState("");
  const [farmCtx, setFarmCtx] = useState(null);
  const [attachmentCounts, setAttachmentCounts] = useState({});
  const [docsRecord, setDocsRecord] = useState(null);
  useEffect(() => {
    getFarmContext().then(setFarmCtx).catch(() => {});
  }, []);
  // Paperclip counts; reloaded whenever the records change. Fails soft
  // (e.g. before the attachments migration is applied).
  useEffect(() => {
    let active = true;
    getAttachmentCounts()
      .then((c) => { if (active) setAttachmentCounts(c); })
      .catch(() => {});
    return () => { active = false; };
  }, [records]);
  function refreshCounts() {
    getAttachmentCounts().then(setAttachmentCounts).catch(() => {});
  }

  const filtered = records.filter((record) => {
    const term = search.toLowerCase();
    return (
      getAppliesToLabel(record).toLowerCase().includes(term) ||
      (record.animal?.tag || "").toLowerCase().includes(term) ||
      (record.transaction_type || "").toLowerCase().includes(term) ||
      (record.category || "").toLowerCase().includes(term) ||
      (record.description || "").toLowerCase().includes(term) ||
      (record.supplier || "").toLowerCase().includes(term)
    );
  });

  async function handleDelete(e, id) {
    e.stopPropagation();
    const files = attachmentCounts[id] || 0;
    if (!window.confirm(files
      ? `Delete this finance record and its ${files} attached file${files === 1 ? "" : "s"}?`
      : "Delete this finance record?")) return;
    try {
      await deleteFinanceRecord(id);
      await refreshRecords();
    } catch (err) { alert(err.message); }
  }

  function handleEdit(e, record) {
    e.stopPropagation();
    onEdit?.(record);
  }

  return (
    <Box
      sx={{
        bgcolor: "background.paper",
        borderRadius: radius.cardLarge,
        border: "1px solid",
        borderColor: "divider",
        overflow: "hidden",
      }}
    >
      {/* Header + Search */}
      <Stack
        direction={{ xs: "column", sm: "row" }}
        justifyContent="space-between"
        alignItems={{ xs: "stretch", sm: "center" }}
        spacing={2}
        sx={{ px: 3, py: 2.5 }}
      >
        <Stack spacing={0.25}>
          <Typography variant="subtitle1" fontWeight={700} color="text.primary">
            Finance Records
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {filtered.length} transaction{filtered.length !== 1 ? "s" : ""}
          </Typography>
        </Stack>

        <TextField
          size="small"
          placeholder="Search by type, category or description..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon sx={{ fontSize: 20, color: "text.disabled" }} />
              </InputAdornment>
            ),
          }}
          sx={{
            minWidth: 280,
            "& .MuiOutlinedInput-root": { borderRadius: radius.input },
          }}
        />
      </Stack>

      {/* Table */}
      <TableContainer sx={{ maxHeight: 600 }}>
        <Table stickyHeader size="medium">
          <TableHead>
            <TableRow>
              <TableCell sx={headerCell}>Date</TableCell>
              <TableCell sx={headerCell}>Type</TableCell>
              <TableCell sx={headerCell}>Category</TableCell>
              <TableCell sx={headerCell}>Applies To</TableCell>
              <TableCell sx={headerCell}>Description</TableCell>
              <TableCell sx={headerCell} align="right">Amount</TableCell>
              <TableCell sx={headerCell} align="right">Actions</TableCell>
            </TableRow>
          </TableHead>

          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} sx={{ py: 6, textAlign: "center" }}>
                  <Typography color="text.secondary">No finance records match your search.</Typography>
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((record, index) => (
                <TableRow
                  key={record.id}
                  hover
                  sx={{
                    cursor: "default",
                    bgcolor: index % 2 === 0 ? "background.paper" : "grey.50",
                    transition: transitions.fast,
                    "&:hover": {
                      bgcolor: "rgba(46,125,50,0.04)",
                      borderLeft: "3px solid",
                      borderLeftColor: "success.main",
                    },
                    "& td": { borderBottom: "1px solid", borderBottomColor: "divider" },
                  }}
                >
                  <TableCell sx={dataCell}>
                    <Typography variant="body2" color="text.secondary">
                      {formatDate(record.transaction_date)}
                    </Typography>
                  </TableCell>

                  <TableCell sx={dataCell}>
                    <Typography variant="body2" fontWeight={600} color="text.primary">
                      {record.transaction_type}
                    </Typography>
                    {/* Phase 2: show quantity + unit only when recorded (no fake zeros). */}
                    {formatQuantity(record.quantity, record.unit) && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        {formatQuantity(record.quantity, record.unit)}
                      </Typography>
                    )}
                    {/* Supplier only when supplied. */}
                    {record.supplier && (
                      <Typography variant="caption" color="text.disabled" sx={{ display: "block" }}>
                        {record.supplier}
                      </Typography>
                    )}
                  </TableCell>

                  <TableCell sx={dataCell}>
                    <Chip
                      label={record.category}
                      size="small"
                      color={record.category === "Income" ? "success" : "error"}
                      sx={{ fontWeight: 700, fontSize: "0.72rem", height: 26 }}
                    />
                  </TableCell>

                  <TableCell sx={dataCell}>
                    <Typography variant="body2" color="text.secondary">
                      {getAppliesToLabel(record)}
                    </Typography>
                  </TableCell>

                  <TableCell sx={dataCell}>
                    <Typography variant="body2" color="text.secondary" noWrap sx={{ maxWidth: 200 }}>
                      {record.description || "\u2014"}
                    </Typography>
                  </TableCell>

                  <TableCell sx={dataCell} align="right">
                    <Typography
                      variant="body2"
                      fontWeight={700}
                      sx={{ color: record.category === "Income" ? "success.main" : "error.main" }}
                    >
                      {formatAmount(record.amount, record.category, farmCtx, record)}
                    </Typography>
                  </TableCell>

                  <TableCell sx={dataCell} align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      <Tooltip title={attachmentCounts[record.id] ? `${attachmentCounts[record.id]} invoice/receipt file(s)` : "Attach invoice / receipt"}>
                        <span>
                          <IconButton size="small" color={attachmentCounts[record.id] ? "success" : "default"}
                            disabled={String(record.id).startsWith("offline-")}
                            onClick={(e) => { e.stopPropagation(); setDocsRecord(record); }}>
                            <Badge badgeContent={attachmentCounts[record.id] || 0} color="success" invisible={!attachmentCounts[record.id]}>
                              <AttachFileIcon sx={{ fontSize: 18 }} />
                            </Badge>
                          </IconButton>
                        </span>
                      </Tooltip>
                      <Tooltip title="Edit">
                        <IconButton size="small" color="primary" onClick={(e) => handleEdit(e, record)}>
                          <EditIcon sx={{ fontSize: 18 }} />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Delete">
                        <IconButton size="small" color="error" onClick={(e) => handleDelete(e, record.id)}>
                          <DeleteOutlinedIcon sx={{ fontSize: 18 }} />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {docsRecord && (
        <AttachmentsDialog
          record={docsRecord}
          onClose={() => setDocsRecord(null)}
          onChange={refreshCounts}
        />
      )}
    </Box>
  );
}

const headerCell = {
  fontWeight: 700,
  fontSize: "0.75rem",
  textTransform: "uppercase",
  letterSpacing: 0.5,
  color: "text.secondary",
  bgcolor: "grey.50",
  borderBottom: "2px solid",
  borderBottomColor: "divider",
  py: 1.5,
};

const dataCell = {
  py: 1.8,
  px: 2,
};
