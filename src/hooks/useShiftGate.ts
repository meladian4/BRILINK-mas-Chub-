import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';

export interface ShiftGateState {
  loading: boolean;
  hasPendingHandover: boolean;
  hasOpenShift: boolean;
  canTransact: boolean;
  refresh: () => Promise<void>;
}

export function useShiftGate(): ShiftGateState {
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [hasPendingHandover, setHasPendingHandover] = useState(false);
  const [hasOpenShift, setHasOpenShift] = useState(false);

  const refresh = useCallback(async () => {
    if (!profile?.branch_id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: ho }, { data: sh }] = await Promise.all([
      supabase
        .from('shift_handover')
        .select('id')
        .eq('branch_id', profile.branch_id)
        .eq('status', 'PENDING')
        .limit(1)
        .maybeSingle(),
      supabase
        .from('shifts')
        .select('id')
        .eq('branch_id', profile.branch_id)
        .eq('status', 'OPEN')
        .limit(1)
        .maybeSingle(),
    ]);
    setHasPendingHandover(Boolean(ho));
    setHasOpenShift(Boolean(sh));
    setLoading(false);
  }, [profile?.branch_id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return {
    loading,
    hasPendingHandover,
    hasOpenShift,
    canTransact: !loading && !hasPendingHandover && hasOpenShift,
    refresh,
  };
}
