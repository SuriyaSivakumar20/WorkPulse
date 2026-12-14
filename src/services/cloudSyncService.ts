import { supabase } from '../lib/supabase';
import {
  WorkPulseState,
  UserSettings,
  Task,
  TaskProgressUpdate,
  DailyReport,
  DailyReportTaskEntry,
  TrackingSchedule,
  Blocker,
  Doubt,
  LearningEntry,
  InAppNotification,
  SyncConflict,
  ConflictEntityType,
  OfflineQueueItem
} from '../types';
import { INITIAL_NEW_USER_STATE } from './sampleData';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isValidUuid = (value?: string | null): boolean => {
  return Boolean(value && UUID_REGEX.test(value));
};

export const generateUuid = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

/**
 * Deterministically convert a legacy LocalStorage ID (e.g. "task-173...", "sched-default")
 * into a valid UUID unique to the given userId, guaranteeing idempotent migration.
 */
export const legacyIdToUuid = async (userId: string, legacyId: string): Promise<string> => {
  if (isValidUuid(legacyId)) {
    return legacyId.toLowerCase();
  }

  const input = `${userId}:${legacyId}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(hashBuffer).slice(0, 16);
    // Set UUID v4 variant/version bits
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }

  return generateUuid();
};

export const isNetworkFailure = (error: any): boolean => {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return true;
  }
  const msg = String(error?.message || error || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch')
  );
};

async function withRetry<T>(fn: () => Promise<T>, retries = 2, delayMs = 500): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      // Do not retry auth, RLS, or conflict errors
      if (err?.code === '42501' || err?.status === 401 || err?.status === 403) {
        throw err;
      }
      if (!isNetworkFailure(err) || attempt === retries) {
        throw err;
      }
      await new Promise((res) => setTimeout(res, delayMs * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

// ============================================================================
// Row <-> Domain Mappers
// ============================================================================

export const mapProfileRow = (row: any): UserSettings => ({
  userName: row.user_name || 'WorkPulse Owner',
  userRole: row.user_role || 'Software Engineer',
  userInitials: row.user_initials || 'WP',
  timezone: row.timezone || INITIAL_NEW_USER_STATE.userSettings.timezone,
  reminderTime: row.reminder_time || '22:00',
  defaultFrequency: row.default_frequency || 'Daily',
  defaultExpectedDays: Array.isArray(row.default_expected_days) ? row.default_expected_days : [1, 2, 3, 4, 5],
  notificationEnabled: row.notification_enabled ?? true,
  excludeWeekends: row.exclude_weekends ?? true,
  updatedAt: row.updated_at
});

export const mapTaskUpdateRow = (row: any): TaskProgressUpdate => ({
  id: row.id,
  date: row.update_date,
  status: row.status,
  timeSpentHours: Number(row.time_spent_hours ?? 0),
  notes: row.notes || '',
  timestamp: row.logged_at || row.created_at,
  updatedAt: row.updated_at
});

export const mapTaskRow = (row: any, updates: TaskProgressUpdate[] = []): Task => ({
  id: row.id,
  name: row.name,
  assignedBy: row.assigned_by || 'Self-Directed',
  project: row.project || 'General',
  trackingFrequency: row.tracking_frequency || 'Daily',
  status: row.status,
  priority: row.priority || 'Medium',
  estimatedHours: Number(row.estimated_hours ?? 4),
  actualHours: Number(row.actual_hours ?? 0),
  createdAt: row.created_date,
  completedAt: row.completed_date || undefined,
  archived: Boolean(row.archived),
  latestNotes: row.latest_notes || undefined,
  blockers: Array.isArray(row.blockers) ? row.blockers : [],
  doubts: Array.isArray(row.doubts) ? row.doubts : [],
  history: updates.sort((a, b) => a.date.localeCompare(b.date) || a.timestamp.localeCompare(b.timestamp)),
  updatedAt: row.updated_at
});

export const mapWorkLogRow = (row: any): DailyReport => ({
  id: row.id,
  date: row.log_date,
  performanceRating: (row.performance_rating || 4) as 1 | 2 | 3 | 4 | 5,
  ratingExplanation: row.rating_explanation || undefined,
  reflection: row.reflection || '',
  nextDayPlan: row.next_day_plan || '',
  taskEntries: Array.isArray(row.task_entries) ? (row.task_entries as DailyReportTaskEntry[]) : [],
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

export const mapScheduleRow = (row: any): TrackingSchedule => ({
  id: row.id,
  name: row.name,
  frequency: row.frequency,
  startDate: row.start_date,
  endDate: row.end_date || undefined,
  expectedDays: Array.isArray(row.expected_days) ? row.expected_days : [1, 2, 3, 4, 5],
  reminderTime: row.reminder_time || '22:00',
  timezone: row.timezone || 'Asia/Kolkata',
  isActive: Boolean(row.is_active),
  updatedAt: row.updated_at
});

export const mapBlockerRow = (row: any): Blocker => ({
  id: row.id,
  title: row.title,
  description: row.description || '',
  relatedTaskId: row.related_task_id || undefined,
  relatedTaskName: row.related_task_name || undefined,
  reportedDate: row.reported_date,
  severity: row.severity,
  status: row.status,
  resolutionNotes: row.resolution_notes || undefined,
  resolvedDate: row.resolved_date || undefined,
  updatedAt: row.updated_at
});

export const mapDoubtRow = (row: any): Doubt => ({
  id: row.id,
  question: row.question,
  relatedTaskId: row.related_task_id || undefined,
  relatedTaskName: row.related_task_name || undefined,
  topic: row.topic || 'General',
  dateRaised: row.date_raised,
  status: row.status,
  discussionNotes: row.discussion_notes || undefined,
  discussedDate: row.discussed_date || undefined,
  updatedAt: row.updated_at
});

export const mapLearningRow = (row: any): LearningEntry => ({
  id: row.id,
  topic: row.topic,
  technology: row.technology || '',
  description: row.description || '',
  learningDate: row.learning_date,
  resources: row.resources || '',
  personalNotes: row.personal_notes || '',
  confidenceLevel: (row.confidence_level || 3) as 1 | 2 | 3 | 4 | 5,
  updatedAt: row.updated_at
});

export const mapNotificationRow = (row: any): InAppNotification => ({
  id: row.id,
  type: row.type,
  title: row.title,
  message: row.message,
  date: row.notified_at || row.created_at,
  read: Boolean(row.read),
  linkSection: row.link_section || undefined,
  actionDate: row.action_date || undefined,
  updatedAt: row.updated_at
});

// ============================================================================
// Offline Cache & Queue Helpers (Temporary recovery only; Cloud is truth)
// ============================================================================

const getCacheKey = (userId: string) => `workpulse_cloud_cache_${userId}`;
const getQueueKey = (userId: string) => `workpulse_offline_queue_${userId}`;

export const saveOfflineCache = (userId: string, state: WorkPulseState): void => {
  try {
    localStorage.setItem(getCacheKey(userId), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
};

export const loadOfflineCache = (userId: string): WorkPulseState | null => {
  try {
    const raw = localStorage.getItem(getCacheKey(userId));
    return raw ? (JSON.parse(raw) as WorkPulseState) : null;
  } catch {
    return null;
  }
};

export const loadOfflineQueue = (userId: string): OfflineQueueItem[] => {
  try {
    const raw = localStorage.getItem(getQueueKey(userId));
    return raw ? (JSON.parse(raw) as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
};

export const saveOfflineQueue = (userId: string, queue: OfflineQueueItem[]): void => {
  try {
    if (queue.length === 0) {
      localStorage.removeItem(getQueueKey(userId));
    } else {
      localStorage.setItem(getQueueKey(userId), JSON.stringify(queue));
    }
  } catch {
    // Ignore
  }
};

export const enqueueOfflineOperation = (
  userId: string,
  item: Omit<OfflineQueueItem, 'opId' | 'queuedAt'>
): OfflineQueueItem[] => {
  const queue = loadOfflineQueue(userId);
  // Coalesce/deduplicate pending mutations for the same entity
  const filtered = queue.filter((q) => {
    if (item.action === 'mark_all_read' && q.action === 'mark_all_read') {
      return false;
    }
    if (q.entityType === item.entityType && q.entityId === item.entityId) {
      return false;
    }
    return true;
  });

  const nextQueue: OfflineQueueItem[] = [
    ...filtered,
    {
      ...item,
      opId: generateUuid(),
      queuedAt: new Date().toISOString()
    }
  ];
  saveOfflineQueue(userId, nextQueue);
  return nextQueue;
};

// ============================================================================
// Cloud CRUD Operations with Optimistic Concurrency & Conflict Detection
// ============================================================================

export interface MutationResult<T> {
  data?: T;
  conflict?: SyncConflict;
  offlineQueued?: boolean;
  error?: string;
}

export class CloudSyncService {
  /**
   * Fetch all authorized user data from Supabase PostgreSQL
   */
  public static async fetchAllWorkspaceData(userId: string): Promise<WorkPulseState> {
    return withRetry(async () => {
      const [
        profileRes,
        tasksRes,
        updatesRes,
        logsRes,
        schedulesRes,
        blockersRes,
        doubtsRes,
        learningRes,
        notificationsRes
      ] = await Promise.all([
        supabase.from('user_profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('tasks').select('*').order('created_at', { ascending: false }),
        supabase.from('task_updates').select('*').order('update_date', { ascending: true }),
        supabase.from('work_logs').select('*').order('log_date', { ascending: false }),
        supabase.from('tracking_schedules').select('*').order('created_at', { ascending: true }),
        supabase.from('blockers').select('*').order('created_at', { ascending: false }),
        supabase.from('doubts').select('*').order('created_at', { ascending: false }),
        supabase.from('learning_journal').select('*').order('learning_date', { ascending: false }),
        supabase.from('notifications').select('*').order('notified_at', { ascending: false }).limit(100)
      ]);

      const errors = [
        profileRes.error,
        tasksRes.error,
        updatesRes.error,
        logsRes.error,
        schedulesRes.error,
        blockersRes.error,
        doubtsRes.error,
        learningRes.error,
        notificationsRes.error
      ].filter(Boolean);

      if (errors.length > 0) {
        throw errors[0];
      }

      // Group task updates by task_id
      const updatesByTask = new Map<string, TaskProgressUpdate[]>();
      (updatesRes.data || []).forEach((u: any) => {
        const mapped = mapTaskUpdateRow(u);
        const list = updatesByTask.get(u.task_id) || [];
        list.push(mapped);
        updatesByTask.set(u.task_id, list);
      });

      const userSettings = profileRes.data
        ? mapProfileRow(profileRes.data)
        : INITIAL_NEW_USER_STATE.userSettings;

      const tasks = (tasksRes.data || []).map((row: any) =>
        mapTaskRow(row, updatesByTask.get(row.id) || [])
      );

      const dailyReports = (logsRes.data || []).map(mapWorkLogRow);
      const schedules = (schedulesRes.data || []).map(mapScheduleRow);
      const blockers = (blockersRes.data || []).map(mapBlockerRow);
      const doubts = (doubtsRes.data || []).map(mapDoubtRow);
      const learningEntries = (learningRes.data || []).map(mapLearningRow);
      const notifications = (notificationsRes.data || []).map(mapNotificationRow);

      const state: WorkPulseState = {
        version: '2.0.0-cloud',
        userSettings,
        tasks,
        dailyReports,
        schedules,
        blockers,
        doubts,
        learningEntries,
        notifications
      };

      saveOfflineCache(userId, state);
      return state;
    });
  }

  /**
   * Generic stale-edit conflict check helper before update
   */
  private static async checkConflict(
    table: string,
    id: string,
    expectedUpdatedAt: string | undefined,
    entityType: ConflictEntityType,
    entityLabel: string,
    localPayload: any,
    mapFn: (row: any) => any
  ): Promise<SyncConflict | null> {
    if (!expectedUpdatedAt) return null;

    const { data: existing, error } = await supabase
      .from(table)
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    if (!existing) return null;

    const serverMs = new Date(existing.updated_at).getTime();
    const expectedMs = new Date(expectedUpdatedAt).getTime();

    if (!Number.isNaN(serverMs) && !Number.isNaN(expectedMs) && serverMs > expectedMs) {
      return {
        id: generateUuid(),
        entityType,
        entityId: id,
        entityLabel,
        localPayload,
        serverPayload: mapFn(existing),
        serverUpdatedAt: existing.updated_at,
        detectedAt: new Date().toISOString()
      };
    }

    return null;
  }

  public static async saveUserProfile(
    userId: string,
    settings: UserSettings,
    forceOverwrite = false
  ): Promise<MutationResult<UserSettings>> {
    try {
      if (!forceOverwrite && settings.updatedAt) {
        const conflict = await this.checkConflict(
          'user_profiles',
          userId,
          settings.updatedAt,
          'profile',
          'User Preferences',
          settings,
          mapProfileRow
        );
        if (conflict) return { conflict };
      }

      const payload = {
        id: userId,
        user_name: settings.userName,
        user_role: settings.userRole,
        user_initials: settings.userInitials,
        timezone: settings.timezone,
        reminder_time: settings.reminderTime,
        default_frequency: settings.defaultFrequency,
        default_expected_days: settings.defaultExpectedDays,
        notification_enabled: settings.notificationEnabled ?? true,
        exclude_weekends: settings.excludeWeekends ?? true
      };

      const { data, error } = await withRetry(async () =>
        supabase.from('user_profiles').upsert(payload, { onConflict: 'id' }).select('*').single()
      );

      if (error) throw error;
      return { data: mapProfileRow(data) };
    } catch (err: any) {
      if (isNetworkFailure(err)) {
        return { offlineQueued: true, error: err?.message };
      }
      return { error: err?.message || 'Failed to save user preferences.' };
    }
  }

  public static async upsertTask(
    task: Task,
    expectedUpdatedAt?: string,
    forceOverwrite = false
  ): Promise<MutationResult<Task>> {
    try {
      if (!forceOverwrite && expectedUpdatedAt) {
        const conflict = await this.checkConflict(
          'tasks',
          task.id,
          expectedUpdatedAt,
          'task',
          `Task: ${task.name}`,
          task,
          (r) => mapTaskRow(r, task.history)
        );
        if (conflict) return { conflict };
      }

      const taskRow = {
        id: task.id,
        name: task.name,
        assigned_by: task.assignedBy,
        project: task.project,
        tracking_frequency: task.trackingFrequency,
        status: task.status,
        priority: task.priority,
        estimated_hours: task.estimatedHours,
        actual_hours: task.actualHours,
        created_date: task.createdAt,
        completed_date: task.completedAt || null,
        archived: task.archived,
        latest_notes: task.latestNotes || null,
        blockers: task.blockers || [],
        doubts: task.doubts || []
      };

      const { data: savedTask, error: taskErr } = await withRetry(async () =>
        supabase.from('tasks').upsert(taskRow, { onConflict: 'id' }).select('*').single()
      );
      if (taskErr) throw taskErr;

      // Sync task_updates history rows
      if (task.history && task.history.length > 0) {
        const updateRows = task.history.map((h) => ({
          id: isValidUuid(h.id) ? h.id : generateUuid(),
          task_id: savedTask.id,
          update_date: h.date,
          status: h.status,
          time_spent_hours: h.timeSpentHours || 0,
          notes: h.notes || '',
          logged_at: h.timestamp || new Date().toISOString()
        }));

        const { error: histErr } = await withRetry(async () =>
          supabase.from('task_updates').upsert(updateRows, { onConflict: 'id' })
        );
        if (histErr) throw histErr;
      }

      const { data: latestUpdates } = await supabase
        .from('task_updates')
        .select('*')
        .eq('task_id', savedTask.id)
        .order('update_date', { ascending: true });

      return {
        data: mapTaskRow(savedTask, (latestUpdates || []).map(mapTaskUpdateRow))
      };
    } catch (err: any) {
      if (isNetworkFailure(err)) {
        return { offlineQueued: true, error: err?.message };
      }
      return { error: err?.message || 'Failed to save task.' };
    }
  }

  public static async deleteTask(taskId: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('tasks').delete().eq('id', taskId)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) {
        return { offlineQueued: true, error: err?.message };
      }
      return { error: err?.message || 'Failed to delete task.' };
    }
  }

  public static async saveWorkLog(
    report: DailyReport,
    affectedTasks: Task[],
    expectedUpdatedAt?: string,
    forceOverwrite = false
  ): Promise<MutationResult<DailyReport>> {
    try {
      if (!forceOverwrite && expectedUpdatedAt) {
        const conflict = await this.checkConflict(
          'work_logs',
          report.id,
          expectedUpdatedAt,
          'work_log',
          `Daily Report (${report.date})`,
          report,
          mapWorkLogRow
        );
        if (conflict) return { conflict };
      }

      // 1. Ensure all referenced tasks exist and their history updates are persisted first
      for (const task of affectedTasks) {
        const taskRes = await this.upsertTask(task, undefined, true);
        if (taskRes.error && !taskRes.offlineQueued) {
          throw new Error(taskRes.error);
        }
        if (taskRes.offlineQueued) {
          return { offlineQueued: true };
        }
      }

      // 2. Upsert the work_log (unique per user_id + log_date)
      const logRow = {
        id: isValidUuid(report.id) ? report.id : generateUuid(),
        log_date: report.date,
        performance_rating: report.performanceRating,
        rating_explanation: report.ratingExplanation || null,
        reflection: report.reflection || '',
        next_day_plan: report.nextDayPlan || '',
        task_entries: report.taskEntries
      };

      const { data: savedLog, error: logErr } = await withRetry(async () =>
        supabase
          .from('work_logs')
          .upsert(logRow, { onConflict: 'user_id,log_date' })
          .select('*')
          .single()
      );
      if (logErr) throw logErr;

      // 3. Replace relational work_log_task_entries to keep FK links synchronized
      await supabase.from('work_log_task_entries').delete().eq('work_log_id', savedLog.id);

      if (report.taskEntries.length > 0) {
        const validTaskIds = new Set(affectedTasks.map((t) => t.id));
        const relationalRows = report.taskEntries.map((entry) => ({
          work_log_id: savedLog.id,
          task_id: isValidUuid(entry.taskId) && validTaskIds.has(entry.taskId) ? entry.taskId : null,
          task_name: entry.taskName,
          assigned_by: entry.assignedBy || 'Self-Directed',
          project: entry.project || 'General',
          tracking_frequency: entry.trackingFrequency || 'Daily',
          status: entry.status,
          estimated_hours: entry.estimatedHours || 0,
          actual_hours: entry.actualHours || 0,
          progress_notes: entry.progressNotes || '',
          blockers: entry.blockers || '',
          doubts: entry.doubts || ''
        }));

        const { error: relErr } = await supabase
          .from('work_log_task_entries')
          .insert(relationalRows);
        if (relErr) {
          console.warn('[CloudSync] Relational entry sync warning:', relErr.message);
        }
      }

      return { data: mapWorkLogRow(savedLog) };
    } catch (err: any) {
      if (isNetworkFailure(err)) {
        return { offlineQueued: true, error: err?.message };
      }
      return { error: err?.message || 'Failed to save daily report.' };
    }
  }

  public static async deleteWorkLog(id: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('work_logs').delete().eq('id', id)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) {
        return { offlineQueued: true, error: err?.message };
      }
      return { error: err?.message || 'Failed to delete daily report.' };
    }
  }

  public static async upsertBlocker(
    blocker: Blocker,
    expectedUpdatedAt?: string,
    forceOverwrite = false
  ): Promise<MutationResult<Blocker>> {
    try {
      if (!forceOverwrite && expectedUpdatedAt) {
        const conflict = await this.checkConflict(
          'blockers',
          blocker.id,
          expectedUpdatedAt,
          'blocker',
          `Blocker: ${blocker.title}`,
          blocker,
          mapBlockerRow
        );
        if (conflict) return { conflict };
      }

      const row = {
        id: blocker.id,
        title: blocker.title,
        description: blocker.description || '',
        related_task_id: isValidUuid(blocker.relatedTaskId) ? blocker.relatedTaskId : null,
        related_task_name: blocker.relatedTaskName || null,
        reported_date: blocker.reportedDate,
        severity: blocker.severity,
        status: blocker.status,
        resolution_notes: blocker.resolutionNotes || null,
        resolved_date: blocker.resolvedDate || null
      };

      const { data, error } = await withRetry(async () =>
        supabase.from('blockers').upsert(row, { onConflict: 'id' }).select('*').single()
      );
      if (error) throw error;
      return { data: mapBlockerRow(data) };
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to save blocker.' };
    }
  }

  public static async deleteBlocker(id: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('blockers').delete().eq('id', id)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to delete blocker.' };
    }
  }

  public static async upsertDoubt(
    doubt: Doubt,
    expectedUpdatedAt?: string,
    forceOverwrite = false
  ): Promise<MutationResult<Doubt>> {
    try {
      if (!forceOverwrite && expectedUpdatedAt) {
        const conflict = await this.checkConflict(
          'doubts',
          doubt.id,
          expectedUpdatedAt,
          'doubt',
          `Question: ${doubt.question.slice(0, 40)}`,
          doubt,
          mapDoubtRow
        );
        if (conflict) return { conflict };
      }

      const row = {
        id: doubt.id,
        question: doubt.question,
        related_task_id: isValidUuid(doubt.relatedTaskId) ? doubt.relatedTaskId : null,
        related_task_name: doubt.relatedTaskName || null,
        topic: doubt.topic || 'General',
        date_raised: doubt.dateRaised,
        status: doubt.status,
        discussion_notes: doubt.discussionNotes || null,
        discussed_date: doubt.discussedDate || null
      };

      const { data, error } = await withRetry(async () =>
        supabase.from('doubts').upsert(row, { onConflict: 'id' }).select('*').single()
      );
      if (error) throw error;
      return { data: mapDoubtRow(data) };
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to save question.' };
    }
  }

  public static async deleteDoubt(id: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('doubts').delete().eq('id', id)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to delete question.' };
    }
  }

  public static async upsertLearningEntry(
    entry: LearningEntry,
    expectedUpdatedAt?: string,
    forceOverwrite = false
  ): Promise<MutationResult<LearningEntry>> {
    try {
      if (!forceOverwrite && expectedUpdatedAt) {
        const conflict = await this.checkConflict(
          'learning_journal',
          entry.id,
          expectedUpdatedAt,
          'learning_entry',
          `Learning: ${entry.topic}`,
          entry,
          mapLearningRow
        );
        if (conflict) return { conflict };
      }

      const row = {
        id: entry.id,
        topic: entry.topic,
        technology: entry.technology || '',
        description: entry.description || '',
        learning_date: entry.learningDate,
        resources: entry.resources || '',
        personal_notes: entry.personalNotes || '',
        confidence_level: entry.confidenceLevel
      };

      const { data, error } = await withRetry(async () =>
        supabase.from('learning_journal').upsert(row, { onConflict: 'id' }).select('*').single()
      );
      if (error) throw error;
      return { data: mapLearningRow(data) };
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to save learning entry.' };
    }
  }

  public static async deleteLearningEntry(id: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('learning_journal').delete().eq('id', id)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to delete learning entry.' };
    }
  }

  public static async upsertSchedule(
    sched: TrackingSchedule,
    expectedUpdatedAt?: string,
    forceOverwrite = false
  ): Promise<MutationResult<TrackingSchedule>> {
    try {
      if (!forceOverwrite && expectedUpdatedAt) {
        const conflict = await this.checkConflict(
          'tracking_schedules',
          sched.id,
          expectedUpdatedAt,
          'schedule',
          `Schedule: ${sched.name}`,
          sched,
          mapScheduleRow
        );
        if (conflict) return { conflict };
      }

      const row = {
        id: sched.id,
        name: sched.name,
        frequency: sched.frequency,
        start_date: sched.startDate,
        end_date: sched.endDate || null,
        expected_days: sched.expectedDays,
        reminder_time: sched.reminderTime,
        timezone: sched.timezone,
        is_active: sched.isActive
      };

      const { data, error } = await withRetry(async () =>
        supabase.from('tracking_schedules').upsert(row, { onConflict: 'id' }).select('*').single()
      );
      if (error) throw error;
      return { data: mapScheduleRow(data) };
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to save schedule.' };
    }
  }

  public static async deleteSchedule(id: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('tracking_schedules').delete().eq('id', id)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to delete schedule.' };
    }
  }

  public static async upsertNotification(
    notif: InAppNotification
  ): Promise<MutationResult<InAppNotification>> {
    try {
      const row = {
        id: isValidUuid(notif.id) ? notif.id : generateUuid(),
        type: notif.type,
        title: notif.title,
        message: notif.message,
        notified_at: notif.date,
        read: notif.read,
        link_section: notif.linkSection || null,
        action_date: notif.actionDate || null
      };

      const { data, error } = await withRetry(async () =>
        supabase.from('notifications').upsert(row, { onConflict: 'id' }).select('*').single()
      );
      if (error) throw error;
      return { data: mapNotificationRow(data) };
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to save notification.' };
    }
  }

  public static async markNotificationRead(id: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('notifications').update({ read: true }).eq('id', id)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to update notification.' };
    }
  }

  public static async markAllNotificationsRead(userId: string): Promise<MutationResult<void>> {
    try {
      const { error } = await withRetry(async () =>
        supabase.from('notifications').update({ read: true }).eq('user_id', userId).eq('read', false)
      );
      if (error) throw error;
      return {};
    } catch (err: any) {
      if (isNetworkFailure(err)) return { offlineQueued: true, error: err?.message };
      return { error: err?.message || 'Failed to mark notifications read.' };
    }
  }

  public static async clearAllUserRecords(userId: string): Promise<{ error?: string }> {
    try {
      await Promise.all([
        supabase.from('work_log_task_entries').delete().eq('user_id', userId),
        supabase.from('work_logs').delete().eq('user_id', userId),
        supabase.from('task_updates').delete().eq('user_id', userId),
        supabase.from('blockers').delete().eq('user_id', userId),
        supabase.from('doubts').delete().eq('user_id', userId),
        supabase.from('learning_journal').delete().eq('user_id', userId),
        supabase.from('notifications').delete().eq('user_id', userId),
        supabase.from('tasks').delete().eq('user_id', userId)
      ]);
      return {};
    } catch (err: any) {
      return { error: err?.message || 'Failed to clear cloud records.' };
    }
  }

  /**
   * Flush queued offline mutations when connectivity returns
   */
  public static async flushOfflineQueue(
    userId: string
  ): Promise<{ processed: number; conflicts: SyncConflict[]; remaining: OfflineQueueItem[] }> {
    const queue = loadOfflineQueue(userId);
    if (queue.length === 0) {
      return { processed: 0, conflicts: [], remaining: [] };
    }

    const conflicts: SyncConflict[] = [];
    const remaining: OfflineQueueItem[] = [];
    let processed = 0;

    for (let i = 0; i < queue.length; i++) {
      const op = queue[i];
      let res: MutationResult<any> = {};

      if (op.entityType === 'profile' && op.action === 'upsert') {
        res = await this.saveUserProfile(userId, op.payload, false);
      } else if (op.entityType === 'task') {
        res =
          op.action === 'delete'
            ? await this.deleteTask(op.entityId)
            : await this.upsertTask(op.payload, op.expectedUpdatedAt, false);
      } else if (op.entityType === 'work_log') {
        res =
          op.action === 'delete'
            ? await this.deleteWorkLog(op.entityId)
            : await this.saveWorkLog(
                op.payload.report,
                op.payload.affectedTasks || [],
                op.expectedUpdatedAt,
                false
              );
      } else if (op.entityType === 'blocker') {
        res =
          op.action === 'delete'
            ? await this.deleteBlocker(op.entityId)
            : await this.upsertBlocker(op.payload, op.expectedUpdatedAt, false);
      } else if (op.entityType === 'doubt') {
        res =
          op.action === 'delete'
            ? await this.deleteDoubt(op.entityId)
            : await this.upsertDoubt(op.payload, op.expectedUpdatedAt, false);
      } else if (op.entityType === 'learning_entry') {
        res =
          op.action === 'delete'
            ? await this.deleteLearningEntry(op.entityId)
            : await this.upsertLearningEntry(op.payload, op.expectedUpdatedAt, false);
      } else if (op.entityType === 'schedule') {
        res =
          op.action === 'delete'
            ? await this.deleteSchedule(op.entityId)
            : await this.upsertSchedule(op.payload, op.expectedUpdatedAt, false);
      } else if (op.entityType === 'notification' && op.action === 'upsert') {
        res = op.payload?.id && op.payload?.readOnlyUpdate
          ? await this.markNotificationRead(op.entityId)
          : await this.upsertNotification(op.payload);
      } else if (op.entityType === 'notifications_read_all') {
        res = await this.markAllNotificationsRead(userId);
      }

      if (res.offlineQueued) {
        // Still offline; preserve this and all subsequent items
        remaining.push(...queue.slice(i));
        break;
      }

      if (res.conflict) {
        conflicts.push(res.conflict);
      }
      processed++;
    }

    saveOfflineQueue(userId, remaining);
    return { processed, conflicts, remaining };
  }
}
