-- ============================================================================
-- WORKPULSE CLOUD DATABASE SCHEMA
-- Migration 001: Core Tables, Relationships, Indexes & Integrity Triggers
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Helper Trigger Functions
-- ----------------------------------------------------------------------------

-- Automatically maintain updated_at timestamp on every UPDATE
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Never trust frontend-supplied user_id values: always bind to auth.uid()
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

-- ----------------------------------------------------------------------------
-- 2. Workspace Access Configuration (Owner-Only Lock)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.workspace_config (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  registration_locked BOOLEAN NOT NULL DEFAULT false,
  allowed_emails TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.workspace_config (id, owner_user_id, registration_locked, allowed_emails)
VALUES (1, NULL, false, '{}')
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_workspace_config_updated_at ON public.workspace_config;
CREATE TRIGGER trg_workspace_config_updated_at
  BEFORE UPDATE ON public.workspace_config
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. User Profiles & Settings
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  user_name TEXT NOT NULL DEFAULT 'New User',
  user_role TEXT NOT NULL DEFAULT 'Software Engineer',
  user_initials TEXT NOT NULL DEFAULT 'NU',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  reminder_time TEXT NOT NULL DEFAULT '22:00',
  default_frequency TEXT NOT NULL DEFAULT 'Daily' CHECK (default_frequency IN ('Daily', 'Weekly', 'Monthly')),
  default_expected_days INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5}',
  notification_enabled BOOLEAN NOT NULL DEFAULT true,
  exclude_weekends BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Tasks
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  assigned_by TEXT NOT NULL DEFAULT 'Self-Directed',
  project TEXT NOT NULL DEFAULT 'General',
  tracking_frequency TEXT NOT NULL DEFAULT 'Daily' CHECK (tracking_frequency IN ('Daily', 'Weekly', 'Monthly')),
  status TEXT NOT NULL DEFAULT 'Started' CHECK (status IN ('Started', 'In Progress', 'Testing', 'Debugging', 'Completed', 'Done')),
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
  estimated_hours NUMERIC(6, 2) NOT NULL DEFAULT 4,
  actual_hours NUMERIC(6, 2) NOT NULL DEFAULT 0,
  created_date DATE NOT NULL DEFAULT CURRENT_DATE,
  completed_date DATE,
  archived BOOLEAN NOT NULL DEFAULT false,
  latest_notes TEXT,
  blockers TEXT[] NOT NULL DEFAULT '{}',
  doubts TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON public.tasks(user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON public.tasks(user_id, status);

DROP TRIGGER IF EXISTS trg_tasks_user_id ON public.tasks;
CREATE TRIGGER trg_tasks_user_id
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_tasks_updated_at ON public.tasks;
CREATE TRIGGER trg_tasks_updated_at
  BEFORE UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Task Updates (Append-Only Progress History)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.task_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  update_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Started', 'In Progress', 'Testing', 'Debugging', 'Completed', 'Done')),
  time_spent_hours NUMERIC(6, 2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  logged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_updates_user_task ON public.task_updates(user_id, task_id);
CREATE INDEX IF NOT EXISTS idx_task_updates_date ON public.task_updates(user_id, update_date);

DROP TRIGGER IF EXISTS trg_task_updates_user_id ON public.task_updates;
CREATE TRIGGER trg_task_updates_user_id
  BEFORE INSERT OR UPDATE ON public.task_updates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_task_updates_updated_at ON public.task_updates;
CREATE TRIGGER trg_task_updates_updated_at
  BEFORE UPDATE ON public.task_updates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Work Logs (Daily Reports) & Relational Task Entries
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.work_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  performance_rating SMALLINT NOT NULL CHECK (performance_rating BETWEEN 1 AND 5),
  rating_explanation TEXT,
  reflection TEXT NOT NULL DEFAULT '',
  next_day_plan TEXT NOT NULL DEFAULT '',
  task_entries JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, log_date)
);

CREATE INDEX IF NOT EXISTS idx_work_logs_user_date ON public.work_logs(user_id, log_date DESC);

DROP TRIGGER IF EXISTS trg_work_logs_user_id ON public.work_logs;
CREATE TRIGGER trg_work_logs_user_id
  BEFORE INSERT OR UPDATE ON public.work_logs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_work_logs_updated_at ON public.work_logs;
CREATE TRIGGER trg_work_logs_updated_at
  BEFORE UPDATE ON public.work_logs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Relational join table preserving FK relationships between work_logs and tasks
