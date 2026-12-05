// smartgid-app/src/contexts/AuthContext.tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from '../services/firebase';
import {
  buildFarmerSession,
  CachedFarmerSession,
  fetchFarmerProfile,
  loadCachedSession,
  saveCachedSession,
  signInWithPhonePin,
  signOutFromApp,
} from '../services/authSession';

export type UnsyncedCountProvider = () => number | Promise<number>;

export interface SignOutOptions {
  force?: boolean;
}

export interface SignOutResult {
  signedOut: boolean;
  blockedByUnsynced: boolean;
  unsyncedCount: number;
}

interface AuthContextValue {
  session: CachedFarmerSession | null;
  firebaseUser: User | null;
  isHydrating: boolean;
  isAuthenticated: boolean;
  signIn: (contactNumber: string, pin: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  signOut: (options?: SignOutOptions) => Promise<SignOutResult>;
  registerUnsyncedCountProvider: (
    provider: UnsyncedCountProvider
  ) => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<CachedFarmerSession | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isHydrating, setIsHydrating] = useState(true);

  const sessionRef = useRef<CachedFarmerSession | null>(null);
  const unsyncedProviderRef = useRef<UnsyncedCountProvider | null>(null);
  const explicitSignOutRef = useRef(false);

  const updateSession = useCallback((next: CachedFarmerSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  useEffect(() => {
    let mounted = true;
    let cacheChecked = false;
    let authChecked = false;

    const finishHydrationIfReady = (hasSession: boolean) => {
      if (!mounted) return;
      if (hasSession || (cacheChecked && authChecked)) {
        setIsHydrating(false);
      }
    };

    // 1. Restore offline-safe farmer session immediately from AsyncStorage
    loadCachedSession().then((cached) => {
      if (!mounted) return;
      cacheChecked = true;
      if (cached) {
        updateSession(cached);
      }
      finishHydrationIfReady(Boolean(cached));
    });

    // 2. Keep live Firebase Auth state and Farmers/{uid} synced when online
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!mounted) return;
      authChecked = true;
      setFirebaseUser(user);

      if (user) {
        explicitSignOutRef.current = false;

        // Preserve any already-cached fields while fetching fresh Firestore profile
        const existing =
          sessionRef.current?.uid === user.uid ? sessionRef.current : undefined;
        const baseline = buildFarmerSession(user, null, existing);
        updateSession(baseline);
        finishHydrationIfReady(true);

        const freshProfile = await fetchFarmerProfile(user.uid);
        if (!mounted || !freshProfile) return;

        const hydrated = buildFarmerSession(user, freshProfile, baseline);
        updateSession(hydrated);
        await saveCachedSession(hydrated);
        return;
      }

      // Only drop the session on explicit sign-out so offline field work isn't interrupted
      if (explicitSignOutRef.current) {
        updateSession(null);
      }
      finishHydrationIfReady(false);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [updateSession]);

  const signIn = useCallback(
    async (contactNumber: string, pin: string) => {
      explicitSignOutRef.current = false;
      const newSession = await signInWithPhonePin(contactNumber, pin);
      updateSession(newSession);
    },
    [updateSession]
  );

  const refreshProfile = useCallback(async () => {
    const current = sessionRef.current;
    const uid = firebaseUser?.uid ?? current?.uid;
    if (!uid) return;

    const profile = await fetchFarmerProfile(uid);
    if (!profile) return;

    const updated: CachedFarmerSession = {
      uid,
      farmerId: profile.FarmerID || uid,
      fullName: profile.FullName || current?.fullName || 'Verified Farmer',
      contactNumber: profile.ContactNumber || current?.contactNumber || '',
      farmLocation: profile.FarmLocation || current?.farmLocation || '',
      signedInAt: current?.signedInAt ?? Date.now(),
    };

    updateSession(updated);
    await saveCachedSession(updated);
  }, [firebaseUser, updateSession]);

  const signOut = useCallback(
    async (options?: SignOutOptions): Promise<SignOutResult> => {
      const force = options?.force ?? false;

      if (!force && unsyncedProviderRef.current) {
        const unsyncedCount = await unsyncedProviderRef.current();
        if (unsyncedCount > 0) {
          return {
            signedOut: false,
            blockedByUnsynced: true,
            unsyncedCount,
          };
        }
      }

      explicitSignOutRef.current = true;
      await signOutFromApp();
      updateSession(null);
      setFirebaseUser(null);

      return {
        signedOut: true,
        blockedByUnsynced: false,
        unsyncedCount: 0,
      };
    },
    [updateSession]
  );

  const registerUnsyncedCountProvider = useCallback(
    (provider: UnsyncedCountProvider) => {
      unsyncedProviderRef.current = provider;
      return () => {
        if (unsyncedProviderRef.current === provider) {
          unsyncedProviderRef.current = null;
        }
      };
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      firebaseUser,
      isHydrating,
      isAuthenticated: session !== null,
      signIn,
      refreshProfile,
      signOut,
      registerUnsyncedCountProvider,
    }),
    [
      session,
      firebaseUser,
      isHydrating,
      signIn,
      refreshProfile,
      signOut,
      registerUnsyncedCountProvider,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}