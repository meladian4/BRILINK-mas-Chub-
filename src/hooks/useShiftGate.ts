import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';

export interface ShiftGateState {
  loading: boolean;
  hasPendingHandover: boolean;
  hasOpenShift: boolean;
  isShiftOwner: boolean;
  activeShiftOwnerName: string | null;
  canTransact: boolean;
  refresh: () => Promise<void>;
}

export function useShiftGate(): ShiftGateState {
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [hasPendingHandover, setHasPendingHandover] = useState(false);
  const [hasOpenShift, setHasOpenShift] = useState(false);
  const [isShiftOwner, setIsShiftOwner] = useState(false);
  const [activeShiftOwnerName, setActiveShiftOwnerName] = useState<string | null>(null);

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
        .select('id, employee_id, employee:user_profiles(full_name)')
        .eq('branch_id', profile.branch_id)
        .eq('status', 'OPEN')
        .limit(1)
        .maybeSingle(),
    ]);
    const openRow = sh as unknown as {
      id: string;
      employee_id: string;
      employee?: { full_name?: string } | null;
    } | null;
    setHasPendingHandover(Boolean(ho));
    setHasOpenShift(Boolean(openRow));
    setIsShiftOwner(Boolean(openRow && profile?.id && openRow.employee_id === profile.id));
    setActiveShiftOwnerName(openRow?.employee?.full_name || null);
    setLoading(false);
  }, [profile?.branch_id, profile?.id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return {
    loading,
    hasPendingHandover,
    hasOpenShift,
    isShiftOwner,
    activeShiftOwnerName,
    canTransact: !loading && !hasPendingHandover && hasOpenShift && isShiftOwner,
    refresh,
  };
}
