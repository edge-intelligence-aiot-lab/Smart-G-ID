// smartgid-app/src/services/goatInventory.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo, { NetInfoState } from '@react-native-community/netinfo';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { fetchGcashPayoutSettings } from './farmerPayout';
import {
  CAMERA_ANGLE_ORDER,
  CameraAngle,
  ClearableProfileField,
  EdgeBleGoatRecord,
  GoatProfile,
  GoatRecordUpsertInput,
  GoatSex,
  LivestockProfile,
  MarketplaceListing,
  MarketplaceListingUpdateInput,
  MarketplaceStatus,
  RecordSyncStatus,
  SaleChannel,
  SyncQueueItem,
  SyncQueueOperation,
  SyncRunResult,
} from '../types/goat';

const LIVESTOCK_COLLECTION = 'Livestock_Profiles';
const MARKETPLACE_COLLECTION = 'Marketplace_Listings';
const TELEMETRY_SUBCOLLECTION = 'telemetry_logs';
const FIRESTORE_TIMEOUT_MS = 10000;
const NET_EDGE_DEVICE_ID = 'NET-EDGE-APP';

// Leave headroom below Firestore's hard 1 MiB (1,048,576 B) document limit
const MAX_FIRESTORE_DOC_BYTES = 900_000;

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
 * Deterministic account-scoped Livestock_Profiles document ID:
 * `{FarmerID}-{RFID_TagID}`.
 * Allows multiple accounts to register the same physical RFID tag without colliding.
 */
export function buildProfileDocId(farmerId: string, rfidTagId: string): string {
  return `${farmerId.trim()}-${rfidTagId.trim()}`;
}

/**
 * Deterministic account-scoped Marketplace_Listings document ID:
 * `LIST-{FarmerID}-{RFID_TagID}`.
 * Prevents cross-account collisions and duplicate listings on re-sync/edit.
 */
export function buildListingId(farmerId: string, rfidTagId: string): string {
  return `LIST-${buildProfileDocId(farmerId, rfidTagId)}`;
}

/**
 * Extracts the raw RFID_TagID from an account-scoped Firestore document ID
 * when falling back from a document snapshot missing `RFID_TagID`.
 */
export function extractRfidFromProfileDocId(
  docId: string,
  farmerId: string
): string {
  const trimmedId = docId.trim();
  const prefix = `${farmerId.trim()}-`;
  if (prefix.length > 1 && trimmedId.startsWith(prefix)) {
    return trimmedId.slice(prefix.length);
  }
  return trimmedId;
}

/**
 * Validates RFID_TagID against Firestore document ID constraints.
 */
export function validateRfidTagId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'RFID Tag ID is required.';
  if (trimmed === '.' || trimmed === '..') {
    return 'RFID Tag ID cannot be "." or "..".';
  }
  if (trimmed.includes('/')) {
    return 'RFID Tag ID cannot contain "/".';
  }
  if (trimmed.length > 128) {
    return 'RFID Tag ID must be 128 characters or fewer.';
  }
  return null;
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

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function normalizeOptionalText(val?: string | null): string {
  return (val ?? '').trim();
}

function normalizeNullableString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeNullableNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 100) / 100);
  }
  return null;
}

function normalizeSaleChannel(raw: unknown): SaleChannel | null {
  return raw === 'online_portal' ? 'online_portal' : null;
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

/**
 * Parses numeric weight (kg) from numbers or formatted strings like "42.50 kg".
 */
export function parseWeightKg(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 100) / 100);
  }
  if (typeof raw === 'string') {
    const match = raw.replace(/,/g, '').match(/[-+]?\d*\.?\d+/);
    if (match) {
      const parsed = Number.parseFloat(match[0]);
      if (Number.isFinite(parsed)) {
        return Math.max(0, Math.round(parsed * 100) / 100);
      }
    }
  }
  return fallback;
}

/**
 * Parses non-negative numeric price values from numbers or formatted strings.
 */
export function parsePrice(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 100) / 100);
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    if (cleaned) {
      const parsed = Number.parseFloat(cleaned);
      if (Number.isFinite(parsed)) {
        return Math.max(0, Math.round(parsed * 100) / 100);
      }
    }
  }
  return Math.max(0, fallback);
}

/**
 * Normalizes sex/gender values into the canonical GoatSex union.
 */
export function normalizeGoatSex(
  raw: unknown,
  fallback: GoatSex = 'Buck'
): GoatSex {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'buck') return 'Buck';
  if (value === 'doe') return 'Doe';
  if (value === 'male' || value === 'm') return 'Male';
  if (value === 'female' || value === 'f') return 'Female';
  if (value === 'wether') return 'Wether';
  return fallback;
}

/**
 * Normalizes listing status values into the canonical MarketplaceStatus union.
 */
export function normalizeMarketplaceStatus(
  raw: unknown,
  fallback: MarketplaceStatus = 'Available'
): MarketplaceStatus {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'available') return 'Available';
  if (value === 'pending') return 'Pending';
  if (value === 'sold') return 'Sold';
  return fallback;
}

/**
 * Normalizes Firestore Timestamps, kiosk timestamps (`YYYYMMDD_HHMMSS`),
 * or date strings into ISO 8601 format.
 */
function normalizeIsoDate(raw: unknown, fallback: string): string {
  if (!raw) return fallback;

  if (typeof raw === 'object' && raw !== null) {
    const maybeTs = raw as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      return maybeTs.toDate().toISOString();
    }
    if (typeof maybeTs.seconds === 'number') {
      return new Date(maybeTs.seconds * 1000).toISOString();
    }
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }

  const text = String(raw).trim();
  if (!text) return fallback;

  // Handle Raspberry Pi capture_screen timestamp format: YYYYMMDD_HHMMSS
  const compactMatch = text.match(
    /^(\d{4})(\d{2})(\d{2})[_T](\d{2})(\d{2})(\d{2})$/
  );
  if (compactMatch) {
    const [, y, m, d, hh, mm, ss] = compactMatch;
    const parsed = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  // Handle "YYYY-MM-DD HH:MM:SS"
  const normalizedSpace = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(text)
    ? text.replace(/\s+/, 'T')
    : text;

  const parsed = new Date(normalizedSpace);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return fallback;
}

function normalizeNullableIsoDate(raw: unknown): string | null {
  if (!raw) return null;
  const resolved = normalizeIsoDate(raw, '');
  return resolved || null;
}

/**
 * Infers the image MIME type from raw Base64 magic bytes so WebP, PNG, GIF,
 * and legacy JPEG payloads are all tagged accurately.
 */
function detectBase64ImageMime(b64: string): string {
  if (b64.startsWith('UklGR')) return 'image/webp';
  if (b64.startsWith('iVBOR')) return 'image/png';
  if (b64.startsWith('R0lGO')) return 'image/gif';
  return 'image/jpeg';
}

/**
 * Formats raw base64 into a MIME-accurate data URI while preserving existing
 * data URIs or URLs.
 */
export function toImageUriOrDataUri(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('file://') ||
    trimmed.startsWith('content://')
  ) {
    return trimmed;
  }

  return `data:${detectBase64ImageMime(trimmed)};base64,${trimmed}`;
}

function isCloudStorableImage(value: string): boolean {
  return (
    value.startsWith('http://') ||
    value.startsWith('https://') ||
    value.startsWith('data:image/')
  );
}

/**
 * Collects angle-keyed local images from either normalized records, BLE payloads,
 * or remote GalleryImages arrays.
 */
function extractLocalImages(
  raw: EdgeBleGoatRecord,
  fallback?: Partial<Record<CameraAngle, string>>
): Partial<Record<CameraAngle, string>> {
  const result: Partial<Record<CameraAngle, string>> = { ...(fallback ?? {}) };

  const rawLocal = raw.localImages;
  if (rawLocal && typeof rawLocal === 'object') {
    for (const angle of CAMERA_ANGLE_ORDER) {
      const uri = toImageUriOrDataUri(rawLocal[angle]);
      if (uri) result[angle] = uri;
    }
  }

  if (raw.images && typeof raw.images === 'object') {
    for (const angle of CAMERA_ANGLE_ORDER) {
      const uri = toImageUriOrDataUri(raw.images[angle]);
      if (uri) result[angle] = uri;
    }
  }

  if (Array.isArray(raw.GalleryImages)) {
    raw.GalleryImages.forEach((img, idx) => {
      const angle = CAMERA_ANGLE_ORDER[idx];
      if (!angle || result[angle]) return;
      const uri = toImageUriOrDataUri(img);
      if (uri) result[angle] = uri;
    });
  }

  if (!result.Face) {
    const primary =
      toImageUriOrDataUri(raw.ImageFile) ??
      toImageUriOrDataUri(raw.imageUrl) ??
      toImageUriOrDataUri(raw.imageBase64);
    if (primary) {
      result.Face = primary;
    }
  }

  return result;
}

function buildOrderedGallery(
  localImages: Partial<Record<CameraAngle, string>>,
  existingGallery?: string[]
): string[] {
  const ordered: string[] = [];
  for (const angle of CAMERA_ANGLE_ORDER) {
    const uri = localImages[angle];
    if (uri && !ordered.includes(uri)) {
      ordered.push(uri);
    }
  }
  if (ordered.length > 0) return ordered;
  return Array.isArray(existingGallery)
    ? existingGallery.filter(
        (u): u is string => typeof u === 'string' && u.trim().length > 0
      )
    : [];
}

/**
 * Normalizes any incoming BLE record, legacy cached record, or Firestore snapshot
 * into the canonical GoatProfile shape (including local Marketplace_Listings mirror).
 */
