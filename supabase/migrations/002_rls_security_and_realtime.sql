-- ============================================================================
-- WORKPULSE CLOUD SECURITY, RLS POLICIES, OWNER LOCK & REALTIME
-- Migration 002: Row Level Security, Owner-Only Access & Realtime Publication
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Owner Authorization & Registration Lock Functions
-- ----------------------------------------------------------------------------

-- Check whether a user ID is authorized to access this personal workspace
CREATE OR REPLACE FUNCTION public.is_workspace_authorized(check_uid UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, auth
AS $$
DECLARE
  v_owner_id UUID;
  v_allowed_emails TEXT[];
  v_user_email TEXT;
BEGIN
  IF check_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT owner_user_id, allowed_emails
  INTO v_owner_id, v_allowed_emails
  FROM public.workspace_config
  WHERE id = 1;

  -- Before an owner is claimed, no user data exists; only allow if matched
  IF v_owner_id IS NOT NULL AND check_uid = v_owner_id THEN
    RETURN true;
  END IF;

  -- Check optional explicit email allowlist
  IF v_allowed_emails IS NOT NULL AND array_length(v_allowed_emails, 1) > 0 THEN
    SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = check_uid;
    IF v_user_email IS NOT NULL AND v_user_email = ANY(
      SELECT lower(e) FROM unnest(v_allowed_emails) AS e
    ) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

-- Safe public RPC for Login Page: check if initial owner setup is still open
CREATE OR REPLACE FUNCTION public.get_registration_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_owner_id UUID;
  v_locked BOOLEAN;
BEGIN
  SELECT owner_user_id, registration_locked
  INTO v_owner_id, v_locked
  FROM public.workspace_config
  WHERE id = 1;

  RETURN jsonb_build_object(
    'owner_claimed', (v_owner_id IS NOT NULL),
    'registration_open', (v_owner_id IS NULL AND COALESCE(v_locked, false) = false)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_registration_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_registration_status() TO anon, authenticated;

-- Authenticated RPC: verify whether the currently signed-in user is authorized
CREATE OR REPLACE FUNCTION public.get_my_authorization()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner_id UUID;
  v_authorized BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'authorized', false,
      'is_owner', false,
      'owner_claimed', false
    );
  END IF;

  SELECT owner_user_id INTO v_owner_id FROM public.workspace_config WHERE id = 1;
  v_authorized := public.is_workspace_authorized(v_uid);

  RETURN jsonb_build_object(
    'authorized', v_authorized,
    'is_owner', (v_owner_id IS NOT NULL AND v_uid = v_owner_id),
    'owner_claimed', (v_owner_id IS NOT NULL)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_authorization() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_authorization() TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Automatic Owner Claim & Profile Initialization Trigger
-- ----------------------------------------------------------------------------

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
  -- Lock the single workspace_config row to prevent concurrent owner-claim races
  INSERT INTO public.workspace_config (id, owner_user_id, registration_locked, allowed_emails)
  VALUES (1, NULL, false, '{}')
  ON CONFLICT (id) DO NOTHING;

  SELECT owner_user_id, registration_locked, allowed_emails
  INTO v_owner_id, v_locked, v_allowed_emails
  FROM public.workspace_config
  WHERE id = 1
  FOR UPDATE;

  IF v_owner_id IS NULL AND COALESCE(v_locked, false) = false THEN
    -- First user becomes the sole workspace owner and locks public registration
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

  -- Only create profile and default schedule for authorized workspace accounts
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

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 3. Enable Row Level Security (RLS) on ALL Tables
-- ----------------------------------------------------------------------------

ALTER TABLE public.workspace_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_log_task_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracking_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blockers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doubts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Note: workspace_config has RLS enabled with NO direct client policies.
-- It can only be read through get_registration_status() / get_my_authorization().

-- User Profiles Policies
DROP POLICY IF EXISTS "user_profiles_select_own" ON public.user_profiles;
CREATE POLICY "user_profiles_select_own" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "user_profiles_insert_own" ON public.user_profiles;
CREATE POLICY "user_profiles_insert_own" ON public.user_profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "user_profiles_update_own" ON public.user_profiles;
CREATE POLICY "user_profiles_update_own" ON public.user_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = id AND public.is_workspace_authorized(auth.uid()));

-- Tasks Policies
DROP POLICY IF EXISTS "tasks_select_own" ON public.tasks;
CREATE POLICY "tasks_select_own" ON public.tasks
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "tasks_insert_own" ON public.tasks;
CREATE POLICY "tasks_insert_own" ON public.tasks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "tasks_update_own" ON public.tasks;
CREATE POLICY "tasks_update_own" ON public.tasks
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "tasks_delete_own" ON public.tasks;
CREATE POLICY "tasks_delete_own" ON public.tasks
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Task Updates Policies
DROP POLICY IF EXISTS "task_updates_select_own" ON public.task_updates;
CREATE POLICY "task_updates_select_own" ON public.task_updates
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "task_updates_insert_own" ON public.task_updates;
CREATE POLICY "task_updates_insert_own" ON public.task_updates
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "task_updates_update_own" ON public.task_updates;
CREATE POLICY "task_updates_update_own" ON public.task_updates
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "task_updates_delete_own" ON public.task_updates;
CREATE POLICY "task_updates_delete_own" ON public.task_updates
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Work Logs Policies
DROP POLICY IF EXISTS "work_logs_select_own" ON public.work_logs;
CREATE POLICY "work_logs_select_own" ON public.work_logs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "work_logs_insert_own" ON public.work_logs;
CREATE POLICY "work_logs_insert_own" ON public.work_logs
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "work_logs_update_own" ON public.work_logs;
CREATE POLICY "work_logs_update_own" ON public.work_logs
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "work_logs_delete_own" ON public.work_logs;
CREATE POLICY "work_logs_delete_own" ON public.work_logs
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Work Log Task Entries Policies
DROP POLICY IF EXISTS "work_log_task_entries_select_own" ON public.work_log_task_entries;
CREATE POLICY "work_log_task_entries_select_own" ON public.work_log_task_entries
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "work_log_task_entries_insert_own" ON public.work_log_task_entries;
CREATE POLICY "work_log_task_entries_insert_own" ON public.work_log_task_entries
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "work_log_task_entries_update_own" ON public.work_log_task_entries;
CREATE POLICY "work_log_task_entries_update_own" ON public.work_log_task_entries
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "work_log_task_entries_delete_own" ON public.work_log_task_entries;
CREATE POLICY "work_log_task_entries_delete_own" ON public.work_log_task_entries
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Tracking Schedules Policies
DROP POLICY IF EXISTS "tracking_schedules_select_own" ON public.tracking_schedules;
CREATE POLICY "tracking_schedules_select_own" ON public.tracking_schedules
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "tracking_schedules_insert_own" ON public.tracking_schedules;
CREATE POLICY "tracking_schedules_insert_own" ON public.tracking_schedules
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "tracking_schedules_update_own" ON public.tracking_schedules;
CREATE POLICY "tracking_schedules_update_own" ON public.tracking_schedules
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "tracking_schedules_delete_own" ON public.tracking_schedules;
CREATE POLICY "tracking_schedules_delete_own" ON public.tracking_schedules
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Blockers Policies
DROP POLICY IF EXISTS "blockers_select_own" ON public.blockers;
CREATE POLICY "blockers_select_own" ON public.blockers
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "blockers_insert_own" ON public.blockers;
CREATE POLICY "blockers_insert_own" ON public.blockers
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "blockers_update_own" ON public.blockers;
CREATE POLICY "blockers_update_own" ON public.blockers
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "blockers_delete_own" ON public.blockers;
CREATE POLICY "blockers_delete_own" ON public.blockers
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Doubts Policies
DROP POLICY IF EXISTS "doubts_select_own" ON public.doubts;
CREATE POLICY "doubts_select_own" ON public.doubts
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "doubts_insert_own" ON public.doubts;
CREATE POLICY "doubts_insert_own" ON public.doubts
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "doubts_update_own" ON public.doubts;
CREATE POLICY "doubts_update_own" ON public.doubts
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "doubts_delete_own" ON public.doubts;
CREATE POLICY "doubts_delete_own" ON public.doubts
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Learning Journal Policies
DROP POLICY IF EXISTS "learning_journal_select_own" ON public.learning_journal;
CREATE POLICY "learning_journal_select_own" ON public.learning_journal
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "learning_journal_insert_own" ON public.learning_journal;
CREATE POLICY "learning_journal_insert_own" ON public.learning_journal
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "learning_journal_update_own" ON public.learning_journal;
CREATE POLICY "learning_journal_update_own" ON public.learning_journal
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "learning_journal_delete_own" ON public.learning_journal;
CREATE POLICY "learning_journal_delete_own" ON public.learning_journal
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- Notifications Policies
DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "notifications_insert_own" ON public.notifications;
CREATE POLICY "notifications_insert_own" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own" ON public.notifications
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()))
  WITH CHECK (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

DROP POLICY IF EXISTS "notifications_delete_own" ON public.notifications;
CREATE POLICY "notifications_delete_own" ON public.notifications
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.is_workspace_authorized(auth.uid()));

-- ----------------------------------------------------------------------------
-- 4. Enable Supabase Realtime & Full Replica Identity
-- ----------------------------------------------------------------------------

ALTER TABLE public.user_profiles REPLICA IDENTITY FULL;
ALTER TABLE public.tasks REPLICA IDENTITY FULL;
ALTER TABLE public.task_updates REPLICA IDENTITY FULL;
ALTER TABLE public.work_logs REPLICA IDENTITY FULL;
ALTER TABLE public.tracking_schedules REPLICA IDENTITY FULL;
ALTER TABLE public.blockers REPLICA IDENTITY FULL;
ALTER TABLE public.doubts REPLICA IDENTITY FULL;
ALTER TABLE public.learning_journal REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;

DO $$
DECLARE
  tbl TEXT;
  tbls TEXT[] := ARRAY[
    'user_profiles',
    'tasks',
    'task_updates',
    'work_logs',
    'tracking_schedules',
    'blockers',
    'doubts',
    'learning_journal',
    'notifications'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;
