/**
 * Feldrix — set your password (invited managers / workers, and "Resend"
 * links). The link from the invite signs the person in; here they choose a
 * password and go to the farm's Dashboard.
 */
import { useEffect, useState } from "react";
import { useNavigate, Link as RouterLink } from "react-router-dom";
import { Alert, Box, Button, Card, CardContent, Link, Stack, TextField, Typography } from "@mui/material";
import { supabase } from "../services/supabase";
import { clearFarmCache } from "../services/farmSession";

export default function SetPassword() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(null); // null = checking, true = signed in by the link, false = no session
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    // The link's tokens are picked up by the Supabase client on load.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active && session?.user) { setEmail(session.user.email || ""); setReady(true); }
    });
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!active) return;
      if (session?.user) { setEmail(session.user.email || ""); setReady(true); }
      else setTimeout(() => { if (active) setReady((r) => (r === true ? r : false)); }, 2500);
    });
    return () => { active = false; sub?.subscription?.unsubscribe(); };
  }, []);

  async function submit(e) {
    e.preventDefault();
    setError("");
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm) return setError("The two passwords don't match.");
    setSaving(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (err) return setError(err.message);
    clearFarmCache();
    navigate("/dashboard", { replace: true });
  }

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "#F5F7F5", p: 2 }}>
      <Card sx={{ width: "100%", maxWidth: 420, borderRadius: 3 }}>
        <CardContent sx={{ p: 4 }}>
          <Typography variant="h5" fontWeight={800} sx={{ mb: 0.5 }}>Set your password</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {ready ? `For ${email}. You'll use this to log in to Feldrix.` : "Checking your invite link..."}
          </Typography>
          {ready === false && (
            <Alert severity="warning">
              This link is invalid or has expired. Ask your farm manager to press <b>Resend</b> on the Team list, then open the new link.
              <Box sx={{ mt: 1 }}><Link component={RouterLink} to="/login">Go to login</Link></Box>
            </Alert>
          )}
          {ready && (
            <form onSubmit={submit}>
              <Stack spacing={2}>
                {error && <Alert severity="error">{error}</Alert>}
                <TextField required type="password" label="New password" value={password} autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)} helperText="At least 8 characters" />
                <TextField required type="password" label="Confirm password" value={confirm} autoComplete="new-password"
                  onChange={(e) => setConfirm(e.target.value)} />
                <Button type="submit" variant="contained" color="success" size="large" disabled={saving}>
                  {saving ? "Saving..." : "Save and open the farm"}
                </Button>
              </Stack>
            </form>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