function normalizeGoatRecord(
  raw: EdgeBleGoatRecord,
  farmerId: string,
  options?: {
    fallbackRfid?: string;
    prev?: GoatProfile;
    deviceId?: string;
    forceSyncStatus?: boolean;
    queueStatus?: RecordSyncStatus;
    recordId?: string;
    defaultTimestamp?: string;
    listingSyncPending?: boolean;
  }
): GoatProfile | null {
  const prev = options?.prev;
  const rfid = String(
    raw.RFID_TagID ??
      raw.id ??
      raw.rfid ??
      options?.fallbackRfid ??
      prev?.RFID_TagID ??
      ''
  ).trim();
  if (!rfid) return null;

  const fallbackIso =
    options?.defaultTimestamp ?? prev?.DateRecorded ?? new Date().toISOString();

  const localImages = extractLocalImages(raw, prev?.localImages);
  const galleryImages = buildOrderedGallery(
    localImages,
    raw.GalleryImages ?? prev?.GalleryImages
  );
  const primaryImage =
    localImages.Face ??
    galleryImages[0] ??
    toImageUriOrDataUri(raw.ImageFile) ??
    toImageUriOrDataUri(raw.imageUrl) ??
    toImageUriOrDataUri(raw.imageBase64) ??
    prev?.ImageFile ??
    '';

  const rawName = String(raw.GoatName ?? raw.name ?? prev?.GoatName ?? '').trim();
  const rawBreed = String(raw.Breed ?? raw.breed ?? prev?.Breed ?? '').trim();
  const rawHealth = String(
    raw.HealthNotes ?? raw.health ?? prev?.HealthNotes ?? ''
  ).trim();
  const rawBirthdate = String(
    raw.Birthdate ?? raw.birthdate ?? prev?.Birthdate ?? ''
  ).trim();
  const rawDeviceId = String(
    raw.DeviceID ?? raw.sourceDeviceId ?? options?.deviceId ?? prev?.DeviceID ?? ''
  ).trim();

  const resolvedFarmerId =
    String(raw.FarmerID ?? raw.userId ?? farmerId).trim() || farmerId;

  const inferredSynced =
    options?.forceSyncStatus !== undefined
      ? options.forceSyncStatus
      : typeof raw.sync_status === 'boolean'
      ? raw.sync_status
      : typeof raw.synced === 'boolean'
      ? raw.synced
      : raw.syncStatus === 'synced'
      ? true
      : prev?.sync_status ?? false;

  const inferredQueueStatus: RecordSyncStatus =
    options?.queueStatus ??
    raw.queueStatus ??
    raw.syncStatus ??
    (inferredSynced ? 'synced' : 'pending');

  const dateRecorded = normalizeIsoDate(
    raw.DateRecorded ??
      raw.dateSaved ??
      raw.date_saved ??
      raw.collectedAt ??
      raw.updatedAt,
    fallbackIso
  );

  const lastSyncedRaw = raw.lastSyncedAt ?? prev?.lastSyncedAt;
  const lastSyncedAt = lastSyncedRaw
    ? normalizeIsoDate(lastSyncedRaw, fallbackIso)
    : undefined;

  const lastVerifiedRaw = raw.lastVerifiedAt ?? prev?.lastVerifiedAt;
  const lastVerifiedAt = lastVerifiedRaw
    ? normalizeIsoDate(lastVerifiedRaw, fallbackIso)
    : undefined;

  const rawReasons = Array.isArray(raw.syncMismatchReasons)
    ? raw.syncMismatchReasons.filter(
        (r): r is string => typeof r === 'string' && r.trim().length > 0
      )
    : prev?.syncMismatchReasons;

  const resolvedListingMissing =
    typeof raw.listingMissingInCloud === 'boolean'
      ? raw.listingMissingInCloud
      : prev?.listingMissingInCloud ?? false;

  const resolvedListingId =
    String(raw.listingId ?? raw.ListingID ?? prev?.listingId ?? '').trim() ||
    buildListingId(resolvedFarmerId, rfid);

  const hasExplicitPrice = raw.price !== undefined || raw.Price !== undefined;
  const resolvedPrice = hasExplicitPrice
    ? parsePrice(raw.price ?? raw.Price, prev?.price ?? 0)
    : prev?.price ?? 0;

  const hasExplicitStatus =
    raw.marketplaceStatus !== undefined || raw.Status !== undefined;
  const resolvedMarketplaceStatus = hasExplicitStatus
    ? normalizeMarketplaceStatus(
        raw.marketplaceStatus ?? raw.Status,
        prev?.marketplaceStatus ?? 'Available'
      )
    : prev?.marketplaceStatus ?? 'Available';

  const rawListedDate = raw.listedDate ?? raw.ListedDate ?? prev?.listedDate;
  const resolvedListedDate = rawListedDate
    ? normalizeIsoDate(rawListedDate, fallbackIso)
    : undefined;

  const resolvedActiveTxId =
    raw.activeTransactionId !== undefined ||
    raw.ActiveTransactionId !== undefined
      ? normalizeNullableString(
          raw.activeTransactionId ?? raw.ActiveTransactionId
        )
      : prev?.activeTransactionId ?? null;

  const resolvedLockedPrice =
    raw.lockedPrice !== undefined || raw.LockedPrice !== undefined
      ? normalizeNullableNumber(raw.lockedPrice ?? raw.LockedPrice)
      : prev?.lockedPrice ?? null;

  const resolvedPaymentExpiresAt =
    raw.paymentExpiresAt !== undefined || raw.PaymentExpiresAt !== undefined
      ? normalizeNullableIsoDate(raw.paymentExpiresAt ?? raw.PaymentExpiresAt)
      : prev?.paymentExpiresAt ?? null;

  const resolvedSaleChannel =
    raw.saleChannel !== undefined || raw.SaleChannel !== undefined
      ? normalizeSaleChannel(raw.saleChannel ?? raw.SaleChannel)
      : prev?.saleChannel ?? null;

  const resolvedSoldTxId =
    raw.soldTransactionId !== undefined || raw.SoldTransactionId !== undefined
      ? normalizeNullableString(raw.soldTransactionId ?? raw.SoldTransactionId)
      : prev?.soldTransactionId ?? null;

  const resolvedSoldAt =
    raw.soldAt !== undefined || raw.SoldAt !== undefined
      ? normalizeNullableIsoDate(raw.soldAt ?? raw.SoldAt)
      : prev?.soldAt ?? null;

  const resolvedOpenRequestCount =
    typeof raw.openRequestCount === 'number'
      ? raw.openRequestCount
      : prev?.openRequestCount;

  const resolvedListingSyncPending =
    options?.listingSyncPending !== undefined
      ? options.listingSyncPending
      : typeof raw.listingSyncPending === 'boolean'
      ? raw.listingSyncPending
      : prev?.listingSyncPending ?? false;

  const resolvedRecordId = options?.recordId ?? raw.recordId ?? prev?.recordId;

  const profile: GoatProfile = {
    RFID_TagID: rfid,
    FarmerID: resolvedFarmerId,
    GoatName: rawName || `Capra-${rfid.slice(-4)}`,
    Breed: rawBreed || 'Unknown',
    Weight: parseWeightKg(raw.Weight ?? raw.weight, prev?.Weight ?? 0),
    Sex: normalizeGoatSex(raw.Sex ?? raw.sex ?? raw.gender, prev?.Sex ?? 'Buck'),
    ImageFile: primaryImage,
    DateRecorded: dateRecorded,
    sync_status: inferredSynced,
    ...(rawBirthdate ? { Birthdate: rawBirthdate } : {}),
    ...(lastSyncedAt ? { lastSyncedAt } : {}),
    ...(lastVerifiedAt ? { lastVerifiedAt } : {}),
    ...(rawDeviceId ? { DeviceID: rawDeviceId } : {}),
    ...(rawHealth ? { HealthNotes: rawHealth } : {}),
    ...(galleryImages.length > 0 ? { GalleryImages: galleryImages } : {}),
    ...(Object.keys(localImages).length > 0 ? { localImages } : {}),
    queueStatus: inferredQueueStatus,
    ...(resolvedRecordId ? { recordId: resolvedRecordId } : {}),
    listingId: resolvedListingId,
    price: resolvedPrice,
    marketplaceStatus: resolvedMarketplaceStatus,
    ...(resolvedListedDate ? { listedDate: resolvedListedDate } : {}),
    activeTransactionId: resolvedActiveTxId,
    lockedPrice: resolvedLockedPrice,
    paymentExpiresAt: resolvedPaymentExpiresAt,
    saleChannel: resolvedSaleChannel,
    soldTransactionId: resolvedSoldTxId,
    soldAt: resolvedSoldAt,
    ...(typeof resolvedOpenRequestCount === 'number'
      ? { openRequestCount: resolvedOpenRequestCount }
      : {}),
    listingSyncPending: resolvedListingSyncPending,
    listingMissingInCloud: resolvedListingMissing,
    ...(rawReasons && rawReasons.length > 0
      ? { syncMismatchReasons: rawReasons }
      : {}),
  };

  return profile;
}

function parseRemoteListingDoc(
  raw: Record<string, unknown>,
  listingId: string,
  fallbackRfid: string
): MarketplaceListing {
  const nowIso = new Date().toISOString();
  const existingRfid =
    typeof raw.RFID_TagID === 'string' ? raw.RFID_TagID.trim() : '';

  return {
    ListingID:
      typeof raw.ListingID === 'string' && raw.ListingID.trim()
        ? raw.ListingID.trim()
        : listingId,
    RFID_TagID: existingRfid || fallbackRfid,
    Price: parsePrice(raw.Price, 0),
    Status: normalizeMarketplaceStatus(raw.Status, 'Available'),
    ListedDate: raw.ListedDate ? normalizeIsoDate(raw.ListedDate, nowIso) : '',
    ActiveTransactionId: normalizeNullableString(raw.ActiveTransactionId),
    LockedPrice: normalizeNullableNumber(raw.LockedPrice),
    PaymentExpiresAt: normalizeNullableIsoDate(raw.PaymentExpiresAt),
    SaleChannel: normalizeSaleChannel(raw.SaleChannel),
    SoldTransactionId: normalizeNullableString(raw.SoldTransactionId),
    SoldAt: normalizeNullableIsoDate(raw.SoldAt),
  };
}

