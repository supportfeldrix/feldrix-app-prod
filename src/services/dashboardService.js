import { supabase } from "./supabase";
import { cropAreaToHa } from "../utils/units";
import { getPoultrySummary } from "./flockService";
import { getFarmId } from "./farmSession";

export async function getDashboardStats() {
  // --------------------------------------------------
  // AUTHENTICATED USER
  // --------------------------------------------------

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) throw userError;

  if (!user) {
    return {
      animals: [],
      totalAnimals: 0,
      healthy: 0,
      pregnant: 0,
      sick: 0,
      averageWeight: 0,
      totalValue: 0,
      heaviestAnimal: null,

      crops: [],
      totalCrops: 0,
      growing: 0,
      harvested: 0,
      totalArea: 0,
      expectedYield: 0,
      recentCrops: [],

      breedingRecords: [],
      totalBreeding: 0,
      pregnantBreeding: 0,
      completedBreeding: 0,
      dueSoonBreeding: 0,
      overdueBreeding: 0,
      latestBreeding: null,
    };
  }

  // --------------------------------------------------
  // LIVESTOCK
  // --------------------------------------------------

  const {
    data: livestock,
    error: livestockError,
  } = await supabase
    .from("livestock")
    .select("*")
    .eq("user_id", await getFarmId());

  if (livestockError) throw livestockError;

  const animals = livestock || [];
  // Poultry flocks are tracked by head count, not as individual animal rows.
  const poultry = await getPoultrySummary();
  const poultryBirds = poultry.birds;

  // --------------------------------------------------
  // WEIGHT HISTORY (canonical kg)
  // Scoped to this user's animals only. Used by the livestock intelligence
  // engine for weight-trend + stale-weight detection. Stored values are NEVER
  // rewritten — read-only here. Fails soft: an empty list simply disables the
  // weight-derived insights.
  // --------------------------------------------------

  let weightRecords = [];
  try {
    const animalIds = animals.map((a) => a.id).filter(Boolean);
    if (animalIds.length > 0) {
      const { data: weightData } = await supabase
        .from("weight_history")
        .select("*")
        .in("animal_id", animalIds);
      weightRecords = weightData || [];
    }
  } catch { /* table may not exist yet — insights degrade gracefully */ }

  // --------------------------------------------------
  // CROPS
  // --------------------------------------------------

  const {
    data: crops,
    error: cropError,
  } = await supabase
    .from("crops")
    .select("*")
    .eq("user_id", await getFarmId());

  if (cropError) throw cropError;

  const cropList = crops || [];

  // --------------------------------------------------
  // BREEDING
  // --------------------------------------------------

  const {
    data: breeding,
    error: breedingError,
  } = await supabase
    .from("breeding_records")
    .select(`
      *,
      female:female_id(tag),
      male:male_id(tag)
    `)
    .eq("user_id", await getFarmId());

  if (breedingError) throw breedingError;

  const breedingRecords = breeding || [];

  // --------------------------------------------------
  // MACHINERY
  // --------------------------------------------------

  let machines = [];
  let maintenancePlans = [];
  try {
    const { data: machineData } = await supabase
      .from("machinery")
      .select("*")
      .eq("user_id", await getFarmId());
    machines = machineData || [];

    if (machines.length > 0) {
      const machineIds = machines.map((m) => m.id);
      const { data: maintenanceData } = await supabase
        .from("maintenance_plans")
        .select("*")
        .in("machine_id", machineIds);
      maintenancePlans = maintenanceData || [];
    }
  } catch { /* tables may not exist yet */ }

  // --------------------------------------------------
  // FINANCE
  // --------------------------------------------------

  let financeRecords = [];
  try {
    const { data: financeData } = await supabase
      .from("finance_records")
      .select("*")
      .eq("user_id", await getFarmId());
    financeRecords = financeData || [];
  } catch { /* table may not exist yet */ }

  // --------------------------------------------------
  // LIVESTOCK STATS
  // --------------------------------------------------

  // Headline count includes poultry; per-animal averages below use only
  // individually registered animals (flocks have no per-bird weight).
  const registeredAnimals = animals.length;
  const totalAnimals = registeredAnimals + poultryBirds;

  const healthy = animals.filter(
    (a) => a.status === "Healthy"
  ).length;

  const pregnant = animals.filter(
    (a) => a.status === "Pregnant"
  ).length;

  const sick = animals.filter(
    (a) => a.status === "Sick"
  ).length;

  const totalWeight = animals.reduce(
    (sum, a) => sum + Number(a.weight || 0),
    0
  );

  const averageWeight =
    registeredAnimals > 0
      ? Math.round(totalWeight / registeredAnimals)
      : 0;

  const totalValue = animals.reduce(
    (sum, a) => sum + Number(a.purchase_price || 0),
    0
  );

  const heaviestAnimal =
    animals.length > 0
      ? [...animals].sort(
          (a, b) => Number(b.weight || 0) - Number(a.weight || 0)
        )[0]
      : null;

  // --------------------------------------------------
  // CROP STATS
  // --------------------------------------------------

  const totalCrops = cropList.length;

  const growing = cropList.filter(
    (c) => c.status === "Growing"
  ).length;

  const harvested = cropList.filter(
    (c) => c.status === "Harvested"
  ).length;

  // Canonical hectares: normalize each crop from its own area_unit (ha|acres)
  // before summing, so the dashboard total is unit-correct. Display layer
  // converts to the farm's measurement system.
  const totalArea = cropList.reduce(
    (sum, c) => sum + cropAreaToHa(c),
    0
  );

  const expectedYield = cropList.reduce(
    (sum, c) => sum + Number(c.expected_yield || 0),
    0
  );

  const recentCrops = [...cropList]
    .sort(
      (a, b) =>
        new Date(b.created_at) -
        new Date(a.created_at)
    )
    .slice(0, 5);

  // --------------------------------------------------
  // BREEDING STATS
  // --------------------------------------------------

  const totalBreeding = breedingRecords.length;

  const pregnantBreeding =
    breedingRecords.filter(
      (b) => b.status === "Pregnant"
    ).length;

  const completedBreeding =
    breedingRecords.filter(
      (b) => b.status === "Completed"
    ).length;

  const today = new Date();

  const dueSoonBreeding =
    breedingRecords.filter((record) => {
      if (!record.expected_birth) return false;

      const due = new Date(record.expected_birth);

      const diff =
        (due - today) /
        (1000 * 60 * 60 * 24);

      return diff >= 0 && diff <= 30;
    }).length;

  const overdueBreeding =
    breedingRecords.filter((record) => {
      if (!record.expected_birth) return false;

      return new Date(record.expected_birth) < today;
    }).length;

  const latestBreeding =
    breedingRecords.length > 0
      ? [...breedingRecords]
          .sort(
            (a, b) =>
              new Date(b.breeding_date) -
              new Date(a.breeding_date)
          )[0]
      : null;

  // --------------------------------------------------
  // RETURN
  // --------------------------------------------------

  return {
    // Livestock
    animals,
    totalAnimals,
    poultryBirds,
    poultry,
    healthy,
    pregnant,
    sick,
    averageWeight,
    totalValue,
    heaviestAnimal,

    // Crops
    crops: cropList,
    totalCrops,
    growing,
    harvested,
    totalArea,
    expectedYield,
    recentCrops,

    // Weight history (canonical kg)
    weightRecords,

    // Breeding
    breedingRecords,
    totalBreeding,
    pregnantBreeding,
    completedBreeding,
    dueSoonBreeding,
    overdueBreeding,
    latestBreeding,

    // Machinery
    machines,
    maintenancePlans,

    // Finance
    financeRecords,
  };
}
