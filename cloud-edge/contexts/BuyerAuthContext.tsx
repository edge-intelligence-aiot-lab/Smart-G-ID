"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { auth } from "@/lib/firebase";
import {
  fetchBuyerProfile,
  fetchMyRequests,
  saveBuyerProfile,
  type UpsertBuyerProfileInput,
} from "@/lib/buyerApi";
import {
  isValidPhMobile,
  isValidPin,
  phoneToSyntheticEmail,
  syntheticEmailToPhone,
} from "@/lib/phoneAuth";
import type { Buyer } from "@/types/database";

export type AuthModalMode = "signin" | "signup" | "profile";

interface BuyerAuthContextValue {
  user: User | null;
  buyer: Buyer | null;
  authPhone: string;
  loading: boolean;
  profileLoading: boolean;
  activeRequestsCount: number;
  isAuthModalOpen: boolean;
  authModalMode: AuthModalMode;
  authModalReason: string | null;
  openAuthModal: (options?: {
    mode?: AuthModalMode;
    reason?: string;
  }) => void;
  closeAuthModal: () => void;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  signInWithPhonePin: (phone: string, pin: string) => Promise<void>;
  signUpWithPhonePin: (phone: string, pin: string) => Promise<void>;
  updateBuyerProfile: (input: UpsertBuyerProfileInput) => Promise<Buyer>;
  refreshBuyerProfile: () => Promise<Buyer | null>;
  refreshActiveRequestsCount: () => Promise<void>;
  signOutBuyer: () => Promise<void>;
}

const BuyerAuthContext = createContext<BuyerAuthContextValue | null>(null);

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect mobile number or 6-digit PIN. Please try again.";
    case "auth/email-already-in-use":
      return "This mobile number is already registered. Try signing in instead.";
    case "auth/weak-password":
      return "Your PIN must be exactly 6 numeric digits.";
    case "auth/invalid-email":
      return "Please enter a valid Philippine mobile number (e.g. 0917 555 0192).";
    case "auth/operation-not-allowed":
      return "Email/Password sign-in is not enabled yet in Firebase Console.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Please check your connection and try again.";
    default:
      return error instanceof Error
        ? error.message
        : "Authentication failed. Please try again.";
  }
}

