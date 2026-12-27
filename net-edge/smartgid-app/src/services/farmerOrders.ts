// smartgid-app/src/services/farmerOrders.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  PAYMENT_LOCK_DEFAULT_MINUTES,
  PaymentProvider,
  SaleChannel,
  Transaction,
  TRANSACTION_STATUS_OPTIONS,
  TransactionStatus,
} from '../types/goat';

const TRANSACTIONS_COLLECTION = 'Transactions';
const API_TIMEOUT_MS = 15000;

const VALID_STATUSES = new Set<string>(TRANSACTION_STATUS_OPTIONS);

function ordersCacheKey(farmerId: string): string {
  return `@smartgid:farmer_orders_v1:${farmerId}`;
}

function getCloudEdgeBaseUrl(): string {
  const raw = process.env.EXPO_PUBLIC_CLOUD_EDGE_URL?.trim() ?? '';
  if (!raw) {
    throw new Error(
      'EXPO_PUBLIC_CLOUD_EDGE_URL is not configured. Set it in your .env file and restart Expo.'
    );
  }
  return raw.replace(/\/+$/, '');
}

function normalizeIso(raw: unknown, fallback = ''): string {
  if (!raw) return fallback;
  if (typeof raw === 'object' && raw !== null) {
    const ts = raw as { toDate?: () => Date; seconds?: number };
    if (typeof ts.toDate === 'function') {
      return ts.toDate().toISOString();
    }
    if (typeof ts.seconds === 'number') {
      return new Date(ts.seconds * 1000).toISOString();
    }
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || fallback;
  }
  return fallback;
}

function normalizeNullableIso(raw: unknown): string | null {
  const iso = normalizeIso(raw, '');
  return iso || null;
}

function normalizeNullableString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeOptionalString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 100) / 100);
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseFloat(raw.replace(/[^0-9.]/g, ''));
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.round(parsed * 100) / 100);
    }
  }
  return fallback;
}

function normalizeStatus(raw: unknown): TransactionStatus {
  if (typeof raw === 'string' && VALID_STATUSES.has(raw)) {
    return raw as TransactionStatus;
  }
  return 'requested';
}

function normalizeSaleChannel(raw: unknown): SaleChannel {
  return raw === 'online_portal' ? 'online_portal' : 'online_portal';
}

function normalizePaymentProvider(raw: unknown): PaymentProvider | null {
  return raw === 'simulated_gcash' ? 'simulated_gcash' : null;
}

function normalizeTransaction(
  raw: Record<string, unknown>,
  fallbackId = ''
): Transaction | null {
  const txId =
    normalizeOptionalString(raw.TransactionID) ?? fallbackId.trim();
  const listingId = normalizeOptionalString(raw.ListingID);
  const farmerId = normalizeOptionalString(raw.FarmerID);

  if (!txId || !listingId || !farmerId) {
    return null;
  }

  const rfid = normalizeOptionalString(raw.RFID_TagID) ?? '';
  const profileDocId =
    normalizeOptionalString(raw.ProfileDocID) ?? `${farmerId}-${rfid}`;
  const listedPrice = normalizeNumber(raw.ListedPrice, 0);
  const agreedPrice = normalizeNumber(raw.AgreedPrice, listedPrice);
  const weightSnapshot =
    raw.WeightSnapshot !== undefined
      ? normalizeNumber(raw.WeightSnapshot, 0)
      : undefined;

  const buyerEmail = normalizeOptionalString(raw.BuyerEmail);
  const buyerLocation = normalizeOptionalString(raw.BuyerLocation);
  const buyerMessage = normalizeOptionalString(raw.BuyerMessage);
  const imageSnapshot = normalizeOptionalString(raw.ImageSnapshot);

  return {
    TransactionID: txId,
    ListingID: listingId,
    ProfileDocID: profileDocId,
    FarmerID: farmerId,
    RFID_TagID: rfid,
    BuyerID: normalizeOptionalString(raw.BuyerID) ?? '',
    BuyerName: normalizeOptionalString(raw.BuyerName) ?? 'Buyer',
    BuyerPhone: normalizeOptionalString(raw.BuyerPhone) ?? '',
    ...(buyerEmail ? { BuyerEmail: buyerEmail } : {}),
    ...(buyerLocation ? { BuyerLocation: buyerLocation } : {}),
    ...(buyerMessage ? { BuyerMessage: buyerMessage } : {}),
    SaleChannel: normalizeSaleChannel(raw.SaleChannel),
    Status: normalizeStatus(raw.Status),
    ListedPrice: listedPrice,
    AgreedPrice: agreedPrice,
    GoatNameSnapshot:
      normalizeOptionalString(raw.GoatNameSnapshot) ??
      (rfid ? `Capra-${rfid.slice(-4)}` : 'Goat'),
    ...(weightSnapshot !== undefined ? { WeightSnapshot: weightSnapshot } : {}),
    ...(imageSnapshot ? { ImageSnapshot: imageSnapshot } : {}),
    FarmerContacted: Boolean(raw.FarmerContacted),
    FarmerContactedAt: normalizeNullableIso(raw.FarmerContactedAt),
    PaymentProvider: normalizePaymentProvider(raw.PaymentProvider),
    PaymentReference: normalizeNullableString(raw.PaymentReference),
    PaymentExpiresAt: normalizeNullableIso(raw.PaymentExpiresAt),
    CreatedAt: normalizeIso(raw.CreatedAt, new Date(0).toISOString()),
    ApprovedAt: normalizeNullableIso(raw.ApprovedAt),
    PaidAt: normalizeNullableIso(raw.PaidAt),
    CompletedAt: normalizeNullableIso(raw.CompletedAt),
    DeclinedAt: normalizeNullableIso(raw.DeclinedAt),
    CancelledAt: normalizeNullableIso(raw.CancelledAt),
    DeclineReason: normalizeNullableString(raw.DeclineReason),
  };
}

