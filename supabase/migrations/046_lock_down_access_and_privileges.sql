-- 046: Lock down paid access and privilege columns
--
-- Fixes:
--   1. Users could INSERT their own user_services rows (is_unlocked = true) for any
--      service, bypassing Stripe. Only the service role (Stripe webhook, wallet
--      redeem) and admins may now write user_services.
--   2. Users could UPDATE their own profile's is_owner / is_admin / banned /
--      has_*_access columns (only `role` was protected). Privilege and access
--      columns are now protected by trigger.
--   3. Admin policies on user_services / transactions checked role = 'ADMIN',
--      which never matches after 041 lowercased roles.
--   4. referral_rewards had no RLS, so users could mint wallet credits.
--
-- Safe to run repeatedly.

-- ─── Helper: is the current auth user an admin/owner? ─────────────────────────
CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid()
      AND (
        role IN ('admin', 'owner')
        OR COALESCE(is_owner, false) = true
        OR COALESCE(is_admin, false) = true
      )
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated, service_role;

-- ─── 1 & 3. user_services ────────────────────────────────────────────────────
ALTER TABLE user_services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can upsert own services" ON user_services;
DROP POLICY IF EXISTS "Admins can manage all services" ON user_services;

CREATE POLICY "Admins can manage all services" ON user_services
  FOR ALL USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());

-- "Users can view own services" (SELECT) from 013 is kept.

-- ─── 3. transactions ─────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Admins can manage all transactions" ON transactions;
CREATE POLICY "Admins can manage all transactions" ON transactions
  FOR ALL USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());

-- ─── 2. profiles: protect privilege + access columns ─────────────────────────
CREATE OR REPLACE FUNCTION prevent_profile_role_change()
RETURNS TRIGGER AS $$
DECLARE
  caller_is_admin boolean;
BEGIN
  -- Service role, dashboard SQL editor and migrations are trusted.
  IF auth.role() IN ('service_role', 'supabase_admin') OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Allow setting role from NULL to member (initial backfill only)
  IF OLD.role IS NULL AND NEW.role = 'member' THEN
    NULL;
  ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Updating role is not allowed';
  END IF;

  -- Ownership / admin flags: service role only.
  IF NEW.is_owner IS DISTINCT FROM OLD.is_owner
     OR NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    RAISE EXCEPTION 'Updating owner/admin flags is not allowed';
  END IF;

  caller_is_admin := public.is_admin_user();

  -- Ban and paid-access flags: admins (or service role) only.
  IF NOT caller_is_admin AND (
       NEW.banned IS DISTINCT FROM OLD.banned
    OR NEW.has_signals_access IS DISTINCT FROM OLD.has_signals_access
    OR NEW.has_funding_access IS DISTINCT FROM OLD.has_funding_access
    OR NEW.has_courses_access IS DISTINCT FROM OLD.has_courses_access
    OR NEW.has_mentorship_access IS DISTINCT FROM OLD.has_mentorship_access
    OR NEW.has_ai_tools_access IS DISTINCT FROM OLD.has_ai_tools_access
  ) THEN
    RAISE EXCEPTION 'Updating access flags is not allowed';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public;

DROP TRIGGER IF EXISTS prevent_profile_role_change ON profiles;
CREATE TRIGGER prevent_profile_role_change
BEFORE UPDATE ON profiles
FOR EACH ROW
EXECUTE FUNCTION prevent_profile_role_change();

-- Admins may update other users' access flags (role/owner changes are still
-- blocked by the trigger above). Without this, admin grants silently matched 0 rows.
DROP POLICY IF EXISTS "Admins can update profiles" ON profiles;
CREATE POLICY "Admins can update profiles" ON profiles
FOR UPDATE
USING (public.is_admin_user())
WITH CHECK (public.is_admin_user());

-- Self-insert must not grant privileges or paid access.
DROP POLICY IF EXISTS "Users insert own profile as member" ON profiles;
CREATE POLICY "Users insert own profile as member" ON profiles
FOR INSERT
WITH CHECK (
  auth.uid() = id
  AND role = 'member'
  AND COALESCE(is_owner, false) = false
  AND COALESCE(is_admin, false) = false
  AND COALESCE(banned, false) = false
  AND COALESCE(has_signals_access, false) = false
  AND COALESCE(has_ai_tools_access, false) = false
);

-- ─── 4. referral_rewards (wallet ledger) ─────────────────────────────────────
ALTER TABLE referral_rewards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own rewards" ON referral_rewards;
CREATE POLICY "Users can view own rewards" ON referral_rewards
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can manage all rewards" ON referral_rewards;
CREATE POLICY "Admins can manage all rewards" ON referral_rewards
  FOR ALL USING (public.is_admin_user()) WITH CHECK (public.is_admin_user());

-- Wallet balance view must respect the caller's RLS on referral_rewards.
ALTER VIEW user_wallet_balance SET (security_invoker = true);
