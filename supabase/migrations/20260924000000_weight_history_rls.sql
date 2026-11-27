-- ============================================================
-- SECURITY: lock down public.weight_history
--
-- The original policies were `TO public USING (true)`: anyone with the
-- public (anon) key — no login needed — could read, change or delete every
-- farm's weight records.
--
-- weight_history has no owner column; ownership comes from the animal
-- (livestock.user_id). New rules: only logged-in users, and only for
-- weight records of their own animals. The optional read-only staff
-- policy ("Staff can view all weight_history") is left as it is.
-- ============================================================
DROP POLICY IF EXISTS "Users can view their own weight history" ON public.weight_history;
DROP POLICY IF EXISTS "Users can insert weight history" ON public.weight_history;
DROP POLICY IF EXISTS "Users can update weight history" ON public.weight_history;
DROP POLICY IF EXISTS "Users can delete weight history" ON public.weight_history;
-- Safe to run again: drop the new policies too before re-creating them.
DROP POLICY IF EXISTS "Users can view weight history of own animals" ON public.weight_history;
DROP POLICY IF EXISTS "Users can add weight history to own animals" ON public.weight_history;
DROP POLICY IF EXISTS "Users can update weight history of own animals" ON public.weight_history;
DROP POLICY IF EXISTS "Users can delete weight history of own animals" ON public.weight_history;

ALTER TABLE public.weight_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view weight history of own animals"
  ON public.weight_history FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = weight_history.animal_id AND l.user_id = auth.uid()));

CREATE POLICY "Users can add weight history to own animals"
  ON public.weight_history FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = weight_history.animal_id AND l.user_id = auth.uid()));

CREATE POLICY "Users can update weight history of own animals"
  ON public.weight_history FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = weight_history.animal_id AND l.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = weight_history.animal_id AND l.user_id = auth.uid()));

CREATE POLICY "Users can delete weight history of own animals"
  ON public.weight_history FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.livestock l WHERE l.id = weight_history.animal_id AND l.user_id = auth.uid()));