function sortFifo(items: Transaction[]): Transaction[] {
  return [...items].sort((a, b) => a.CreatedAt.localeCompare(b.CreatedAt));
}

async function saveCachedFarmerTransactions(
  farmerId: string,
  items: Transaction[]
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      ordersCacheKey(farmerId),
      JSON.stringify(items)
    );
  } catch (err) {
    console.warn('[Orders] Failed to cache farmer transactions:', err);
  }
}

export async function loadCachedFarmerTransactions(
  farmerId: string
): Promise<Transaction[]> {
  if (!farmerId) return [];
  try {
    const raw = await AsyncStorage.getItem(ordersCacheKey(farmerId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];

    const normalized: Transaction[] = [];
    for (const entry of parsed) {
      if (entry && typeof entry === 'object') {
        const tx = normalizeTransaction(entry as Record<string, unknown>);
        if (tx) normalized.push(tx);
      }
    }
    return sortFifo(normalized);
  } catch (err) {
    console.warn('[Orders] Failed to load cached farmer transactions:', err);
    return [];
  }
}

export function subscribeFarmerTransactions(
  farmerId: string,
  onData: (items: Transaction[]) => void,
  onError?: (errMessage: string) => void
): () => void {
  if (!farmerId) {
    onData([]);
    return () => undefined;
  }

  const txQuery = query(
    collection(db, TRANSACTIONS_COLLECTION),
    where('FarmerID', '==', farmerId)
  );

  return onSnapshot(
    txQuery,
    (snapshot) => {
      const nextItems: Transaction[] = [];
      snapshot.forEach((docSnap) => {
        const raw = docSnap.data() as Record<string, unknown>;
        const tx = normalizeTransaction(raw, docSnap.id);
        if (tx) nextItems.push(tx);
      });

      const ordered = sortFifo(nextItems);
      void saveCachedFarmerTransactions(farmerId, ordered);
      onData(ordered);
    },
    (err) => {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to listen for buyer requests.';
      onError?.(msg);
    }
  );
}

/**
 * Updates farmer coordination tracking directly in Firestore
 * (allowed by security rules for the owning farmer).
 */
export async function setFarmerContacted(
  transactionId: string,
  contacted: boolean
): Promise<void> {
  const txRef = doc(db, TRANSACTIONS_COLLECTION, transactionId);
  await updateDoc(txRef, {
    FarmerContacted: contacted,
    FarmerContactedAt: contacted ? new Date().toISOString() : null,
  });
}

async function postFarmerTransactionAction<TResponse = Record<string, unknown>>(
  path: string,
  body: Record<string, unknown>
): Promise<TResponse> {
  const baseUrl = getCloudEdgeBaseUrl();
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Sign in required to perform this order action.');
  }

  const idToken = await currentUser.getIdToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = { message: rawText };
      }
    }

    if (!response.ok) {
      const serverMsg =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        `Request failed (${response.status})`;
      throw new Error(serverMsg);
    }

    return parsed as TResponse;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Request timed out. Check your internet connection.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function approveOrderApi(
  transactionId: string,
  options: {
    agreedPrice: number;
    expiryMinutes?: number;
  }
): Promise<void> {
  const agreedPrice = normalizeNumber(options.agreedPrice, 0);
  if (agreedPrice <= 0) {
    throw new Error('Agreed price must be greater than ₱0.');
  }

  const expiryMinutes =
    typeof options.expiryMinutes === 'number' && options.expiryMinutes > 0
      ? Math.round(options.expiryMinutes)
      : PAYMENT_LOCK_DEFAULT_MINUTES;

  await postFarmerTransactionAction(
    `/api/orders/${encodeURIComponent(transactionId)}/approve`,
    {
      agreedPrice,
      expiryMinutes,
    }
  );
}

export async function declineOrderApi(
  transactionId: string,
  reason?: string
): Promise<void> {
  const trimmedReason = reason?.trim();
  await postFarmerTransactionAction(
    `/api/orders/${encodeURIComponent(transactionId)}/decline`,
    trimmedReason ? { reason: trimmedReason } : {}
  );
}

export async function cancelPaymentLockApi(
  transactionId: string,
  reason?: string
): Promise<void> {
  const trimmedReason = reason?.trim();
  await postFarmerTransactionAction(
    `/api/orders/${encodeURIComponent(transactionId)}/cancel-lock`,
    trimmedReason ? { reason: trimmedReason } : {}
  );
}

export async function completeOrderApi(transactionId: string): Promise<void> {
  await postFarmerTransactionAction(
    `/api/orders/${encodeURIComponent(transactionId)}/complete`,
    {}
  );
}