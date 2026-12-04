-- ============================================================
-- Undo 20260919200000_admin_read_farm_data.sql (staff read-all policies).
--
-- Why: the farmer app relies on RLS to show only the signed-in user's farm.
-- With these policies an admin/support/readonly account that also farms
-- saw every customer's animals, coops, crops and finance in the farmer app.
--
-- Effect: staff see only their own farm again. Admin portal farm counts
-- and health scores for other farms go back to 0 until the farmer app
-- filters every query by farm and the read-all policies are re-applied.
--
-- Safe to re-run. Farmers' own policies are not touched.
-- ============================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'livestock', 'livestock_flocks', 'flock_daily_logs', 'flock_mortality',
    'flock_egg_logs', 'breeding_records', 'animal_health', 'weight_history',
    'crops', 'crop_harvests', 'finance_records', 'planner_tasks', 'machinery'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff can view all ' || t, t);
    END IF;
  END LOOP;
END $$;

-- Check: should return no rows.
SELECT tablename, policyname
FROM pg_policies
WHERE schemaname = 'public' AND policyname LIKE 'Staff can view all %'
  AND tablename <> 'farm_members';
