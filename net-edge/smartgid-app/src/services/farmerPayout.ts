// smartgid-app/src/services/farmerPayout.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { FarmerPayoutSettings } from '../types/goat';

const CACHE_KEY_PREFIX = '@smartgid_gcash_payout_v1:';

function cacheKey(farmerId: string): string {
  return `${CACHE_KEY_PREFIX}${farmerId}`;
}

function normalizePhDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('09') && digits.length === 11) {
    return `63${digits.slice(1)}`;
  }
  if (digits.startsWith('9') && digits.length === 10) {
    return `63${digits}`;
  }
  return digits;
}

export function formatGcashNumberE164(raw: string): string {
  const digits = normalizePhDigits(raw);
  return digits ? `+${digits}` : '';
}

export function isValidGcashNumber(raw: string): boolean {
  return /^639\d{9}$/.test(normalizePhDigits(raw));
}

export function isValidGcashPayoutSettings(
  payout: unknown
): payout is FarmerPayoutSettings {
  if (!payout || typeof payout !== 'object') return false;
  const p = payout as Partial<FarmerPayoutSettings> & { BankName?: unknown };
  if ('BankName' in p && p.BankName !== undefined) return false;
  return (
    typeof p.FarmerID === 'string' &&
    p.FarmerID.trim().length > 0 &&
    p.Method === 'GCash' &&
    typeof p.AccountName === 'string' &&
    p.AccountName.trim().length > 0 &&
    p.AccountName.trim().length <= 120 &&
    typeof p.AccountNumber === 'string' &&
    p.AccountNumber.trim().length > 0 &&
    p.AccountNumber.trim().length <= 40 &&
    isValidGcashNumber(p.AccountNumber)
  );
}

export function maskGcashNumber(accountNumber: string): string {
  const digits = normalizePhDigits(accountNumber);
  if (digits.length < 4) return accountNumber;
  return `+63 ••• ••• ${digits.slice(-4)}`;
}

export async function loadCachedGcashPayout(
  farmerId: string
): Promise<FarmerPayoutSettings | null> {
  if (!farmerId) return null;
  try {
    const raw = await AsyncStorage.getItem(cacheKey(farmerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isValidGcashPayoutSettings(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function saveCachedGcashPayout(
  farmerId: string,
  payout: FarmerPayoutSettings | null
): Promise<void> {
  if (!farmerId) return;
  try {
    if (!payout) {
      await AsyncStorage.removeItem(cacheKey(farmerId));
    } else {
      await AsyncStorage.setItem(cacheKey(farmerId), JSON.stringify(payout));
    }
  } catch {
    // Non-fatal cache write failure
  }
}

/**
 * Fetches Farmers/{farmerId}/private/payout from Firestore and updates local cache.
 * Falls back to the cached copy if offline.
 */
export async function fetchGcashPayoutSettings(
  farmerId: string
): Promise<FarmerPayoutSettings | null> {
  if (!farmerId) return null;
  try {
    const ref = doc(db, 'Farmers', farmerId, 'private', 'payout');
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await saveCachedGcashPayout(farmerId, null);
      return null;
    }
    const data = snap.data();
    if (!isValidGcashPayoutSettings(data)) {
      await saveCachedGcashPayout(farmerId, null);
      return null;
    }
    const validated: FarmerPayoutSettings = {
      FarmerID: farmerId,
      Method: 'GCash',
      AccountName: data.AccountName.trim(),
      AccountNumber: formatGcashNumberE164(data.AccountNumber),
      UpdatedAt:
        typeof data.UpdatedAt === 'string'
          ? data.UpdatedAt
          : new Date().toISOString(),
    };
    await saveCachedGcashPayout(farmerId, validated);
    return validated;
  } catch {
    return loadCachedGcashPayout(farmerId);
  }
}

export interface SaveGcashPayoutInput {
  accountName: string;
  accountNumber: string;
}

/**
 * Writes the mandatory GCash payout receiver document (replacing any legacy
 * doc so BankName cannot remain) and sets PayoutConfigured: true on Farmers/{uid}.
 */
export async function saveGcashPayoutSettings(
  farmerId: string,
  input: SaveGcashPayoutInput
): Promise<FarmerPayoutSettings> {
  if (!farmerId) {
    throw new Error('You must be signed in to save GCash payout settings.');
  }

  const accountName = input.accountName.trim();
  if (!accountName || accountName.length > 120) {
    throw new Error('Enter the full GCash account name (1–120 characters).');
  }

  if (!isValidGcashNumber(input.accountNumber)) {
    throw new Error(
      'Enter a valid Philippine GCash mobile number (e.g. 0917 555 0192).'
    );
  }

  const formattedNumber = formatGcashNumberE164(input.accountNumber);
  const nowIso = new Date().toISOString();

  const payoutDoc: FarmerPayoutSettings = {
    FarmerID: farmerId,
    Method: 'GCash',
    AccountName: accountName,
    AccountNumber: formattedNumber,
    UpdatedAt: nowIso,
  };

  // Full overwrite (no merge) guarantees no stray BankName field remains
  const payoutRef = doc(db, 'Farmers', farmerId, 'private', 'payout');
  await setDoc(payoutRef, payoutDoc);

  // Mirror status flag onto Farmers/{farmerId}
  const farmerRef = doc(db, 'Farmers', farmerId);
  await setDoc(farmerRef, { PayoutConfigured: true }, { merge: true });

  await saveCachedGcashPayout(farmerId, payoutDoc);
  return payoutDoc;
}