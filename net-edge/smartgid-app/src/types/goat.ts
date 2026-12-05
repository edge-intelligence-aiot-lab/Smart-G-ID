// smartgid-app/src/types/goat.ts
export type CameraAngle = 'Face' | 'LeftSide' | 'RightSide' | 'Rear';

export const CAMERA_ANGLE_ORDER: CameraAngle[] = [
  'Face',
  'LeftSide',
  'RightSide',
  'Rear',
];

export type RecordSyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface GoatProfile {
  id: string; // RFID tag ID
  recordId?: string; // Client-generated UUID of latest scan record
  userId?: string; // Firebase UID / FarmerID of operator
  FarmerID?: string; // Matches cloud-edge Farmers/{uid} key
  name?: string;
  breed?: string;
  weight?: string;
  sex?: string;
  age?: string;
  health?: string;
  dateSaved?: string;
  collectedAt?: string; // Device UTC ISO timestamp
  imageUrl?: string;
  imageBase64?: string;
  images?: Partial<Record<CameraAngle, string>>;
  sourceDeviceId?: string;
  updatedAt?: string;
  syncStatus?: RecordSyncStatus;
  synced?: boolean;
  [key: string]: unknown;
}

export interface SyncQueueItem {
  recordId: string; // Client-generated UUID (Firestore document ID for idempotency)
  userId: string; // Cached Firebase UID of logged-in farmer
  collectedAt: string; // Device UTC ISO timestamp
  payload: GoatProfile; // Full end-edge goat record
  syncStatus: RecordSyncStatus;
  attempts: number;
  lastError?: string;
}

export interface SyncRunResult {
  goats: GoatProfile[];
  pendingCount: number;
  lastSyncedAt: string | null;
  needsReauth: boolean;
  error?: string;
}