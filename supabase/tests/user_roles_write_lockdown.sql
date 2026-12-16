-- Regression test for 20260619000000_lock_down_user_roles_writes.sql
--
-- Proves a signed-in user cannot give themselves a role (super_admin above
-- all), and that the two legitimate flows still work through the checked
-- functions. Runs against a database with every migration applied, as
-- Supabase's `authenticated` role with auth.uid() set via request.jwt.claim.sub.
-- Prints "PASS: ..." per check; any unexpected outcome raises and stops psql.
--
-- Run: psql -v ON_ERROR_STOP=1 -f supabase/tests/user_roles_write_lockdown.sql
-- Everything happens inside one transaction that is rolled back.

BEGIN;

-- Fixtures (as the migration owner)
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'mallory@test.local', '{"full_name":"Mallory","phone_number":"+212600000001"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'owner@test.local',   '{"full_name":"Owner","phone_number":"+212600000002"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'staff@test.local',   '{"full_name":"Staff","phone_number":"+212600000003"}');

INSERT INTO public.clinics (id, name, owner_id, address, city, phone, specialty)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'Test Clinic', '00000000-0000-0000-0000-0000000000a2',
        '1 Test St', 'Rabat', '+212500000000', 'general');

-- Owner role as it exists before onboarding attaches the clinic (unscoped).
INSERT INTO public.user_roles (user_id, role, clinic_id)
VALUES ('00000000-0000-0000-0000-0000000000a2', 'clinic_owner', NULL);

-- Staff member joins the clinic (the sync trigger grants the staff role).
INSERT INTO public.clinic_staff (clinic_id, user_id)
VALUES ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a3');

CREATE TEMP TABLE results (n int, msg text);
GRANT ALL ON results TO authenticated;

-- Helper: run a statement as a given user and report whether it was refused.
CREATE OR REPLACE FUNCTION pg_temp.refused(p_sql text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN true;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text) TO authenticated;

-- ---------------------------------------------------------------
-- As Mallory: an ordinary signed-in user
-- ---------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

DO $$ BEGIN
  IF NOT pg_temp.refused($q$INSERT INTO public.user_roles (user_id, role) VALUES (auth.uid(), 'super_admin')$q$) THEN
    RAISE EXCEPTION 'FAIL: a signed-in user inserted a super_admin role for themselves';
  END IF;
  RAISE NOTICE 'PASS: direct INSERT of super_admin refused';

  IF NOT pg_temp.refused($q$UPDATE public.user_roles SET role = 'super_admin' WHERE user_id = auth.uid()$q$) THEN
    RAISE EXCEPTION 'FAIL: a signed-in user could UPDATE user_roles';
  END IF;
  RAISE NOTICE 'PASS: direct UPDATE refused';

  IF NOT pg_temp.refused($q$DELETE FROM public.user_roles$q$) THEN
    RAISE EXCEPTION 'FAIL: a signed-in user could DELETE from user_roles';
  END IF;
  RAISE NOTICE 'PASS: direct DELETE refused';

  IF NOT pg_temp.refused($q$SELECT public.ensure_staff_role('00000000-0000-0000-0000-0000000000c1')$q$) THEN
    RAISE EXCEPTION 'FAIL: ensure_staff_role granted staff to a non-member';
  END IF;
  RAISE NOTICE 'PASS: ensure_staff_role refused for a non-member';

  IF NOT pg_temp.refused($q$SELECT public.attach_owner_clinic('00000000-0000-0000-0000-0000000000c1')$q$) THEN
    RAISE EXCEPTION 'FAIL: attach_owner_clinic accepted a clinic the caller does not own';
  END IF;
  RAISE NOTICE 'PASS: attach_owner_clinic refused for a non-owner';

  IF NOT pg_temp.refused($q$SELECT public.grant_super_admin_role(auth.uid())$q$) THEN
    RAISE EXCEPTION 'FAIL: grant_super_admin_role accepted a non-super-admin';
  END IF;
  RAISE NOTICE 'PASS: grant_super_admin_role refused for a non-super-admin';
END $$;

-- ---------------------------------------------------------------
-- As the clinic owner: attaching their own clinic works, twice
-- ---------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
SELECT public.attach_owner_clinic('00000000-0000-0000-0000-0000000000c1');
SELECT public.attach_owner_clinic('00000000-0000-0000-0000-0000000000c1');

-- ---------------------------------------------------------------
-- As the staff member: ensuring the staff role works and stays single
-- ---------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', true);
SELECT public.ensure_staff_role('00000000-0000-0000-0000-0000000000c1');

RESET ROLE;

DO $$
DECLARE
  v_owner_rows int; v_owner_unscoped int; v_staff_rows int; v_mallory_rows int;
BEGIN
  SELECT count(*) FILTER (WHERE clinic_id = '00000000-0000-0000-0000-0000000000c1'),
         count(*) FILTER (WHERE clinic_id IS NULL)
    INTO v_owner_rows, v_owner_unscoped
    FROM public.user_roles
   WHERE user_id = '00000000-0000-0000-0000-0000000000a2' AND role = 'clinic_owner';
  IF v_owner_rows <> 1 OR v_owner_unscoped <> 0 THEN
    RAISE EXCEPTION 'FAIL: owner role rows scoped=% unscoped=% (want 1 and 0)', v_owner_rows, v_owner_unscoped;
  END IF;
  RAISE NOTICE 'PASS: owner role moved onto the clinic, once';

  SELECT count(*) INTO v_staff_rows FROM public.user_roles
   WHERE user_id = '00000000-0000-0000-0000-0000000000a3' AND role = 'staff'
     AND clinic_id = '00000000-0000-0000-0000-0000000000c1';
  IF v_staff_rows <> 1 THEN
    RAISE EXCEPTION 'FAIL: staff role rows=% (want 1)', v_staff_rows;
  END IF;
  RAISE NOTICE 'PASS: staff role present once';

  SELECT count(*) INTO v_mallory_rows FROM public.user_roles
   WHERE user_id = '00000000-0000-0000-0000-0000000000a1';
  IF v_mallory_rows <> 0 THEN
    RAISE EXCEPTION 'FAIL: Mallory holds % role rows (want 0)', v_mallory_rows;
  END IF;
  RAISE NOTICE 'PASS: Mallory holds no role';
END $$;

ROLLBACK;
