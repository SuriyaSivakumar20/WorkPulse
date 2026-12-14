import React, { useState, useEffect } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Mail,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  Shield,
  ShieldAlert,
  KeyRound,
  User,
  LogOut,
  Loader2,
  RefreshCw
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { isSupabaseConfigured } from '../../lib/supabase';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

const validatePasswordStrength = (pwd: string): string | null => {
  if (pwd.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Z]/.test(pwd)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(pwd)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(pwd)) return 'Password must include at least one number.';
  return null;
};

export const AuthPage: React.FC = () => {
  const {
    session,
    user,
    authLoading,
    isAuthorized,
    ownerClaimed,
    registrationOpen,
    schemaSetupNeeded,
    authCheckError,
    isPasswordRecovery,
    rememberSession,
    signIn,
    registerOwner,
    sendPasswordReset,
    updatePassword,
    resendVerification,
    signOut,
    refreshRegistrationStatus,
    exitPasswordRecovery
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>(() => (isPasswordRecovery ? 'reset' : 'login'));
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(rememberSession);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);

  useEffect(() => {
    if (isPasswordRecovery) {
      setMode('reset');
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [isPasswordRecovery]);

  // If user is authenticated & authorized but landed on /reset-password, allow updating password
  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingVerificationEmail(null);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);

    const res = await signIn(email, password, rememberMe);
    setSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!registrationOpen) {
      setErrorMsg('Public registration is disabled. Only the workspace owner may sign in.');
      return;
    }

    const strengthError = validatePasswordStrength(password);
    if (strengthError) {
      setErrorMsg(strengthError);
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const res = await registerOwner(email, password, fullName);
    setSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error);
      return;
    }

    if (res.needsEmailConfirmation) {
      setPendingVerificationEmail(email.trim());
      setSuccessMsg(
        'Owner account initialized! Please check your inbox and click the verification link before signing in.'
      );
      setPassword('');
      setConfirmPassword('');
    } else {
      setSuccessMsg('Owner account created and authenticated. Loading your workspace...');
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!email.trim()) {
      setErrorMsg('Please enter your account email address.');
      return;
    }

    setSubmitting(true);
    const res = await sendPasswordReset(email);
    setSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error);
      return;
    }

    setSuccessMsg(
      'Password recovery email dispatched. Follow the secure link sent to your inbox to set a new password.'
    );
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const strengthError = validatePasswordStrength(password);
    if (strengthError) {
      setErrorMsg(strengthError);
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const res = await updatePassword(password);
    setSubmitting(false);

    if (res.error) {
      setErrorMsg(res.error);
      return;
    }

    setSuccessMsg('Password updated successfully! Redirecting to your workspace...');
  };

  const handleResendVerification = async () => {
    if (!pendingVerificationEmail) return;
    setSubmitting(true);
    const res = await resendVerification(pendingVerificationEmail);
    setSubmitting(false);
    if (res.error) {
      setErrorMsg(res.error);
    } else {
      setSuccessMsg(`Verification email re-sent to ${pendingVerificationEmail}.`);
    }
  };

  // Unauthorized user state (signed into Supabase Auth, but NOT the workspace owner)
  if (session && !isAuthorized && !authLoading && !isPasswordRecovery) {
    return (
      <div className="min-h-screen bg-[#0F1432] text-[#F4F2EA] flex items-center justify-center p-4 relative overflow-hidden">
        <div className="absolute inset-0 opacity-10 pointer-events-none editorial-stripe" />
        <div className="w-full max-w-md bg-navy-800 border-2 border-red-500 p-8 chamfer-tr shadow-2xl relative z-10">
          <div className="flex items-center gap-3 pb-4 border-b border-navy-500">
            <div className="w-10 h-10 bg-red-900/60 border border-red-500 flex items-center justify-center text-red-400">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl tracking-wider text-cream-200">
                ACCESS RESTRICTED
              </h1>
              <p className="text-[11px] font-mono text-red-400 uppercase">
                PRIVATE WORKSPACE ENFORCEMENT
              </p>
            </div>
          </div>

          <div className="py-5 space-y-3 text-xs text-slate-350 leading-relaxed">
            <p>
              Signed in as <span className="font-mono text-cream-200 font-semibold">{user?.email}</span>, which is not authorized to access this personal WorkPulse workspace.
            </p>
            {authCheckError && (
              <div className="p-3 bg-red-950/60 border border-red-500/50 text-red-300 font-mono text-[11px]">
                {authCheckError}
              </div>
            )}
            <p className="text-[11px] font-mono text-slate-450">
              Database Row Level Security prevents retrieval or modification of private work records by unauthorized accounts.
            </p>
          </div>

          <button
            onClick={signOut}
            className="w-full flex items-center justify-center gap-2 py-3 bg-red-500 hover:bg-red-600 text-cream-200 font-black text-xs tracking-wider transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>SIGN OUT & RETURN TO LOGIN</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0F1432] text-[#F4F2EA] flex flex-col lg:flex-row relative overflow-hidden selection:bg-gold-500 selection:text-navy-950">
      {/* Geometric Editorial Background Elements */}
      <div className="absolute inset-0 opacity-10 pointer-events-none editorial-stripe" />
      <div className="absolute -top-24 -right-24 w-96 h-96 border border-gold-500/15 rotate-12 pointer-events-none" />
      <div className="absolute -bottom-32 -left-16 w-80 h-80 border-2 border-red-500/15 -rotate-12 pointer-events-none" />

      {/* Left Editorial Brand Column */}
      <div className="lg:w-1/2 flex flex-col justify-between p-6 sm:p-10 lg:p-16 relative z-10 border-b lg:border-b-0 lg:border-r border-navy-500/70 bg-navy-950/40">
        <div>
          {/* WorkPulse Brand Mark */}
          <div className="flex items-center gap-3">
            <div className="relative w-10 h-10 bg-navy-800 border border-gold-500 flex items-center justify-center chamfer-tr shadow-geometric-gold">
              <div className="w-3 h-3 bg-red-500 rotate-45 transform" />
              <div className="absolute top-0.5 right-0.5 w-1.5 h-1.5 bg-gold-500" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-display text-3xl tracking-wider text-cream-200">
                  WORK<span className="text-gold-500">PULSE</span>
                </span>
                <span className="w-2 h-2 bg-red-500" />
              </div>
              <div className="text-[10px] uppercase font-mono font-bold tracking-widest text-slate-350">
                Personal Performance Journal
              </div>
            </div>
          </div>
        </div>

        {/* Hero Editorial Typography */}
        <div className="my-8 lg:my-0 space-y-5 max-w-xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-navy-800 border border-navy-500 text-[10px] font-mono tracking-widest uppercase text-gold-400 chamfer-tr">
            <span className="w-1.5 h-1.5 bg-red-500" />
            CLOUD SYNC • ROW-LEVEL SECURITY
          </div>

          <h1 className="font-display text-5xl sm:text-6xl lg:text-7xl tracking-wider leading-[0.95] text-cream-200">
            YOUR WORK. <br />
            <span className="text-gold-500">YOUR PROGRESS.</span>
          </h1>

          <div className="w-20 h-1 bg-red-500" />

          <p className="text-sm sm:text-base text-slate-350 font-light leading-relaxed max-w-md">
            One workspace. Every device. Your progress, always in sync.
          </p>

          {/* Compact Editorial Pillars */}
          <div className="grid grid-cols-3 gap-3 pt-4 max-w-md">
            <div className="p-3 bg-navy-800/80 border-l-2 border-gold-500">
              <div className="font-display text-lg text-cream-200 tracking-wider">REALTIME</div>
              <div className="text-[10px] font-mono text-slate-450">Laptop & Mobile</div>
            </div>
            <div className="p-3 bg-navy-800/80 border-l-2 border-red-500">
              <div className="font-display text-lg text-cream-200 tracking-wider">PRIVATE</div>
              <div className="text-[10px] font-mono text-slate-450">Owner-Only RLS</div>
            </div>
            <div className="p-3 bg-navy-800/80 border-l-2 border-gold-500">
              <div className="font-display text-lg text-cream-200 tracking-wider">RESILIENT</div>
              <div className="text-[10px] font-mono text-slate-450">Offline Queue</div>
            </div>
          </div>
        </div>

        {/* Footer Metadata */}
        <div className="hidden lg:flex items-center justify-between text-[11px] font-mono text-slate-450 border-t border-navy-500/60 pt-4">
          <span className="flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-gold-500" />
            PRIVATE ENCRYPTED CLOUD JOURNAL
          </span>
          <span className="text-gold-500 font-bold">WORKPULSE CLOUD</span>
        </div>
      </div>

      {/* Right Authentication Form Column */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 sm:p-10 lg:p-16 relative z-10">
        <div className="w-full max-w-md">
          {/* Supabase Missing Config Alert */}
          {!isSupabaseConfigured && (
            <div className="mb-5 p-4 bg-red-950/70 border-2 border-red-500 text-xs space-y-2 chamfer-tr">
              <div className="flex items-center gap-2 font-mono font-bold text-red-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>SUPABASE ENVIRONMENT REQUIRED</span>
              </div>
              <p className="text-slate-350 leading-relaxed">
                Configure <code className="text-gold-400">VITE_SUPABASE_URL</code> and{' '}
                <code className="text-gold-400">VITE_SUPABASE_ANON_KEY</code> in{' '}
                <code className="text-cream-200">.env.local</code> (or Vercel Environment Variables) to enable cloud login and sync.
              </p>
            </div>
          )}

          {/* SQL Migrations Required Alert */}
          {isSupabaseConfigured && schemaSetupNeeded && (
            <div className="mb-5 p-4 bg-navy-800 border-2 border-gold-500 text-xs space-y-2 chamfer-tr shadow-geometric-gold">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono font-bold text-gold-400">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>DATABASE MIGRATIONS REQUIRED</span>
                </div>
                <button
                  type="button"
                  onClick={() => refreshRegistrationStatus()}
                  className="inline-flex items-center gap-1 px-2 py-1 bg-navy-900 border border-gold-500/50 text-gold-400 font-mono text-[10px] hover:bg-navy-750"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>RE-CHECK</span>
                </button>
              </div>
              <p className="text-slate-350 leading-relaxed">
                Run <code className="text-gold-400">supabase/migrations/001_initial_schema.sql</code> and{' '}
                <code className="text-gold-400">002_rls_security_and_realtime.sql</code> in your Supabase SQL Editor, then click <strong>RE-CHECK</strong> to unlock Initial Owner Setup.
              </p>
            </div>
          )}

          {/* Main Auth Card */}
          <div className="bg-navy-800 border-2 border-navy-500 p-6 sm:p-8 chamfer-tr shadow-2xl relative">
            {/* Top gold accent bar */}
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-gold-500 via-gold-400 to-red-500" />

            {/* Mode Switcher Tabs (Hidden during Password Recovery) */}
            {mode !== 'reset' && (
              <div className="flex items-center gap-2 pb-5 mb-6 border-b border-navy-500">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`flex-1 py-2 text-xs font-mono font-bold tracking-wider transition-colors border ${
                    mode === 'login'
                      ? 'bg-gold-500 text-navy-950 border-gold-400'
                      : 'bg-navy-900 text-slate-350 border-navy-600 hover:text-cream-200'
                  }`}
                >
                  SIGN IN
                </button>

                {registrationOpen ? (
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={`flex-1 py-2 text-xs font-mono font-bold tracking-wider transition-colors border ${
                      mode === 'register'
                        ? 'bg-gold-500 text-navy-950 border-gold-400'
                        : 'bg-navy-900 text-gold-400 border-gold-500/40 hover:bg-navy-750'
                    }`}
                  >
                    OWNER SETUP
                  </button>
                ) : (
                  <div
                    className="flex-1 py-2 px-2 text-[10px] font-mono text-slate-450 bg-navy-900/60 border border-navy-700 flex items-center justify-center gap-1.5 select-none"
                    title="Initial owner account is already configured. Public registration is disabled."
                  >
                    <Lock className="w-3 h-3 text-red-500 shrink-0" />
                    <span>OWNER ONLY</span>
                  </div>
                )}
              </div>
            )}

            {/* Header Title for current mode */}
            <div className="mb-5">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 bg-red-500" />
                <h2 className="font-display text-2xl tracking-wider text-cream-200">
                  {mode === 'login' && 'WORKSPACE SIGN IN'}
                  {mode === 'register' && 'INITIAL OWNER ACCOUNT SETUP'}
                  {mode === 'forgot' && 'PASSWORD RECOVERY'}
                  {mode === 'reset' && 'SET NEW PASSWORD'}
                </h2>
              </div>
              <p className="text-xs text-slate-350 mt-1">
                {mode === 'login' && 'Authenticate to synchronize your tasks, logs, and analytics.'}
                {mode === 'register' &&
                  'Claim this private workspace as the sole owner. Public signup locks automatically afterward.'}
                {mode === 'forgot' && 'Enter your registered email to receive a password reset link.'}
                {mode === 'reset' && 'Choose a strong new password for your WorkPulse account.'}
              </p>
            </div>

            {/* Error Alert */}
            {errorMsg && (
              <div className="mb-4 p-3 bg-red-950/80 border border-red-500 text-xs text-red-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Success Alert */}
            {successMsg && (
              <div className="mb-4 p-3 bg-emerald-950/70 border border-emerald-500/60 text-xs text-emerald-200 space-y-2">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{successMsg}</span>
                </div>
                {pendingVerificationEmail && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleResendVerification}
                    className="inline-flex items-center gap-1.5 text-[11px] font-mono text-gold-400 hover:underline pt-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Resend verification email</span>
                  </button>
                )}
              </div>
            )}

            {/* LOGIN FORM */}
            {mode === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    EMAIL ADDRESS
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="owner@domain.com"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-3 py-2.5 text-sm text-cream-200 placeholder:text-slate-450/60 focus:border-gold-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    PASSWORD
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-10 py-2.5 text-sm text-cream-200 placeholder:text-slate-450/60 focus:border-gold-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(prev => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-450 hover:text-cream-200"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Remember Session & Forgot Password */}
                <div className="flex items-center justify-between text-xs pt-1">
                  <label className="flex items-center gap-2 cursor-pointer select-none text-slate-350 hover:text-cream-200">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={e => setRememberMe(e.target.checked)}
                      className="w-4 h-4 accent-[#FFAA00] bg-navy-900 border-navy-500"
                    />
                    <span>Remember session</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-gold-500 hover:text-gold-400 font-mono text-[11px] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isSupabaseConfigured}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-[#FFAA00] hover:bg-gold-400 disabled:opacity-50 text-navy-950 font-black text-xs tracking-widest uppercase transition-colors shadow-geometric-gold mt-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>AUTHENTICATING...</span>
                    </>
                  ) : (
                    <>
                      <span>SIGN IN TO WORKSPACE</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                {ownerClaimed && (
                  <div className="pt-3 border-t border-navy-600/60 flex items-center justify-center gap-2 text-[10px] font-mono text-slate-450">
                    <Shield className="w-3.5 h-3.5 text-gold-500" />
                    <span>PUBLIC REGISTRATION LOCKED • AUTHORIZED OWNER ONLY</span>
                  </div>
                )}
              </form>
            )}

            {/* OWNER-ONLY REGISTRATION FORM */}
            {mode === 'register' && registrationOpen && (
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                <div className="p-2.5 bg-gold-500/10 border border-gold-500/40 text-[11px] font-mono text-gold-400">
                  ONE-TIME OWNER SETUP: The first verified account becomes the permanent workspace owner.
                </div>

                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    FULL NAME
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={e => setFullName(e.target.value)}
                      placeholder="Your Name"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-3 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    OWNER EMAIL ADDRESS
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="owner@domain.com"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-3 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    PASSWORD (MIN 8 CHARS, MIXED CASE & NUMBER)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="Create strong password"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-10 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(prev => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-450 hover:text-cream-200"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    CONFIRM PASSWORD
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      placeholder="Repeat password"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-10 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(prev => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-450 hover:text-cream-200"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isSupabaseConfigured}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-[#FFAA00] hover:bg-gold-400 disabled:opacity-50 text-navy-950 font-black text-xs tracking-widest uppercase transition-colors shadow-geometric-gold"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>CREATING OWNER ACCOUNT...</span>
                    </>
                  ) : (
                    <>
                      <span>CREATE OWNER ACCOUNT</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}

            {/* FORGOT PASSWORD FORM */}
            {mode === 'forgot' && (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    REGISTERED EMAIL ADDRESS
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="owner@domain.com"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-3 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isSupabaseConfigured}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-[#FFAA00] hover:bg-gold-400 disabled:opacity-50 text-navy-950 font-black text-xs tracking-widest uppercase transition-colors shadow-geometric-gold"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>SENDING RECOVERY EMAIL...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4" />
                      <span>SEND RECOVERY LINK</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="w-full py-2 text-xs font-mono text-slate-350 hover:text-cream-200 border border-navy-600 bg-navy-900"
                >
                  ← BACK TO SIGN IN
                </button>
              </form>
            )}

            {/* RESET PASSWORD FORM */}
            {mode === 'reset' && (
              <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    NEW PASSWORD
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="Enter new strong password"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-10 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(prev => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-450 hover:text-cream-200"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-mono font-bold text-slate-350 uppercase mb-1.5">
                    CONFIRM NEW PASSWORD
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-450 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      placeholder="Repeat new password"
                      className="w-full bg-navy-900 border border-navy-500 pl-10 pr-10 py-2.5 text-sm text-cream-200 focus:border-gold-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(prev => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-450 hover:text-cream-200"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-[#FFAA00] hover:bg-gold-400 disabled:opacity-50 text-navy-950 font-black text-xs tracking-widest uppercase transition-colors shadow-geometric-gold"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>UPDATING PASSWORD...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4" />
                      <span>UPDATE PASSWORD</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    exitPasswordRecovery();
                    switchMode('login');
                  }}
                  className="w-full py-2 text-xs font-mono text-slate-350 hover:text-cream-200 border border-navy-600 bg-navy-900"
                >
                  CANCEL
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
