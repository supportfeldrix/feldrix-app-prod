-- ============================================================
-- Multi-user farms: managers and workers
--
-- A FARM is the original account (its auth user id). Every farm-owned
-- row's user_id already holds that id, so no data moves. Extra logins are
-- linked through public.farm_members with a role:
--   manager  everything (finance, machinery, money, users, billing)
--   worker   livestock, health, breeding, crops, weather, planners;
--            no finance, no machinery, never any money
-- The original account is always a manager of its own farm.
--
-- Plan limits (checked by trigger): Starter = 1 manager (the owner counts)
-- + 2 workers; Pro = unlimited.
--
-- Safe before anyone is invited: an account with no membership row is its
-- own farm and keeps exactly today's access.
-- Rerunnable: policies are dropped and re-created.
-- All-or-nothing: if any statement fails, nothing is changed.
-- ============================================================
BEGIN;

-- ─── Members ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.farm_members (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  farm_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('manager', 'worker')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  display_name text,
  email text,
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT farm_members_pkey PRIMARY KEY (id),
  CONSTRAINT farm_members_one_farm_per_login UNIQUE (user_id),
  CONSTRAINT farm_members_not_self CHECK (user_id <> farm_id)
);
CREATE INDEX IF NOT EXISTS idx_farm_members_farm ON public.farm_members USING btree (farm_id);

COMMENT ON TABLE public.farm_members IS 'Extra logins on a farm (managers / workers). farm_id = the original farm account. Written only by the server (service role).';

-- ─── Helper functions (SECURITY DEFINER: no RLS recursion) ──
-- The farm the signed-in user works on. NULL when their membership is
-- disabled (no access at all) or nobody is signed in.
CREATE OR REPLACE FUNCTION public.current_farm_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    WHEN m.user_id IS NULL THEN auth.uid()
    WHEN m.status = 'active' THEN m.farm_id
    ELSE NULL
  END
  FROM (SELECT auth.uid() AS uid) u
  LEFT JOIN public.farm_members m ON m.user_id = u.uid;
$$;

CREATE OR REPLACE FUNCTION public.current_farm_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    WHEN m.user_id IS NULL THEN 'manager'
    WHEN m.status = 'active' THEN m.role
    ELSE NULL
  END
  FROM (SELECT auth.uid() AS uid) u
  LEFT JOIN public.farm_members m ON m.user_id = u.uid;
$$;

CREATE OR REPLACE FUNCTION public.is_farm_manager()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.current_farm_role() = 'manager', false);
$$;

-- Pro = plan 'pro' with a status that still has access.
CREATE OR REPLACE FUNCTION public.farm_has_pro(p_farm uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.user_id = p_farm
      AND lower(coalesce(s.plan, '')) = 'pro'
      AND lower(coalesce(s.status, '')) IN ('active', 'trial', 'pending cancellation')
  );
$$;

-- Everything the app needs to know about the signed-in user's farm.
CREATE OR REPLACE FUNCTION public.get_my_farm()
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT json_build_object(
    'farm_id', public.current_farm_id(),
    'role', public.current_farm_role(),
    'is_owner', public.current_farm_id() = auth.uid(),
    'is_pro', public.farm_has_pro(public.current_farm_id()),
    'managers', 1 + (SELECT count(*) FROM public.farm_members WHERE farm_id = public.current_farm_id() AND role = 'manager' AND status = 'active'),
    'workers', (SELECT count(*) FROM public.farm_members WHERE farm_id = public.current_farm_id() AND role = 'worker' AND status = 'active')
  );
$$;

REVOKE ALL ON FUNCTION public.current_farm_id(), public.current_farm_role(), public.is_farm_manager(),
  public.farm_has_pro(uuid), public.get_my_farm() FROM anon;
GRANT EXECUTE ON FUNCTION public.current_farm_id(), public.current_farm_role(), public.is_farm_manager(),
  public.farm_has_pro(uuid), public.get_my_farm() TO authenticated, service_role;

