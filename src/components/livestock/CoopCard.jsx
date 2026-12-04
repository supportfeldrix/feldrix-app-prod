/**
 * Feldrix — card for a coop that is not a broiler or layer batch
 * (purpose not set, breeder, mixed). Broilers and layers have their own cards.
 */
import { Alert, Box, Button, Card, CardContent, Chip, Grid, Stack, Typography } from "@mui/material";
import { formatMass, formatVolume } from "../../utils/units";
import { formatCurrency } from "../../utils/currency";
import { costPerBird } from "../../services/flockService";

function Metric({ label, value, sub }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body1" fontWeight={700}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

export default function CoopCard({ flock, todayLog, deathCount = 0, showMoney, farmCtx, onLogFeed, onDeaths, extraActions }) {
  const perBird = costPerBird(flock);
  return (
    <Card variant="outlined" sx={{ borderRadius: 3, height: "100%" }}>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>{flock.coop_name}</Typography>
            <Typography variant="caption" color="text.secondary">
              {flock.species}{flock.breed ? ` (${flock.breed})` : ""} · placed {flock.placed_date || "\u2014"}
            </Typography>
          </Box>
          <Chip size="small" label={flock.purpose || "Purpose not set"} />
        </Stack>

        <Grid container spacing={1.5}>
          <Grid size={6}>
            <Metric label="Birds alive" value={(flock.bird_count || 0).toLocaleString()}
              sub={flock.initial_count ? `of ${Number(flock.initial_count).toLocaleString()} placed` : undefined} />
          </Grid>
          <Grid size={6}>
            <Metric label="Deaths" value={deathCount.toLocaleString()}
              sub={showMoney && perBird && deathCount ? `${formatCurrency(deathCount * perBird, farmCtx)} lost` : undefined} />
          </Grid>
          <Grid size={6}><Metric label="Feed today" value={todayLog ? formatMass(todayLog.feed_kg, farmCtx) : "\u2014"} /></Grid>
          <Grid size={6}><Metric label="Water today" value={todayLog ? formatVolume(todayLog.water_l, farmCtx) : "\u2014"} /></Grid>
        </Grid>

        {!todayLog && <Alert severity="warning" sx={{ py: 0, mt: 1.5 }}>No feed/water log today.</Alert>}

        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1.5 }}>
          <Button size="small" variant="outlined" onClick={onLogFeed}>Log feed & water</Button>
          <Button size="small" variant="outlined" color="secondary" onClick={onDeaths}>Record deaths</Button>
          {extraActions}
        </Stack>
      </CardContent>
    </Card>
  );
}
