import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";

import SaveIcon from "@mui/icons-material/Save";
import CloseIcon from "@mui/icons-material/Close";

import { updateFarmContext, getFarmProfile } from "../../services/profileService";
import { geocodeLocation } from "../../services/weatherService";
import { unitLabel, haToAcres, acresToHa } from "../../utils/units";
import {
  COUNTRIES,
  US_STATES,
  getCountryConfig,
  normalizeCountry,
} from "../../constants/locations";

const farmTypes = [
  "Mixed Farming",
  "Crop Farming",
  "Livestock",
  "Dairy",
  "Poultry",
  "Game Farm",
  "Wine Farm",
  "Other",
];

const unitOptions = ["Metric", "Imperial"];

// SA quick-pick weather locations (preserves the existing SA experience).
const SA_WEATHER_LOCATIONS = [
  "Johannesburg", "Cape Town", "Durban", "Pretoria", "Port Elizabeth",
  "Bloemfontein", "East London", "Pietermaritzburg", "Polokwane", "Nelspruit",
  "Kimberley", "Rustenburg", "George", "Stellenbosch", "Paarl", "Worcester",
  "Upington", "Welkom", "Bethlehem", "Kroonstad", "Grahamstown", "Oudtshoorn",
  "Ceres", "Cradock", "Standerton", "Lichtenburg", "Tzaneen", "Louis Trichardt",
  "Mossel Bay", "Vryburg", "Ermelo", "Middelburg", "Potchefstroom", "Klerksdorp",
  "Harrismith", "Ladysmith", "Newcastle", "Vereeniging", "Phalaborwa", "Graaff-Reinet",
];

const US_ZIP_RE = /^\d{5}(-\d{4})?$/;