export function BuyerAuthProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [buyer, setBuyer] = useState<Buyer | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [activeRequestsCount, setActiveRequestsCount] = useState(0);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>("signin");
  const [authModalReason, setAuthModalReason] = useState<string | null>(null);

  const loadBuyerState = useCallback(async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      setBuyer(null);
      setActiveRequestsCount(0);
      setProfileLoading(false);
      return null;
    }

    setProfileLoading(true);
    try {
      const token = await firebaseUser.getIdToken();
      const [profile, requests] = await Promise.all([
        fetchBuyerProfile(token),
        fetchMyRequests(token).catch(() => []),
      ]);
      setBuyer(profile);
      const activeCount = requests.filter(
        (item) =>
          item.transaction.Status === "requested" ||
          item.transaction.Status === "awaiting_payment"
      ).length;
      setActiveRequestsCount(activeCount);
      return profile;
    } catch (err) {
      console.warn("Failed to load buyer profile/requests:", err);
      setBuyer(null);
      return null;
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      await loadBuyerState(firebaseUser);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [loadBuyerState]);

  const getIdToken = useCallback(
    async (forceRefresh = false): Promise<string> => {
      const current = auth.currentUser;
      if (!current) {
        throw new Error("You must be signed in to continue.");
      }
      return current.getIdToken(forceRefresh);
    },
    []
  );

  const refreshBuyerProfile = useCallback(async () => {
    return loadBuyerState(auth.currentUser);
  }, [loadBuyerState]);

  const refreshActiveRequestsCount = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) {
      setActiveRequestsCount(0);
      return;
    }
    try {
      const token = await current.getIdToken();
      const requests = await fetchMyRequests(token);
      const activeCount = requests.filter(
        (item) =>
          item.transaction.Status === "requested" ||
          item.transaction.Status === "awaiting_payment"
      ).length;
      setActiveRequestsCount(activeCount);
    } catch (err) {
      console.warn("Unable to refresh active request count:", err);
    }
  }, []);

  const openAuthModal = useCallback(
    (options?: { mode?: AuthModalMode; reason?: string }) => {
      const defaultMode: AuthModalMode = auth.currentUser
        ? "profile"
        : "signin";
      setAuthModalMode(options?.mode ?? defaultMode);
      setAuthModalReason(options?.reason ?? null);
      setIsAuthModalOpen(true);
    },
    []
  );

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
    setAuthModalReason(null);
  }, []);

  const signInWithPhonePin = useCallback(
    async (phone: string, pin: string) => {
      if (!isValidPhMobile(phone)) {
        throw new Error(
          "Please enter a valid Philippine mobile number (e.g. 0917 555 0192)."
        );
      }
      if (!isValidPin(pin)) {
        throw new Error("PIN must be exactly 6 numeric digits.");
      }

      const syntheticEmail = phoneToSyntheticEmail(phone);
      const credential = await signInWithEmailAndPassword(
        auth,
        syntheticEmail,
        pin
      );
      const profile = await loadBuyerState(credential.user);
      if (!profile) {
        setAuthModalMode("profile");
      } else {
        setIsAuthModalOpen(false);
        setAuthModalReason(null);
      }
    },
    [loadBuyerState]
  );

  const signUpWithPhonePin = useCallback(
    async (phone: string, pin: string) => {
      if (!isValidPhMobile(phone)) {
        throw new Error(
          "Please enter a valid Philippine mobile number (e.g. 0917 555 0192)."
        );
      }
      if (!isValidPin(pin)) {
        throw new Error("PIN must be exactly 6 numeric digits.");
      }

      const syntheticEmail = phoneToSyntheticEmail(phone);
      await createUserWithEmailAndPassword(auth, syntheticEmail, pin);
      setBuyer(null);
      setAuthModalMode("profile");
    },
    []
  );

  const updateBuyerProfile = useCallback(
    async (input: UpsertBuyerProfileInput): Promise<Buyer> => {
      const token = await getIdToken();
      const saved = await saveBuyerProfile(token, input);
      setBuyer(saved);
      setIsAuthModalOpen(false);
      setAuthModalReason(null);
      return saved;
    },
    [getIdToken]
  );

  const signOutBuyer = useCallback(async () => {
    await signOut(auth);
    setBuyer(null);
    setActiveRequestsCount(0);
  }, []);

  const authPhone = useMemo(
    () => buyer?.ContactNumber || syntheticEmailToPhone(user?.email) || "",
    [buyer?.ContactNumber, user?.email]
  );

  const value = useMemo<BuyerAuthContextValue>(
    () => ({
      user,
      buyer,
      authPhone,
      loading,
      profileLoading,
      activeRequestsCount,
      isAuthModalOpen,
      authModalMode,
      authModalReason,
      openAuthModal,
      closeAuthModal,
      getIdToken,
      signInWithPhonePin,
      signUpWithPhonePin,
      updateBuyerProfile,
      refreshBuyerProfile,
      refreshActiveRequestsCount,
      signOutBuyer,
    }),
    [
      user,
      buyer,
      authPhone,
      loading,
      profileLoading,
      activeRequestsCount,
      isAuthModalOpen,
      authModalMode,
      authModalReason,
      openAuthModal,
      closeAuthModal,
      getIdToken,
      signInWithPhonePin,
      signUpWithPhonePin,
      updateBuyerProfile,
      refreshBuyerProfile,
      refreshActiveRequestsCount,
      signOutBuyer,
    ]
  );

  return (
    <BuyerAuthContext.Provider value={value}>
      {children}
    </BuyerAuthContext.Provider>
  );
}

export function useBuyerAuth(): BuyerAuthContextValue {
  const ctx = useContext(BuyerAuthContext);
  if (!ctx) {
    throw new Error("useBuyerAuth must be used inside <BuyerAuthProvider>.");
  }
  return ctx;
}