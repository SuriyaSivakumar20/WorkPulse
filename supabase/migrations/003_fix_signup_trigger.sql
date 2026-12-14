-- ============================================================================
-- WORKPULSE HOTFIX MIGRATION 003
-- Fixes "Database error saving new user" during initial owner signup by
-- allowing internal auth trigger inserts (pg_trigger_depth() > 1) while still
-- strictly enforcing auth.uid() on all client API requests.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_auth_user_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.user_id = auth.uid();
    ELSIF pg_trigger_depth() > 1 AND NEW.user_id IS NOT NULL THEN
      -- Allow internal system triggers (e.g. handle_new_auth_user during signup)
      NEW.user_id = NEW.user_id;
    ELSE
      RAISE EXCEPTION 'Authentication required';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.user_id = OLD.user_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_owner_id UUID;
  v_locked BOOLEAN;
  v_allowed_emails TEXT[];
  v_display_name TEXT;
  v_initials TEXT;
  v_is_allowed BOOLEAN := false;
BEGIN
  INSERT INTO public.workspace_config (id, owner_user_id, registration_locked, allowed_emails)
  VALUES (1, NULL, false, '{}')
  ON CONFLICT (id) DO NOTHING;

  SELECT owner_user_id, registration_locked, allowed_emails
  INTO v_owner_id, v_locked, v_allowed_emails
  FROM public.workspace_config
  WHERE id = 1
  FOR UPDATE;

  IF v_owner_id IS NULL AND COALESCE(v_locked, false) = false THEN
    UPDATE public.workspace_config
    SET owner_user_id = NEW.id,
        registration_locked = true,
        updated_at = now()
    WHERE id = 1;
    v_is_allowed := true;
  ELSIF v_allowed_emails IS NOT NULL AND NEW.email IS NOT NULL THEN
    IF lower(NEW.email) = ANY(SELECT lower(e) FROM unnest(v_allowed_emails) AS e) THEN
      v_is_allowed := true;
    END IF;
  END IF;

  IF v_is_allowed THEN
    v_display_name := COALESCE(
      NULLIF(trim(NEW.raw_user_meta_data ->> 'user_name'), ''),
      NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
      'WorkPulse Owner'
    );
    v_initials := upper(left(regexp_replace(v_display_name, '[^a-zA-Z0-9]', '', 'g'), 2));
    IF length(v_initials) = 0 THEN
      v_initials := 'WP';
    END IF;

    INSERT INTO public.user_profiles (
      id, email, user_name, user_role, user_initials,
      timezone, reminder_time, default_frequency, default_expected_days,
      notification_enabled, exclude_weekends
    )
    VALUES (
      NEW.id,
      NEW.email,
      v_display_name,
      COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'user_role'), ''), 'Software Engineer'),
      v_initials,
      COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'timezone'), ''), 'Asia/Kolkata'),
      '22:00',
      'Daily',
      '{1,2,3,4,5}',
      true,
      true
    )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.tracking_schedules (
      user_id, name, frequency, start_date, expected_days, reminder_time, timezone, is_active
    )
    VALUES (
      NEW.id,
      'Core Workdays Schedule (10:00 PM Reminder)',
      'Daily',
      CURRENT_DATE,
      '{1,2,3,4,5}',
      '22:00',
      COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'timezone'), ''), 'Asia/Kolkata'),
      true
    );
  END IF;

  RETURN NEW;
END;
$$;
