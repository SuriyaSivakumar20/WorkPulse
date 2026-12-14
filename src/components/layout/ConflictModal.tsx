import React, { useState } from 'react';
import { AlertTriangle, Cloud, Smartphone, CheckCircle2, Loader2 } from 'lucide-react';
import { useWorkPulse } from '../../context/WorkPulseContext';

export const ConflictModal: React.FC = () => {
  const { conflicts, resolveConflict } = useWorkPulse();
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  if (conflicts.length === 0) return null;

  const activeConflict = conflicts[0];

  const handleResolve = async (strategy: 'keep_cloud' | 'overwrite_cloud') => {
    setResolvingId(activeConflict.id);
    await resolveConflict(activeConflict.id, strategy);
    setResolvingId(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy-950/85 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-navy-800 border-2 border-red-500 p-6 space-y-5 shadow-2xl chamfer-tr">
        <div className="flex items-start gap-3 pb-3 border-b border-navy-500">
          <div className="p-2 bg-red-950 border border-red-500 text-red-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-xl tracking-wider text-cream-200">
              SYNC CONFLICT DETECTED
            </h3>
            <p className="text-xs text-slate-350 mt-0.5">
              <strong className="text-gold-400">{activeConflict.entityLabel}</strong> was updated on another device while you were editing it.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
          <div className="p-3 bg-navy-900 border border-gold-500/40 space-y-1.5">
            <div className="flex items-center gap-1.5 text-gold-400 font-bold">
              <Cloud className="w-3.5 h-3.5" />
              <span>NEWER CLOUD VERSION</span>
            </div>
            <div className="text-[10px] text-slate-450">
              Updated: {new Date(activeConflict.serverUpdatedAt).toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-350 font-body">
              Preserves the latest edit saved from your other device.
            </p>
          </div>

          <div className="p-3 bg-navy-900 border border-navy-500 space-y-1.5">
            <div className="flex items-center gap-1.5 text-cream-200 font-bold">
              <Smartphone className="w-3.5 h-3.5 text-red-400" />
              <span>YOUR LOCAL EDIT</span>
            </div>
            <div className="text-[10px] text-slate-450">
              Detected: {new Date(activeConflict.detectedAt).toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-350 font-body">
              Replaces the cloud record with the edit made on this device.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-2 border-t border-navy-600">
          <button
            type="button"
            disabled={resolvingId === activeConflict.id}
            onClick={() => handleResolve('keep_cloud')}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gold-500 hover:bg-gold-400 text-navy-950 font-black text-xs font-mono tracking-wider shadow-geometric-gold disabled:opacity-50"
          >
            {resolvingId === activeConflict.id ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>KEEP CLOUD VERSION</span>
          </button>

          <button
            type="button"
            disabled={resolvingId === activeConflict.id}
            onClick={() => handleResolve('overwrite_cloud')}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-500 font-mono text-xs font-bold disabled:opacity-50"
          >
            <span>OVERWRITE WITH MY EDIT</span>
          </button>
        </div>
      </div>
    </div>
  );
};
