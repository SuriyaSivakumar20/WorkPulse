import React from 'react';
import { Cloud, CloudOff, RefreshCw, AlertTriangle, Check } from 'lucide-react';
import { useWorkPulse } from '../../context/WorkPulseContext';

export const SyncStatusBadge: React.FC = () => {
  const { syncStatus, pendingSyncCount, lastSyncedAt, lastSyncError, retrySync } = useWorkPulse();

  const formattedTime = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  if (syncStatus === 'syncing') {
    return (
      <div
        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-navy-800 border border-gold-500/50 text-gold-400 text-[11px] font-mono"
        title="Synchronizing changes with cloud..."
      >
        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        <span className="hidden sm:inline font-bold">Syncing...</span>
      </div>
    );
  }

  if (syncStatus === 'offline') {
    return (
      <button
        type="button"
        onClick={retrySync}
        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-navy-800 border border-gold-500 text-gold-400 text-[11px] font-mono hover:bg-navy-750 transition-colors"
        title="Device is offline. Click to retry sync."
      >
        <CloudOff className="w-3.5 h-3.5 text-gold-500" />
        <span className="font-bold">
          Offline{pendingSyncCount > 0 ? ` (${pendingSyncCount})` : ''}
        </span>
      </button>
    );
  }

  if (syncStatus === 'error') {
    return (
      <button
        type="button"
        onClick={retrySync}
        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-red-950/70 border border-red-500 text-red-300 text-[11px] font-mono hover:bg-red-900/70 transition-colors"
        title={lastSyncError || 'Sync failed. Click to retry.'}
      >
        <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
        <span className="font-bold">Sync failed</span>
      </button>
    );
  }

  return (
    <div
      className="flex items-center gap-1.5 px-2.5 py-1.5 bg-navy-800 border border-navy-500 text-emerald-400 text-[11px] font-mono"
      title={formattedTime ? `Cloud synced at ${formattedTime}` : 'All changes synced to cloud'}
    >
      <Cloud className="w-3.5 h-3.5" />
      <span className="hidden sm:inline font-bold">Synced</span>
      <Check className="w-3 h-3 hidden md:inline" />
    </div>
  );
};
