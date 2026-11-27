-- ============================================================
-- Multi-user farms, phase 2: team management support
--
-- Apply AFTER 20260925000000_farm_members.sql.
--
-- 1. The farm helper functions are callable by logged-in users and the
--    server only. (PostgreSQL grants EXECUTE to PUBLIC by default, so the
--    earlier "REVOKE … FROM anon" was not enough.)
-- 2. Admin staff can read farm_members, so the admin portal can tell farm
--    accounts from invited managers / workers.
--
-- Invites, role changes and removals are done by the server
-- (api/farm-team, service role); there are still no browser write rules
-- on farm_members.
-- Rerunnable.
-- ============================================================
BEGIN;

REVOKE ALL ON FUNCTION public.current_farm_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_farm_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_farm_manager() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.farm_has_pro(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_farm() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_farm_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_farm_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_farm_manager() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.farm_has_pro(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_farm() TO authenticated, service_role;

DROP POLICY IF EXISTS "Staff can view all farm_members" ON public.farm_members;
CREATE POLICY "Staff can view all farm_members" ON public.farm_members
  FOR SELECT TO authenticated USING (public.is_admin_role());

COMMIT;
