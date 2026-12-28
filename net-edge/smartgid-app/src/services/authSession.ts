// smartgid-app/src/services/authSession.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  formatPhoneE164,
  isValidPhMobile,
  isValidPin,
  phoneToSyntheticEmail,
  syntheticEmailToPhoneE164,
} from '../lib/phoneAuth';

const SESSION_STORAGE_KEY = '@smartgid/farmer_session_v1';

export interface FarmerProfile {
  FarmerID: string;
  FullName: string;
  ContactNumber: string;
  FarmLocation: string;
  PayoutConfigured?: boolean;
  CreatedAt?: string;
}

export interface CachedFarmerSession {
  uid: string;
  farmerId: string;
  fullName: string;
  contactNumber: string;
  farmLocation: string;
  payoutConfigured?: boolean;
  signedInAt: number;
}

export async function fetchFarmerProfile(
  uid: string
): Promise<FarmerProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'Farmers', uid));
    if (!snap.exists()) return null;

    const data = snap.data() as Partial<FarmerProfile>;
    return {
      FarmerID: typeof data.FarmerID === 'string' ? data.FarmerID : uid,
      FullName: typeof data.FullName === 'string' ? data.FullName : '',
      ContactNumber:
        typeof data.ContactNumber === 'string' ? data.ContactNumber : '',
      FarmLocation:
        typeof data.FarmLocation === 'string' ? data.FarmLocation : '',
      PayoutConfigured:
        typeof data.PayoutConfigured === 'boolean'
          ? data.PayoutConfigured
          : undefined,
      CreatedAt: typeof data.CreatedAt === 'string' ? data.CreatedAt : undefined,
    };
  } catch {
    // Offline or transient Firestore error — caller can keep cached fields
    return null;
  }
}

export function buildFarmerSession(
  user: User,
  profile: FarmerProfile | null,
  fallback?: Partial<CachedFarmerSession>
): CachedFarmerSession {
  const contactNumber =
    profile?.ContactNumber ||
    fallback?.contactNumber ||
    syntheticEmailToPhoneE164(user.email);

  const fullName =
    profile?.FullName ||
    fallback?.fullName ||
    user.displayName ||
    'Verified Farmer';

  const farmLocation = profile?.FarmLocation || fallback?.farmLocation || '';

  const payoutConfigured =
    typeof profile?.PayoutConfigured === 'boolean'
      ? profile.PayoutConfigured
      : Boolean(fallback?.payoutConfigured);

  return {
    uid: user.uid,
    farmerId: profile?.FarmerID || user.uid,
    fullName,
    contactNumber,
    farmLocation,
    payoutConfigured,
    signedInAt: fallback?.signedInAt ?? Date.now(),
  };
}

export async function saveCachedSession(
  session: CachedFarmerSession
): Promise<void> {
  await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export async function loadCachedSession(): Promise<CachedFarmerSession | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<CachedFarmerSession>;
    if (typeof parsed.uid !== 'string' || !parsed.uid) {
      return null;
    }

    return {
      uid: parsed.uid,
      farmerId:
        typeof parsed.farmerId === 'string' && parsed.farmerId
          ? parsed.farmerId
          : parsed.uid,
      fullName:
        typeof parsed.fullName === 'string' && parsed.fullName
          ? parsed.fullName
          : 'Verified Farmer',
      contactNumber:
        typeof parsed.contactNumber === 'string' ? parsed.contactNumber : '',
      farmLocation:
        typeof parsed.farmLocation === 'string' ? parsed.farmLocation : '',
      payoutConfigured:
        typeof parsed.payoutConfigured === 'boolean'
          ? parsed.payoutConfigured
          : false,
      signedInAt:
        typeof parsed.signedInAt === 'number' ? parsed.signedInAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export async function updateCachedSessionPayoutConfigured(
  payoutConfigured: boolean
): Promise<CachedFarmerSession | null> {
  const existing = await loadCachedSession();
  if (!existing) return null;

  const updated: CachedFarmerSession = {
    ...existing,
    payoutConfigured,
  };
  await saveCachedSession(updated);
  return updated;
}

export async function clearCachedSession(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_STORAGE_KEY);
}

export async function signInWithPhonePin(
  contactNumber: string,
  pin: string
): Promise<CachedFarmerSession> {
  if (!isValidPhMobile(contactNumber)) {
    throw Object.assign(new Error('Invalid mobile number'), {
      code: 'app/invalid-phone',
    });
  }

  if (!isValidPin(pin)) {
    throw Object.assign(new Error('Invalid PIN'), {
      code: 'app/invalid-pin',
    });
  }

  const syntheticEmail = phoneToSyntheticEmail(contactNumber);
  const formattedPhone = formatPhoneE164(contactNumber);

  const credential = await signInWithEmailAndPassword(
    auth,
    syntheticEmail,
    pin
  );

  const profile = await fetchFarmerProfile(credential.user.uid);
  const session = buildFarmerSession(credential.user, profile, {
    contactNumber: formattedPhone,
    signedInAt: Date.now(),
  });

  await saveCachedSession(session);
  return session;
}

export async function signOutFromApp(): Promise<void> {
  try {
    await firebaseSignOut(auth);
  } catch {
    // Still clear the local session if Firebase sign-out fails while offline
  } finally {
    await clearCachedSession();
  }
}

export function formatAuthError(err: unknown): string {
  const code =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';

  switch (code) {
    case 'app/invalid-phone':
      return 'Enter a valid Philippine mobile number (e.g. 0917 555 0192).';
    case 'app/invalid-pin':
      return 'PIN must be exactly 6 numeric digits.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect mobile number or 6-digit PIN.';
    case 'auth/invalid-email':
      return 'Enter a valid Philippine mobile number.';
    case 'auth/user-disabled':
      return 'This farmer account has been disabled. Contact an administrator.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Connect to the internet to sign in.';
    default:
      return 'Sign-in failed. Check your mobile number and 6-digit PIN and try again.';
  }
}