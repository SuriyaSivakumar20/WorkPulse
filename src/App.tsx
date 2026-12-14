import React, { useState, useEffect } from 'react';
import { Loader2, RefreshCw, AlertTriangle } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { WorkPulseProvider, useWorkPulse } from './context/WorkPulseContext';
import { AuthPage } from './components/auth/AuthPage';
import { MigrationScreen } from './components/auth/MigrationScreen';
import { MigrationService, LocalDataSummary } from './services/migrationService';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { MobileNav } from './components/layout/MobileNav';
import { InstallPromptBanner } from './components/layout/InstallPromptBanner';
import { ConflictModal } from './components/layout/ConflictModal';

// Views
import { DashboardView } from './components/dashboard/DashboardView';
import { DailyLogsView } from './components/daily-log/DailyLogsView';
import { TaskManagerView } from './components/tasks/TaskManagerView';
import { CalendarView } from './components/calendar/CalendarView';
import { AnalyticsView } from './components/analytics/AnalyticsView';
import { BlockersView } from './components/blockers/BlockersView';
import { LearningJournalView } from './components/learning/LearningJournalView';
import { ReportsView } from './components/reports/ReportsView';
import { SettingsView } from './components/settings/SettingsView';

const AppContent: React.FC = () => {
  const { activeSection, toastMessage, workspaceLoading, workspaceError, retrySync } = useWorkPulse();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  if (workspaceLoading) {
    return (
      <div className="min-h-screen w-full bg-[#0F1432] text-cream-200 flex flex-col items-center justify-center p-6 relative overflow-hidden">
        <div className="absolute inset-0 opacity-10 pointer-events-none editorial-stripe" />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <div className="w-12 h-12 bg-navy-800 border-2 border-gold-500 flex items-center justify-center chamfer-tr shadow-geometric-gold">
            <Loader2 className="w-6 h-6 text-gold-500 animate-spin" />
          </div>
          <div className="text-center">
            <h2 className="font-display text-2xl tracking-wider text-cream-200">
              SYNCHRONIZING WORKPULSE
            </h2>
            <p className="text-xs font-mono text-slate-350 mt-1">
              Loading encrypted cloud records and establishing realtime channel...
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (workspaceError) {
    return (
      <div className="min-h-screen w-full bg-[#0F1432] text-cream-200 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-navy-800 border-2 border-red-500 p-6 chamfer-tr space-y-4">
          <div className="flex items-center gap-2 text-red-400 font-display text-xl tracking-wider">
            <AlertTriangle className="w-5 h-5" />
            <span>CLOUD SYNC UNAVAILABLE</span>
          </div>
          <p className="text-xs text-slate-350 leading-relaxed">{workspaceError}</p>
          <button
            onClick={retrySync}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-gold-500 hover:bg-gold-400 text-navy-950 font-black text-xs font-mono tracking-wider shadow-geometric-gold"
          >
            <RefreshCw className="w-4 h-4" />
            <span>RETRY CLOUD CONNECTION</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full bg-navy-950 text-cream-200 overflow-hidden font-body selection:bg-gold-500 selection:text-navy-950">
      {/* Desktop Sidebar Rail */}
      <div className="hidden md:flex shrink-0">
        <Sidebar />
      </div>

      {/* Mobile Navigation Drawer */}
      <MobileNav
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
      />

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Global Header */}
        <Header
          isMobileMenuOpen={isMobileMenuOpen}
          onToggleMobileMenu={() => setIsMobileMenuOpen(prev => !prev)}
        />

        {/* PWA Mobile Installation & Notification Banner */}
        <InstallPromptBanner />

        {/* Scrollable Viewport */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 bg-navy-900/90 relative">
          {/* Subtle background sports editorial stripes */}
          <div className="absolute top-0 right-0 w-96 h-96 opacity-5 pointer-events-none editorial-stripe" />

          <div className="max-w-7xl mx-auto">
            {activeSection === 'dashboard' && <DashboardView />}
            {activeSection === 'daily-logs' && <DailyLogsView />}
            {activeSection === 'tasks' && <TaskManagerView />}
            {activeSection === 'calendar' && <CalendarView />}
            {activeSection === 'analytics' && <AnalyticsView />}
            {activeSection === 'blockers' && <BlockersView />}
            {activeSection === 'learning' && <LearningJournalView />}
            {activeSection === 'reports' && <ReportsView />}
            {activeSection === 'settings' && <SettingsView />}
          </div>
        </main>
      </div>

      {/* Sync Conflict Resolution Modal */}
      <ConflictModal />

      {/* Global Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="bg-navy-900 border-2 border-gold-500 text-cream-200 px-4 py-3 shadow-2xl font-mono text-xs flex items-center gap-3 chamfer-tr">
            <span className="w-2 h-2 bg-gold-500 rotate-45" />
            <span className="font-bold">{toastMessage}</span>
          </div>
        </div>
      )}
    </div>
  );
};

const ProtectedAppGate: React.FC = () => {
  const { session, user, authLoading, isAuthorized, isPasswordRecovery } = useAuth();
  const [migrationCheck, setMigrationCheck] = useState<{
    checkedUserId: string | null;
    summary: LocalDataSummary | null;
  }>({ checkedUserId: null, summary: null });

  useEffect(() => {
    if (!user?.id || !isAuthorized) {
      setMigrationCheck({ checkedUserId: null, summary: null });
      return;
    }

    const summary = MigrationService.inspectLocalStorage(user.id);
    setMigrationCheck({
      checkedUserId: user.id,
      summary: summary.hasMigratableData ? summary : null
    });
  }, [user?.id, isAuthorized]);

  // Auth loading splash
  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-[#0F1432] text-cream-200 flex flex-col items-center justify-center p-6 relative overflow-hidden">
        <div className="absolute inset-0 opacity-10 pointer-events-none editorial-stripe" />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <div className="w-12 h-12 bg-navy-800 border-2 border-gold-500 flex items-center justify-center chamfer-tr shadow-geometric-gold">
            <Loader2 className="w-6 h-6 text-gold-500 animate-spin" />
          </div>
          <div className="text-center">
            <h2 className="font-display text-2xl tracking-wider text-cream-200">
              WORK<span className="text-gold-500">PULSE</span>
            </h2>
            <p className="text-xs font-mono text-slate-350 mt-1">
              Verifying encrypted session...
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Unauthenticated, unauthorized, or active password recovery -> AuthPage
  if (!session || !isAuthorized || isPasswordRecovery) {
    return <AuthPage />;
  }

  // Wait for LocalStorage migration inspection before loading cloud workspace
  if (user && migrationCheck.checkedUserId !== user.id) {
    return null;
  }

  // One-time LocalStorage migration screen if legacy data exists
  if (user && migrationCheck.summary?.hasMigratableData) {
    return (
      <MigrationScreen
        userId={user.id}
        summary={migrationCheck.summary}
        onComplete={() => setMigrationCheck({ checkedUserId: user.id, summary: null })}
        onSkip={() => setMigrationCheck({ checkedUserId: user.id, summary: null })}
      />
    );
  }

  return (
    <WorkPulseProvider>
      <AppContent />
    </WorkPulseProvider>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <ProtectedAppGate />
    </AuthProvider>
  );
};

export default App;
