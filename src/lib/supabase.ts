import { createClient, SupabaseClient } from '@supabase/supabase-js';

const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const normalizeSupabaseUrl = (val: string): string => {
  if (!val) return '';
  try {
    return new URL(val).origin;
  } catch {
    return val.replace(/\/+$/, '');
  }
};
const supabaseUrl = normalizeSupabaseUrl(rawSupabaseUrl);
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  supabaseUrl.startsWith('http') &&
  !supabaseUrl.includes('your-project-ref')
);

const REMEMBER_ME_KEY = 'workpulse_remember_session';

export const getRememberSessionPreference = (): boolean => {
  if (typeof window === 'undefined') return true;
  const saved = window.localStorage.getItem(REMEMBER_ME_KEY);
  return saved === null ? true : saved === 'true';
};

export const setRememberSessionPreference = (remember: boolean): void => {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(REMEMBER_ME_KEY, String(remember));
  if (!remember) {
    // Move any existing Supabase auth tokens from localStorage to sessionStorage on preference toggle
    const keysToMove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('sb-') && k.includes('-auth-token')) {
        keysToMove.push(k);
      }
    }
    keysToMove.forEach((k) => {
      const val = window.localStorage.getItem(k);
      if (val !== null) {
        window.sessionStorage.setItem(k, val);
        window.localStorage.removeItem(k);
      }
    });
  }
};

/**
 * Dynamic storage adapter that respects the user's "Remember session" toggle.
 * Persists in localStorage when remembered, or sessionStorage when ephemeral.
 */
const dynamicAuthStorage = {
  getItem: (key: string): string | null => {
    if (typeof window === 'undefined') return null;
    if (getRememberSessionPreference()) {
      return window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key);
    }
    return window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key);
  },
  setItem: (key: string, value: string): void => {
    if (typeof window === 'undefined') return;
    if (getRememberSessionPreference()) {
      window.localStorage.setItem(key, value);
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, value);
      window.localStorage.removeItem(key);
    }
  },
  removeItem: (key: string): void => {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
    window.sessionStorage.removeItem(key);
  },
};

export const getAuthRedirectUrl = (path = '/'): string => {
  const configuredOrigin = (import.meta.env.VITE_SITE_URL as string | undefined)?.trim();
  const origin = configuredOrigin || (typeof window !== 'undefined' ? window.location.origin : '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${origin.replace(/\/$/, '')}${normalizedPath}`;
};

// Create singleton Supabase client (safe placeholder when env vars are not yet configured)
export const supabase: SupabaseClient = createClient(
  isSupabaseConfigured ? supabaseUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? supabaseAnonKey : 'placeholder-anon-key',
  {
    auth: {
      storage: dynamicAuthStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  }
);
