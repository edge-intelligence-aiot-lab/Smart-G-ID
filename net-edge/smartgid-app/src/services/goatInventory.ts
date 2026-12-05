// smartgid-app/src/services/goatInventory.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo, { NetInfoState } from '@react-native-community/netinfo';
import {
  collection,
  doc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  GoatProfile,
  RecordSyncStatus,
  SyncQueueItem,
  SyncRunResult,
} from '../types/goat';

const FIRESTORE_TIMEOUT_MS = 8000;

function inventoryKey(farmerId: string): string {
  return `@smartgid:inventory_v2:${farmerId}`;
}

function queueKey(farmerId: string): string {
  return `@smartgid:sync_queue_v1:${farmerId}`;
}

function lastSyncKey(farmerId: string): string {
  return `@smartgid:last_sync_v1:${farmerId}`;
}

/**
 * Generates an RFC-4122 v4 UUID without external native dependencies.
 */
function generateRecordUuid(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto as
    | { getRandomValues?: (arr: Uint8Array) => Uint8Array }
    | undefined;

  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex
    .slice(6, 8)
    .join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms / 1000}s`));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Checks actual internet reachability, not just local Wi-Fi association
 * (e.g., when connected to an offline end-edge access point).
 */
export function hasRealInternet(state: NetInfoState): boolean {
  if (state.isConnected !== true) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}

export async function loadLocalGoats(farmerId: string): Promise<GoatProfile[]> {
  if (!farmerId) return [];
  try {
    const raw = await AsyncStorage.getItem(inventoryKey(farmerId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as GoatProfile[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('[Inventory] Failed to read local goats:', err);
    return [];
  }
}

async function saveLocalGoats(
  farmerId: string,
  goats: GoatProfile[]
): Promise<void> {
  await AsyncStorage.setItem(inventoryKey(farmerId), JSON.stringify(goats));
}

export async function loadSyncQueue(
  farmerId: string
): Promise<SyncQueueItem[]> {
  if (!farmerId) return [];
  try {
    const raw = await AsyncStorage.getItem(queueKey(farmerId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SyncQueueItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('[SyncQueue] Failed to read queue:', err);
    return [];
  }
}

async function saveSyncQueue(
  farmerId: string,
  queue: SyncQueueItem[]
): Promise<void> {
  await AsyncStorage.setItem(queueKey(farmerId), JSON.stringify(queue));
}

export async function getLastSuccessfulSync(
  farmerId: string
): Promise<string | null> {
  if (!farmerId) return null;
  try {
    return await AsyncStorage.getItem(lastSyncKey(farmerId));
  } catch {
    return null;
  }
}

async function setLastSuccessfulSync(
  farmerId: string,
  isoTimestamp: string
): Promise<void> {
  await AsyncStorage.setItem(lastSyncKey(farmerId), isoTimestamp);
}

export async function getPendingSyncCount(farmerId: string): Promise<number> {
  const queue = await loadSyncQueue(farmerId);
  return queue.filter((item) => item.syncStatus !== 'synced').length;
}

function isAuthRevokedError(err: unknown): boolean {
  const code =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';

  return (
    code === 'auth/user-token-expired' ||
    code === 'auth/user-disabled' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/token-expired'
  );
}

let activeSyncPromise: Promise<SyncRunResult> | null = null;

/**
 * Ingests BLE payload records, appends idempotent items to the durable local
 * queue tagged with `recordId`, `userId`, `collectedAt`, `payload`, and
 * `syncStatus: 'pending'`, then attempts cloud sync if internet is reachable.
 */
export async function ingestBlePayloadToInventory(
  payload: Record<string, unknown>,
  deviceId: string,
  farmerId: string
): Promise<SyncRunResult> {
  const incomingRaw: Record<string, unknown>[] = Array.isArray(payload.goats)
    ? (payload.goats as Record<string, unknown>[])
    : Array.isArray(payload.inventory)
    ? (payload.inventory as Record<string, unknown>[])
    : [payload];

  const existingGoats = await loadLocalGoats(farmerId);
  const goatMap = new Map<string, GoatProfile>(
    existingGoats.map((g) => [g.id, g])
  );
  const queue = await loadSyncQueue(farmerId);
  const collectedAt = new Date().toISOString();

  for (const item of incomingRaw) {
    const rfid = String(item.id ?? item.rfid ?? '').trim();
    if (!rfid) continue;

    const recordId = generateRecordUuid();
    const prev = goatMap.get(rfid);

    const goatRecord: GoatProfile = {
      ...prev,
      ...item,
      id: rfid,
      recordId,
      userId: farmerId,
      FarmerID: farmerId,
      weight:
        item.weight !== undefined
          ? String(item.weight)
          : prev?.weight ?? '0.0 kg',
      sourceDeviceId: deviceId,
      collectedAt,
      updatedAt: collectedAt,
      syncStatus: 'pending',
      synced: false,
    };

    goatMap.set(rfid, goatRecord);

    queue.push({
      recordId,
      userId: farmerId,
      collectedAt,
      payload: goatRecord,
      syncStatus: 'pending',
      attempts: 0,
    });
  }

  const updatedGoats = Array.from(goatMap.values()).sort((a, b) =>
    (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
  );

  await saveLocalGoats(farmerId, updatedGoats);
  await saveSyncQueue(farmerId, queue);

  return syncPendingRecords(farmerId);
}

/**
 * Synchronizes all `pending` and `failed` queue records to Firestore using
 * `recordId` as the document ID, refreshes the Firebase ID token first, and
 * pulls remote records owned by `farmerId`.
 */
export function syncPendingRecords(farmerId: string): Promise<SyncRunResult> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = runSyncInternal(farmerId).finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

async function runSyncInternal(farmerId: string): Promise<SyncRunResult> {
  const localGoats = await loadLocalGoats(farmerId);
  let queue = await loadSyncQueue(farmerId);
  const lastSyncedAt = await getLastSuccessfulSync(farmerId);

  // Recover any records left in 'syncing' from an interrupted upload or app kill
  let recovered = false;
  queue = queue.map((item) => {
    if (item.syncStatus === 'syncing') {
      recovered = true;
      return { ...item, syncStatus: 'pending' as RecordSyncStatus };
    }
    return item;
  });
  if (recovered) {
    await saveSyncQueue(farmerId, queue);
  }

  const countUnsynced = (list: SyncQueueItem[]) =>
    list.filter((i) => i.syncStatus !== 'synced').length;

  const netState = await NetInfo.fetch();
  if (!hasRealInternet(netState)) {
    return {
      goats: localGoats,
      pendingCount: countUnsynced(queue),
      lastSyncedAt,
      needsReauth: false,
    };
  }

  // 1. Refresh Firebase Auth ID token before uploading
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== farmerId) {
    return {
      goats: localGoats,
      pendingCount: countUnsynced(queue),
      lastSyncedAt,
      needsReauth: true,
      error: 'Session expired on server. Sign in again to upload pending records.',
    };
  }

  try {
    await withTimeout(
      currentUser.getIdToken(true),
      FIRESTORE_TIMEOUT_MS,
      'Auth token refresh'
    );
  } catch (err) {
    const revoked = isAuthRevokedError(err);
    return {
      goats: localGoats,
      pendingCount: countUnsynced(queue),
      lastSyncedAt,
      needsReauth: revoked,
      error: revoked
        ? 'Your session was revoked. Sign in again to sync your saved records.'
        : 'Could not refresh auth token. Will retry automatically.',
    };
  }

  // 2. Upload all `pending` and `failed` records idempotently by `recordId`
  const goatsCol = collection(db, 'goats');
  const goatMap = new Map<string, GoatProfile>(
    localGoats.map((g) => [g.id, g])
  );
  let uploadedAny = false;
  let lastUploadError: string | undefined;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.syncStatus !== 'pending' && item.syncStatus !== 'failed') {
      continue;
    }

    queue[i] = { ...item, syncStatus: 'syncing' };
    await saveSyncQueue(farmerId, queue);

    try {
      const firestoreDoc = {
        ...item.payload,
        recordId: item.recordId,
        userId: item.userId,
        FarmerID: item.userId,
        collectedAt: item.collectedAt,
        payload: item.payload,
        syncStatus: 'synced' as const,
        synced: true,
      };

      await withTimeout(
        setDoc(doc(goatsCol, item.recordId), firestoreDoc, { merge: true }),
        FIRESTORE_TIMEOUT_MS,
        `Upload record ${item.recordId}`
      );

      queue[i] = {
        ...item,
        syncStatus: 'synced',
        attempts: item.attempts + 1,
        lastError: undefined,
      };
      await saveSyncQueue(farmerId, queue);

      const rfid = item.payload.id;
      const existing = goatMap.get(rfid);
      if (!existing || existing.recordId === item.recordId) {
        goatMap.set(rfid, {
          ...(existing ?? item.payload),
          syncStatus: 'synced',
          synced: true,
        });
      }

      uploadedAny = true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Firestore write failed';
      lastUploadError = message;
      console.warn(`[SyncQueue] Failed to upload ${item.recordId}:`, message);

      queue[i] = {
        ...item,
        syncStatus: 'failed',
        attempts: item.attempts + 1,
        lastError: message,
      };
      await saveSyncQueue(farmerId, queue);

      const rfid = item.payload.id;
      const existing = goatMap.get(rfid);
      if (existing && existing.recordId === item.recordId) {
        goatMap.set(rfid, {
          ...existing,
          syncStatus: 'failed',
          synced: false,
        });
      }
    }
  }

  // 3. Pull remote records belonging to this farmer (deduped by newest RFID record)
  try {
    const farmerQuery = query(goatsCol, where('userId', '==', farmerId));
    const snapshot = await withTimeout(
      getDocs(farmerQuery),
      FIRESTORE_TIMEOUT_MS,
      'Fetch farmer goats'
    );

    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const nested =
        data.payload && typeof data.payload === 'object'
          ? (data.payload as Partial<GoatProfile>)
          : {};
      const rfid = String(data.id ?? nested.id ?? '').trim();
      if (!rfid) return;

      const remoteCollectedAt = String(
        data.collectedAt ?? data.updatedAt ?? nested.updatedAt ?? ''
      );
      const localExisting = goatMap.get(rfid);

      // Keep local unsynced edits if newer; otherwise adopt newer remote snapshot
      if (
        !localExisting ||
        (localExisting.syncStatus === 'synced' &&
          remoteCollectedAt > (localExisting.collectedAt ?? localExisting.updatedAt ?? ''))
      ) {
        goatMap.set(rfid, {
          ...nested,
          ...(data as Partial<GoatProfile>),
          id: rfid,
          recordId: String(data.recordId ?? docSnap.id),
          userId: farmerId,
          FarmerID: farmerId,
          collectedAt: remoteCollectedAt,
          updatedAt: remoteCollectedAt,
          syncStatus: 'synced',
          synced: true,
        });
      }
    });
  } catch (err) {
    console.warn('[Firestore] Remote pull skipped:', err);
  }

  const mergedGoats = Array.from(goatMap.values()).sort((a, b) =>
    (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')
  );
  await saveLocalGoats(farmerId, mergedGoats);

  const pendingCount = countUnsynced(queue);
  let updatedLastSync = lastSyncedAt;

  if (pendingCount === 0 && (uploadedAny || !lastSyncedAt)) {
    updatedLastSync = new Date().toISOString();
    await setLastSuccessfulSync(farmerId, updatedLastSync);
  }

  return {
    goats: mergedGoats,
    pendingCount,
    lastSyncedAt: updatedLastSync,
    needsReauth: false,
    error: lastUploadError,
  };
}