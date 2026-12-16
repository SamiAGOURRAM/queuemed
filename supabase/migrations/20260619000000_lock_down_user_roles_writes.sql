-- =====================================================
-- Lock down writes to user_roles
-- =====================================================
-- The base schema's policy "Service role can manage roles" was FOR ALL with
-- `auth.uid() IS NOT NULL`: despite its name, any signed-in user could insert
-- or update their own row in user_roles, including role = 'super_admin'.
--
-- After this migration the browser can only READ its own roles. Every write
-- goes through a SECURITY DEFINER path that checks the caller's right to it:
--   * staff role       -> ensure_staff_role(clinic_id): requires an active
--                         clinic_staff row for the caller in that clinic
--                         (the sync trigger usually created it already)
--   * clinic_owner     -> attach_owner_clinic(clinic_id): requires the caller
--                         to own the clinic (clinics.owner_id)
--   * super_admin      -> grant_super_admin_role / revoke_super_admin_role
--                         (existing, super-admin only)
--   * triggers         -> _sync_user_roles_with_clinic_staff (existing)

DROP POLICY IF EXISTS "Service role can manage roles" ON public.user_roles;

REVOKE INSERT, UPDATE, DELETE ON public.user_roles FROM anon, authenticated;

-- -----------------------------------------------------
-- Staff: grant the app role for a clinic the caller is active staff of.
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_staff_role(p_clinic_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_clinic_id IS NULL THEN
    RAISE EXCEPTION 'clinic_id is required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.clinic_staff cs
    WHERE cs.user_id = v_user_id
      AND cs.clinic_id = p_clinic_id
      AND COALESCE(cs.is_active, true) = true
  ) THEN
    RAISE EXCEPTION 'You are not active staff of this clinic' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.user_roles (user_id, role, clinic_id)
  VALUES (v_user_id, 'staff'::public.app_role, p_clinic_id)
  ON CONFLICT (user_id, clinic_id, role) WHERE clinic_id IS NOT NULL
  DO NOTHING;
END;
$$;

-- -----------------------------------------------------
-- Clinic owner: scope the caller's clinic_owner role to a clinic they own.
-- Mirrors the old client-side behaviour (move an unscoped clinic_owner row
-- onto the clinic), and creates the scoped row when there is none.
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.attach_owner_clinic(p_clinic_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_clinic_id IS NULL THEN
    RAISE EXCEPTION 'clinic_id is required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = p_clinic_id AND c.owner_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'You do not own this clinic' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = v_user_id
      AND ur.role = 'clinic_owner'::public.app_role
      AND ur.clinic_id = p_clinic_id
  ) THEN
    RETURN;
  END IF;

  UPDATE public.user_roles
  SET clinic_id = p_clinic_id
  WHERE id = (
    SELECT ur.id FROM public.user_roles ur
    WHERE ur.user_id = v_user_id
      AND ur.role = 'clinic_owner'::public.app_role
      AND ur.clinic_id IS NULL
    LIMIT 1
  );

  IF NOT FOUND THEN
    INSERT INTO public.user_roles (user_id, role, clinic_id)
    VALUES (v_user_id, 'clinic_owner'::public.app_role, p_clinic_id)
    ON CONFLICT (user_id, clinic_id, role) WHERE clinic_id IS NOT NULL
    DO NOTHING;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_staff_role(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.attach_owner_clinic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_staff_role(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.attach_owner_clinic(UUID) TO authenticated;
