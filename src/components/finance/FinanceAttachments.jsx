/**
 * Feldrix — Invoices / receipts on a finance entry.
 *   AttachmentManager  list, preview, upload and delete files on a saved record
 *   AttachmentsDialog  AttachmentManager in a dialog (opened from the table)
 *   PendingFilePicker  choose files on a NEW entry; uploaded after it is saved
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
  LinearProgress, Stack, Tooltip, Typography,
} from "@mui/material";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import CloseIcon from "@mui/icons-material/Close";
import {
  getAttachments, uploadAttachment, deleteAttachment, getAttachmentUrl, validateAttachment,
  formatFileSize, ATTACHMENT_ACCEPT, MAX_ATTACHMENTS_PER_RECORD,
} from "../../services/financeAttachmentService";

const isImage = (mime) => String(mime).startsWith("image/");

function FileRow({ name, size, mime, url, onDelete, busy }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center"
      sx={{ p: 1, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
      <Box sx={{ width: 48, height: 48, flexShrink: 0, borderRadius: 1, overflow: "hidden", bgcolor: "grey.100",
        display: "flex", alignItems: "center", justifyContent: "center" }}>
        {isImage(mime) && url
          ? <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          : <PictureAsPdfIcon color="error" />}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600} noWrap title={name}>{name}</Typography>
        <Typography variant="caption" color="text.secondary">{formatFileSize(size)}</Typography>
      </Box>
      {url && (
        <Tooltip title="Open">
          <IconButton size="small" component="a" href={url} target="_blank" rel="noopener noreferrer">
            <OpenInNewIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {onDelete && (
        <Tooltip title="Remove">
          <span>
            <IconButton size="small" color="error" onClick={onDelete} disabled={busy}>
              <DeleteOutlinedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      )}
    </Stack>
  );
}

/** Files on a saved finance record. onChange(count) after any change. */
export function AttachmentManager({ recordId, onChange }) {
  const [items, setItems] = useState([]); // attachment rows with .url
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const rows = await getAttachments(recordId);
      const withUrls = await Promise.all(rows.map(async (a) => {
        try { return { ...a, url: await getAttachmentUrl(a) }; } catch { return { ...a, url: null }; }
      }));
      setItems(withUrls);
      setError("");
      return withUrls.length;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [recordId]);

  useEffect(() => {
    let active = true;
    getAttachments(recordId)
      .then((rows) => Promise.all(rows.map(async (a) => {
        try { return { ...a, url: await getAttachmentUrl(a) }; } catch { return { ...a, url: null }; }
      })))
      .then((rows) => { if (active) { setItems(rows); setError(""); } })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [recordId]);

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (inputRef.current) inputRef.current.value = "";
    if (files.length === 0) return;
    if (items.length + files.length > MAX_ATTACHMENTS_PER_RECORD) {
      return alert(`A finance entry can have at most ${MAX_ATTACHMENTS_PER_RECORD} files.`);
    }
    const problems = files.map(validateAttachment).filter(Boolean);
    if (problems.length) return alert(problems.join("\n"));
    setBusy(true);
    const failed = [];
    for (const f of files) {
      try { await uploadAttachment(recordId, f); } catch (e) { failed.push(e.message); }
    }
    const count = await load();
    setBusy(false);
    if (failed.length) alert(`Some files were not uploaded:\n${failed.join("\n")}`);
    if (count != null) onChange?.(count);
  }

  async function handleDelete(a) {
    if (!window.confirm(`Remove "${a.original_filename}"?`)) return;
    setBusy(true);
    try {
      await deleteAttachment(a);
      const count = await load();
      if (count != null) onChange?.(count);
    } catch (e) {
      alert(e.message);
    }
    setBusy(false);
  }

  return (
    <Stack spacing={1}>
      {loading ? <LinearProgress /> : items.length === 0 && !error && (
        <Typography variant="body2" color="text.secondary">No invoice or receipt attached yet.</Typography>
      )}
      {error && <Typography variant="body2" color="error">{error}</Typography>}
      {items.map((a) => (
        <FileRow key={a.id} name={a.original_filename} size={a.file_size} mime={a.mime_type}
          url={a.url} busy={busy} onDelete={() => handleDelete(a)} />
      ))}
      {busy && <LinearProgress />}
      <Box>
        <input ref={inputRef} type="file" accept={ATTACHMENT_ACCEPT} multiple hidden
          onChange={(e) => handleFiles(e.target.files)} />
        <Button size="small" variant="outlined" startIcon={<AttachFileIcon />} disabled={busy}
          onClick={() => inputRef.current?.click()}>
          Attach invoice / receipt
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          PDF or photo (JPG, PNG, WebP), up to 10 MB each. On a phone you can take a photo of the slip.
        </Typography>
      </Box>
    </Stack>
  );
}

export function AttachmentsDialog({ record, onClose, onChange }) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        Invoices & receipts
        <Typography variant="body2" color="text.secondary">
          {record.transaction_date} · {record.transaction_type}{record.description ? ` · ${record.description}` : ""}
        </Typography>
      </DialogTitle>
      <DialogContent>
        <AttachmentManager recordId={record.id} onChange={onChange} />
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** For a NEW entry: keeps chosen files in memory until the entry is saved. */
export function PendingFilePicker({ files, onChange }) {
  const inputRef = useRef(null);
  function add(fileList) {
    const chosen = Array.from(fileList || []);
    if (inputRef.current) inputRef.current.value = "";
    const problems = chosen.map(validateAttachment).filter(Boolean);
    if (problems.length) alert(problems.join("\n"));
    const ok = chosen.filter((f) => !validateAttachment(f));
    const next = [...files, ...ok].slice(0, MAX_ATTACHMENTS_PER_RECORD);
    if (files.length + ok.length > MAX_ATTACHMENTS_PER_RECORD) {
      alert(`A finance entry can have at most ${MAX_ATTACHMENTS_PER_RECORD} files.`);
    }
    onChange(next);
  }
  return (
    <Stack spacing={1}>
      {files.map((f, i) => (
        <Stack key={`${f.name}-${i}`} direction="row" spacing={1} alignItems="center"
          sx={{ p: 1, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
          {isImage(f.type) ? <AttachFileIcon fontSize="small" /> : <PictureAsPdfIcon fontSize="small" color="error" />}
          <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap title={f.name}>{f.name}</Typography>
          <Typography variant="caption" color="text.secondary">{formatFileSize(f.size)}</Typography>
          <IconButton size="small" onClick={() => onChange(files.filter((_, j) => j !== i))}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Box>
        <input ref={inputRef} type="file" accept={ATTACHMENT_ACCEPT} multiple hidden onChange={(e) => add(e.target.files)} />
        <Button type="button" size="small" variant="outlined" startIcon={<AttachFileIcon />}
          onClick={() => inputRef.current?.click()}>
          Attach invoice / receipt
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          PDF or photo (JPG, PNG, WebP), up to 10 MB each. Uploaded when you save.
        </Typography>
      </Box>
    </Stack>
  );
}