function applyListingFieldsToGoat(
  goat: GoatProfile,
  listing: MarketplaceListing
): GoatProfile {
  return {
    ...goat,
    listingId: listing.ListingID,
    price: listing.Price,
    marketplaceStatus: listing.Status,
    ...(listing.ListedDate ? { listedDate: listing.ListedDate } : {}),
    activeTransactionId: listing.ActiveTransactionId ?? null,
    lockedPrice: listing.LockedPrice ?? null,
    paymentExpiresAt: listing.PaymentExpiresAt ?? null,
    saleChannel: listing.SaleChannel ?? null,
    soldTransactionId: listing.SoldTransactionId ?? null,
    soldAt: listing.SoldAt ?? null,
    listingSyncPending: false,
    listingMissingInCloud: false,
  };
}

/**
 * Strips local-only and marketplace mirror fields, guards against Firestore's
 * 1 MiB document size limit on Spark tier, and avoids clobbering existing remote
 * photos with '' when updating a profile without local images.
 */
function buildFirestoreProfile(
  goat: GoatProfile,
  farmerId: string,
  syncedAtIso: string,
  options: { includeEmptyImage: boolean }
): Partial<LivestockProfile> &
  Pick<
    LivestockProfile,
    | 'RFID_TagID'
    | 'FarmerID'
    | 'GoatName'
    | 'Breed'
    | 'Weight'
    | 'Sex'
    | 'DateRecorded'
    | 'sync_status'
    | 'lastSyncedAt'
  > {
  const orderedAngles: string[] = [];

  if (goat.localImages) {
    for (const angle of CAMERA_ANGLE_ORDER) {
      const uri = goat.localImages[angle];
      if (uri && isCloudStorableImage(uri) && !orderedAngles.includes(uri)) {
        orderedAngles.push(uri);
      }
    }
  }

  if (orderedAngles.length === 0 && Array.isArray(goat.GalleryImages)) {
    for (const uri of goat.GalleryImages) {
      if (isCloudStorableImage(uri) && !orderedAngles.includes(uri)) {
        orderedAngles.push(uri);
      }
    }
  }

  const candidatePrimary =
    (goat.localImages?.Face && isCloudStorableImage(goat.localImages.Face)
      ? goat.localImages.Face
      : undefined) ??
    orderedAngles[0] ??
    (goat.ImageFile && isCloudStorableImage(goat.ImageFile)
      ? goat.ImageFile
      : '');

  const baseDoc: Partial<LivestockProfile> &
    Pick<
      LivestockProfile,
      | 'RFID_TagID'
      | 'FarmerID'
      | 'GoatName'
      | 'Breed'
      | 'Weight'
      | 'Sex'
      | 'DateRecorded'
      | 'sync_status'
      | 'lastSyncedAt'
    > = {
    RFID_TagID: goat.RFID_TagID.trim(),
    FarmerID: farmerId.trim(),
    GoatName: goat.GoatName,
    Breed: goat.Breed,
    Weight: parseWeightKg(goat.Weight, 0),
    Sex: normalizeGoatSex(goat.Sex),
    DateRecorded: goat.DateRecorded,
    sync_status: true,
    lastSyncedAt: syncedAtIso,
    ...(options.includeEmptyImage ? { ImageFile: '' } : {}),
    ...(goat.Birthdate ? { Birthdate: goat.Birthdate } : {}),
    ...(goat.DeviceID ? { DeviceID: goat.DeviceID } : {}),
    ...(goat.HealthNotes ? { HealthNotes: goat.HealthNotes } : {}),
  };

  let runningBytes = utf8ByteLength(JSON.stringify(baseDoc));

  // Always prioritize ImageFile (primary Face photo)
  if (candidatePrimary) {
    const primaryBytes = utf8ByteLength(candidatePrimary) + 16;
    if (runningBytes + primaryBytes <= MAX_FIRESTORE_DOC_BYTES) {
      baseDoc.ImageFile = candidatePrimary;
      runningBytes += primaryBytes;
    } else {
      console.warn(
        `[Firestore] Primary image for ${goat.RFID_TagID} exceeds document size budget (${primaryBytes} B); skipping image upload.`
      );
    }
  }

  // Fit as many multi-angle photos into GalleryImages as fit under the 1 MiB cap.
  if (orderedAngles.length > 0) {
    const fullGalleryBytes = utf8ByteLength(JSON.stringify(orderedAngles)) + 24;
    if (runningBytes + fullGalleryBytes <= MAX_FIRESTORE_DOC_BYTES) {
      baseDoc.GalleryImages = orderedAngles;
    } else {
      const fittedGallery: string[] = [];
      let galleryBytes = 24;

      for (const img of orderedAngles) {
        if (img === baseDoc.ImageFile) continue;
        const imgBytes = utf8ByteLength(img) + 4;
        if (runningBytes + galleryBytes + imgBytes <= MAX_FIRESTORE_DOC_BYTES) {
          fittedGallery.push(img);
          galleryBytes += imgBytes;
        }
      }

      if (fittedGallery.length > 0) {
        baseDoc.GalleryImages = fittedGallery;
      }
    }
  }

  return baseDoc;
}

interface EnsureListingResult {
  listing: MarketplaceListing | null;
  wrote: boolean;
  conflict?: string;
  error?: string;
}

/**
 * Strictly READ-ONLY fetch of Marketplace_Listings/{LIST-FarmerID-RFID} used during
 * cloud reconciliation and verification so deleted listings are never resurrected.
 */
async function fetchRemoteListingReadOnly(
  farmerId: string,
  rfidTagId: string
): Promise<{ listing: MarketplaceListing | null; error?: string }> {
  const listingId = buildListingId(farmerId, rfidTagId);
  const listingRef = doc(collection(db, MARKETPLACE_COLLECTION), listingId);

  try {
    const snap = await withTimeout(
      getDoc(listingRef),
      FIRESTORE_TIMEOUT_MS,
      `Read listing ${listingId}`
    );

    if (!snap.exists()) {
      return { listing: null };
    }

    const raw = snap.data() as Record<string, unknown>;
    const existingRfid =
      typeof raw.RFID_TagID === 'string' ? raw.RFID_TagID.trim() : '';

    if (existingRfid && existingRfid !== rfidTagId) {
      return {
        listing: null,
        error: `Marketplace listing (${listingId}) references mismatched RFID "${existingRfid}".`,
      };
    }

    return {
      listing: parseRemoteListingDoc(raw, listingId, rfidTagId),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[Firestore] Listing read failed for ${listingId}:`, message);
    return {
      listing: null,
      error: `Marketplace listing (${listingId}): ${message}`,
    };
  }
}

/**
 * Writes or updates Marketplace_Listings/{LIST-FarmerID-RFID} ONLY during explicit
 * queue uploads, strictly obeying Pure Online GCash rules:
 * - Creating a listing requires a valid GCash payout config and sets Status = 'Available'
 * - Updating an existing listing ONLY mutates `Price` and ONLY while Status === 'Available'
 * - If the listing is already Pending or Sold in Firestore, returns a `conflict` instead
 *   of attempting a rule-rejected write.
 */
async function ensureRemoteListingForProfile(
  farmerId: string,
  goat: GoatProfile,
  options: {
    allowCreate: boolean;
    explicitUpdate: boolean;
    payoutConfigured: boolean;
  }
): Promise<EnsureListingResult> {
  const rawRfid = goat.RFID_TagID.trim();
  const listingId = buildListingId(farmerId, rawRfid);
  const listingRef = doc(collection(db, MARKETPLACE_COLLECTION), listingId);
  const nowIso = new Date().toISOString();

  try {
    const snap = await withTimeout(
      getDoc(listingRef),
      FIRESTORE_TIMEOUT_MS,
      `Check listing ${listingId}`
    );

    if (!snap.exists()) {
      if (!options.allowCreate) {
        return { listing: null, wrote: false };
      }

      if (!options.payoutConfigured) {
        return {
          listing: null,
          wrote: false,
          error:
            'Configure your GCash payout receiver before publishing marketplace listings.',
        };
      }

      // Client create MUST only include farmer-owned fields and Status: 'Available'
      const newListing: MarketplaceListing = {
        ListingID: listingId,
        RFID_TagID: rawRfid,
        Price: parsePrice(goat.price, 0),
        Status: 'Available',
        ListedDate: goat.listedDate ?? goat.DateRecorded ?? nowIso,
      };

      await withTimeout(
        setDoc(listingRef, newListing),
        FIRESTORE_TIMEOUT_MS,
        `Create listing ${listingId}`
      );

      return { listing: newListing, wrote: true };
    }

    const rawExisting = snap.data() as Record<string, unknown>;
    const existingRfid =
      typeof rawExisting.RFID_TagID === 'string'
        ? rawExisting.RFID_TagID.trim()
        : '';

    if (existingRfid && existingRfid !== rawRfid) {
      return {
        listing: null,
        wrote: false,
        error: `Marketplace listing (${listingId}) references mismatched RFID "${existingRfid}".`,
      };
    }

    const remoteListing = parseRemoteListingDoc(rawExisting, listingId, rawRfid);

    if (!options.explicitUpdate) {
      return { listing: remoteListing, wrote: false };
    }

    const targetPrice = parsePrice(goat.price, 0);

    // Server-managed lock/sale guard: never attempt client writes on Pending or Sold listings
    if (remoteListing.Status !== 'Available') {
      const priceDiffered = Math.abs(remoteListing.Price - targetPrice) > 0.001;
      return {
        listing: remoteListing,
        wrote: false,
        ...(priceDiffered
          ? {
              conflict: `Price edit for ${goat.GoatName} (${rawRfid}) was skipped because the listing is currently ${remoteListing.Status} in the marketplace.`,
            }
          : {}),
      };
    }

    if (Math.abs(remoteListing.Price - targetPrice) > 0.001) {
      // Strictly update ONLY Price so Firestore rules never see Status or server-managed keys
      await withTimeout(
        updateDoc(listingRef, { Price: targetPrice }),
        FIRESTORE_TIMEOUT_MS,
        `Update listing price ${listingId}`
      );

      return {
        listing: {
          ...remoteListing,
          Price: targetPrice,
        },
        wrote: true,
      };
    }

    return { listing: remoteListing, wrote: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[Firestore] Listing sync failed for ${listingId}:`, message);
    return {
      listing: null,
      wrote: false,
      error: `Marketplace listing (${listingId}): ${message}`,
    };
  }
}

