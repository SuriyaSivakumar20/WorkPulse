import { supabase } from '../lib/supabase';
import { WorkPulseState } from '../types';
import { legacyIdToUuid } from './cloudSyncService';

const LEGACY_STORAGE_KEY = 'workpulse_storage_v2';
const getMigrationDoneKey = (userId: string) => `workpulse_migration_completed_${userId}`;

export interface LocalDataSummary {
  hasMigratableData: boolean;
  rawState: WorkPulseState | null;
  counts: {
    tasks: number;
    taskUpdates: number;
    dailyReports: number;
    schedules: number;
    blockers: number;
    doubts: number;
    learningEntries: number;
    notifications: number;
  };
}

export interface MigrationProgress {
  step: string;
  percent: number;
}

export interface MigrationVerificationResult {
  success: boolean;
  verifiedCounts?: {
    tasks: number;
    workLogs: number;
    blockers: number;
    doubts: number;
    learningEntries: number;
    schedules: number;
  };
  error?: string;
}

export class MigrationService {
  public static isMigrationCompleted(userId: string): boolean {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem(getMigrationDoneKey(userId)) === 'true';
  }

  public static markMigrationCompleted(userId: string): void {
    if (typeof window === 'undefined') return;
    localStorage.setItem(getMigrationDoneKey(userId), 'true');
  }

