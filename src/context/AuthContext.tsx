import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Session, User } from '@supabase/supabase-js';
import {
  supabase,
  isSupabaseConfigured,
  getAuthRedirectUrl,
  getRememberSessionPreference,
  setRememberSessionPreference
} from '../lib/supabase';

interface RegistrationStatus {
  ownerClaimed: boolean;
  registrationOpen: boolean;
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  authLoading: boolean;
  isAuthorized: boolean;
  isOwner: boolean;
  ownerClaimed: boolean;
  registrationOpen: boolean;
  schemaSetupNeeded: boolean;
  authCheckError: string | null;
  isPasswordRecovery: boolean;
  rememberSession: boolean;
  setRememberSession: (remember: boolean) => void;
  signIn: (email: string, password: string, remember: boolean) => Promise<{ error?: string }>;
  registerOwner: (email: string, password: string, fullName: string) => Promise<{ error?: string; needsEmailConfirmation?: boolean }>;
  sendPasswordReset: (email: string) => Promise<{ error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ error?: string }>;
  resendVerification: (email: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  refreshRegistrationStatus: () => Promise<void>;
  exitPasswordRecovery: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const detectRecoveryUrl = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname;
  const hash = window.location.hash;
  const search = window.location.search;
  return (
    path === '/reset-password' ||
    hash.includes('type=recovery') ||
    search.includes('type=recovery')
  );
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [isAuthorized, setIsAuthorized] = useState<boolean>(false);
  const [isOwner, setIsOwner] = useState<boolean>(false);
  const [regStatus, setRegStatus] = useState<RegistrationStatus>({
    ownerClaimed: true,
    registrationOpen: false
  });
  const [schemaSetupNeeded, setSchemaSetupNeeded] = useState<boolean>(false);
  const [authCheckError, setAuthCheckError] = useState<string | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => detectRecoveryUrl());
  const [rememberSession, setRememberSessionState] = useState<boolean>(() => getRememberSessionPreference());

  const setRememberSession = useCallback((remember: boolean) => {
    setRememberSessionPreference(remember);
    setRememberSessionState(remember);
  }, []);