interface DatabaseVerificationResult {
  matches: boolean;
  reasons: string[];
}

/**
 * Confirms field-by-field that a local goat profile + marketplace listing
 * exactly matches the live account-scoped documents saved in Firestore.
 */
function verifyGoatAgainstDatabase(
  local: GoatProfile,
  remoteProfile: GoatProfile | undefined,
  remoteListing: MarketplaceListing | null | undefined,
  options: {
    farmerId: string;
    remoteProfileDocId?: string;
    hasPendingQueueItem: boolean;
    listingReadError?: string;
  }
): DatabaseVerificationResult {
  const reasons: string[] = [];

  if (options.hasPendingQueueItem) {
    reasons.push('Local changes waiting to upload');
  }

  if (!remoteProfile) {
    reasons.push('Profile not found in database');
    return { matches: false, reasons };
  }

  const expectedProfileDocId = buildProfileDocId(
    options.farmerId,
    local.RFID_TagID
  );
  if (
    options.remoteProfileDocId !== undefined &&
    options.remoteProfileDocId !== expectedProfileDocId
  ) {
    reasons.push('Profile document ID does not match account-scoped format');
  }

  if (local.RFID_TagID.trim() !== remoteProfile.RFID_TagID.trim()) {
    reasons.push('RFID Tag ID does not match database');
  }
  if (local.FarmerID.trim() !== remoteProfile.FarmerID.trim()) {
    reasons.push('Farmer ID does not match database');
  }
  if (
    normalizeOptionalText(local.GoatName) !==
    normalizeOptionalText(remoteProfile.GoatName)
  ) {
    reasons.push('Goat name does not match database');
  }
  if (
    normalizeOptionalText(local.Breed) !==
    normalizeOptionalText(remoteProfile.Breed)
  ) {
    reasons.push('Breed does not match database');
  }
  if (
    Math.abs(
      parseWeightKg(local.Weight, 0) - parseWeightKg(remoteProfile.Weight, 0)
    ) > 0.001
  ) {
    reasons.push('Weight does not match database');
  }
  if (normalizeGoatSex(local.Sex) !== normalizeGoatSex(remoteProfile.Sex)) {
    reasons.push('Sex does not match database');
  }
  if (
    normalizeOptionalText(local.Birthdate) !==
    normalizeOptionalText(remoteProfile.Birthdate)
  ) {
    reasons.push('Birthdate does not match database');
  }
  if (
    normalizeOptionalText(local.HealthNotes) !==
    normalizeOptionalText(remoteProfile.HealthNotes)
  ) {
    reasons.push('Health notes do not match database');
  }
  if (
    normalizeOptionalText(local.DeviceID) !==
    normalizeOptionalText(remoteProfile.DeviceID)
  ) {
    reasons.push('Device ID does not match database');
  }

  const localPrimaryImg = normalizeOptionalText(local.ImageFile);
  const remotePrimaryImg = normalizeOptionalText(remoteProfile.ImageFile);
  if (localPrimaryImg !== remotePrimaryImg) {
    reasons.push('Primary photo does not match database');
  }

  if (options.listingReadError) {
    reasons.push('Could not verify marketplace listing in database');
  } else if (!remoteListing) {
    reasons.push('Marketplace listing not found in database');
  } else {
    const expectedListingId = buildListingId(options.farmerId, local.RFID_TagID);
    if (remoteListing.ListingID !== expectedListingId) {
      reasons.push('Listing ID does not match database');
    }
    if (remoteListing.RFID_TagID.trim() !== local.RFID_TagID.trim()) {
      reasons.push('Listing RFID does not match database');
    }
    if (
      Math.abs(
        parsePrice(local.price, 0) - parsePrice(remoteListing.Price, 0)
      ) > 0.001
    ) {
      reasons.push('Marketplace price does not match database');
    }
    if (
      normalizeMarketplaceStatus(local.marketplaceStatus, 'Available') !==
      normalizeMarketplaceStatus(remoteListing.Status, 'Available')
    ) {
      reasons.push('Marketplace status does not match database');
    }
  }

  return {
    matches: reasons.length === 0,
    reasons,
  };
}

function markGoatsUnverified(
  goats: GoatProfile[],
  fallbackReason: string
): GoatProfile[] {
  return goats.map((goat) => ({
    ...goat,
    sync_status: false,
    queueStatus: goat.queueStatus === 'failed' ? 'failed' : 'pending',
    syncMismatchReasons:
      goat.syncMismatchReasons && goat.syncMismatchReasons.length > 0
        ? goat.syncMismatchReasons
        : [fallbackReason],
  }));
}

/**
 * Returns true ONLY for genuinely new offline creations that have never been
 * written to Firestore yet. Prevents edits, retries, or legacy failed queue
 * entries from resurrecting goats deleted in Firestore.
 */
function isUnuploadedCreateItem(item: SyncQueueItem): boolean {
  if (item.syncStatus === 'synced') return false;
  if (item.profileUploaded === true) return false;
  if (item.profileUploaded === undefined && item.attempts > 0) return false;
  return (
    (item.operation === 'ble_ingest' || item.operation === 'profile_upsert') &&
    Boolean(item.isCreate)
  );
}

/**
 * Serializes local AsyncStorage read/modify/write cycles to avoid races
 * between manual edits, BLE ingestion, and background cloud sync.
 */
let storageLock: Promise<void> = Promise.resolve();