-- ─── Membership rules: plan limits, no chains ───────────────
CREATE OR REPLACE FUNCTION public.farm_members_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_managers int;
  v_workers int;
BEGIN
  NEW.updated_at := now();
  -- A farm is an original account, never someone else's member.
  IF EXISTS (SELECT 1 FROM public.farm_members WHERE user_id = NEW.farm_id) THEN
    RAISE EXCEPTION 'That account is a member of another farm, so it cannot have members.';
  END IF;
  -- A login that already has members of its own cannot join another farm.
  IF EXISTS (SELECT 1 FROM public.farm_members WHERE farm_id = NEW.user_id) THEN
    RAISE EXCEPTION 'That account runs its own farm with members, so it cannot join another farm.';
  END IF;
  IF NEW.status = 'active' AND NOT public.farm_has_pro(NEW.farm_id) THEN
    SELECT 1 + count(*) FILTER (WHERE role = 'manager'), count(*) FILTER (WHERE role = 'worker')
      INTO v_managers, v_workers
      FROM public.farm_members
     WHERE farm_id = NEW.farm_id AND status = 'active' AND id IS DISTINCT FROM NEW.id;
    IF NEW.role = 'manager' AND v_managers + 1 > 1 THEN
      RAISE EXCEPTION 'The Starter plan allows 1 manager. Upgrade to Pro to add more managers.' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.role = 'worker' AND v_workers + 1 > 2 THEN
      RAISE EXCEPTION 'The Starter plan allows 2 workers. Upgrade to Pro to add more workers.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_farm_members_check ON public.farm_members;
CREATE TRIGGER trg_farm_members_check
  BEFORE INSERT OR UPDATE ON public.farm_members
  FOR EACH ROW EXECUTE FUNCTION public.farm_members_check();

ALTER TABLE public.farm_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Members see their own membership" ON public.farm_members;
CREATE POLICY "Members see their own membership" ON public.farm_members
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Managers see their farm's members" ON public.farm_members;
CREATE POLICY "Managers see their farm's members" ON public.farm_members
  FOR SELECT TO authenticated
  USING (farm_id = (SELECT public.current_farm_id()) AND (SELECT public.is_farm_manager()));
-- No insert/update/delete policies: invites and role changes go through
-- the server (service role), which also sends the invite email.

-- ─── Farm data: one set of rules per table ──────────────────
-- Existing user-facing policies are replaced. Read-only staff policies
-- ("Staff can view all …", admin portal) are kept.
DO $$
DECLARE
  rec record;
  pol record;
  base text;
  extra text;
