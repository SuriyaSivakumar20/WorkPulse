import React, { useState } from 'react';
import {
  CloudUpload,
  CheckCircle2,
  AlertTriangle,
  Database,
  Loader2,
  ArrowRight,
  ShieldCheck
} from 'lucide-react';
import {
  LocalDataSummary,
  MigrationProgress,
  MigrationService,
  MigrationVerificationResult
} from '../../services/migrationService';

interface MigrationScreenProps {
  userId: string;
  summary: LocalDataSummary;
  onComplete: () => void;
  onSkip: () => void;
}

export const MigrationScreen: React.FC<MigrationScreenProps> = ({
  userId,
  summary,
  onComplete,
  onSkip
}) => {
  const [migrating, setMigrating] = useState(false);
  const [progress, setProgress] = useState<MigrationProgress | null>(null);
  const [result, setResult] = useState<MigrationVerificationResult | null>(null);

  const handleStartMigration = async () => {
    if (!summary.rawState) return;
    setMigrating(true);
    setResult(null);

    const res = await MigrationService.migrateLocalToCloud(userId, summary.rawState, setProgress);
    setResult(res);
    setMigrating(false);
  };

  const handleSkip = () => {
    MigrationService.markMigrationCompleted(userId);
    onSkip();
  };

  return (
    <div className="min-h-screen bg-[#0F1432] text-[#F4F2EA] flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 opacity-10 pointer-events-none editorial-stripe" />

      <div className="w-full max-w-xl bg-navy-800 border-2 border-gold-500 p-6 sm:p-8 chamfer-tr shadow-2xl relative z-10 space-y-6">
        {/* Header */}
        <div className="flex items-start gap-4 pb-4 border-b border-navy-500">
          <div className="p-3 bg-navy-900 border border-gold-500 text-gold-500 shrink-0 chamfer-tr">
            <CloudUpload className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 bg-red-500" />
              <h1 className="font-display text-2xl sm:text-3xl tracking-wider text-cream-200">
                LOCAL DATA MIGRATION DETECTED
              </h1>
            </div>
            <p className="text-xs text-slate-350 mt-1">
              Existing WorkPulse records were found on this browser. Migrate them once into your encrypted cloud workspace so every device stays in sync.
            </p>
          </div>
        </div>

        {/* Summary Counts */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
          <div className="p-3 bg-navy-900 border border-navy-600">
            <div className="text-[10px] text-slate-450">TASKS</div>
            <div className="font-display text-2xl text-gold-500">{summary.counts.tasks}</div>
            <div className="text-[10px] text-slate-450">{summary.counts.taskUpdates} updates</div>
          </div>
          <div className="p-3 bg-navy-900 border border-navy-600">
            <div className="text-[10px] text-slate-450">WORK LOGS</div>
            <div className="font-display text-2xl text-gold-500">{summary.counts.dailyReports}</div>
            <div className="text-[10px] text-slate-450">daily reports</div>
          </div>
          <div className="p-3 bg-navy-900 border border-navy-600">
            <div className="text-[10px] text-slate-450">BLOCKERS / DOUBTS</div>
            <div className="font-display text-2xl text-cream-200">
              {summary.counts.blockers + summary.counts.doubts}
            </div>
            <div className="text-[10px] text-slate-450">tracked items</div>
          </div>
          <div className="p-3 bg-navy-900 border border-navy-600">
            <div className="text-[10px] text-slate-450">LEARNING</div>
            <div className="font-display text-2xl text-cream-200">
              {summary.counts.learningEntries}
            </div>
            <div className="text-[10px] text-slate-450">journal entries</div>
          </div>
        </div>

        {/* Progress Bar */}
        {progress && (
          <div className="p-4 bg-navy-900 border border-navy-500 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-cream-200 flex items-center gap-2">
                {migrating && <Loader2 className="w-3.5 h-3.5 text-gold-500 animate-spin" />}
                {progress.step}
              </span>
              <span className="text-gold-400 font-bold">{progress.percent}%</span>
            </div>
            <div className="w-full h-2 bg-navy-950 overflow-hidden">
              <div
                className="h-full bg-gold-500 transition-all duration-300"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Result Status */}
        {result && !result.success && (
          <div className="p-4 bg-red-950/70 border border-red-500 text-xs text-red-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold font-mono text-red-300">MIGRATION PAUSED — LOCAL DATA SAFE</div>
              <p className="mt-1">{result.error}</p>
            </div>
          </div>
        )}

        {result && result.success && (
          <div className="p-4 bg-emerald-950/70 border border-emerald-500/60 text-xs text-emerald-200 space-y-2">
            <div className="flex items-center gap-2 font-mono font-bold text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              <span>CLOUD MIGRATION VERIFIED & COMPLETE</span>
            </div>
            <p className="text-slate-350">
              Verified {result.verifiedCounts?.tasks ?? 0} tasks, {result.verifiedCounts?.workLogs ?? 0} daily reports, and all relationships in Supabase PostgreSQL. Legacy browser storage has been safely retired.
            </p>
          </div>
        )}

        {/* Security Guarantee */}
        <div className="flex items-center gap-2.5 text-[11px] font-mono text-slate-450 bg-navy-900/70 p-3 border border-navy-600">
          <ShieldCheck className="w-4 h-4 text-gold-500 shrink-0" />
          <span>
            Local records are never deleted until cloud migration and record verification succeed. Duplicate imports are prevented automatically.
          </span>
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2 border-t border-navy-500">
          {!result?.success ? (
            <>
              <button
                type="button"
                disabled={migrating}
                onClick={handleSkip}
                className="w-full sm:w-auto px-4 py-2.5 bg-navy-900 hover:bg-navy-750 border border-navy-500 text-slate-350 text-xs font-mono disabled:opacity-50"
              >
                SKIP & USE CLOUD DATA
              </button>
              <button
                type="button"
                disabled={migrating}
                onClick={handleStartMigration}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 bg-gold-500 hover:bg-gold-400 text-navy-950 font-black text-xs tracking-wider shadow-geometric-gold disabled:opacity-50"
              >
                {migrating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>MIGRATING TO CLOUD...</span>
                  </>
                ) : (
                  <>
                    <Database className="w-4 h-4" />
                    <span>MIGRATE TO CLOUD NOW</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onComplete}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 bg-gold-500 hover:bg-gold-400 text-navy-950 font-black text-xs tracking-wider shadow-geometric-gold"
            >
              <span>OPEN CLOUD WORKSPACE</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
