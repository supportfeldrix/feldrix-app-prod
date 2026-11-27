/**
 * Feldrix — Account → Team (managers only).
 * Invite managers / workers, change roles, disable / enable, resend
 * invites, remove. The server enforces plan limits and sends the emails;
 * the invite link can also be copied or shared on WhatsApp.
 */
import { useCallback, useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from "@mui/material";
import GroupAddIcon from "@mui/icons-material/GroupAdd";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import WhatsAppIcon from "@mui/icons-material/WhatsApp";
import SendIcon from "@mui/icons-material/Send";
import {
  listTeam, inviteMember, updateMember, resendInvite, removeMember, whatsappInviteUrl,
} from "../../services/teamService";

const ROLE_HELP = {
  manager: "Everything, including Finance, Machinery, Reports, money, team and billing.",
  worker: "Dashboard, Livestock, Animal Health, Breeding, Crops, Weather and the Planners. No money.",
};

function limitText(limits) {
  if (!limits) return "";
  const part = (label, l) => (l.max == null ? `${l.used} ${label}` : `${l.used} of ${l.max} ${label}`);
  const pro = limits.managers.max == null && limits.workers.max == null;
  return `${part("managers", limits.managers)} · ${part("workers", limits.workers)}${pro ? " (Pro: unlimited)" : " (Starter plan)"}`;
}

function LinkPanel({ result, farmName, onClose }) {
  const [copied, setCopied] = useState(false);
  if (!result) return null;
  const { link, emailSent, existingAccount, name, email } = result;
  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{existingAccount ? `${name} was added` : `Invite for ${name}`}</DialogTitle>
      <DialogContent>
        <Alert severity={emailSent ? "success" : "warning"} sx={{ mb: 2 }}>
          {emailSent
            ? `An email was sent to ${email}.`
            : `The email to ${email} could not be sent. Share the link below instead.`}
        </Alert>
        <Typography variant="body2" sx={{ mb: 1 }}>
          {existingAccount
            ? "They already have a Feldrix login: they sign in with their existing password and will see your farm."
            : "They open this link once to set their password. It expires after 24 hours; use Resend for a new one."}
        </Typography>
        <TextField fullWidth size="small" value={link || ""} slotProps={{ htmlInput: { readOnly: true } }} onFocus={(e) => e.target.select()} />
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          <Button startIcon={<ContentCopyIcon />} onClick={copy}>{copied ? "Copied" : "Copy link"}</Button>
          <Button startIcon={<WhatsAppIcon />} color="success" component="a"
            href={whatsappInviteUrl({ name, farmName, link })} target="_blank" rel="noopener noreferrer">
            Share on WhatsApp
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
          Only send this link to {name}. Anyone with it can set the password for this login.
        </Typography>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Done</Button></DialogActions>
    </Dialog>
  );
}

function InviteDialog({ onClose, onInvited }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("worker");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await inviteMember({ name, email, role });
      onInvited({ ...r, name: name.trim(), email: email.trim().toLowerCase() });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit}>
        <DialogTitle>Invite to your farm</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField required size="small" label="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <TextField required size="small" type="email" label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <TextField select size="small" label="Role" value={role} onChange={(e) => setRole(e.target.value)} helperText={ROLE_HELP[role]}>
              <MenuItem value="worker">Worker</MenuItem>
              <MenuItem value="manager">Manager</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="contained" color="success" disabled={busy} startIcon={<SendIcon />}>
            {busy ? "Inviting..." : "Send invite"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export default function TeamCard() {
  const [team, setTeam] = useState(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [inviting, setInviting] = useState(false);
  const [linkResult, setLinkResult] = useState(null);

  const reload = useCallback(async () => {
    try { setTeam(await listTeam()); setError(""); } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => {
    let active = true;
    listTeam()
      .then((t) => { if (active) { setTeam(t); setError(""); } })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  async function act(member, fn, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusyId(member.id);
    try {
      const r = await fn();
      if (r?.link) setLinkResult({ ...r, name: member.display_name, email: member.email, existingAccount: false });
      await reload();
    } catch (e) {
      alert(e.message);
    }
    setBusyId(null);
  }

  const me = team?.me;
  return (
    <Card elevation={2} sx={{ borderRadius: 3 }}>
      <CardContent>
        <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={1} sx={{ mb: 1.5 }}>
          <Box>
            <Typography variant="h6" fontWeight={700}>Team</Typography>
            <Typography variant="body2" color="text.secondary">
              People who work on {team?.farm?.name || "your farm"}. {limitText(team?.limits)}
            </Typography>
          </Box>
          <Button variant="contained" color="success" startIcon={<GroupAddIcon />} onClick={() => setInviting(true)} disabled={!team}>
            Invite
          </Button>
        </Stack>

        {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
        {!team && !error && <LinearProgress />}

        {team && (
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Email</TableCell>
                  <TableCell>Role</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {team.members.map((m) => {
                  const self = m.is_owner ? me?.isOwner : m.id === me?.memberId;
                  const locked = m.is_owner || self;
                  const busy = busyId === m.id;
                  return (
                    <TableRow key={m.id}>
                      <TableCell sx={{ fontWeight: 600 }}>
                        {m.display_name || "\u2014"}{self && <Typography component="span" variant="caption" color="text.secondary"> (you)</Typography>}
                      </TableCell>
                      <TableCell>{m.email}</TableCell>
                      <TableCell>
                        {locked ? (
                          <Chip size="small" label={m.is_owner ? "Owner · manager" : m.role} />
                        ) : (
                          <TextField select size="small" value={m.role} disabled={busy}
                            onChange={(e) => act(m, () => updateMember(m.id, { role: e.target.value }))} sx={{ minWidth: 120 }}>
                            <MenuItem value="worker">Worker</MenuItem>
                            <MenuItem value="manager">Manager</MenuItem>
                          </TextField>
                        )}
                      </TableCell>
                      <TableCell>
                        {m.status === "disabled" ? <Chip size="small" color="default" label="Disabled" />
                          : m.invited_pending ? <Chip size="small" color="warning" label="Invited" />
                          : <Chip size="small" color="success" label="Active" />}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        {!locked && (
                          <>
                            {m.status === "active" && (
                              <Tooltip title="Send a new link to set the password">
                                <span><Button size="small" disabled={busy} onClick={() => act(m, () => resendInvite(m.id))}>Resend</Button></span>
                              </Tooltip>
                            )}
                            <Button size="small" disabled={busy}
                              onClick={() => act(m, () => updateMember(m.id, { status: m.status === "active" ? "disabled" : "active" }),
                                m.status === "active" ? `Disable ${m.display_name}? They lose access straight away; their records stay on the farm.` : null)}>
                              {m.status === "active" ? "Disable" : "Enable"}
                            </Button>
                            <Tooltip title="Remove from the farm">
                              <span>
                                <IconButton size="small" color="error" disabled={busy}
                                  onClick={() => act(m, () => removeMember(m.id), `Remove ${m.display_name} from the farm? Their login is deleted; the records they entered stay on the farm.`)}>
                                  <DeleteOutlinedIcon fontSize="small" />
                                </IconButton>
                              </span>
                            </Tooltip>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
          Workers: {ROLE_HELP.worker} Managers: {ROLE_HELP.manager}
        </Typography>
      </CardContent>

      {inviting && (
        <InviteDialog
          onClose={() => setInviting(false)}
          onInvited={async (r) => { setInviting(false); setLinkResult(r); await reload(); }}
        />
      )}
      <LinkPanel result={linkResult} farmName={team?.farm?.name} onClose={() => setLinkResult(null)} />
    </Card>
  );
}