  const refreshRegistrationStatus = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const { data, error } = await supabase.rpc('get_registration_status');
      if (error) {
        if (error.code === 'PGRST202' || String(error.message || '').includes('get_registration_status')) {
          setSchemaSetupNeeded(true);
        }
        return;
      }
      if (data) {
        setSchemaSetupNeeded(false);
        setRegStatus({
          ownerClaimed: Boolean(data.owner_claimed),
          registrationOpen: Boolean(data.registration_open)
        });
      }
    } catch (err) {
      console.warn('[Auth] Failed to check registration status:', err);
    }
  }, []);

  // Initialize session & listen to Supabase Auth state changes
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAuthLoading(false);
      return;
    }

    let mounted = true;

    const initAuth = async () => {
      try {
        await refreshRegistrationStatus();
        const { data: { session: currentSession }, error } = await supabase.auth.getSession();
        if (error) {
          console.warn('[Auth] getSession error:', error.message);
        }
        if (mounted) {
          setSession(currentSession);
          if (!currentSession) {
            setAuthLoading(false);
          }
        }
      } catch (err) {
        console.error('[Auth] Initialization failed:', err);
        if (mounted) {
          setAuthLoading(false);
        }
      }
    };

    initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!mounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }

      if (event === 'SIGNED_OUT') {
        setSession(null);
        setIsAuthorized(false);
        setIsOwner(false);
        setAuthCheckError(null);
        setAuthLoading(false);
        refreshRegistrationStatus();
        return;
      }

      setSession(newSession);
      if (!newSession) {
        setIsAuthorized(false);
        setIsOwner(false);
        setAuthLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [refreshRegistrationStatus]);

  // Verify database-level workspace authorization whenever user changes
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const userId = session?.user?.id;
    if (!userId) {
      setIsAuthorized(false);
      setIsOwner(false);
      return;
    }

    let cancelled = false;
    const verifyAccess = async () => {
      setAuthLoading(true);
      setAuthCheckError(null);
      try {
        const { data, error } = await supabase.rpc('get_my_authorization');
        if (cancelled) return;

        if (error) {
          console.error('[Auth] Authorization check failed:', error.message);
          setAuthCheckError('Unable to verify workspace authorization. Ensure database migrations are applied.');
          setIsAuthorized(false);
          setIsOwner(false);
        } else if (data) {
          setIsAuthorized(Boolean(data.authorized));
          setIsOwner(Boolean(data.is_owner));
          setRegStatus(prev => ({
            ...prev,
            ownerClaimed: Boolean(data.owner_claimed),
            registrationOpen: !Boolean(data.owner_claimed)
          }));
        }
      } catch (err: any) {
        if (!cancelled) {
          setAuthCheckError(err?.message || 'Authorization check failed.');
          setIsAuthorized(false);
          setIsOwner(false);
        }
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    };

    verifyAccess();

    return () => {
      cancelled = true;
    };
  }, [session?.user?.id]);

  // Keep browser URL aligned with authentication state (route protection)
  useEffect(() => {
    if (authLoading || typeof window === 'undefined') return;

    const currentPath = window.location.pathname;
    if (isPasswordRecovery) {
      if (currentPath !== '/reset-password') {
        window.history.replaceState({}, '', '/reset-password');
      }
      return;
    }

    if (!session || !isAuthorized) {
      if (currentPath !== '/login') {
        window.history.replaceState({}, '', '/login');
      }
    } else if (currentPath === '/login' || currentPath === '/register' || currentPath === '/reset-password') {
      window.history.replaceState({}, '', '/');
    }
  }, [authLoading, session, isAuthorized, isPasswordRecovery]);

  const signIn = useCallback(async (email: string, password: string, remember: boolean) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.' };
    }

    setRememberSession(remember);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password
    });

    if (error) {
      return { error: error.message };
    }

    if (data.session) {
      setSession(data.session);
    }

    return {};
  }, [setRememberSession]);

  const registerOwner = useCallback(async (email: string, password: string, fullName: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }

    // Re-check owner registration status from server right before signup
    const { data: statusData, error: statusErr } = await supabase.rpc('get_registration_status');
    if (statusErr) {
      return { error: 'Unable to verify registration availability. Please confirm database migrations are applied.' };
    }

    if (!statusData?.registration_open) {
      setRegStatus({
        ownerClaimed: true,
        registrationOpen: false
      });
      return { error: 'Registration is locked. An owner account already exists for this private workspace.' };
    }

    const trimmedName = fullName.trim() || 'WorkPulse Owner';
    const timezone = typeof Intl !== 'undefined' && Intl.DateTimeFormat
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
      : 'Asia/Kolkata';

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: getAuthRedirectUrl('/'),
        data: {
          user_name: trimmedName,
          timezone
        }
      }
    });

    if (error) {
      return { error: error.message };
    }

    await refreshRegistrationStatus();

    const needsEmailConfirmation = Boolean(data.user && !data.session);
    return { needsEmailConfirmation };
  }, [refreshRegistrationStatus]);

  const sendPasswordReset = useCallback(async (email: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }

    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: getAuthRedirectUrl('/reset-password')
    });

    if (error) {
      return { error: error.message };
    }

    return {};
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }

    const { error } = await supabase.auth.updateUser({
      password: newPassword
    });

    if (error) {
      return { error: error.message };
    }

    setIsPasswordRecovery(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }

    return {};
  }, []);

  const resendVerification = useCallback(async (email: string) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is not configured.' };
    }

    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo: getAuthRedirectUrl('/')
      }
    });

    if (error) {
      return { error: error.message };
    }
    return {};
  }, []);

  const signOut = useCallback(async () => {
    if (isSupabaseConfigured) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setIsAuthorized(false);
    setIsOwner(false);
    setIsPasswordRecovery(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/login');
    }
  }, []);

  const exitPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', session ? '/' : '/login');
    }
  }, [session]);

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        authLoading,
        isAuthorized,
        isOwner,
        ownerClaimed: regStatus.ownerClaimed,
        registrationOpen: regStatus.registrationOpen,
        schemaSetupNeeded,
        authCheckError,
        isPasswordRecovery,
        rememberSession,
        setRememberSession,
        signIn,
        registerOwner,
        sendPasswordReset,
        updatePassword,
        resendVerification,
        signOut,
        refreshRegistrationStatus,
        exitPasswordRecovery
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
};
