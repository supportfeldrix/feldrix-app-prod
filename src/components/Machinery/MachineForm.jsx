import { useState } from "react";
import useFarmContext from "../../hooks/useFarmContext";
import { meterInfo } from "../../utils/machineMeter";

import {
  Box,
  Button,
  Grid,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from "@mui/material";

const categories = [
  "Tractor",
  "Vehicle",
  "Implement",
  "Trailer",
  "Harvester",
  "Sprayer",
  "Planter",
  "Pump",
  "Generator",
  "Other",
];

const statuses = [
  "Active",
  "In Service",
  "Retired",
];

export default function MachineForm({
  onSave,
  onCancel,
  initialValues = {},
}) {
  const [form, setForm] = useState({
    name: "",
    category: "Tractor",
    brand: "",
    model: "",
    registration: "",
    purchase_date: "",
    purchase_price: "",
    hour_meter: "",
    status: "Active",
    notes: "",
    ...initialValues,
  });

  const farmCtx = useFarmContext();
  // Vehicles use an odometer (km / mi); other machines an hour meter.
  const meter = meterInfo(form.category, farmCtx);

  function handleChange(event) {
    setForm((previous) => ({
      ...previous,
      [event.target.name]: event.target.value,
    }));
  }

  // The reading is kept in canonical units (hours / km) in the form;
  // the input shows and accepts the farm's display unit.
  function handleMeterChange(event) {
    const text = event.target.value;
    setForm((previous) => ({
      ...previous,
      hour_meter: text === "" ? "" : meter.fromInput(text),
    }));
  }

  function handleSubmit(event) {
    event.preventDefault();
    // Empty strings can't go into date/number columns: blank → null.
    // 0 is a valid price (gift / already owned) and creates no expense.
    const priceText = String(form.purchase_price ?? "").trim();
    const hoursText = String(form.hour_meter ?? "").trim();
    const price = priceText === "" ? null : Number(priceText);
    const hours = hoursText === "" ? 0 : Number(hoursText);
    if (price != null && (!Number.isFinite(price) || price < 0)) {
      alert("Purchase price must be 0 or more. Use 0 if it was a gift or you already owned it.");
      return;
    }
    if (!Number.isInteger(hours) || hours < 0) {
      alert(`${meter.label} must be a whole number, 0 or more.`);
      return;
    }
    onSave?.({
      ...form,
      name: form.name.trim(),
      purchase_date: form.purchase_date || null,
      purchase_price: price,
      hour_meter: hours,
    });
  }

  return (
    <Paper
      elevation={3}
      sx={{
        p: 3,
        borderRadius: 3,
      }}
    >
      <Typography
        variant="h5"
        fontWeight={700}
        gutterBottom
      >
        🚜 Machine Information
      </Typography>

      <Box
        component="form"
        onSubmit={handleSubmit}
      >
        <Grid container spacing={3}>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              required
              label="Machine Name"
              name="name"
              value={form.name}
              onChange={handleChange}
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              select
              fullWidth
              label="Category"
              name="category"
              value={form.category}
              onChange={handleChange}
            >
              {categories.map((category) => (
                <MenuItem
                  key={category}
                  value={category}
                >
                  {category}
                </MenuItem>
              ))}
            </TextField>
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              label="Brand"
              name="brand"
              value={form.brand}
              onChange={handleChange}
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              label="Model"
              name="model"
              value={form.model}
              onChange={handleChange}
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              label="Registration / Serial Number"
              name="registration"
              value={form.registration}
              onChange={handleChange}
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              type="date"
              fullWidth
              label="Purchase Date"
              name="purchase_date"
              value={form.purchase_date ?? ""}
              onChange={handleChange}
              slotProps={{
                inputLabel: { shrink: true },
              }}
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              type="number"
              label="Purchase Price"
              name="purchase_price"
              value={form.purchase_price ?? ""}
              onChange={handleChange}
              slotProps={{ htmlInput: { min: 0, step: "any" } }}
              helperText="Enter 0 if it was a gift or you already owned it. A price above 0 is added to Finance as an expense."
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              fullWidth
              type="number"
              label={`${meter.currentLabel} (${meter.unit})`}
              name="hour_meter"
              value={form.hour_meter === "" || form.hour_meter == null ? "" : meter.toDisplay(form.hour_meter)}
              onChange={handleMeterChange}
              slotProps={{ htmlInput: { min: 0, step: 1 } }}
            />
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <TextField
              select
              fullWidth
              label="Status"
              name="status"
              value={form.status}
              onChange={handleChange}
            >
              {statuses.map((status) => (
                <MenuItem
                  key={status}
                  value={status}
                >
                  {status}
                </MenuItem>
              ))}
            </TextField>
          </Grid>

          <Grid size={{ xs: 12 }}>
            <TextField
              fullWidth
              multiline
              rows={4}
              label="Notes"
              name="notes"
              value={form.notes}
              onChange={handleChange}
            />
          </Grid>

          <Grid size={{ xs: 12 }}>
            <Button
              type="submit"
              variant="contained"
              color="success"
              size="large"
            >
              Save Machine
            </Button>

            {onCancel && (
              <Button
                variant="outlined"
                size="large"
                onClick={onCancel}
                sx={{ ml: 2 }}
              >
                Cancel
              </Button>
            )}
          </Grid>

        </Grid>
      </Box>
    </Paper>
  );
}