import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase, usernameToEmail, isSupabaseConfigured, type AuthSession as Session } from '../lib/supabase';
import type { UserProfile } from '../types/database';

interface AuthContextValue {
  session: Session | null;
  profile: UserProfile | null;
  loading: boolean;
  authError: string | null;
  signInWithUsername: (username: string, password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  changePassword: (newPassword: string) => Promise<{ error?: string }>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase
      .from('user_profiles')
      .select('*, branch:branches(*)')
      .eq('id', userId)
      .single();

    if (error || !data) {
      setAuthError('Profil akun tidak ditemukan. Hubungi Super Admin.');
      setProfile(null);
      await supabase.auth.signOut();
      return null;
    }

    if (!data.is_active) {
      setAuthError('Akun Anda telah dinonaktifkan oleh Super Admin.');
      setProfile(null);
      await supabase.auth.signOut();
      return null;
    }

    setAuthError(null);
    setProfile(data as UserProfile);
    return data as UserProfile;
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(async ({ data: { session: s } }) => {
      if (!mounted) return;
      setSession(s);
      if (s?.user) {
        await loadProfile(s.user.id);
      }
      if (mounted) setLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession?.user) {
        await loadProfile(nextSession.user.id);
      } else {
        setProfile(null);
      }
      setLoading(false);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const signInWithUsername = async (username: string, password: string) => {
    if (!navigator.onLine) {
      return { error: 'Koneksi internet diperlukan untuk login.' };
    }
    setAuthError(null);
    const email = usernameToEmail(username);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error || !data.user) {
      return { error: 'Username atau password salah.' };
    }

    const loaded = await loadProfile(data.user.id);
    if (!loaded) {
      return { error: 'Akun tidak aktif atau tidak ditemukan.' };
    }

    // Record LOGIN audit event
    await supabase.rpc('rpc_log_auth_event', {
      p_action: 'LOGIN',
      p_details: { username: loaded.username, role: loaded.role },
    });

    return {};
  };

  const signOut = async () => {
    try {
      if (navigator.onLine && profile) {
        await supabase.rpc('rpc_log_auth_event', {
          p_action: 'LOGOUT',
          p_details: { username: profile.username },
        });
      }
    } catch {
      // Ignore audit log error during sign out
    }
    await supabase.auth.signOut();
    setProfile(null);
    setSession(null);
  };

  const changePassword = async (newPassword: string) => {
    if (!navigator.onLine) {
      return { error: 'Koneksi internet diperlukan untuk mengganti password.' };
    }
    if (newPassword.length < 8) {
      return { error: 'Password baru minimal 8 karakter.' };
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { error: error.message };

    await supabase.rpc('rpc_log_auth_event', {
      p_action: 'PASSWORD_CHANGED',
      p_details: {},
    });
    return {};
  };

  const refreshProfile = async () => {
    if (session?.user) {
      await loadProfile(session.user.id);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        authError,
        signInWithUsername,
        signOut,
        changePassword,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