CREATE TABLE IF NOT EXISTS public.work_log_task_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  work_log_id UUID NOT NULL REFERENCES public.work_logs(id) ON DELETE CASCADE,
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  task_name TEXT NOT NULL,
  assigned_by TEXT NOT NULL DEFAULT 'Self-Directed',
  project TEXT NOT NULL DEFAULT 'General',
  tracking_frequency TEXT NOT NULL DEFAULT 'Daily',
  status TEXT NOT NULL,
  estimated_hours NUMERIC(6, 2) NOT NULL DEFAULT 0,
  actual_hours NUMERIC(6, 2) NOT NULL DEFAULT 0,
  progress_notes TEXT NOT NULL DEFAULT '',
  blockers TEXT NOT NULL DEFAULT '',
  doubts TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wl_entries_work_log ON public.work_log_task_entries(work_log_id);
CREATE INDEX IF NOT EXISTS idx_wl_entries_task ON public.work_log_task_entries(task_id);

DROP TRIGGER IF EXISTS trg_wl_entries_user_id ON public.work_log_task_entries;
CREATE TRIGGER trg_wl_entries_user_id
  BEFORE INSERT OR UPDATE ON public.work_log_task_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_wl_entries_updated_at ON public.work_log_task_entries;
CREATE TRIGGER trg_wl_entries_updated_at
  BEFORE UPDATE ON public.work_log_task_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Tracking Schedules
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tracking_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  frequency TEXT NOT NULL DEFAULT 'Daily' CHECK (frequency IN ('Daily', 'Weekly', 'Monthly')),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE,
  expected_days INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5}',
  reminder_time TEXT NOT NULL DEFAULT '22:00',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_schedules_user_id ON public.tracking_schedules(user_id);

DROP TRIGGER IF EXISTS trg_schedules_user_id ON public.tracking_schedules;
CREATE TRIGGER trg_schedules_user_id
  BEFORE INSERT OR UPDATE ON public.tracking_schedules
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_schedules_updated_at ON public.tracking_schedules;
CREATE TRIGGER trg_schedules_updated_at
  BEFORE UPDATE ON public.tracking_schedules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Blockers
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.blockers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  related_task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  related_task_name TEXT,
  reported_date DATE NOT NULL DEFAULT CURRENT_DATE,
  severity TEXT NOT NULL DEFAULT 'High' CHECK (severity IN ('Critical', 'High', 'Medium', 'Low')),
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Resolved')),
  resolution_notes TEXT,
  resolved_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blockers_user_id ON public.blockers(user_id);

DROP TRIGGER IF EXISTS trg_blockers_user_id ON public.blockers;
CREATE TRIGGER trg_blockers_user_id
  BEFORE INSERT OR UPDATE ON public.blockers
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_blockers_updated_at ON public.blockers;
CREATE TRIGGER trg_blockers_updated_at
  BEFORE UPDATE ON public.blockers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Doubts / Questions
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.doubts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  related_task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  related_task_name TEXT,
  topic TEXT NOT NULL DEFAULT 'General',
  date_raised DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'To Discuss' CHECK (status IN ('To Discuss', 'Discussed', 'Resolved')),
  discussion_notes TEXT,
  discussed_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_doubts_user_id ON public.doubts(user_id);

DROP TRIGGER IF EXISTS trg_doubts_user_id ON public.doubts;
CREATE TRIGGER trg_doubts_user_id
  BEFORE INSERT OR UPDATE ON public.doubts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_doubts_updated_at ON public.doubts;
CREATE TRIGGER trg_doubts_updated_at
  BEFORE UPDATE ON public.doubts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. Learning Journal
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.learning_journal (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  technology TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  learning_date DATE NOT NULL DEFAULT CURRENT_DATE,
  resources TEXT NOT NULL DEFAULT '',
  personal_notes TEXT NOT NULL DEFAULT '',
  confidence_level SMALLINT NOT NULL DEFAULT 3 CHECK (confidence_level BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_learning_user_id ON public.learning_journal(user_id);

DROP TRIGGER IF EXISTS trg_learning_user_id ON public.learning_journal;
CREATE TRIGGER trg_learning_user_id
  BEFORE INSERT OR UPDATE ON public.learning_journal
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_learning_updated_at ON public.learning_journal;
CREATE TRIGGER trg_learning_updated_at
  BEFORE UPDATE ON public.learning_journal
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 11. Notifications
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'system' CHECK (type IN ('reminder', 'missed_report', 'blocker', 'upcoming_task', 'carried_forward', 'system')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  notified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read BOOLEAN NOT NULL DEFAULT false,
  link_section TEXT,
  action_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON public.notifications(user_id, notified_at DESC);

DROP TRIGGER IF EXISTS trg_notifications_user_id ON public.notifications;
CREATE TRIGGER trg_notifications_user_id
  BEFORE INSERT OR UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.enforce_auth_user_id();

DROP TRIGGER IF EXISTS trg_notifications_updated_at ON public.notifications;
CREATE TRIGGER trg_notifications_updated_at
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