BEGIN
  FOR rec IN SELECT * FROM (VALUES
    -- table,               managers only?, extra insert/update check
    ('livestock',            false, NULL),
    ('animal_health',        false, NULL),
    ('breeding_records',     false, 'EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = female_id AND l.user_id = (SELECT public.current_farm_id()))'),
    ('crops',                false, NULL),
    ('crop_harvests',        false, 'EXISTS (SELECT 1 FROM public.crops c WHERE c.id = crop_id AND c.user_id = (SELECT public.current_farm_id()))'),
    ('ground_samples',       false, NULL),
    ('rainfall_logs',        false, NULL),
    ('planner_tasks',        false, NULL),
    ('livestock_flocks',     false, NULL),
    ('flock_daily_logs',     false, 'EXISTS (SELECT 1 FROM public.livestock_flocks f WHERE f.id = flock_id AND f.user_id = (SELECT public.current_farm_id()))'),
    ('flock_mortality',      false, 'EXISTS (SELECT 1 FROM public.livestock_flocks f WHERE f.id = flock_id AND f.user_id = (SELECT public.current_farm_id()))'),
    ('flock_egg_logs',       false, 'EXISTS (SELECT 1 FROM public.livestock_flocks f WHERE f.id = flock_id AND f.user_id = (SELECT public.current_farm_id()))'),
    ('flock_weighings',      false, 'EXISTS (SELECT 1 FROM public.livestock_flocks f WHERE f.id = flock_id AND f.user_id = (SELECT public.current_farm_id()))'),
    ('finance_records',      true,  NULL),
    ('finance_attachments',  true,  'split_part(storage_path, ''/'', 1) = (SELECT public.current_farm_id())::text AND EXISTS (SELECT 1 FROM public.finance_records r WHERE r.id = finance_record_id AND r.user_id = (SELECT public.current_farm_id()))'),
    ('machinery',            true,  NULL),
    ('subscriptions',        true,  NULL),
    ('subscription_payments',true,  NULL)
  ) AS v(tbl, mgr, chk)
  LOOP
    IF to_regclass('public.' || rec.tbl) IS NULL THEN CONTINUE; END IF;
    FOR pol IN
      SELECT policyname FROM pg_policies
       WHERE schemaname = 'public' AND tablename = rec.tbl
         AND policyname NOT LIKE 'Staff can view all %'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, rec.tbl);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rec.tbl);

    base := 'user_id = (SELECT public.current_farm_id())'
         || CASE WHEN rec.mgr THEN ' AND (SELECT public.is_farm_manager())' ELSE '' END;
    extra := CASE WHEN rec.chk IS NULL THEN base ELSE base || ' AND ' || rec.chk END;

    EXECUTE format('CREATE POLICY "Farm can read" ON public.%I FOR SELECT TO authenticated USING (%s)', rec.tbl, base);
    EXECUTE format('CREATE POLICY "Farm can add" ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', rec.tbl, extra);
    EXECUTE format('CREATE POLICY "Farm can edit" ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', rec.tbl, base, extra);
    EXECUTE format('CREATE POLICY "Farm can delete" ON public.%I FOR DELETE TO authenticated USING (%s)', rec.tbl, base);
  END LOOP;
END $$;

-- ─── Child tables without user_id (owned through their parent) ──
DO $$
DECLARE
  rec record;
  pol record;
  cond text;
BEGIN
  FOR rec IN SELECT * FROM (VALUES
    ('weight_history',     'EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = weight_history.animal_id AND l.user_id = (SELECT public.current_farm_id()))'),
    ('machinery_services', 'EXISTS (SELECT 1 FROM public.machinery m WHERE m.id = machinery_services.machine_id AND m.user_id = (SELECT public.current_farm_id())) AND (SELECT public.is_farm_manager())'),
    ('maintenance_plans',  'EXISTS (SELECT 1 FROM public.machinery m WHERE m.id = maintenance_plans.machine_id AND m.user_id = (SELECT public.current_farm_id())) AND (SELECT public.is_farm_manager())')
  ) AS v(tbl, cond)
  LOOP
    IF to_regclass('public.' || rec.tbl) IS NULL THEN CONTINUE; END IF;
    FOR pol IN
      SELECT policyname FROM pg_policies
       WHERE schemaname = 'public' AND tablename = rec.tbl
         AND policyname NOT LIKE 'Staff can view all %'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, rec.tbl);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rec.tbl);
    cond := rec.cond;
    EXECUTE format('CREATE POLICY "Farm can read" ON public.%I FOR SELECT TO authenticated USING (%s)', rec.tbl, cond);
    EXECUTE format('CREATE POLICY "Farm can add" ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', rec.tbl, cond);
    EXECUTE format('CREATE POLICY "Farm can edit" ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', rec.tbl, cond, cond);
    EXECUTE format('CREATE POLICY "Farm can delete" ON public.%I FOR DELETE TO authenticated USING (%s)', rec.tbl, cond);
  END LOOP;
END $$;

-- ─── Photos (metadata): machinery photos are managers only ──
DO $$
DECLARE pol record;
BEGIN
  IF to_regclass('public.photos') IS NOT NULL THEN
    FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'photos' AND policyname NOT LIKE 'Staff can view all %' LOOP
      EXECUTE format('DROP POLICY %I ON public.photos', pol.policyname);
    END LOOP;
    CREATE POLICY "Farm can manage photos" ON public.photos FOR ALL TO authenticated
      USING (user_id = (SELECT public.current_farm_id()) AND (module <> 'machinery' OR (SELECT public.is_farm_manager())))
      WITH CHECK (user_id = (SELECT public.current_farm_id()) AND (module <> 'machinery' OR (SELECT public.is_farm_manager())));
  END IF;