function withStorageLock<T>(task: () => Promise<T>): Promise<T> {
  const next = storageLock.then(task, task);
  storageLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function loadLocalGoats(
  farmerId: string,
  options?: { markUnverified?: boolean }
): Promise<GoatProfile[]> {
  if (!farmerId) return [];
  try {
    const raw = await AsyncStorage.getItem(inventoryKey(farmerId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as EdgeBleGoatRecord[];
    if (!Array.isArray(parsed)) return [];

    const normalized: GoatProfile[] = [];
    for (const item of parsed) {
      const goat = normalizeGoatRecord(item, farmerId);
      if (goat) normalized.push(goat);
    }

    return options?.markUnverified
      ? markGoatsUnverified(normalized, 'Not yet verified against database')
      : normalized;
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
    const parsed = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed)) return [];

    const normalized: SyncQueueItem[] = [];
    for (const entry of parsed) {
      const rawPayload = (entry.payload ?? {}) as EdgeBleGoatRecord;
      const resolvedFarmer =
        String(entry.FarmerID ?? entry.userId ?? farmerId).trim() || farmerId;
      const collectedAt = normalizeIsoDate(
        entry.collectedAt,
        new Date().toISOString()
      );
      const recordId = String(entry.recordId ?? generateRecordUuid());
      const syncStatus = (entry.syncStatus as RecordSyncStatus) ?? 'pending';
      const operation: SyncQueueOperation =
        entry.operation === 'listing_update'
          ? 'listing_update'
          : entry.operation === 'profile_upsert'
          ? 'profile_upsert'
          : 'ble_ingest';

      const explicitListingUpdate =
        typeof entry.explicitListingUpdate === 'boolean'
          ? entry.explicitListingUpdate
          : operation === 'listing_update';

      const payload = normalizeGoatRecord(rawPayload, resolvedFarmer, {
        fallbackRfid: String(entry.RFID_TagID ?? ''),
        forceSyncStatus: false,
        queueStatus: syncStatus,
        recordId,
        defaultTimestamp: collectedAt,
        listingSyncPending: explicitListingUpdate && syncStatus !== 'synced',
      });

      if (!payload) continue;

      const clearedFields = Array.isArray(entry.clearedFields)
        ? entry.clearedFields.filter(
            (f): f is ClearableProfileField =>
              f === 'Birthdate' || f === 'HealthNotes'
          )
        : undefined;

      normalized.push({
        recordId,
        RFID_TagID: payload.RFID_TagID,
        FarmerID: resolvedFarmer,
        collectedAt,
        operation,
        payload,
        syncStatus,
        attempts: typeof entry.attempts === 'number' ? entry.attempts : 0,
        ...(typeof entry.lastError === 'string'
          ? { lastError: entry.lastError }
          : {}),
        ...(typeof entry.isCreate === 'boolean'
          ? { isCreate: entry.isCreate }
          : {}),
        ...(typeof entry.profileUploaded === 'boolean'
          ? { profileUploaded: entry.profileUploaded }
          : {}),
        ...(typeof entry.recordTelemetry === 'boolean'
          ? { recordTelemetry: entry.recordTelemetry }
          : {}),
        ...(typeof entry.explicitListingUpdate === 'boolean'
          ? { explicitListingUpdate: entry.explicitListingUpdate }
          : {}),
        ...(clearedFields && clearedFields.length > 0 ? { clearedFields } : {}),
      });
    }

    return normalized;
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
let resyncRequested = false;

/**
 * Ingests BLE payload records from the Raspberry Pi 5 kiosk, normalizes them
 * to the canonical LivestockProfile + Marketplace_Listings mirror, queues them
 * offline-first in AsyncStorage, returns immediately so the UI reflects the
 * scan without waiting on Firestore, and runs cloud sync in the background.
 */
export async function ingestBlePayloadToInventory(
  payload: Record<string, unknown>,
  deviceId: string,
  farmerId: string,
  onBackgroundSyncDone?: (result: SyncRunResult) => void
): Promise<SyncRunResult> {
  const isDeltaEnvelope = payload.syncMode === 'delta';
  const incomingRaw: EdgeBleGoatRecord[] = Array.isArray(payload.goats)
    ? (payload.goats as EdgeBleGoatRecord[])
    : Array.isArray(payload.inventory)
    ? (payload.inventory as EdgeBleGoatRecord[])
    : isDeltaEnvelope
    ? []
    : [payload as EdgeBleGoatRecord];

  // 0-change delta sync: skip redundant AsyncStorage rewrites and proceed to cloud verification
  if (incomingRaw.length === 0) {
    return syncPendingRecords(farmerId);
  }

  await withStorageLock(async () => {
    const existingGoats = await loadLocalGoats(farmerId);
    const goatMap = new Map<string, GoatProfile>(
      existingGoats.map((g) => [g.RFID_TagID, g])
    );
    const queue = await loadSyncQueue(farmerId);
    const collectedAt = new Date().toISOString();
    let ingestedCount = 0;

    for (const item of incomingRaw) {
      const rfid = String(item.RFID_TagID ?? item.id ?? item.rfid ?? '').trim();
      if (!rfid || validateRfidTagId(rfid)) continue;

      const hasExplicitPrice =
        item.price !== undefined || item.Price !== undefined;
      const explicitListingUpdate = hasExplicitPrice;

      const recordId = generateRecordUuid();
      const prev = goatMap.get(rfid);

      const goatRecord = normalizeGoatRecord(item, farmerId, {
        fallbackRfid: rfid,
        prev,
        deviceId,
        forceSyncStatus: false,
        queueStatus: 'pending',
        recordId,
        defaultTimestamp: collectedAt,
        listingSyncPending: prev?.listingSyncPending || explicitListingUpdate,
      });

      if (!goatRecord) continue;

      // Always bind imported BLE records to the signed-in farmer account
      goatRecord.FarmerID = farmerId;
      goatRecord.listingId = buildListingId(farmerId, rfid);
      // Never let kiosk payloads override server-managed listing status
      goatRecord.marketplaceStatus = prev?.marketplaceStatus ?? 'Available';
      goatRecord.syncMismatchReasons = [
        'Queued from kiosk — waiting for database sync',
      ];
      goatMap.set(rfid, goatRecord);
      ingestedCount += 1;

      queue.push({
        recordId,
        RFID_TagID: rfid,
        FarmerID: farmerId,
        collectedAt,
        operation: 'ble_ingest',
        payload: goatRecord,
        syncStatus: 'pending',
        attempts: 0,
        isCreate: !prev,
        profileUploaded: false,
        recordTelemetry: true,
        explicitListingUpdate,
      });
    }

    if (ingestedCount === 0) {
      return;
    }

    const updatedGoats = Array.from(goatMap.values()).sort((a, b) =>
      b.DateRecorded.localeCompare(a.DateRecorded)
    );

    await saveLocalGoats(farmerId, updatedGoats);
    await saveSyncQueue(farmerId, queue);
  });

  const [goats, pendingCount, lastSyncedAt] = await Promise.all([
    loadLocalGoats(farmerId),
    getPendingSyncCount(farmerId),
    getLastSuccessfulSync(farmerId),
  ]);

  void syncPendingRecords(farmerId)
    .then((synced) => {
      onBackgroundSyncDone?.(synced);
    })
    .catch((err) => {
      console.warn('[SyncQueue] Background BLE sync failed:', err);
    });

  return { goats, pendingCount, lastSyncedAt, needsReauth: false };
}

/**
 * Primary Net-edge create & edit entry point for both Livestock_Profiles
 * and Marketplace_Listings. Status is strictly server-managed (`Available`
 * on create, locked while `Pending` or `Sold`).
 */
export async function upsertGoatFromApp(
  farmerId: string,
  input: GoatRecordUpsertInput,
  options: { isCreate: boolean; forceListingSave?: boolean }
): Promise<SyncRunResult> {
  const rfid = input.RFID_TagID.trim();
  const rfidError = validateRfidTagId(rfid);
  if (rfidError) {
    throw new Error(rfidError);
  }

  const nextName = input.GoatName.trim() || `Capra-${rfid.slice(-4)}`;
  const nextBreed = input.Breed.trim() || 'Unknown';
  const nextWeight = parseWeightKg(input.Weight, 0);
  const nextSex = normalizeGoatSex(input.Sex, 'Buck');
  const nextBirthdate = input.Birthdate?.trim() ?? '';
  const nextHealthNotes = input.HealthNotes?.trim() ?? '';
  const nextPrice = parsePrice(input.price, 0);

  const skipped = await withStorageLock(async () => {
    const existingGoats = await loadLocalGoats(farmerId);
    const currentQueue = await loadSyncQueue(farmerId);
    const nowIso = new Date().toISOString();

    if (options.isCreate) {
      const duplicate = existingGoats.find(
        (g) => g.RFID_TagID.toLowerCase() === rfid.toLowerCase()
      );
      if (duplicate) {
        throw new Error(
          `A goat with RFID "${duplicate.RFID_TagID}" already exists. Tap its card to edit it.`
        );
      }

      const recordId = generateRecordUuid();
      const newGoat: GoatProfile = {
        RFID_TagID: rfid,
        FarmerID: farmerId,
        GoatName: nextName,
        Breed: nextBreed,
        Weight: nextWeight,
        Sex: nextSex,
        ImageFile: '',
        DateRecorded: nowIso,
        sync_status: false,
        DeviceID: NET_EDGE_DEVICE_ID,
        ...(nextBirthdate ? { Birthdate: nextBirthdate } : {}),
        ...(nextHealthNotes ? { HealthNotes: nextHealthNotes } : {}),
        queueStatus: 'pending',
        recordId,
        listingId: buildListingId(farmerId, rfid),
        price: nextPrice,
        marketplaceStatus: 'Available',
        listedDate: nowIso,
        activeTransactionId: null,
        lockedPrice: null,
        paymentExpiresAt: null,
        saleChannel: null,
        soldTransactionId: null,
        soldAt: null,
        listingSyncPending: true,
        listingMissingInCloud: false,
        syncMismatchReasons: ['Not yet saved in database'],
      };

      const updatedGoats = [newGoat, ...existingGoats].sort((a, b) =>
        b.DateRecorded.localeCompare(a.DateRecorded)
      );

      currentQueue.push({
        recordId,
        RFID_TagID: rfid,
        FarmerID: farmerId,
        collectedAt: nowIso,
        operation: 'profile_upsert',
        payload: newGoat,
        syncStatus: 'pending',
        attempts: 0,
        isCreate: true,
        profileUploaded: false,
        recordTelemetry: true,
        explicitListingUpdate: true,
      });

      await saveLocalGoats(farmerId, updatedGoats);
      await saveSyncQueue(farmerId, currentQueue);
      return false;
    }

    // --- Edit Existing Goat ---
    const target = existingGoats.find((g) => g.RFID_TagID === rfid);
    if (!target) {
      throw new Error(`Goat ${rfid} not found in local inventory.`);
    }

    const prevBirthdate = target.Birthdate?.trim() ?? '';
    const prevHealthNotes = target.HealthNotes?.trim() ?? '';
    const prevPrice = parsePrice(target.price, 0);
    const currentStatus: MarketplaceStatus =
      target.marketplaceStatus ?? 'Available';

    const weightChanged = Math.abs(nextWeight - target.Weight) > 0.001;
    const profileChanged =
      nextName !== target.GoatName ||
      nextBreed !== target.Breed ||
      nextSex !== target.Sex ||
      weightChanged ||
      nextBirthdate !== prevBirthdate ||
      nextHealthNotes !== prevHealthNotes;

    const priceChanged = Math.abs(nextPrice - prevPrice) > 0.001;
    const listingChanged =
      Boolean(options.forceListingSave && target.listingMissingInCloud) ||
      priceChanged;

    // Protect server-managed Pending/Sold listings from price changes
    if (listingChanged && currentStatus !== 'Available') {
      throw new Error(
        `Listing price cannot be changed while this goat is ${currentStatus}.`
      );
    }

    if (!profileChanged && !listingChanged) {
      return true;
    }

    const recordId = generateRecordUuid();
    const listingId = buildListingId(farmerId, rfid);

    // Lightweight path: price-only edit avoids rewriting Livestock_Profiles / photos
    if (!profileChanged && listingChanged) {
      const updatedGoat: GoatProfile = {
        ...target,
        FarmerID: farmerId,
        listingId,
        price: nextPrice,
        listedDate: target.listedDate ?? nowIso,
        listingSyncPending: true,
        sync_status: false,
        queueStatus: 'pending',
        syncMismatchReasons: ['Marketplace price change waiting to sync'],
      };

      const updatedGoats = existingGoats.map((g) =>
        g.RFID_TagID === rfid ? updatedGoat : g
      );

      const dedupedQueue = currentQueue.filter(
        (entry) =>
          !(
            entry.RFID_TagID === rfid &&
            entry.operation === 'listing_update' &&
            entry.syncStatus !== 'synced'
          )
      );

      dedupedQueue.push({
        recordId,
        RFID_TagID: rfid,
        FarmerID: farmerId,
        collectedAt: nowIso,
        operation: 'listing_update',
        payload: updatedGoat,
        syncStatus: 'pending',
        attempts: 0,
        explicitListingUpdate: true,
      });

      await saveLocalGoats(farmerId, updatedGoats);
      await saveSyncQueue(farmerId, dedupedQueue);
      return false;
    }

    // Profile changed (with or without price change)
    const clearedThisEdit = new Set<ClearableProfileField>();
    if (!nextBirthdate && prevBirthdate) clearedThisEdit.add('Birthdate');
    if (!nextHealthNotes && prevHealthNotes) clearedThisEdit.add('HealthNotes');

    const updatedGoat: GoatProfile = {
      ...target,
      FarmerID: farmerId,
      GoatName: nextName,
      Breed: nextBreed,
      Weight: nextWeight,
      Sex: nextSex,
      listingId,
      price: listingChanged ? nextPrice : prevPrice,
      listedDate: target.listedDate ?? nowIso,
      listingSyncPending: target.listingSyncPending || listingChanged,
      sync_status: false,
      queueStatus: 'pending',
      recordId,
      syncMismatchReasons: ['Profile changes waiting to sync'],
    };

    if (nextBirthdate) {
      updatedGoat.Birthdate = nextBirthdate;
    } else {
      delete updatedGoat.Birthdate;
    }

    if (nextHealthNotes) {
      updatedGoat.HealthNotes = nextHealthNotes;
    } else {
      delete updatedGoat.HealthNotes;
    }

    // Collapse prior unsynced profile_upsert entries for this RFID into one upload
    let mergedIsCreate = false;
    let mergedProfileUploaded = false;
    let mergedRecordTelemetry = weightChanged;
    let mergedExplicitListing = listingChanged;
    const mergedCleared = new Set<ClearableProfileField>(clearedThisEdit);

    const nextQueue = currentQueue.filter((entry) => {
      if (
        entry.RFID_TagID === rfid &&
        entry.operation === 'profile_upsert' &&
        entry.syncStatus !== 'synced'
      ) {
        if (entry.isCreate) mergedIsCreate = true;
        if (entry.profileUploaded) mergedProfileUploaded = true;
        if (entry.recordTelemetry) mergedRecordTelemetry = true;
        if (entry.explicitListingUpdate) mergedExplicitListing = true;
        if (entry.clearedFields) {
          for (const field of entry.clearedFields) {
            mergedCleared.add(field);
          }
        }
        return false;
      }
      if (
        listingChanged &&
        entry.RFID_TagID === rfid &&
        entry.operation === 'listing_update' &&
        entry.syncStatus !== 'synced'
      ) {
        mergedExplicitListing = true;
        return false;
      }
      return true;
    });

    if (nextBirthdate) mergedCleared.delete('Birthdate');
    if (nextHealthNotes) mergedCleared.delete('HealthNotes');

    const clearedFields = Array.from(mergedCleared);

    nextQueue.push({
      recordId,
      RFID_TagID: rfid,
      FarmerID: farmerId,
      collectedAt: nowIso,
      operation: 'profile_upsert',
      payload: updatedGoat,
      syncStatus: 'pending',
      attempts: 0,
      isCreate: mergedIsCreate,
      profileUploaded: mergedProfileUploaded,
      recordTelemetry: mergedRecordTelemetry,
      explicitListingUpdate: mergedExplicitListing,
      ...(clearedFields.length > 0 ? { clearedFields } : {}),
    });

    const updatedGoats = existingGoats.map((g) =>
      g.RFID_TagID === rfid ? updatedGoat : g
    );

    await saveLocalGoats(farmerId, updatedGoats);
    await saveSyncQueue(farmerId, nextQueue);
    return false;
  });

  if (skipped) {
    const [goats, pendingCount, lastSyncedAt] = await Promise.all([
      loadLocalGoats(farmerId),
      getPendingSyncCount(farmerId),
      getLastSuccessfulSync(farmerId),
    ]);
    return { goats, pendingCount, lastSyncedAt, needsReauth: false };
  }

  return syncPendingRecords(farmerId);
}

/**
 * Updates only a goat's Marketplace_Listings Price offline-first.
 * Listing Status is strictly server-managed.
 */
export async function updateGoatMarketplaceListing(
  farmerId: string,
  rfidTagId: string,
  input: MarketplaceListingUpdateInput
): Promise<SyncRunResult> {
  const localGoats = await loadLocalGoats(farmerId);
  const target = localGoats.find((g) => g.RFID_TagID === rfidTagId.trim());
  if (!target) {
    throw new Error(`Goat ${rfidTagId.trim()} not found in local inventory.`);
  }

  const currentStatus: MarketplaceStatus =
    target.marketplaceStatus ?? 'Available';
  if (currentStatus !== 'Available') {
    throw new Error(
      `Listing price cannot be edited while this goat is ${currentStatus}.`
    );
  }

  return upsertGoatFromApp(
    farmerId,
    {
      RFID_TagID: target.RFID_TagID,
      GoatName: target.GoatName,
      Breed: target.Breed,
      Weight: target.Weight,
      Sex: target.Sex,
      Birthdate: target.Birthdate,
      HealthNotes: target.HealthNotes,
      price: input.price,
    },
    { isCreate: false, forceListingSave: true }
  );
}

/**
 * Synchronizes all `pending` and `failed` queue records to Firestore's
 * `Livestock_Profiles/{FarmerID}-{RFID_TagID}`, `telemetry_logs`, and
 * `Marketplace_Listings/LIST-{FarmerID}-{RFID_TagID}`, prunes local records
 * deleted in Firestore, surfaces server-lock conflicts cleanly, and verifies
 * every remaining goat field-by-field before marking it `Synced`.
 */
export function syncPendingRecords(farmerId: string): Promise<SyncRunResult> {
  if (activeSyncPromise) {
    resyncRequested = true;
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    let result = await runSyncInternal(farmerId);
    while (resyncRequested) {
      resyncRequested = false;
      result = await runSyncInternal(farmerId);
    }
    return result;
  })().finally(() => {
    activeSyncPromise = null;
    resyncRequested = false;
  });

  return activeSyncPromise;
}

async function runSyncInternal(farmerId: string): Promise<SyncRunResult> {
  // Recover any records left in 'syncing' from an interrupted upload or app kill
  const { localGoats, queue: recoveredQueue, lastSyncedAt } =
    await withStorageLock(async () => {
      const goats = await loadLocalGoats(farmerId);
      let currentQueue = await loadSyncQueue(farmerId);
      const lastSync = await getLastSuccessfulSync(farmerId);

      let recovered = false;
      currentQueue = currentQueue.map((item) => {
        if (item.syncStatus === 'syncing') {
          recovered = true;
          return { ...item, syncStatus: 'pending' as RecordSyncStatus };
        }
        return item;
      });
      if (recovered) {
        await saveSyncQueue(farmerId, currentQueue);
      }

      return {
        localGoats: goats,
        queue: currentQueue,
        lastSyncedAt: lastSync,
      };
    });

  const countUnsynced = (list: SyncQueueItem[]) =>
    list.filter((i) => i.syncStatus !== 'synced').length;

  const netState = await NetInfo.fetch();
  if (!hasRealInternet(netState)) {
    const unverifiedGoats = markGoatsUnverified(
      localGoats,
      'Offline — cannot verify against database'
    );
    return {
      goats: unverifiedGoats,
      pendingCount: countUnsynced(recoveredQueue),
      lastSyncedAt,
      needsReauth: false,
    };
  }

  // 1. Ensure Firebase Auth ID token is available before reading/writing Firestore
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== farmerId) {
    return {
      goats: markGoatsUnverified(
        localGoats,
        'Sign in required to verify against database'
      ),
      pendingCount: countUnsynced(recoveredQueue),
      lastSyncedAt,
      needsReauth: true,
      error: 'Session expired on server. Sign in again to upload pending records.',
    };
  }

  try {
    await withTimeout(
      currentUser.getIdToken(),
      FIRESTORE_TIMEOUT_MS,
      'Auth token check'
    );
  } catch (err) {
    const revoked = isAuthRevokedError(err);
    return {
      goats: markGoatsUnverified(
        localGoats,
        'Could not authenticate with database'
      ),
      pendingCount: countUnsynced(recoveredQueue),
      lastSyncedAt,
      needsReauth: revoked,
      error: revoked
        ? 'Your session was revoked. Sign in again to sync your saved records.'
        : 'Could not refresh auth token. Will retry automatically.',
    };
  }

  // 1b. Check live GCash payout configuration once before publishing any listings
  const payoutSettings = await fetchGcashPayoutSettings(farmerId);
  const payoutConfigured = Boolean(payoutSettings);

  // 2. Upload pending & failed queue items in FIFO order without resurrecting deleted docs
  const profilesCol = collection(db, LIVESTOCK_COLLECTION);
  const itemsToUpload = recoveredQueue.filter(
    (item) => item.syncStatus === 'pending' || item.syncStatus === 'failed'
  );

  let uploadedAny = false;
  let lastUploadError: string | undefined;
  const conflicts: string[] = [];
  const deletedInCloudRfids = new Set<string>();

  for (const item of itemsToUpload) {
    const operation: SyncQueueOperation = item.operation ?? 'ble_ingest';
    const profileDocId = buildProfileDocId(farmerId, item.RFID_TagID);
    const profileRef = doc(profilesCol, profileDocId);

    // Drop follow-up edits if an earlier item already discovered this goat was deleted in Firestore
    if (
      deletedInCloudRfids.has(item.RFID_TagID) &&
      !isUnuploadedCreateItem(item)
    ) {
      await withStorageLock(async () => {
        const q = await loadSyncQueue(farmerId);
        await saveSyncQueue(
          farmerId,
          q.filter((entry) => entry.recordId !== item.recordId)
        );
      });
      continue;
    }

    const hasLaterPendingListingEdit = await withStorageLock(async () => {
      const q = await loadSyncQueue(farmerId);
      const itemIdx = q.findIndex((entry) => entry.recordId === item.recordId);
      const laterExists =
        itemIdx !== -1 &&
        q.some(
          (entry, idx) =>
            idx > itemIdx &&
            entry.RFID_TagID === item.RFID_TagID &&
            (entry.operation === 'listing_update' ||
              Boolean(entry.explicitListingUpdate)) &&
            entry.syncStatus !== 'synced'
        );

      const updated = q.map((entry) =>
        entry.recordId === item.recordId
          ? { ...entry, syncStatus: 'syncing' as RecordSyncStatus }
          : entry
      );
      await saveSyncQueue(farmerId, updated);
      return laterExists;
    });

    try {
      const nowIso = new Date().toISOString();
      const canCreateMissingProfile = isUnuploadedCreateItem(item);

      // Guard against resurrecting a goat that was deleted in Firestore
      if (!canCreateMissingProfile) {
        const existingSnap = await withTimeout(
          getDoc(profileRef),
          FIRESTORE_TIMEOUT_MS,
          `Verify profile ${profileDocId} exists`
        );

        if (!existingSnap.exists()) {
          deletedInCloudRfids.add(item.RFID_TagID);
          await withStorageLock(async () => {
            const q = await loadSyncQueue(farmerId);
            const remaining = q.filter(
              (entry) =>
                !(
                  entry.RFID_TagID === item.RFID_TagID &&
                  !isUnuploadedCreateItem(entry)
                )
            );
            await saveSyncQueue(farmerId, remaining);

            const hasNewCreate = remaining.some(
              (entry) =>
                entry.RFID_TagID === item.RFID_TagID &&
                isUnuploadedCreateItem(entry)
            );
            if (!hasNewCreate) {
              const currentGoats = await loadLocalGoats(farmerId);
              await saveLocalGoats(
                farmerId,
                currentGoats.filter((g) => g.RFID_TagID !== item.RFID_TagID)
              );
            }
          });
          continue;
        }
      }

      if (operation === 'listing_update') {
        const listingResult = await ensureRemoteListingForProfile(
          farmerId,
          item.payload,
          {
            allowCreate: true,
            explicitUpdate: true,
            payoutConfigured,
          }
        );

        if (listingResult.error || !listingResult.listing) {
          throw new Error(
            listingResult.error ?? 'Failed to update marketplace listing.'
          );
        }

        if (listingResult.conflict) {
          conflicts.push(listingResult.conflict);
        }

        const resolvedListing = listingResult.listing;

        await withStorageLock(async () => {
          const q = await loadSyncQueue(farmerId);
          const remaining = q.filter(
            (entry) => entry.recordId !== item.recordId
          );
          await saveSyncQueue(farmerId, remaining);

          const hasPendingListingUpdate = remaining.some(
            (entry) =>
              entry.RFID_TagID === item.RFID_TagID &&
              (entry.operation === 'listing_update' ||
                Boolean(entry.explicitListingUpdate)) &&
              entry.syncStatus !== 'synced'
          );

          const currentGoats = await loadLocalGoats(farmerId);
          const updatedGoats = currentGoats.map((g) => {
            if (g.RFID_TagID !== item.RFID_TagID) return g;

            return {
              ...(!hasPendingListingUpdate
                ? applyListingFieldsToGoat(g, resolvedListing)
                : g),
              // Leave sync_status=false until Step 3+4 reads back and verifies Firestore
              sync_status: false,
              lastSyncedAt: nowIso,
            };
          });
          await saveLocalGoats(farmerId, updatedGoats);
        });

        uploadedAny = true;
        continue;
      }

      // Operations: 'ble_ingest' | 'profile_upsert'
      const firestoreProfile = buildFirestoreProfile(
        item.payload,
        farmerId,
        nowIso,
        {
          includeEmptyImage: Boolean(item.isCreate),
        }
      );

      const writePayload: Record<string, unknown> = { ...firestoreProfile };
      if (item.clearedFields && item.clearedFields.length > 0) {
        for (const field of item.clearedFields) {
          writePayload[field] = deleteField();
        }
      }

      // 2a. Create or update account-scoped Livestock_Profiles/{FarmerID}-{RFID_TagID}
      console.log('[UploadDebug]', {
        authUid: auth.currentUser?.uid,
        farmerId,
        profileDocId,
        rfid: firestoreProfile.RFID_TagID,
        payoutConfigured,
      });

      await withTimeout(
        setDoc(profileRef, writePayload, { merge: true }),
        FIRESTORE_TIMEOUT_MS,
        `Upload profile ${profileDocId}`
      );

      // Mark profileUploaded=true immediately so retries cannot resurrect if deleted in DB
      await withStorageLock(async () => {
        const q = await loadSyncQueue(farmerId);
        await saveSyncQueue(
          farmerId,
          q.map((entry) =>
            entry.recordId === item.recordId
              ? { ...entry, profileUploaded: true }
              : entry
          )
        );
      });

      // 2b. Write idempotent weight telemetry entry on creates, BLE syncs, or weight changes
      const shouldRecordTelemetry = item.recordTelemetry !== false;
      if (shouldRecordTelemetry) {
        const telemetryRef = doc(
          collection(profileRef, TELEMETRY_SUBCOLLECTION),
          item.recordId
        );
        await withTimeout(
          setDoc(
            telemetryRef,
            {
              weight: firestoreProfile.Weight,
              recordedAt:
                operation === 'profile_upsert' && !item.isCreate
                  ? nowIso
                  : firestoreProfile.DateRecorded,
              syncedAt: nowIso,
              deviceId:
                firestoreProfile.DeviceID ||
                (operation === 'profile_upsert'
                  ? NET_EDGE_DEVICE_ID
                  : 'RASPBERRY-PI-KIOSK'),
            },
            { merge: true }
          ),
          FIRESTORE_TIMEOUT_MS,
          `Write telemetry ${item.recordId}`
        );
      }

      // 2c. Create or explicitly update Marketplace_Listings/LIST-{FarmerID}-{RFID_TagID}
      const allowListingCreate =
        Boolean(item.isCreate) || Boolean(item.explicitListingUpdate);

      const listingResult = await ensureRemoteListingForProfile(
        farmerId,
        item.payload,
        {
          allowCreate: allowListingCreate && !hasLaterPendingListingEdit,
          explicitUpdate:
            Boolean(item.explicitListingUpdate) && !hasLaterPendingListingEdit,
          payoutConfigured,
        }
      );

      if (listingResult.error) {
        throw new Error(listingResult.error);
      }

      if (listingResult.conflict) {
        conflicts.push(listingResult.conflict);
      }

      const resolvedListing = listingResult.listing;

      // 2d. Prune uploaded item from queue; Step 3+4 verifies against DB before marking sync_status=true
      await withStorageLock(async () => {
        const q = await loadSyncQueue(farmerId);
        const remaining = q.filter((entry) => entry.recordId !== item.recordId);
        await saveSyncQueue(farmerId, remaining);

        const hasPendingListingUpdate = remaining.some(
          (entry) =>
            entry.RFID_TagID === firestoreProfile.RFID_TagID &&
            (entry.operation === 'listing_update' ||
              Boolean(entry.explicitListingUpdate)) &&
            entry.syncStatus !== 'synced'
        );

        const currentGoats = await loadLocalGoats(farmerId);
        const updatedGoats = currentGoats.map((g) => {
          if (g.RFID_TagID !== firestoreProfile.RFID_TagID) return g;

          const shouldUpdateProfile =
            !g.recordId || g.recordId === item.recordId;

          let nextRecord: GoatProfile = {
            ...g,
            ...(shouldUpdateProfile
              ? {
                  ...firestoreProfile,
                  ImageFile: firestoreProfile.ImageFile || g.ImageFile,
                  GalleryImages:
                    firestoreProfile.GalleryImages ?? g.GalleryImages,
                }
              : {}),
            localImages: g.localImages,
            sync_status: false,
            lastSyncedAt: nowIso,
          };

          if (!hasPendingListingUpdate && resolvedListing) {
            nextRecord = applyListingFieldsToGoat(nextRecord, resolvedListing);
          }

          if (shouldUpdateProfile && item.clearedFields) {
            for (const field of item.clearedFields) {
              delete nextRecord[field];
            }
          }

          return nextRecord;
        });
        await saveLocalGoats(farmerId, updatedGoats);
      });

      uploadedAny = true;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Firestore write failed';
      lastUploadError = message;
      console.warn(
        `[SyncQueue] Failed to upload ${operation} for ${profileDocId} (${item.recordId}):`,
        message
      );

      await withStorageLock(async () => {
        const q = await loadSyncQueue(farmerId);
        const updated = q.map((entry) =>
          entry.recordId === item.recordId
            ? {
                ...entry,
                syncStatus: 'failed' as RecordSyncStatus,
                attempts: entry.attempts + 1,
                lastError: message,
              }
            : entry
        );
        await saveSyncQueue(farmerId, updated);

        const currentGoats = await loadLocalGoats(farmerId);
        const updatedGoats = currentGoats.map((g) =>
          g.RFID_TagID === item.RFID_TagID &&
          (g.recordId === item.recordId || operation === 'listing_update')
            ? {
                ...g,
                sync_status: false,
                queueStatus: 'failed' as RecordSyncStatus,
                syncMismatchReasons: [message],
              }
            : g
        );
        await saveLocalGoats(farmerId, updatedGoats);
      });
    }
  }

  // 3. Strictly READ-ONLY pull of live Firestore Livestock_Profiles + Marketplace_Listings
  let remotePullSucceeded = false;
  const remoteProfileMap = new Map<string, GoatProfile>();
  const remoteProfileDocIdMap = new Map<string, string>();
  const remoteListingMap = new Map<
    string,
    { listing: MarketplaceListing | null; error?: string }
  >();

  try {
    const farmerQuery = query(profilesCol, where('FarmerID', '==', farmerId));
    const snapshot = await withTimeout(
      getDocs(farmerQuery),
      FIRESTORE_TIMEOUT_MS,
      'Fetch farmer livestock profiles'
    );

    const baseRemoteGoats: GoatProfile[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as EdgeBleGoatRecord;
      const normalized = normalizeGoatRecord(data, farmerId, {
        fallbackRfid: extractRfidFromProfileDocId(docSnap.id, farmerId),
        forceSyncStatus: false,
        queueStatus: 'pending',
        listingSyncPending: false,
      });
      if (!normalized) return;

      const expectedDocId = buildProfileDocId(farmerId, normalized.RFID_TagID);
      const isCanonicalDoc = docSnap.id === expectedDocId;
      const existingDocId = remoteProfileDocIdMap.get(normalized.RFID_TagID);

      // Prefer the canonical {FarmerID}-{RFID_TagID} doc if a legacy doc also exists
      if (isCanonicalDoc || !existingDocId) {
        remoteProfileDocIdMap.set(normalized.RFID_TagID, docSnap.id);
        remoteProfileMap.set(normalized.RFID_TagID, normalized);
        const existingIdx = baseRemoteGoats.findIndex(
          (g) => g.RFID_TagID === normalized.RFID_TagID
        );
        if (existingIdx !== -1) {
          baseRemoteGoats[existingIdx] = normalized;
        } else {
          baseRemoteGoats.push(normalized);
        }
      }
    });

    // Concurrently read Marketplace_Listings/LIST-{FarmerID}-{RFID_TagID} without mutating anything
    const listingResults = await Promise.all(
      baseRemoteGoats.map((goat) =>
        fetchRemoteListingReadOnly(farmerId, goat.RFID_TagID)
      )
    );

    baseRemoteGoats.forEach((goat, idx) => {
      const result = listingResults[idx];
      remoteListingMap.set(goat.RFID_TagID, result);
      if (result.error && !lastUploadError) {
        lastUploadError = result.error;
      }
    });

    remotePullSucceeded = true;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not read cloud inventory';
    console.warn('[Firestore] Remote pull failed:', message);
    if (!lastUploadError) {
      lastUploadError = `Could not verify against database: ${message}`;
    }
  }

  // 4. Authoritative reconciliation: remove cloud-deleted goats & verify every detail against DB
  const finalState = await withStorageLock(async () => {
    const currentGoats = await loadLocalGoats(farmerId);
    let currentQueue = await loadSyncQueue(farmerId);
    const verifiedAtIso = new Date().toISOString();

    if (!remotePullSucceeded) {
      const unverified = markGoatsUnverified(
        currentGoats,
        'Could not verify against database'
      );
      await saveLocalGoats(farmerId, unverified);
      return {
        goats: unverified,
        pendingCount: countUnsynced(currentQueue),
        lastSyncedAt,
      };
    }

    // Prune stale edit/listing queue entries for goats that no longer exist in Firestore
    const prunedQueue = currentQueue.filter((entry) => {
      if (entry.syncStatus === 'synced') return false;
      if (remoteProfileMap.has(entry.RFID_TagID)) return true;
      return isUnuploadedCreateItem(entry);
    });
    if (prunedQueue.length !== currentQueue.length) {
      currentQueue = prunedQueue;
      await saveSyncQueue(farmerId, currentQueue);
    }

    const unsyncedRfids = new Set(
      currentQueue
        .filter((i) => i.syncStatus !== 'synced')
        .map((i) => i.RFID_TagID)
    );
    const pendingNewCreateRfids = new Set(
      currentQueue
        .filter((i) => isUnuploadedCreateItem(i))
        .map((i) => i.RFID_TagID)
    );

    const localGoatMap = new Map<string, GoatProfile>(
      currentGoats.map((g) => [g.RFID_TagID, g])
    );
    const mergedMap = new Map<string, GoatProfile>();

    // 4a. Reconcile every goat present in Firestore and verify field-by-field
    for (const [rfid, remoteProfile] of remoteProfileMap.entries()) {
      const localExisting = localGoatMap.get(rfid);
      const listingFetch = remoteListingMap.get(rfid);
      const remoteListing = listingFetch?.listing ?? null;
      const listingReadError = listingFetch?.error;
      const hasPending = unsyncedRfids.has(rfid);

      let candidate: GoatProfile;

      if (!hasPending) {
        // Keep local primary image if it was too large to upload so verification honestly flags mismatch
        const hadUnuploadedLocalImage =
          Boolean(localExisting?.ImageFile) &&
          !remoteProfile.ImageFile &&
          localExisting?.DateRecorded === remoteProfile.DateRecorded;

        const preserveLocalImages =
          localExisting?.localImages &&
          remoteProfile.DateRecorded === localExisting.DateRecorded
            ? localExisting.localImages
            : remoteProfile.localImages;

        const baseCandidate: GoatProfile = {
          ...remoteProfile,
          ImageFile: hadUnuploadedLocalImage
            ? localExisting!.ImageFile
            : remoteProfile.ImageFile,
          ...(preserveLocalImages ? { localImages: preserveLocalImages } : {}),
          ...(typeof localExisting?.openRequestCount === 'number'
            ? { openRequestCount: localExisting.openRequestCount }
            : {}),
        };

        candidate = remoteListing
          ? applyListingFieldsToGoat(baseCandidate, remoteListing)
          : {
              ...baseCandidate,
              listingId: buildListingId(farmerId, rfid),
              price: 0,
              marketplaceStatus: 'Available',
              activeTransactionId: null,
              lockedPrice: null,
              paymentExpiresAt: null,
              saleChannel: null,
              soldTransactionId: null,
              soldAt: null,
              listingSyncPending: false,
              listingMissingInCloud: !listingReadError,
            };
      } else {
        // Preserve unsent local edits while mirroring authoritative server-managed fields
        candidate = {
          ...(localExisting ?? remoteProfile),
          ...(remoteListing
            ? {
                marketplaceStatus: remoteListing.Status,
                activeTransactionId: remoteListing.ActiveTransactionId ?? null,
                lockedPrice: remoteListing.LockedPrice ?? null,
                paymentExpiresAt: remoteListing.PaymentExpiresAt ?? null,
                saleChannel: remoteListing.SaleChannel ?? null,
                soldTransactionId: remoteListing.SoldTransactionId ?? null,
                soldAt: remoteListing.SoldAt ?? null,
              }
            : {}),
          listingMissingInCloud: !remoteListing && !listingReadError,
        };
      }

      const verification = verifyGoatAgainstDatabase(
        candidate,
        remoteProfile,
        remoteListing,
        {
          farmerId,
          remoteProfileDocId: remoteProfileDocIdMap.get(rfid),
          hasPendingQueueItem: hasPending,
          listingReadError,
        }
      );

      if (verification.matches) {
        const verifiedGoat: GoatProfile = {
          ...candidate,
          sync_status: true,
          queueStatus: 'synced',
          lastVerifiedAt: verifiedAtIso,
        };
        delete verifiedGoat.syncMismatchReasons;
        mergedMap.set(rfid, verifiedGoat);
      } else {
        mergedMap.set(rfid, {
          ...candidate,
          sync_status: false,
          queueStatus:
            candidate.queueStatus === 'failed' ? 'failed' : 'pending',
          syncMismatchReasons: verification.reasons,
        });
      }
    }

    // 4b. Retain ONLY genuinely new offline creations that have never been uploaded yet.
    // All other local goats missing from Firestore are automatically deleted.
    for (const rfid of pendingNewCreateRfids) {
      if (mergedMap.has(rfid)) continue;
      const localExisting = localGoatMap.get(rfid);
      if (!localExisting) continue;

      mergedMap.set(rfid, {
        ...localExisting,
        sync_status: false,
        queueStatus:
          localExisting.queueStatus === 'failed' ? 'failed' : 'pending',
        syncMismatchReasons:
          localExisting.syncMismatchReasons &&
          localExisting.syncMismatchReasons.length > 0
            ? localExisting.syncMismatchReasons
            : ['Not yet saved in database'],
      });
    }

    const mergedGoats = Array.from(mergedMap.values()).sort((a, b) =>
      b.DateRecorded.localeCompare(a.DateRecorded)
    );
    await saveLocalGoats(farmerId, mergedGoats);

    const remainingPending = countUnsynced(currentQueue);
    let updatedLastSync = lastSyncedAt;

    if (remainingPending === 0 && (remotePullSucceeded || uploadedAny)) {
      updatedLastSync = verifiedAtIso;
      await setLastSuccessfulSync(farmerId, updatedLastSync);
    }

    return {
      goats: mergedGoats,
      pendingCount: remainingPending,
      lastSyncedAt: updatedLastSync,
    };
  });

  return {
    goats: finalState.goats,
    pendingCount: finalState.pendingCount,
    lastSyncedAt: finalState.lastSyncedAt,
    needsReauth: false,
    error: lastUploadError,
    ...(conflicts.length > 0 ? { conflicts } : {}),
  };
}