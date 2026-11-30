-- 047: Signal management — outcomes, timeframe, and access-gated RLS
--
-- Depends on 046 (public.is_admin_user()).
--
--   1. Outcome fields so win rate / RR come from how signals actually played out.
--   2. SELECT was `USING (true)`: anyone with the anon key could read paid signals.
--      Now only admins and users with Signals access can read them.
--   3. Write policies checked role = 'ADMIN' (never matches after 041).
--
-- Safe to run repeatedly.

-- ─── 1. Outcome + timeframe columns ──────────────────────────────────────────
ALTER TABLE signals
  ADD COLUMN IF NOT EXISTS timeframe TEXT,
  ADD COLUMN IF NOT EXISTS result TEXT,
  ADD COLUMN IF NOT EXISTS result_r NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS exit_price NUMERIC(20, 8),
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_result_check;
ALTER TABLE signals
  ADD CONSTRAINT signals_result_check
  CHECK (result IS NULL OR result IN ('win', 'loss', 'breakeven'));

-- A closed signal must record its outcome. NOT VALID so legacy closed rows
-- without a result don't block the migration; new writes are still checked.
ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_closed_has_result;
ALTER TABLE signals
  ADD CONSTRAINT signals_closed_has_result
  CHECK (status <> 'closed' OR (result IS NOT NULL AND result_r IS NOT NULL))
  NOT VALID;

CREATE INDEX IF NOT EXISTS idx_signals_created_at ON signals(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_closed_at ON signals(closed_at DESC) WHERE status = 'closed';

DROP TRIGGER IF EXISTS update_signals_updated_at ON signals;
CREATE TRIGGER update_signals_updated_at
  BEFORE UPDATE ON signals
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ─── 2. Who can read signals ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.can_view_signals()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_admin_user()
    OR EXISTS (
      SELECT 1 FROM profiles
      WHERE id = auth.uid() AND COALESCE(has_signals_access, false) = true
    )
    OR EXISTS (
      SELECT 1 FROM user_services
      WHERE user_id = auth.uid() AND service_key = 'signals' AND is_unlocked = true
    );
$$;

REVOKE ALL ON FUNCTION public.can_view_signals() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_signals() TO authenticated, service_role;

ALTER TABLE signals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view all signals" ON signals;
DROP POLICY IF EXISTS "Signals members can view signals" ON signals;
CREATE POLICY "Signals members can view signals" ON signals
  FOR SELECT USING (public.can_view_signals());

-- ─── 3. Admin-only writes ────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Only admins can create signals" ON signals;
DROP POLICY IF EXISTS "Only admins can update signals" ON signals;
DROP POLICY IF EXISTS "Only admins can delete signals" ON signals;

CREATE POLICY "Only admins can create signals" ON signals
  FOR INSERT WITH CHECK (public.is_admin_user() AND created_by = auth.uid());
CREATE POLICY "Only admins can update signals" ON signals
  FOR UPDATE USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());
CREATE POLICY "Only admins can delete signals" ON signals
  FOR DELETE USING (public.is_admin_user());
