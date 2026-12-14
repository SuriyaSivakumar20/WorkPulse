import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
  WorkPulseState,
  NavigationSection,
  DailyReport,
  Task,
  TrackingSchedule,
  Blocker,
  Doubt,
  LearningEntry,
  InAppNotification,
  UserSettings,
  SyncStatus,
  SyncConflict
} from '../types';
import { StorageService, MissedPeriod } from '../services/storageService';
import { CURRENT_DATE_STR, INITIAL_NEW_USER_STATE } from '../services/sampleData';
import { notificationService } from '../services/notificationService';
import { pwaService, PWAInstallState } from '../services/pwaService';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { MigrationService } from '../services/migrationService';
import {
  CloudSyncService,
  generateUuid,
  isValidUuid,
  loadOfflineCache,
  saveOfflineCache,
  loadOfflineQueue,
  enqueueOfflineOperation,
  mapProfileRow,
  mapTaskRow,
  mapTaskUpdateRow,
  mapWorkLogRow,
  mapScheduleRow,
  mapBlockerRow,
  mapDoubtRow,
  mapLearningRow,
  mapNotificationRow
} from '../services/cloudSyncService';

interface WorkPulseContextType {
  state: WorkPulseState;
  activeSection: NavigationSection;
  setActiveSection: (sec: NavigationSection) => void;
  selectedReportDate: string | null;
  setSelectedReportDate: (date: string | null) => void;
  missedStats: { missed: MissedPeriod[]; pendingToday: MissedPeriod[]; completedCount: number };

  // Cloud Sync & Offline Status
  workspaceLoading: boolean;
  workspaceError: string | null;
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  pendingSyncCount: number;
  lastSyncError: string | null;
  conflicts: SyncConflict[];
  retrySync: () => Promise<void>;
  resolveConflict: (conflictId: string, strategy: 'keep_cloud' | 'overwrite_cloud') => Promise<void>;

  // Daily Reports
  todayReport: DailyReport | undefined;
  isTodayReportSubmitted: boolean;
  saveDailyReport: (report: DailyReport) => void;
  deleteDailyReport: (id: string) => void;

  // Tasks
  createTask: (taskData: Omit<Task, 'id' | 'createdAt' | 'history'>) => Task;
  updateTask: (task: Task) => void;
  archiveTask: (id: string) => void;
  deleteTask: (id: string) => void;

  // Blockers & Doubts
  saveBlocker: (blocker: Blocker) => void;
  deleteBlocker: (id: string) => void;
  saveDoubt: (doubt: Doubt) => void;
  deleteDoubt: (id: string) => void;

  // Learning
  saveLearningEntry: (entry: LearningEntry) => void;
  deleteLearningEntry: (id: string) => void;

  // Schedules
  saveSchedule: (schedule: TrackingSchedule) => void;
  deleteSchedule: (id: string) => void;

  // Settings & Notifications
  updateUserSettings: (settings: UserSettings) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  sendTestNotification: () => Promise<boolean>;
  requestNotificationPermission: () => Promise<string>;

  // PWA App Installation
  pwaState: PWAInstallState;
  installApp: () => Promise<'accepted' | 'dismissed' | 'ios' | 'unavailable'>;

  // Data actions
  resetToSampleData: () => void;
  clearAllData: () => void;
  restoreFromJSON: (newState: WorkPulseState) => void;