  /**
   * Inspect existing LocalStorage schema without mutating or seeding defaults
   */
  public static inspectLocalStorage(userId: string): LocalDataSummary {
    const emptySummary: LocalDataSummary = {
      hasMigratableData: false,
      rawState: null,
      counts: {
        tasks: 0,
        taskUpdates: 0,
        dailyReports: 0,
        schedules: 0,
        blockers: 0,
        doubts: 0,
        learningEntries: 0,
        notifications: 0
      }
    };

    if (typeof window === 'undefined' || this.isMigrationCompleted(userId)) {
      return emptySummary;
    }

    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return emptySummary;

      const parsed = JSON.parse(raw) as WorkPulseState;
      if (!parsed || typeof parsed !== 'object') return emptySummary;

      const tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
      const taskUpdates = tasks.reduce((sum, t) => sum + (Array.isArray(t.history) ? t.history.length : 0), 0);
      const dailyReports = Array.isArray(parsed.dailyReports) ? parsed.dailyReports : [];
      const schedules = Array.isArray(parsed.schedules) ? parsed.schedules : [];
      const blockers = Array.isArray(parsed.blockers) ? parsed.blockers : [];
      const doubts = Array.isArray(parsed.doubts) ? parsed.doubts : [];
      const learningEntries = Array.isArray(parsed.learningEntries) ? parsed.learningEntries : [];
      const notifications = Array.isArray(parsed.notifications) ? parsed.notifications : [];

      const hasCustomProfile = Boolean(
        parsed.userSettings &&
        parsed.userSettings.userName &&
        parsed.userSettings.userName !== 'New User'
      );

      const hasCustomSchedules = schedules.some((s) => s.id !== 'sched-default');

      const hasRecords =
        tasks.length > 0 ||
        dailyReports.length > 0 ||
        blockers.length > 0 ||
        doubts.length > 0 ||
        learningEntries.length > 0 ||
        hasCustomSchedules ||
        hasCustomProfile;

      if (!hasRecords) {
        return emptySummary;
      }

      return {
        hasMigratableData: true,
        rawState: parsed,
        counts: {
          tasks: tasks.length,
          taskUpdates,
          dailyReports: dailyReports.length,
          schedules: schedules.length,
          blockers: blockers.length,
          doubts: doubts.length,
          learningEntries: learningEntries.length,
          notifications: notifications.length
        }
      };
    } catch (err) {
      console.warn('[Migration] Failed to parse LocalStorage data:', err);
      return emptySummary;
    }
  }

  /**
   * Perform idempotent one-time migration of LocalStorage records to Supabase PostgreSQL.
   * Only removes legacy LocalStorage after verified cloud confirmation.
   */
  public static async migrateLocalToCloud(
    userId: string,
    localState: WorkPulseState,
    onProgress?: (progress: MigrationProgress) => void
  ): Promise<MigrationVerificationResult> {
    try {
      onProgress?.({ step: 'Mapping legacy IDs to UUIDs...', percent: 10 });

      // Build deterministic UUID lookup for tasks so all relations remain intact
      const taskIdMap = new Map<string, string>();
      for (const task of localState.tasks || []) {
        const uuid = await legacyIdToUuid(userId, task.id);
        taskIdMap.set(task.id, uuid);
      }

      // 1. User Profile (preserve custom profile info if set locally)
      onProgress?.({ step: 'Migrating profile preferences...', percent: 20 });
      if (localState.userSettings && localState.userSettings.userName !== 'New User') {
        const { error: profErr } = await supabase.from('user_profiles').upsert(
          {
            id: userId,
            user_name: localState.userSettings.userName,
            user_role: localState.userSettings.userRole,
            user_initials: localState.userSettings.userInitials,
            timezone: localState.userSettings.timezone,
            reminder_time: localState.userSettings.reminderTime || '22:00',
            default_frequency: localState.userSettings.defaultFrequency || 'Daily',
            default_expected_days: localState.userSettings.defaultExpectedDays || [1, 2, 3, 4, 5],
            notification_enabled: localState.userSettings.notificationEnabled ?? true,
            exclude_weekends: localState.userSettings.excludeWeekends ?? true
          },
          { onConflict: 'id' }
        );
        if (profErr) throw profErr;
      }

      // 2. Tasks & Task History Updates
      onProgress?.({ step: 'Migrating tasks and progress history...', percent: 38 });
      const taskRows: any[] = [];
      const taskUpdateRows: any[] = [];

      for (const task of localState.tasks || []) {
        const taskUuid = taskIdMap.get(task.id) || (await legacyIdToUuid(userId, task.id));
        taskRows.push({
          id: taskUuid,
          name: task.name,
          assigned_by: task.assignedBy || 'Self-Directed',
          project: task.project || 'General',
          tracking_frequency: task.trackingFrequency || 'Daily',
          status: task.status,
          priority: task.priority || 'Medium',
          estimated_hours: task.estimatedHours || 4,
          actual_hours: task.actualHours || 0,
          created_date: task.createdAt,
          completed_date: task.completedAt || null,
          archived: Boolean(task.archived),
          latest_notes: task.latestNotes || null,
          blockers: task.blockers || [],
          doubts: task.doubts || []
        });

        for (const hist of task.history || []) {
          const histUuid = await legacyIdToUuid(userId, `${task.id}:${hist.id}`);
          taskUpdateRows.push({
            id: histUuid,
            task_id: taskUuid,
            update_date: hist.date,
            status: hist.status,
            time_spent_hours: hist.timeSpentHours || 0,
            notes: hist.notes || '',
            logged_at: hist.timestamp || new Date().toISOString()
          });
        }
      }

      if (taskRows.length > 0) {
        const { error: tErr } = await supabase.from('tasks').upsert(taskRows, { onConflict: 'id' });
        if (tErr) throw tErr;
      }

      if (taskUpdateRows.length > 0) {
        const { error: uErr } = await supabase
          .from('task_updates')
          .upsert(taskUpdateRows, { onConflict: 'id' });
        if (uErr) throw uErr;
      }

      // 3. Daily Work Logs & Relational Task Entries
      onProgress?.({ step: 'Migrating historical daily reports & ratings...', percent: 55 });
      for (const report of localState.dailyReports || []) {
        const reportUuid = await legacyIdToUuid(userId, `report:${report.date}`);
        const mappedEntries = await Promise.all(
          (report.taskEntries || []).map(async (entry) => ({
            ...entry,
            taskId: taskIdMap.get(entry.taskId) || (await legacyIdToUuid(userId, entry.taskId))
          }))
        );

        const { data: savedLog, error: rErr } = await supabase
          .from('work_logs')
          .upsert(
            {
              id: reportUuid,
              log_date: report.date,
              performance_rating: report.performanceRating,
              rating_explanation: report.ratingExplanation || null,
              reflection: report.reflection || '',
              next_day_plan: report.nextDayPlan || '',
              task_entries: mappedEntries
            },
            { onConflict: 'user_id,log_date' }
          )
          .select('id')
          .single();

        if (rErr) throw rErr;

        await supabase.from('work_log_task_entries').delete().eq('work_log_id', savedLog.id);
        if (mappedEntries.length > 0) {
          const relRows = mappedEntries.map((entry) => ({
            work_log_id: savedLog.id,
            task_id: taskIdMap.has(entry.taskId) || Array.from(taskIdMap.values()).includes(entry.taskId)
              ? entry.taskId
              : null,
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
          const { error: relErr } = await supabase.from('work_log_task_entries').insert(relRows);
          if (relErr) throw relErr;
        }
      }

      // 4. Tracking Schedules
      onProgress?.({ step: 'Migrating tracking schedules...', percent: 70 });
      const { data: existingSchedules } = await supabase
        .from('tracking_schedules')
        .select('id, name');
      const hasDefaultScheduleAlready = (existingSchedules || []).length > 0;

      const scheduleRows: any[] = [];
      for (const sched of localState.schedules || []) {
        // Avoid duplicating the built-in default schedule if cloud already initialized one
        if (sched.id === 'sched-default' && hasDefaultScheduleAlready) {
          continue;
        }
        scheduleRows.push({
          id: await legacyIdToUuid(userId, sched.id),
          name: sched.name,
          frequency: sched.frequency,
          start_date: sched.startDate,
          end_date: sched.endDate || null,
          expected_days: sched.expectedDays,
          reminder_time: sched.reminderTime || '22:00',
          timezone: sched.timezone || 'Asia/Kolkata',
          is_active: Boolean(sched.isActive)
        });
      }

      if (scheduleRows.length > 0) {
        const { error: sErr } = await supabase
          .from('tracking_schedules')
          .upsert(scheduleRows, { onConflict: 'id' });
        if (sErr) throw sErr;
      }

      // 5. Blockers, Doubts, Learning Journal, Notifications
      onProgress?.({ step: 'Migrating blockers, doubts, and learning journal...', percent: 84 });

      if ((localState.blockers || []).length > 0) {
        const blockerRows = await Promise.all(
          localState.blockers.map(async (b) => ({
            id: await legacyIdToUuid(userId, b.id),
            title: b.title,
            description: b.description || '',
            related_task_id: b.relatedTaskId
              ? taskIdMap.get(b.relatedTaskId) || null
              : null,
            related_task_name: b.relatedTaskName || null,
            reported_date: b.reportedDate,
            severity: b.severity,
            status: b.status,
            resolution_notes: b.resolutionNotes || null,
            resolved_date: b.resolvedDate || null
          }))
        );
        const { error: bErr } = await supabase
          .from('blockers')
          .upsert(blockerRows, { onConflict: 'id' });
        if (bErr) throw bErr;
      }

      if ((localState.doubts || []).length > 0) {
        const doubtRows = await Promise.all(
          localState.doubts.map(async (d) => ({
            id: await legacyIdToUuid(userId, d.id),
            question: d.question,
            related_task_id: d.relatedTaskId
              ? taskIdMap.get(d.relatedTaskId) || null
              : null,
            related_task_name: d.relatedTaskName || null,
            topic: d.topic || 'General',
            date_raised: d.dateRaised,
            status: d.status,
            discussion_notes: d.discussionNotes || null,
            discussed_date: d.discussedDate || null
          }))
        );
        const { error: dErr } = await supabase
          .from('doubts')
          .upsert(doubtRows, { onConflict: 'id' });
        if (dErr) throw dErr;
      }

      if ((localState.learningEntries || []).length > 0) {
        const learningRows = await Promise.all(
          localState.learningEntries.map(async (l) => ({
            id: await legacyIdToUuid(userId, l.id),
            topic: l.topic,
            technology: l.technology || '',
            description: l.description || '',
            learning_date: l.learningDate,
            resources: l.resources || '',
            personal_notes: l.personalNotes || '',
            confidence_level: l.confidenceLevel
          }))
        );
        const { error: lErr } = await supabase
          .from('learning_journal')
          .upsert(learningRows, { onConflict: 'id' });
        if (lErr) throw lErr;
      }

      if ((localState.notifications || []).length > 0) {
        const notifRows = await Promise.all(
          localState.notifications.map(async (n) => ({
            id: await legacyIdToUuid(userId, n.id),
            type: n.type,
            title: n.title,
            message: n.message,
            notified_at: n.date,
            read: Boolean(n.read),
            link_section: n.linkSection || null,
            action_date: n.actionDate || null
          }))
        );
        const { error: nErr } = await supabase
          .from('notifications')
          .upsert(notifRows, { onConflict: 'id' });
        if (nErr) throw nErr;
      }

      // 6. Verify Cloud Record Counts before removing LocalStorage
      onProgress?.({ step: 'Verifying cloud records...', percent: 95 });
      const [tasksCheck, logsCheck, blockersCheck, doubtsCheck, learningCheck, schedCheck] =
        await Promise.all([
          supabase.from('tasks').select('id', { count: 'exact', head: true }),
          supabase.from('work_logs').select('id', { count: 'exact', head: true }),
          supabase.from('blockers').select('id', { count: 'exact', head: true }),
          supabase.from('doubts').select('id', { count: 'exact', head: true }),
          supabase.from('learning_journal').select('id', { count: 'exact', head: true }),
          supabase.from('tracking_schedules').select('id', { count: 'exact', head: true })
        ]);

      const verifiedCounts = {
        tasks: tasksCheck.count ?? 0,
        workLogs: logsCheck.count ?? 0,
        blockers: blockersCheck.count ?? 0,
        doubts: doubtsCheck.count ?? 0,
        learningEntries: learningCheck.count ?? 0,
        schedules: schedCheck.count ?? 0
      };

      if (verifiedCounts.tasks < taskRows.length) {
        throw new Error('Verification mismatch: some tasks were not confirmed in cloud storage.');
      }
      if (verifiedCounts.workLogs < (localState.dailyReports || []).length) {
        throw new Error('Verification mismatch: some daily reports were not confirmed in cloud storage.');
      }

      // Only remove legacy storage AFTER cloud migration is confirmed successful
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      localStorage.removeItem('workpulse_storage_v1');
      this.markMigrationCompleted(userId);

      onProgress?.({ step: 'Migration verified & complete!', percent: 100 });
      return { success: true, verifiedCounts };
    } catch (err: any) {
      console.error('[Migration] Failed:', err);
      return {
        success: false,
        error: err?.message || 'Cloud migration encountered an error. Local records were preserved safely.'
      };
    }
  }
}