END $$;

-- ─── Money columns: workers can never set or change them ────
-- (Their screens hide these fields; this makes it hold in the database.)
CREATE OR REPLACE FUNCTION public.protect_livestock_money()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_farm_manager() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.purchase_price := NULL;
  ELSE
    NEW.purchase_price := OLD.purchase_price;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_livestock_money ON public.livestock;
CREATE TRIGGER trg_protect_livestock_money BEFORE INSERT OR UPDATE ON public.livestock
  FOR EACH ROW EXECUTE FUNCTION public.protect_livestock_money();

CREATE OR REPLACE FUNCTION public.protect_flock_money()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_farm_manager() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.purchase_price := NULL;
    NEW.sale_amount := NULL;
  ELSE
    NEW.purchase_price := OLD.purchase_price;
    NEW.sale_amount := OLD.sale_amount;
  END IF;
  RETURN NEW;
END;
$$;
DO $$
BEGIN
  IF to_regclass('public.livestock_flocks') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_protect_flock_money ON public.livestock_flocks;
    CREATE TRIGGER trg_protect_flock_money BEFORE INSERT OR UPDATE ON public.livestock_flocks
      FOR EACH ROW EXECUTE FUNCTION public.protect_flock_money();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_health_money()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_farm_manager() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.cost := 0;          -- column default; workers never record costs
  ELSE
    NEW.cost := OLD.cost;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_health_money ON public.animal_health;
CREATE TRIGGER trg_protect_health_money BEFORE INSERT OR UPDATE ON public.animal_health
  FOR EACH ROW EXECUTE FUNCTION public.protect_health_money();

-- ─── Farm profile (name, location, units, currency) ─────────
-- Members read the farm's profile; managers may edit it. Role and
-- suspension stay protected by trg_protect_profile_privileged_columns.
DROP POLICY IF EXISTS "Farm members can read the farm profile" ON public.profiles;
CREATE POLICY "Farm members can read the farm profile" ON public.profiles
  FOR SELECT TO authenticated USING (id = (SELECT public.current_farm_id()));
DROP POLICY IF EXISTS "Farm managers can edit the farm profile" ON public.profiles;
CREATE POLICY "Farm managers can edit the farm profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT public.current_farm_id()) AND (SELECT public.is_farm_manager()))
  WITH CHECK (id = (SELECT public.current_farm_id()) AND (SELECT public.is_farm_manager()));

-- ─── Storage: files live under {farm_id}/… ──────────────────
DO $$
DECLARE
  rec record;
  pol record;
  cond text;
BEGIN
  FOR rec IN SELECT * FROM (VALUES
    ('livestock-photos', false), ('crop-photos', false), ('general-photos', false),
    ('machinery-photos', true), ('finance-documents', true)
  ) AS v(bucket, mgr)
  LOOP
    FOR pol IN
      SELECT policyname FROM pg_policies
       WHERE schemaname = 'storage' AND tablename = 'objects'
         AND policyname <> 'Admins manage all photos'
         AND (coalesce(qual, '') LIKE '%''' || rec.bucket || '''%' OR coalesce(with_check, '') LIKE '%''' || rec.bucket || '''%')
    LOOP
      EXECUTE format('DROP POLICY %I ON storage.objects', pol.policyname);
    END LOOP;
    cond := format('bucket_id = %L AND (storage.foldername(name))[1] = (SELECT public.current_farm_id())::text', rec.bucket)
         || CASE WHEN rec.mgr THEN ' AND (SELECT public.is_farm_manager())' ELSE '' END;
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO authenticated USING (%s)', 'Farm reads ' || rec.bucket, cond);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated WITH CHECK (%s)', 'Farm uploads ' || rec.bucket, cond);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', 'Farm updates ' || rec.bucket, cond, cond);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated USING (%s)', 'Farm deletes ' || rec.bucket, cond);
  END LOOP;
END $$;

COMMIT;