export default function EditFarmDialog({ open, onClose, onSaved }) {
  const [form, setForm] = useState({
    farm_name: "",
    farm_type: "",
    country: "",
    province: "",       // existing SA field (preserved)
    region_state: "",   // new: US state (or other subdivision)
    zip: "",            // US ZIP (used to build the geocode query; not a DB column in USA-1)
    city: "",           // free-text city/location used to build weather_location
    farm_size: "",
    preferred_units: "Metric",
    weather_location: "",
    // Resolved/derived (shown read-only)
    latitude: null,
    longitude: null,
    timezone: null,
    currency: "",
    measurement_system: "",
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const config = useMemo(() => getCountryConfig(form.country), [form.country]);
  const isUS = config.code === "US";
  const isSA = config.code === "ZA";
  // Display unit for the farm-size field ("ha" metric / "acres" US). The value
  // is CONVERTED for display and converted back to canonical hectares on save.
  const measurementSystem = config.defaultMeasurementSystem || "metric";
  const areaUnitLabel = unitLabel("area", measurementSystem);

  useEffect(() => {
    if (open) loadProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function loadProfile() {
    setError("");
    const profile = await getFarmProfile();
    if (!profile) return;

    setForm({
      farm_name: profile.farm_name || "",
      farm_type: profile.farm_type || "",
      country: normalizeCountry(profile.country) || profile.country || "",
      province: profile.province || "",
      region_state: profile.region_state || "",
      zip: "",
      city: "",
      // farm_size is stored canonically in hectares; show it in the farm's
      // display unit (acres for US). Converted back to ha on save.
      farm_size:
        profile.farm_size === null || profile.farm_size === undefined
          ? ""
          : (getCountryConfig(profile.country).defaultMeasurementSystem === "us_customary"
              ? Math.round(haToAcres(profile.farm_size) * 100) / 100
              : profile.farm_size),
      preferred_units: profile.preferred_units || "Metric",
      weather_location: profile.weather_location || "",
      latitude: profile.latitude ?? null,
      longitude: profile.longitude ?? null,
      timezone: profile.timezone ?? null,
      currency: profile.currency || "",
      measurement_system: profile.measurement_system || "",
    });
  }

  function handleChange(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  }

  // When the country changes, apply that country's defaults (measurement
  // system + currency) WITHOUT overwriting an explicit prior choice beyond
  // what makes sense, and clear the region field so a SA province is never
  // shown as a US state (and vice-versa).
  function handleCountryChange(e) {
    const country = e.target.value;
    const cfg = getCountryConfig(country);
    const prevUS = config.code === "US";
    const nextUS = cfg.code === "US";
    setForm((prev) => {
      // Keep the displayed farm size physically consistent when the display
      // unit changes (ha <-> acres). The canonical stored value is unaffected;
      // this only adjusts the number shown in the input for the new unit.
      let farmSize = prev.farm_size;
      if (farmSize !== "" && farmSize !== null && prevUS !== nextUS) {
        const asNumber = Number(farmSize);
        if (Number.isFinite(asNumber)) {
          farmSize = nextUS
            ? Math.round(haToAcres(asNumber) * 100) / 100   // ha shown -> acres shown
            : Math.round(acresToHa(asNumber) * 100) / 100;  // acres shown -> ha shown
        }
      }
      return {
      ...prev,
      country,
      farm_size: farmSize,
      // Clear the administrative region on country switch to avoid stale
      // cross-country values (SA province vs US state).
      province: cfg.code === "ZA" ? prev.province : "",
      region_state: cfg.code === "US" ? prev.region_state : "",
      // Clear stale LOCATION data from the previous country. A SA
      // weather_location (e.g. "Stellenbosch,ZA") must not survive a switch to
      // the US, and vice-versa. These are re-established on save from the new
      // country's inputs (after successful geocoding).
      weather_location: "",
      city: "",
      zip: "",
      latitude: null,
      longitude: null,
      // Apply country defaults for the new settings (still editable/optional).
      measurement_system: cfg.defaultMeasurementSystem || "",
      currency: cfg.defaultCurrency || "",
      preferred_units: cfg.code === "US" ? "Imperial" : "Metric",
      };
    });
  }

  /**
   * Build the geocode query string from the country-appropriate inputs.
   * Reuses the existing OpenWeatherMap geocoding in weatherService (no new
   * geocoder, no key exposure). Returns the query or "" if nothing usable.
   */
  function buildGeocodeQuery() {
    const suffix = config.geocodeSuffix ? `,${config.geocodeSuffix}` : "";
    if (isUS) {
      // The existing geocoder uses OpenWeatherMap's /geo/1.0/direct endpoint,
      // which resolves "City,State,Country" queries but does NOT geocode bare
      // ZIP codes (that needs the separate /geo/1.0/zip endpoint). So for the
      // US we build a City,State,US query — e.g. "Amarillo,Texas,US". ZIP is
      // still captured for display/precision but is only appended as extra
      // context after city (kept out of the primary query to avoid the direct
      // endpoint returning no result).
      const parts = [form.city, form.region_state, config.geocodeSuffix].filter(Boolean);
      return parts.length ? parts.join(",") : "";
    }
    // SA / other: reuse the chosen weather_location or a typed city.
    if (form.weather_location) return form.weather_location;
    return form.city ? `${form.city}${suffix}` : "";
  }

  async function handleSave() {
    setError("");

    // Validation
    if (isUS && form.zip && !US_ZIP_RE.test(form.zip.trim())) {
      setError("Please enter a valid US ZIP (e.g. 79101 or 79101-1234), or leave it blank.");
      return;
    }

    // For a US farm, require at least a city or ZIP so we can resolve a
    // location. (Optional overall — a farmer can leave location blank — but if
    // they intend a US location they must give us something to geocode.)
    const hasUsLocationInput = isUS && (form.city.trim() || form.zip.trim());

    setSaving(true);
    try {
      let latitude = form.latitude;
      let longitude = form.longitude;
      let weatherLocation = form.weather_location;

      const query = buildGeocodeQuery();

      if (query) {
        let coords = null;
        try {
          coords = await geocodeLocation(query);
        } catch {
          coords = null;
        }

        if (coords) {
          // SUCCESS — replace coordinates and the weather_location string.
          latitude = coords.lat;
          longitude = coords.lon;
          weatherLocation = isUS
            ? [coords.name || form.city, form.region_state].filter(Boolean).join(", ")
            : (form.weather_location || query);
        } else if (isUS && hasUsLocationInput) {
          // FAILURE for an intended US location: do NOT save stale/garbage.
          // Never invent coordinates and never keep the previous country's
          // location. Abort with a clear message so the farmer can correct it.
          setError(
            "Could not find that US location. Please check the City and State (and ZIP), e.g. City \u201CAmarillo\u201D, State \u201CTexas\u201D."
          );
          setSaving(false);
          return;
        }
        // For SA/other with a failed geocode, keep the explicitly-chosen
        // weather_location (the SA selector value is itself valid) — unchanged.
      }

      // NOTE: OpenWeatherMap geocoding does not return a reliable IANA
      // timezone, so we do NOT invent one here (kept nullable, architecture
      // ready for automatic resolution in a later phase). SA effective
      // timezone is derived at read time by getFarmContext.
      const payload = {
        farm_name: form.farm_name,
        farm_type: form.farm_type,
        country: form.country,
        province: isSA ? form.province : (form.province || null),
        region_state: isUS ? form.region_state : (form.region_state || null),
        // Convert the display-unit farm size back to canonical hectares.
        farm_size:
          form.farm_size === "" || form.farm_size === null
            ? null
            : (isUS
                ? Math.round(acresToHa(Number(form.farm_size)) * 1e6) / 1e6
                : Number(form.farm_size)),
        preferred_units: form.preferred_units,
        weather_location: weatherLocation || null,
        latitude,
        longitude,
        currency: form.currency || null,
        measurement_system: form.measurement_system || null,
        // timezone intentionally left as-is (nullable) — not invented in USA-1.
      };

      await updateFarmContext(payload);
      onSaved?.();
      onClose();
    } catch (err) {
      console.error(err);
      setError(err.message || "Failed to save farm information.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={{ pb: 1 }}>
        <Typography variant="h5" fontWeight={700}>Edit Farm Information</Typography>
        <Typography variant="body2" color="text.secondary">Update your farm details below.</Typography>
      </DialogTitle>

      <DialogContent dividers sx={{ pt: "24px !important", pb: 2 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Grid container spacing={3}>
          <Grid size={{ xs: 12, md: 6 }}>
            <TextField fullWidth label="Farm Name" name="farm_name" value={form.farm_name} onChange={handleChange} />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField select fullWidth label="Farm Type" name="farm_type" value={form.farm_type} onChange={handleChange}>
              {farmTypes.map((type) => <MenuItem key={type} value={type}>{type}</MenuItem>)}
            </TextField>
          </Grid>

          {/* Country drives the rest of the location UI */}
          <Grid size={{ xs: 12, md: 6 }}>
            <TextField select fullWidth label="Country" name="country" value={form.country} onChange={handleCountryChange}>
              <MenuItem value=""><em>Not set</em></MenuItem>
              {COUNTRIES.map((c) => <MenuItem key={c.code} value={c.value}>{c.value}</MenuItem>)}
            </TextField>
          </Grid>

          {/* Administrative region — country aware */}
          <Grid size={{ xs: 12, md: 6 }}>
            {isUS ? (
              <TextField select fullWidth label="State" name="region_state" value={form.region_state} onChange={handleChange}>
                <MenuItem value=""><em>Select state</em></MenuItem>
                {US_STATES.map((s) => <MenuItem key={s.abbr} value={s.name}>{s.name} ({s.abbr})</MenuItem>)}
              </TextField>
            ) : isSA ? (
              <TextField select fullWidth label="Province" name="province" value={form.province} onChange={handleChange}>
                <MenuItem value=""><em>Select province</em></MenuItem>
                {config.regions.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
              </TextField>
            ) : (
              <TextField fullWidth label="Province / State" name="province" value={form.province} onChange={handleChange} />
            )}
          </Grid>

          {/* US ZIP */}
          {isUS && (
            <Grid size={{ xs: 12, md: 6 }}>
              <TextField
                fullWidth
                label="ZIP Code"
                name="zip"
                value={form.zip}
                onChange={handleChange}
                placeholder="e.g. 79101"
                helperText="Used to locate your farm for weather. ZIP or ZIP+4."
              />
            </Grid>
          )}

          {/* City / location — used to build the weather location */}
          <Grid size={{ xs: 12, md: 6 }}>
            {isSA ? (
              <TextField
                select
                fullWidth
                label="Weather Location"
                name="weather_location"
                value={form.weather_location}
                onChange={handleChange}
                helperText="Nearest town for weather forecasts"
              >
                <MenuItem value=""><em>Use default (Johannesburg)</em></MenuItem>
                {SA_WEATHER_LOCATIONS.map((loc) => (
                  <MenuItem key={loc} value={`${loc},ZA`}>{loc}</MenuItem>
                ))}
              </TextField>
            ) : (
              <TextField
                fullWidth
                label={isUS ? "City / Town" : "City / Location"}
                name="city"
                value={form.city}
                onChange={handleChange}
                helperText="Nearest town for weather forecasts"
              />
            )}
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              type="number"
              label={`Farm Size (${areaUnitLabel})`}
              name="farm_size"
              value={form.farm_size}
              onChange={handleChange}
              helperText={
                isUS
                  ? "Stored internally in hectares; entered/shown here in the unit label."
                  : undefined
              }
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField select fullWidth label="Preferred Units" name="preferred_units" value={form.preferred_units} onChange={handleChange}>
              {unitOptions.map((unit) => <MenuItem key={unit} value={unit}>{unit}</MenuItem>)}
            </TextField>
          </Grid>

          {/* Derived / secondary information — read-only, auto-detected */}
          {(form.country || form.latitude != null) && (
            <Grid size={{ xs: 12 }}>
              <Box sx={{ p: 2, borderRadius: 2, bgcolor: "grey.50", border: "1px solid", borderColor: "divider" }}>
                <Typography variant="caption" color="text.secondary" sx={{ textTransform: "uppercase", letterSpacing: 0.8, fontWeight: 700 }}>
                  Detected Farm Context
                </Typography>
                <Box
                  sx={{
                    mt: 1.5,
                    display: "grid",
                    // Desktop: multiple clearly separated columns; ~768px: 2 columns;
                    // mobile: single column. auto-fit + minmax guarantees the items
                    // never collapse into each other and never overflow horizontally.
                    gridTemplateColumns: {
                      xs: "1fr",
                      sm: "repeat(2, minmax(0, 1fr))",
                      md: "repeat(4, minmax(0, 1fr))",
                    },
                    columnGap: 3,
                    rowGap: 2,
                  }}
                >
                  <DetItem label="Measurement" value={form.measurement_system || (isUS ? "us_customary" : "metric")} />
                  <DetItem label="Currency" value={form.currency || (isUS ? "USD" : "ZAR")} />
                  <DetItem label="Coordinates" value={form.latitude != null && form.longitude != null ? `${Number(form.latitude).toFixed(3)}, ${Number(form.longitude).toFixed(3)}` : "Resolves on save"} />
                  <DetItem label="Timezone" value={form.timezone || (isSA ? "Africa/Johannesburg" : "Auto (later)")} />
                </Box>
              </Box>
            </Grid>
          )}
        </Grid>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button startIcon={<CloseIcon />} onClick={onClose}>Cancel</Button>
        <Button variant="contained" startIcon={<SaveIcon />} onClick={handleSave} disabled={saving}>
          {saving ? "Saving..." : "Save Changes"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DetItem({ label, value }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        variant="caption"
        color="text.disabled"
        sx={{
          display: "block",
          mb: 0.25,
          fontSize: "0.65rem",
          fontWeight: 700,
          letterSpacing: 0.5,
          textTransform: "uppercase",
        }}
      >
        {label}
      </Typography>
      <Typography variant="body2" fontWeight={600} sx={{ wordBreak: "break-word" }}>
        {value}
      </Typography>
    </Box>
  );
}