  // Notification toast helper
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const WorkPulseContext = createContext<WorkPulseContextType | undefined>(undefined);

const EMPTY_CLOUD_STATE: WorkPulseState = {
  ...INITIAL_NEW_USER_STATE,
  version: '2.0.0-cloud',
  schedules: [],
  notifications: []
};

export const WorkPulseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAuthorized } = useAuth();
  const userId = user?.id ?? null;

  const [state, setState] = useState<WorkPulseState>(EMPTY_CLOUD_STATE);
  const [activeSection, setActiveSection] = useState<NavigationSection>('dashboard');
  const [selectedReportDate, setSelectedReportDate] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Cloud sync state
  const [workspaceLoading, setWorkspaceLoading] = useState<boolean>(true);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced'
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);

  const stateRef = useRef<WorkPulseState>(state);
  useEffect(() => {
    stateRef.current = state;
    if (userId && !workspaceLoading) {
      saveOfflineCache(userId, state);
    }
  }, [state, userId, workspaceLoading]);

  const realtimeChannelRef = useRef<RealtimeChannel | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const refreshQueueCount = useCallback((uid: string) => {
    setPendingSyncCount(loadOfflineQueue(uid).length);
  }, []);

  // Load workspace from Supabase on authenticated & authorized session
  const loadFromCloud = useCallback(
    async (uid: string, showSpinner = true) => {
      if (!isSupabaseConfigured) {
        setWorkspaceLoading(false);
        return;
      }

      if (showSpinner) {
        setWorkspaceLoading(true);
      }
      setWorkspaceError(null);
      setSyncStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'syncing');

      try {
        // Flush any queued offline mutations before pulling authoritative cloud state
        if (typeof navigator === 'undefined' || navigator.onLine) {
          const flushRes = await CloudSyncService.flushOfflineQueue(uid);
          refreshQueueCount(uid);
          if (flushRes.conflicts.length > 0) {
            setConflicts((prev) => [...prev, ...flushRes.conflicts]);
          }
        }

        const cloudState = await CloudSyncService.fetchAllWorkspaceData(uid);
        setState(cloudState);
        setLastSyncedAt(new Date().toISOString());
        setSyncStatus(loadOfflineQueue(uid).length > 0 ? 'offline' : 'synced');
        setLastSyncError(null);
      } catch (err: any) {
        console.error('[CloudSync] Failed to load workspace:', err);
        const cached = loadOfflineCache(uid);
        if (cached) {
          setState(cached);
          setSyncStatus('offline');
          setLastSyncError('Offline mode: showing cached workspace snapshot.');
        } else {
          setWorkspaceError(err?.message || 'Failed to load cloud workspace.');
          setSyncStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error');
        }
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [refreshQueueCount]
  );

  // Initial load + cleanup on sign out
  useEffect(() => {
    if (!userId || !isAuthorized) {
      setState(EMPTY_CLOUD_STATE);
      setConflicts([]);
      setPendingSyncCount(0);
      setWorkspaceLoading(false);
      if (realtimeChannelRef.current) {
        supabase.removeChannel(realtimeChannelRef.current);
        realtimeChannelRef.current = null;
      }
      return;
    }

    refreshQueueCount(userId);
    loadFromCloud(userId, true);
  }, [userId, isAuthorized, loadFromCloud, refreshQueueCount]);

  // Retry & Online/Offline listeners
  const retrySync = useCallback(async () => {
    if (!userId || !isAuthorized) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncStatus('offline');
      showToast('Device is offline. Queued changes will sync when reconnected.');
      return;
    }
    setSyncStatus('syncing');
    const flushRes = await CloudSyncService.flushOfflineQueue(userId);
    refreshQueueCount(userId);
    if (flushRes.conflicts.length > 0) {
      setConflicts((prev) => [...prev, ...flushRes.conflicts]);
    }
    await loadFromCloud(userId, false);
    if (flushRes.processed > 0) {
      showToast(`Synchronized ${flushRes.processed} offline change(s) to cloud.`);
    }
  }, [userId, isAuthorized, loadFromCloud, refreshQueueCount, showToast]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      if (userId && isAuthorized) {
        retrySync();
      } else {
        setSyncStatus('synced');
      }
    };

    const handleOffline = () => {
      setSyncStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [userId, isAuthorized, retrySync]);

  // Real-time Supabase Subscriptions (Phase 6)
  useEffect(() => {
    if (!userId || !isAuthorized || !isSupabaseConfigured) return;

    // Prevent duplicate subscriptions
    if (realtimeChannelRef.current) {
      supabase.removeChannel(realtimeChannelRef.current);
      realtimeChannelRef.current = null;
    }

    const channel = supabase
      .channel(`workpulse-realtime-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_profiles', filter: `id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const mapped = mapProfileRow(payload.new);
            setState((prev) => ({ ...prev, userSettings: mapped }));
            setLastSyncedAt(new Date().toISOString());
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                tasks: prev.tasks.filter((t) => t.id !== deletedId)
              }));
            }
          } else {
            const row = payload.new as any;
            setState((prev) => {
              const existing = prev.tasks.find((t) => t.id === row.id);
              const mapped = mapTaskRow(row, existing?.history || []);
              const exists = Boolean(existing);
              return {
                ...prev,
                tasks: exists
                  ? prev.tasks.map((t) => (t.id === mapped.id ? mapped : t))
                  : [mapped, ...prev.tasks]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_updates', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as any;
            if (oldRow?.id) {
              setState((prev) => ({
                ...prev,
                tasks: prev.tasks.map((t) =>
                  t.id === oldRow.task_id
                    ? { ...t, history: t.history.filter((h) => h.id !== oldRow.id) }
                    : t
                )
              }));
            }
          } else {
            const row = payload.new as any;
            const mappedUpdate = mapTaskUpdateRow(row);
            setState((prev) => ({
              ...prev,
              tasks: prev.tasks.map((t) => {
                if (t.id !== row.task_id) return t;
                const exists = t.history.some((h) => h.id === mappedUpdate.id);
                const nextHistory = exists
                  ? t.history.map((h) => (h.id === mappedUpdate.id ? mappedUpdate : h))
                  : [...t.history, mappedUpdate];
                nextHistory.sort((a, b) => a.date.localeCompare(b.date) || a.timestamp.localeCompare(b.timestamp));
                return { ...t, history: nextHistory };
              })
            }));
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'work_logs', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                dailyReports: prev.dailyReports.filter((r) => r.id !== deletedId)
              }));
            }
          } else {
            const mapped = mapWorkLogRow(payload.new);
            setState((prev) => {
              const exists = prev.dailyReports.some(
                (r) => r.id === mapped.id || r.date === mapped.date
              );
              return {
                ...prev,
                dailyReports: exists
                  ? prev.dailyReports.map((r) =>
                      r.id === mapped.id || r.date === mapped.date ? mapped : r
                    )
                  : [mapped, ...prev.dailyReports]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tracking_schedules', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                schedules: prev.schedules.filter((s) => s.id !== deletedId)
              }));
            }
          } else {
            const mapped = mapScheduleRow(payload.new);
            setState((prev) => {
              const exists = prev.schedules.some((s) => s.id === mapped.id);
              return {
                ...prev,
                schedules: exists
                  ? prev.schedules.map((s) => (s.id === mapped.id ? mapped : s))
                  : [...prev.schedules, mapped]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'blockers', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                blockers: prev.blockers.filter((b) => b.id !== deletedId)
              }));
            }
          } else {
            const mapped = mapBlockerRow(payload.new);
            setState((prev) => {
              const exists = prev.blockers.some((b) => b.id === mapped.id);
              return {
                ...prev,
                blockers: exists
                  ? prev.blockers.map((b) => (b.id === mapped.id ? mapped : b))
                  : [mapped, ...prev.blockers]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'doubts', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                doubts: prev.doubts.filter((d) => d.id !== deletedId)
              }));
            }
          } else {
            const mapped = mapDoubtRow(payload.new);
            setState((prev) => {
              const exists = prev.doubts.some((d) => d.id === mapped.id);
              return {
                ...prev,
                doubts: exists
                  ? prev.doubts.map((d) => (d.id === mapped.id ? mapped : d))
                  : [mapped, ...prev.doubts]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'learning_journal', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                learningEntries: prev.learningEntries.filter((l) => l.id !== deletedId)
              }));
            }
          } else {
            const mapped = mapLearningRow(payload.new);
            setState((prev) => {
              const exists = prev.learningEntries.some((l) => l.id === mapped.id);
              return {
                ...prev,
                learningEntries: exists
                  ? prev.learningEntries.map((l) => (l.id === mapped.id ? mapped : l))
                  : [mapped, ...prev.learningEntries]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setState((prev) => ({
                ...prev,
                notifications: prev.notifications.filter((n) => n.id !== deletedId)
              }));
            }
          } else {
            const mapped = mapNotificationRow(payload.new);
            setState((prev) => {
              const exists = prev.notifications.some((n) => n.id === mapped.id);
              return {
                ...prev,
                notifications: exists
                  ? prev.notifications.map((n) => (n.id === mapped.id ? mapped : n))
                  : [mapped, ...prev.notifications]
              };
            });
          }
          setLastSyncedAt(new Date().toISOString());
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.info('[Realtime] Connected to WorkPulse cloud channel.');
        } else if (status === 'CHANNEL_ERROR') {
          console.warn('[Realtime] Channel error — will recover on reconnect.');
        }
      });

    realtimeChannelRef.current = channel;

    return () => {
      supabase.removeChannel(channel);
      if (realtimeChannelRef.current === channel) {
        realtimeChannelRef.current = null;
      }
    };
  }, [userId, isAuthorized]);

  // Compute missed reporting periods
  const missedStats = useMemo(() => {
    return StorageService.calculateMissedEntries(state.schedules, state.dailyReports, CURRENT_DATE_STR);
  }, [state.schedules, state.dailyReports]);

  const todayReport = useMemo(() => {
    return state.dailyReports.find((r) => r.date === CURRENT_DATE_STR);
  }, [state.dailyReports]);

  const isTodayReportSubmitted = Boolean(todayReport);

  // Generic cloud mutation outcome handler
  const handleMutationOutcome = useCallback(
    (
      res: { conflict?: SyncConflict; offlineQueued?: boolean; error?: string },
      queueOp?: Parameters<typeof enqueueOfflineOperation>[1]
    ) => {
      if (!userId) return;

      if (res.conflict) {
        setConflicts((prev) => {
          const withoutDup = prev.filter((c) => c.entityId !== res.conflict!.entityId);
          return [...withoutDup, res.conflict!];
        });
        setSyncStatus('error');
        showToast('Sync conflict detected: newer data exists in the cloud.');
        return;
      }

      if (res.offlineQueued && queueOp) {
        const nextQ = enqueueOfflineOperation(userId, queueOp);
        setPendingSyncCount(nextQ.length);
        setSyncStatus('offline');
        showToast('Offline: saved locally and queued for cloud sync.');
        return;
      }

      if (res.error) {
        setSyncStatus('error');
        setLastSyncError(res.error);
        showToast(`Sync failed: ${res.error}`);
        return;
      }

      setSyncStatus(loadOfflineQueue(userId).length > 0 ? 'offline' : 'synced');
      setLastSyncedAt(new Date().toISOString());
      setLastSyncError(null);
    },
    [userId, showToast]
  );

  // Conflict Resolution
  const resolveConflict = useCallback(
    async (conflictId: string, strategy: 'keep_cloud' | 'overwrite_cloud') => {
      const conflict = conflicts.find((c) => c.id === conflictId);
      if (!conflict || !userId) return;

      if (strategy === 'keep_cloud') {
        setState((prev) => {
          const srv = conflict.serverPayload;
          if (conflict.entityType === 'profile') return { ...prev, userSettings: srv };
          if (conflict.entityType === 'task') {
            return { ...prev, tasks: prev.tasks.map((t) => (t.id === srv.id ? srv : t)) };
          }
          if (conflict.entityType === 'work_log') {
            return {
              ...prev,
              dailyReports: prev.dailyReports.map((r) => (r.id === srv.id ? srv : r))
            };
          }
          if (conflict.entityType === 'blocker') {
            return { ...prev, blockers: prev.blockers.map((b) => (b.id === srv.id ? srv : b)) };
          }
          if (conflict.entityType === 'doubt') {
            return { ...prev, doubts: prev.doubts.map((d) => (d.id === srv.id ? srv : d)) };
          }
          if (conflict.entityType === 'learning_entry') {
            return {
              ...prev,
              learningEntries: prev.learningEntries.map((l) => (l.id === srv.id ? srv : l))
            };
          }
          if (conflict.entityType === 'schedule') {
            return {
              ...prev,
              schedules: prev.schedules.map((s) => (s.id === srv.id ? srv : s))
            };
          }
          return prev;
        });
        setConflicts((prev) => prev.filter((c) => c.id !== conflictId));
        setSyncStatus('synced');
        showToast('Cloud version restored.');
        return;
      }

      // Force overwrite cloud with local edits
      setSyncStatus('syncing');
      let res: any = {};
      if (conflict.entityType === 'profile') {
        res = await CloudSyncService.saveUserProfile(userId, conflict.localPayload, true);
        if (res.data) setState((prev) => ({ ...prev, userSettings: res.data }));
      } else if (conflict.entityType === 'task') {
        res = await CloudSyncService.upsertTask(conflict.localPayload, undefined, true);
        if (res.data) {
          setState((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === res.data.id ? res.data : t))
          }));
        }
      } else if (conflict.entityType === 'work_log') {
        const affected = stateRef.current.tasks.filter((t) =>
          (conflict.localPayload as DailyReport).taskEntries.some((e) => e.taskId === t.id)
        );
        res = await CloudSyncService.saveWorkLog(conflict.localPayload, affected, undefined, true);
        if (res.data) {
          setState((prev) => ({
            ...prev,
            dailyReports: prev.dailyReports.map((r) => (r.id === res.data.id ? res.data : r))
          }));
        }
      } else if (conflict.entityType === 'blocker') {
        res = await CloudSyncService.upsertBlocker(conflict.localPayload, undefined, true);
        if (res.data) {
          setState((prev) => ({
            ...prev,
            blockers: prev.blockers.map((b) => (b.id === res.data.id ? res.data : b))
          }));
        }
      } else if (conflict.entityType === 'doubt') {
        res = await CloudSyncService.upsertDoubt(conflict.localPayload, undefined, true);
        if (res.data) {
          setState((prev) => ({
            ...prev,
            doubts: prev.doubts.map((d) => (d.id === res.data.id ? res.data : d))
          }));
        }
      } else if (conflict.entityType === 'learning_entry') {
        res = await CloudSyncService.upsertLearningEntry(conflict.localPayload, undefined, true);
        if (res.data) {
          setState((prev) => ({
            ...prev,
            learningEntries: prev.learningEntries.map((l) => (l.id === res.data.id ? res.data : l))
          }));
        }
      } else if (conflict.entityType === 'schedule') {
        res = await CloudSyncService.upsertSchedule(conflict.localPayload, undefined, true);
        if (res.data) {
          setState((prev) => ({
            ...prev,
            schedules: prev.schedules.map((s) => (s.id === res.data.id ? res.data : s))
          }));
        }
      }

      if (res.error) {
        showToast(`Failed to overwrite: ${res.error}`);
        setSyncStatus('error');
        return;
      }

      setConflicts((prev) => prev.filter((c) => c.id !== conflictId));
      setSyncStatus('synced');
      setLastSyncedAt(new Date().toISOString());
      showToast('Cloud record updated with your version.');
    },
    [conflicts, userId, showToast]
  );

  // ==========================================================================
  // Cloud-Backed CRUD Operations
  // ==========================================================================

  const saveDailyReport = useCallback(
    (report: DailyReport) => {
      const current = stateRef.current;
      const existingReport = current.dailyReports.find((r) => r.date === report.date);
      const expectedUpdatedAt = existingReport?.updatedAt;

      // Normalize IDs to valid UUIDs
      const normalizedReportId = existingReport?.id
        ? existingReport.id
        : isValidUuid(report.id)
          ? report.id
          : generateUuid();

      const taskIdNormalization = new Map<string, string>();
      const normalizedEntries = report.taskEntries.map((entry) => {
        const mappedId = isValidUuid(entry.taskId) ? entry.taskId : generateUuid();
        taskIdNormalization.set(entry.taskId, mappedId);
        return { ...entry, taskId: mappedId };
      });

      const normalizedReport: DailyReport = {
        ...report,
        id: normalizedReportId,
        taskEntries: normalizedEntries,
        createdAt: existingReport?.createdAt || report.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      // Compute updated tasks & history preservation
      const affectedTasks: Task[] = [];
      const updatedTasks = current.tasks.map((task) => {
        const matchingEntry = normalizedEntries.find((e) => e.taskId === task.id);
        if (!matchingEntry) return task;

        const existingHistIdx = task.history.findIndex((h) => h.date === normalizedReport.date);
        const newHistory = [...task.history];
        const historyId =
          existingHistIdx >= 0 && isValidUuid(newHistory[existingHistIdx].id)
            ? newHistory[existingHistIdx].id
            : generateUuid();

        const historyUpdate = {
          id: historyId,
          date: normalizedReport.date,
          status: matchingEntry.status,
          timeSpentHours: matchingEntry.actualHours,
          notes: matchingEntry.progressNotes,
          timestamp: new Date().toISOString()
        };

        if (existingHistIdx >= 0) {
          newHistory[existingHistIdx] = historyUpdate;
        } else {
          newHistory.push(historyUpdate);
        }

        const totalActual = newHistory.reduce((acc, h) => acc + (h.timeSpentHours || 0), 0);
        const updatedTask: Task = {
          ...task,
          status: matchingEntry.status,
          actualHours: totalActual > 0 ? totalActual : task.actualHours,
          latestNotes: matchingEntry.progressNotes || task.latestNotes,
          completedAt:
            matchingEntry.status === 'Completed' || matchingEntry.status === 'Done'
              ? task.completedAt || normalizedReport.date
              : task.completedAt,
          history: newHistory
        };

        affectedTasks.push(updatedTask);
        return updatedTask;
      });

      // Auto-create tasks for new entries in daily report
      normalizedEntries.forEach((entry) => {
        const exists = updatedTasks.some((t) => t.id === entry.taskId);
        if (!exists && entry.taskName.trim()) {
          const newTask: Task = {
            id: entry.taskId,
            name: entry.taskName,
            assignedBy: entry.assignedBy || 'Self-Directed',
            project: entry.project || 'General',
            trackingFrequency: entry.trackingFrequency || 'Daily',
            status: entry.status,
            priority: 'Medium',
            estimatedHours: entry.estimatedHours || 4,
            actualHours: entry.actualHours || 0,
            createdAt: normalizedReport.date,
            archived: false,
            latestNotes: entry.progressNotes,
            completedAt:
              entry.status === 'Completed' || entry.status === 'Done'
                ? normalizedReport.date
                : undefined,
            history: [
              {
                id: generateUuid(),
                date: normalizedReport.date,
                status: entry.status,
                timeSpentHours: entry.actualHours,
                notes: entry.progressNotes,
                timestamp: new Date().toISOString()
              }
            ]
          };
          updatedTasks.push(newTask);
          affectedTasks.push(newTask);
        }
      });

      // Optimistic state update
      setState((prev) => {
        const existingIdx = prev.dailyReports.findIndex((r) => r.date === normalizedReport.date);
        const nextReports = [...prev.dailyReports];
        if (existingIdx >= 0) {
          nextReports[existingIdx] = normalizedReport;
        } else {
          nextReports.unshift(normalizedReport);
        }
        return {
          ...prev,
          dailyReports: nextReports,
          tasks: updatedTasks
        };
      });

      showToast(`Daily Report for ${normalizedReport.date} saved.`);

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.saveWorkLog(
          normalizedReport,
          affectedTasks,
          expectedUpdatedAt
        ).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              dailyReports: prev.dailyReports.map((r) =>
                r.date === res.data!.date ? res.data! : r
              )
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'work_log',
            action: 'upsert',
            entityId: normalizedReport.id,
            payload: { report: normalizedReport, affectedTasks },
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const deleteDailyReport = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        dailyReports: prev.dailyReports.filter((r) => r.id !== id)
      }));
      showToast('Daily Report removed.');

      if (userId && isAuthorized && isValidUuid(id)) {
        setSyncStatus('syncing');
        CloudSyncService.deleteWorkLog(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'work_log',
            action: 'delete',
            entityId: id,
            payload: null
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const createTask = useCallback(
    (taskData: Omit<Task, 'id' | 'createdAt' | 'history'>): Task => {
      const newTask: Task = {
        ...taskData,
        id: generateUuid(),
        createdAt: CURRENT_DATE_STR,
        history: [
          {
            id: generateUuid(),
            date: CURRENT_DATE_STR,
            status: taskData.status,
            timeSpentHours: taskData.actualHours || 0,
            notes: taskData.latestNotes || 'Task initiated.',
            timestamp: new Date().toISOString()
          }
        ]
      };

      setState((prev) => ({
        ...prev,
        tasks: [newTask, ...prev.tasks]
      }));
      showToast(`Task "${newTask.name}" created.`);

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.upsertTask(newTask).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              tasks: prev.tasks.map((t) => (t.id === res.data!.id ? res.data! : t))
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'task',
            action: 'upsert',
            entityId: newTask.id,
            payload: newTask
          });
        });
      }

      return newTask;
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const updateTask = useCallback(
    (updatedTask: Task) => {
      const existing = stateRef.current.tasks.find((t) => t.id === updatedTask.id);
      const expectedUpdatedAt = existing?.updatedAt;

      const normalizedTask: Task = {
        ...updatedTask,
        id: isValidUuid(updatedTask.id) ? updatedTask.id : generateUuid(),
        history: (updatedTask.history || []).map((h) => ({
          ...h,
          id: isValidUuid(h.id) ? h.id : generateUuid()
        }))
      };

      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === normalizedTask.id ? normalizedTask : t))
      }));
      showToast(`Task "${normalizedTask.name}" updated.`);

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.upsertTask(normalizedTask, expectedUpdatedAt).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              tasks: prev.tasks.map((t) => (t.id === res.data!.id ? res.data! : t))
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'task',
            action: 'upsert',
            entityId: normalizedTask.id,
            payload: normalizedTask,
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const archiveTask = useCallback(
    (id: string) => {
      const existing = stateRef.current.tasks.find((t) => t.id === id);
      if (!existing) return;
      const toggled: Task = { ...existing, archived: !existing.archived };
      updateTask(toggled);
    },
    [updateTask]
  );

  const deleteTask = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== id)
      }));
      showToast('Task deleted.');

      if (userId && isAuthorized && isValidUuid(id)) {
        setSyncStatus('syncing');
        CloudSyncService.deleteTask(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'task',
            action: 'delete',
            entityId: id,
            payload: null
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const saveBlocker = useCallback(
    (blocker: Blocker) => {
      const normalizedId = isValidUuid(blocker.id) ? blocker.id : generateUuid();
      const existing = stateRef.current.blockers.find((b) => b.id === normalizedId);
      const expectedUpdatedAt = existing?.updatedAt;
      const normalized: Blocker = { ...blocker, id: normalizedId };

      setState((prev) => {
        const idx = prev.blockers.findIndex((b) => b.id === normalizedId);
        if (idx >= 0) {
          const updated = [...prev.blockers];
          updated[idx] = normalized;
          return { ...prev, blockers: updated };
        }
        return { ...prev, blockers: [normalized, ...prev.blockers] };
      });
      showToast(`Blocker "${normalized.title}" saved.`);

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.upsertBlocker(normalized, expectedUpdatedAt).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              blockers: prev.blockers.map((b) => (b.id === res.data!.id ? res.data! : b))
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'blocker',
            action: 'upsert',
            entityId: normalized.id,
            payload: normalized,
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const deleteBlocker = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        blockers: prev.blockers.filter((b) => b.id !== id)
      }));
      showToast('Blocker removed.');

      if (userId && isAuthorized && isValidUuid(id)) {
        setSyncStatus('syncing');
        CloudSyncService.deleteBlocker(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'blocker',
            action: 'delete',
            entityId: id,
            payload: null
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const saveDoubt = useCallback(
    (doubt: Doubt) => {
      const normalizedId = isValidUuid(doubt.id) ? doubt.id : generateUuid();
      const existing = stateRef.current.doubts.find((d) => d.id === normalizedId);
      const expectedUpdatedAt = existing?.updatedAt;
      const normalized: Doubt = { ...doubt, id: normalizedId };

      setState((prev) => {
        const idx = prev.doubts.findIndex((d) => d.id === normalizedId);
        if (idx >= 0) {
          const updated = [...prev.doubts];
          updated[idx] = normalized;
          return { ...prev, doubts: updated };
        }
        return { ...prev, doubts: [normalized, ...prev.doubts] };
      });
      showToast('Question saved.');

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.upsertDoubt(normalized, expectedUpdatedAt).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              doubts: prev.doubts.map((d) => (d.id === res.data!.id ? res.data! : d))
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'doubt',
            action: 'upsert',
            entityId: normalized.id,
            payload: normalized,
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const deleteDoubt = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        doubts: prev.doubts.filter((d) => d.id !== id)
      }));
      showToast('Question removed.');

      if (userId && isAuthorized && isValidUuid(id)) {
        setSyncStatus('syncing');
        CloudSyncService.deleteDoubt(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'doubt',
            action: 'delete',
            entityId: id,
            payload: null
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const saveLearningEntry = useCallback(
    (entry: LearningEntry) => {
      const normalizedId = isValidUuid(entry.id) ? entry.id : generateUuid();
      const existing = stateRef.current.learningEntries.find((l) => l.id === normalizedId);
      const expectedUpdatedAt = existing?.updatedAt;
      const normalized: LearningEntry = { ...entry, id: normalizedId };

      setState((prev) => {
        const idx = prev.learningEntries.findIndex((e) => e.id === normalizedId);
        if (idx >= 0) {
          const updated = [...prev.learningEntries];
          updated[idx] = normalized;
          return { ...prev, learningEntries: updated };
        }
        return { ...prev, learningEntries: [normalized, ...prev.learningEntries] };
      });
      showToast(`Learning entry "${normalized.topic}" saved.`);

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.upsertLearningEntry(normalized, expectedUpdatedAt).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              learningEntries: prev.learningEntries.map((l) =>
                l.id === res.data!.id ? res.data! : l
              )
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'learning_entry',
            action: 'upsert',
            entityId: normalized.id,
            payload: normalized,
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const deleteLearningEntry = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        learningEntries: prev.learningEntries.filter((e) => e.id !== id)
      }));
      showToast('Learning entry removed.');

      if (userId && isAuthorized && isValidUuid(id)) {
        setSyncStatus('syncing');
        CloudSyncService.deleteLearningEntry(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'learning_entry',
            action: 'delete',
            entityId: id,
            payload: null
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const saveSchedule = useCallback(
    (sched: TrackingSchedule) => {
      const normalizedId = isValidUuid(sched.id) ? sched.id : generateUuid();
      const existing = stateRef.current.schedules.find((s) => s.id === normalizedId);
      const expectedUpdatedAt = existing?.updatedAt;
      const normalized: TrackingSchedule = { ...sched, id: normalizedId };

      setState((prev) => {
        const idx = prev.schedules.findIndex((s) => s.id === normalizedId);
        if (idx >= 0) {
          const updated = [...prev.schedules];
          updated[idx] = normalized;
          return { ...prev, schedules: updated };
        }
        return { ...prev, schedules: [...prev.schedules, normalized] };
      });
      showToast(`Schedule "${normalized.name}" updated.`);

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.upsertSchedule(normalized, expectedUpdatedAt).then((res) => {
          if (res.data) {
            setState((prev) => ({
              ...prev,
              schedules: prev.schedules.map((s) => (s.id === res.data!.id ? res.data! : s))
            }));
          }
          handleMutationOutcome(res, {
            entityType: 'schedule',
            action: 'upsert',
            entityId: normalized.id,
            payload: normalized,
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const deleteSchedule = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        schedules: prev.schedules.filter((s) => s.id !== id)
      }));
      showToast('Schedule removed.');

      if (userId && isAuthorized && isValidUuid(id)) {
        setSyncStatus('syncing');
        CloudSyncService.deleteSchedule(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'schedule',
            action: 'delete',
            entityId: id,
            payload: null
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const updateUserSettings = useCallback(
    (settings: UserSettings) => {
      const expectedUpdatedAt = stateRef.current.userSettings.updatedAt;
      setState((prev) => ({
        ...prev,
        userSettings: settings
      }));
      showToast('User preferences updated.');

      if (userId && isAuthorized) {
        setSyncStatus('syncing');
        CloudSyncService.saveUserProfile(userId, settings).then((res) => {
          if (res.data) {
            setState((prev) => ({ ...prev, userSettings: res.data! }));
          }
          handleMutationOutcome(res, {
            entityType: 'profile',
            action: 'upsert',
            entityId: userId,
            payload: settings,
            expectedUpdatedAt
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome, showToast]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n))
      }));

      if (userId && isAuthorized && isValidUuid(id)) {
        CloudSyncService.markNotificationRead(id).then((res) => {
          handleMutationOutcome(res, {
            entityType: 'notification',
            action: 'upsert',
            entityId: id,
            payload: { id, readOnlyUpdate: true }
          });
        });
      }
    },
    [userId, isAuthorized, handleMutationOutcome]
  );

  const markAllNotificationsRead = useCallback(() => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true }))
    }));
    showToast('All notifications marked as read.');

    if (userId && isAuthorized) {
      CloudSyncService.markAllNotificationsRead(userId).then((res) => {
        handleMutationOutcome(res, {
          entityType: 'notifications_read_all',
          action: 'mark_all_read',
          entityId: userId,
          payload: null
        });
      });
    }
  }, [userId, isAuthorized, handleMutationOutcome, showToast]);

  const [pwaState, setPwaState] = useState<PWAInstallState>(() => pwaService.getState());

  useEffect(() => {
    return pwaService.subscribe((newState) => {
      setPwaState(newState);
    });
  }, []);

  // Listen to scheduled 10:00 PM weekday reminder triggers
  useEffect(() => {
    const unsubscribe = notificationService.onReminderTrigger((date) => {
      const newNotif: InAppNotification = {
        id: generateUuid(),
        type: 'reminder',
        title: '10:00 PM Daily Log Reminder',
        message:
          "It's 10:00 PM! Don't forget to submit your daily work log, record blockers, and prepare tomorrow's plan.",
        date: date.toISOString(),
        read: false,
        linkSection: 'daily-logs'
      };
      setState((prev) => ({
        ...prev,
        notifications: [newNotif, ...prev.notifications]
      }));
      if (userId && isAuthorized) {
        CloudSyncService.upsertNotification(newNotif);
      }
      showToast("10:00 PM Reminder: Time to log today's work.");
    });
    return unsubscribe;
  }, [userId, isAuthorized, showToast]);

  const sendTestNotification = useCallback(async (): Promise<boolean> => {
    const success = await notificationService.sendTestNotification();
    if (success) {
      showToast('Test notification sent! Check your device notifications.');
    } else {
      showToast('Notification permission is required to receive reminders.');
    }
    return success;
  }, [showToast]);

  const requestNotificationPermission = useCallback(async (): Promise<string> => {
    const result = await notificationService.requestPermission();
    if (result === 'granted') {
      showToast('Notifications enabled! Daily 10:00 PM reminders are active.');
    } else if (result === 'denied') {
      showToast('Notifications blocked in browser settings. Please enable them to get reminders.');
    }
    return result;
  }, [showToast]);

  const installApp = useCallback(async () => {
    const outcome = await pwaService.promptInstall();
    if (outcome === 'accepted') {
      showToast('WorkPulse installed successfully!');
    }
    return outcome;
  }, [showToast]);

  // Cloud-safe workspace reset / clear / JSON restore
  const resetToSampleData = useCallback(async () => {
    if (!userId || !isAuthorized) return;
    setSyncStatus('syncing');
    const res = await CloudSyncService.clearAllUserRecords(userId);
    if (res.error) {
      setSyncStatus('error');
      showToast(`Reset failed: ${res.error}`);
      return;
    }
    await loadFromCloud(userId, false);
    showToast('Cloud workspace reset to a clean slate.');
  }, [userId, isAuthorized, loadFromCloud, showToast]);

  const clearAllData = useCallback(async () => {
    if (!userId || !isAuthorized) return;
    setSyncStatus('syncing');
    const res = await CloudSyncService.clearAllUserRecords(userId);
    if (res.error) {
      setSyncStatus('error');
      showToast(`Clear failed: ${res.error}`);
      return;
    }
    await loadFromCloud(userId, false);
    showToast('All cloud journal records cleared.');
  }, [userId, isAuthorized, loadFromCloud, showToast]);

  const restoreFromJSON = useCallback(
    async (newState: WorkPulseState) => {
      if (!userId || !isAuthorized) return;
      setSyncStatus('syncing');
      const res = await MigrationService.migrateLocalToCloud(userId, newState);
      if (!res.success) {
        setSyncStatus('error');
        showToast(res.error || 'Backup restore failed.');
        return;
      }
      await loadFromCloud(userId, false);
      showToast('Backup restored and synchronized to cloud!');
    },
    [userId, isAuthorized, loadFromCloud, showToast]
  );

  return (
    <WorkPulseContext.Provider
      value={{
        state,
        activeSection,
        setActiveSection,
        selectedReportDate,
        setSelectedReportDate,
        missedStats,
        workspaceLoading,
        workspaceError,
        syncStatus,
        lastSyncedAt,
        pendingSyncCount,
        lastSyncError,
        conflicts,
        retrySync,
        resolveConflict,
        todayReport,
        isTodayReportSubmitted,
        saveDailyReport,
        deleteDailyReport,
        createTask,
        updateTask,
        archiveTask,
        deleteTask,
        saveBlocker,
        deleteBlocker,
        saveDoubt,
        deleteDoubt,
        saveLearningEntry,
        deleteLearningEntry,
        saveSchedule,
        deleteSchedule,
        updateUserSettings,
        markNotificationRead,
        markAllNotificationsRead,
        sendTestNotification,
        requestNotificationPermission,
        pwaState,
        installApp,
        resetToSampleData,
        clearAllData,
        restoreFromJSON,
        toastMessage,
        showToast
      }}
    >
      {children}
    </WorkPulseContext.Provider>
  );
};

export const useWorkPulse = () => {
  const context = useContext(WorkPulseContext);
  if (!context) {
    throw new Error('useWorkPulse must be used within a WorkPulseProvider');
  }
  return context;
};
