import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { QueuedEdgeRecord } from '../constants/ble';

const STORAGE_KEY = '@edge_ble_sync_queue_v1';
const FIRESTORE_COLLECTION = 'edge_telemetry';
const MAX_SYNCED_RECORDS = 20;

let isSyncing = false;
let resyncNeeded = false;
let storageLock: Promise<void> = Promise.resolve();

async function withStorageLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = storageLock;
  let release!: () => void;
  storageLock = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    return await task();
  } finally {
    release();
  }
}

export async function getQueuedRecords(): Promise<QueuedEdgeRecord[]> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedEdgeRecord[]) : [];
  } catch {
    return [];
  }
}

async function saveQueue(records: QueuedEdgeRecord[]): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

function pruneSyncedRecords(records: QueuedEdgeRecord[]): QueuedEdgeRecord[] {
  let syncedKept = 0;
  return records.filter((record) => {
    if (!record.synced) return true;
    syncedKept++;
    return syncedKept <= MAX_SYNCED_RECORDS;
  });
}

export async function enqueueEdgeRecord(
  deviceId: string,
  mac: string,
  payload: Record<string, unknown>
): Promise<QueuedEdgeRecord> {
  const record: QueuedEdgeRecord = {
    id: `${deviceId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    deviceId,
    mac,
    payload,
    receivedAt: new Date().toISOString(),
    synced: false,
  };

  await withStorageLock(async () => {
    const existing = await getQueuedRecords();
    await saveQueue([record, ...existing]);
  });

  // Attempt immediate upload if phone already has internet
  void flushPendingToFirestore();
  return record;
}

export async function flushPendingToFirestore(): Promise<{
  uploaded: number;
  remaining: number;
}> {
  if (isSyncing) {
    resyncNeeded = true;
    const current = await getQueuedRecords();
    return { uploaded: 0, remaining: current.filter((r) => !r.synced).length };
  }

  const netState = await NetInfo.fetch();
  if (!netState.isConnected || netState.isInternetReachable === false) {
    const current = await getQueuedRecords();
    return { uploaded: 0, remaining: current.filter((r) => !r.synced).length };
  }

  isSyncing = true;
  let totalUploaded = 0;
  let remaining = 0;
  let abortedByNetwork = false;
  const skippedIds = new Set<string>();

  try {
    do {
      resyncNeeded = false;

      const records = await getQueuedRecords();
      // Upload oldest unsynced records first
      const pending = records
        .filter((r) => !r.synced && !skippedIds.has(r.id))
        .reverse();

      if (pending.length === 0) {
        remaining = records.filter((r) => !r.synced).length;
        break;
      }

      const syncedMap = new Map<string, string>();

      for (const item of pending) {
        try {
          await setDoc(doc(db, FIRESTORE_COLLECTION, item.id), {
            deviceId: item.deviceId,
            mac: item.mac,
            payload: item.payload,
            receivedAt: item.receivedAt,
            uploadedAt: serverTimestamp(),
          });

          syncedMap.set(item.id, new Date().toISOString());
          totalUploaded++;
        } catch (err: unknown) {
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code)
              : '';

          if (code === 'invalid-argument') {
            console.warn(
              `Skipping record ${item.id} (invalid data or exceeds Firestore 1 MiB limit):`,
              err
            );
            skippedIds.add(item.id);
            continue;
          }

          console.warn(`Failed to upload record ${item.id}:`, err);
          abortedByNetwork = true;
          break; // Stop early if network/Firestore is unreachable
        }
      }

      if (syncedMap.size > 0) {
        remaining = await withStorageLock(async () => {
          const latest = await getQueuedRecords();
          const merged = latest.map((item) => {
            const syncedAt = syncedMap.get(item.id);
            return syncedAt ? { ...item, synced: true, syncedAt } : item;
          });
          const pruned = pruneSyncedRecords(merged);
          await saveQueue(pruned);
          return pruned.filter((r) => !r.synced).length;
        });
      } else {
        remaining = records.filter((r) => !r.synced).length;
      }
    } while (resyncNeeded && !abortedByNetwork);

    return { uploaded: totalUploaded, remaining };
  } finally {
    isSyncing = false;
    resyncNeeded = false;
  }
}

export function subscribeAutoSync(onSyncComplete: () => void): () => void {
  return NetInfo.addEventListener((state) => {
    if (state.isConnected && state.isInternetReachable !== false) {
      void flushPendingToFirestore().then(({ uploaded }) => {
        if (uploaded > 0) onSyncComplete();
      });
    }
  });
}