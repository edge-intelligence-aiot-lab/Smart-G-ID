// smartgid-app/src/types/goat.ts

export const PAYMENT_LOCK_DEFAULT_MINUTES = 120; // 2 hours
export const PAYMENT_LOCK_DEV_MINUTES = 2; // Quick expiry window for dev/testing

export type CameraAngle = 'Face' | 'LeftSide' | 'RightSide' | 'Rear';

export const CAMERA_ANGLE_ORDER: CameraAngle[] = [
  'Face',
  'LeftSide',
  'RightSide',
  'Rear',
];

export type GoatSex = 'Male' | 'Female' | 'Buck' | 'Doe' | 'Wether';

export const GOAT_SEX_OPTIONS: readonly GoatSex[] = [
  'Male',
  'Female',
  'Buck',
  'Doe',
  'Wether',
] as const;

export type MarketplaceStatus = 'Available' | 'Sold' | 'Pending';

export const MARKETPLACE_STATUS_OPTIONS: readonly MarketplaceStatus[] = [
  'Available',
  'Pending',
  'Sold',
] as const;

export type SaleChannel = 'online_portal' | 'direct_farmer';

export type TransactionStatus =
  | 'requested'
  | 'awaiting_payment'
  | 'paid'
  | 'completed'
  | 'declined'
  | 'cancelled'
  | 'expired';

export const TRANSACTION_STATUS_OPTIONS: readonly TransactionStatus[] = [
  'requested',
  'awaiting_payment',
  'paid',
  'completed',
  'declined',
  'cancelled',
  'expired',
] as const;

export type PaymentProvider =
  | 'simulated_gcash'
  | 'simulated_maya'
  | 'simulated_bank'
  | 'direct_cash';

export type PayoutMethod = 'GCash' | 'Maya' | 'Bank';

export interface FarmerPayoutSettings {
  FarmerID: string;
  Method: PayoutMethod;
  AccountName: string;
  AccountNumber: string;
  BankName?: string;
  UpdatedAt: string;
}

export interface Buyer {
  BuyerID: string;
  FullName: string;
  Email: string;
  ContactNumber: string;
  Location: string;
  CreatedAt: string;
  UpdatedAt: string;
}

export type RecordSyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export type SyncQueueOperation =
  | 'ble_ingest'
  | 'profile_upsert'
  | 'listing_update';

export type ClearableProfileField = 'Birthdate' | 'HealthNotes';

/**
 * Canonical Firestore document contract for Livestock_Profiles/{FarmerID}-{RFID_TagID}
 * (matches cloud-edge database.ts).
 */
export interface LivestockProfile {
  RFID_TagID: string; // Raw physical RFID tag (unique per FarmerID; Firestore doc ID is `{FarmerID}-{RFID_TagID}`)
  FarmerID: string;
  GoatName: string;
  Breed: string;
  Weight: number; // in kilograms (kg)
  Sex: GoatSex;
  Birthdate?: string; // ISO 8601 string or YYYY-MM-DD
  ImageFile: string; // Base64 Data URI (Spark tier) or Firebase Storage URL
  DateRecorded: string; // Timestamp of scale reading (ISO 8601)
  sync_status: boolean; // true = confirmed matching live database, false = not synced
  lastSyncedAt?: string;
  DeviceID?: string; // ESP32-S3, Raspberry Pi Node ID, or NET-EDGE-APP
  HealthNotes?: string;
  GalleryImages?: string[]; // Multi-angle gallery images (ordered by CAMERA_ANGLE_ORDER)
}

/**
 * Canonical Firestore document contract for Marketplace_Listings/LIST-{FarmerID}-{RFID_TagID}
 * (matches cloud-edge database.ts).
 */
export interface MarketplaceListing {
  ListingID: string; // `LIST-{FarmerID}-{RFID_TagID}`
  RFID_TagID: string; // Raw physical RFID tag
  Price: number;
  Status: MarketplaceStatus;
  ListedDate?: string;
  /** Optional per-goat override allowing the farmer to disable online checkout for this listing */
  AllowOnlinePayment?: boolean;
  /** Server-managed: ID of the currently approved transaction holding a payment lock */
  ActiveTransactionId?: string | null;
  /** Server-managed: Agreed price frozen when the farmer approved online payment */
  LockedPrice?: number | null;
  /** Server-managed: ISO timestamp when the active payment lock expires */
  PaymentExpiresAt?: string | null;
  /** Server-managed: Channel through which the goat was sold */
  SaleChannel?: SaleChannel | null;
  /** Server-managed: ID of the finalized winning transaction */
  SoldTransactionId?: string | null;
  /** Server-managed: ISO timestamp when the sale was finalized */
  SoldAt?: string | null;
}

/**
 * Canonical Firestore document contract for Transactions/{transactionId}
 * (matches cloud-edge database.ts).
 */
export interface Transaction {
  TransactionID: string;
  ListingID: string; // `LIST-{FarmerID}-{RFID_TagID}`
  ProfileDocID: string; // `{FarmerID}-{RFID_TagID}`
  FarmerID: string;
  RFID_TagID: string;
  /** Firebase Auth UID of buyer, or `null` for external/walk-in direct sales */
  BuyerID: string | null;
  BuyerName: string;
  BuyerPhone: string;
  BuyerEmail?: string;
  BuyerLocation?: string;
  BuyerMessage?: string;
  SaleChannel: SaleChannel;
  Status: TransactionStatus;
  ListedPrice: number;
  AgreedPrice: number;
  GoatNameSnapshot: string;
  WeightSnapshot?: number;
  ImageSnapshot?: string;
  /** Farmer lead-tracking toggle inside net-edge */
  FarmerContacted?: boolean;
  FarmerContactedAt?: string | null;
  PaymentProvider?: PaymentProvider | null;
  PaymentReference?: string | null;
  PaymentExpiresAt?: string | null;
  CreatedAt: string; // Server-generated ISO timestamp (authoritative FIFO sort key)
  ApprovedAt?: string | null;
  PaidAt?: string | null;
  CompletedAt?: string | null;
  DeclinedAt?: string | null;
  CancelledAt?: string | null;
  DeclineReason?: string | null;
}

/**
 * Selection submitted from the farmer's "Who Bought It?" modal on direct sales.
 */
export interface DirectSaleBuyerSelection {
  winningTransactionId: string | null;
  agreedPrice?: number;
  externalBuyerName?: string;
  externalBuyerPhone?: string;
}

/**
 * Offline cache map grouping FIFO-ordered buyer requests by `ListingID`.
 */
export type CachedListingTransactionsMap = Record<string, Transaction[]>;

/**
 * Editable marketplace listing fields submitted from GoatDetailModal.
 */
export interface MarketplaceListingUpdateInput {
  price: number;
  status: MarketplaceStatus;
  allowOnlinePayment?: boolean;
}

/**
 * Unified create/edit payload submitted from Net-edge for both
 * Livestock_Profiles and Marketplace_Listings.
 */
export interface GoatRecordUpsertInput {
  RFID_TagID: string;
  GoatName: string;
  Breed: string;
  Weight: number;
  Sex: GoatSex;
  Birthdate?: string;
  HealthNotes?: string;
  price: number;
  marketplaceStatus: MarketplaceStatus;
  allowOnlinePayment?: boolean;
}

/**
 * Mobile app inventory record (stored in AsyncStorage).
 * Extends the canonical Firestore LivestockProfile with local-only offline,
 * database-verification, and marketplace mirror fields that MUST be stripped
 * before writing to Livestock_Profiles.
 */
export interface GoatProfile extends LivestockProfile {
  /** Local-only base64/data-URI/file-URI images waiting for cloud sync */
  localImages?: Partial<Record<CameraAngle, string>>;
  /** Local-only fine-grained queue status for retry handling */
  queueStatus?: RecordSyncStatus;
  /** Local-only client UUID for queue tracking / debugging */
  recordId?: string;
  /** Local-only mirror of Marketplace_Listings/LIST-{FarmerID}-{RFID_TagID} */
  listingId?: string;
  price?: number;
  marketplaceStatus?: MarketplaceStatus;
  listedDate?: string;
  allowOnlinePayment?: boolean;
  /** Local-only mirror of server-managed payment lock & sale state */
  activeTransactionId?: string | null;
  lockedPrice?: number | null;
  paymentExpiresAt?: string | null;
  saleChannel?: SaleChannel | null;
  soldTransactionId?: string | null;
  soldAt?: string | null;
  /** Local-only cached count of active (`requested` / `awaiting_payment`) buyer requests */
  openRequestCount?: number;
  /** True when local price/status edits are waiting to sync to Marketplace_Listings */
  listingSyncPending?: boolean;
  /** True when no Marketplace_Listings/LIST-{FarmerID}-{RFID_TagID} document exists in Firestore */
  listingMissingInCloud?: boolean;
  /** ISO timestamp when this record was last verified field-for-field against Firestore */
  lastVerifiedAt?: string;
  /** Human-readable reasons why this record is currently marked Not Synced */
  syncMismatchReasons?: string[];
}

/**
 * Raw goat payload received from the Raspberry Pi 5 kiosk over BLE
 * (and legacy/cached AsyncStorage records prior to normalization).
 */
export interface EdgeBleGoatRecord {
  id?: string;
  rfid?: string;
  RFID_TagID?: string;
  FarmerID?: string;
  userId?: string;
  name?: string;
  GoatName?: string;
  breed?: string;
  Breed?: string;
  weight?: number | string;
  Weight?: number | string;
  sex?: string;
  gender?: string;
  Sex?: string;
  age?: string;
  birthdate?: string;
  Birthdate?: string;
  health?: string;
  HealthNotes?: string;
  dateSaved?: string;
  date_saved?: string;
  DateRecorded?: string;
  collectedAt?: string;
  imageUrl?: string;
  ImageFile?: string;
  imageBase64?: string;
  images?: Partial<Record<CameraAngle, string>>;
  localImages?: Partial<Record<CameraAngle, string>>;
  GalleryImages?: string[];
  sourceDeviceId?: string;
  DeviceID?: string;
  syncStatus?: RecordSyncStatus;
  queueStatus?: RecordSyncStatus;
  recordId?: string;
  synced?: boolean;
  sync_status?: boolean;
  lastSyncedAt?: string;
  lastVerifiedAt?: string;
  syncMismatchReasons?: string[];
  updatedAt?: string;
  listingId?: string;
  ListingID?: string;
  price?: number | string;
  Price?: number | string;
  marketplaceStatus?: MarketplaceStatus | string;
  Status?: MarketplaceStatus | string;
  listedDate?: unknown;
  ListedDate?: unknown;
  allowOnlinePayment?: boolean;
  AllowOnlinePayment?: boolean;
  activeTransactionId?: string | null;
  ActiveTransactionId?: string | null;
  lockedPrice?: number | null;
  LockedPrice?: number | null;
  paymentExpiresAt?: string | null;
  PaymentExpiresAt?: string | null;
  saleChannel?: SaleChannel | null;
  SaleChannel?: SaleChannel | null;
  soldTransactionId?: string | null;
  SoldTransactionId?: string | null;
  soldAt?: string | null;
  SoldAt?: string | null;
  openRequestCount?: number;
  listingSyncPending?: boolean;
  listingMissingInCloud?: boolean;
  [key: string]: unknown;
}

export interface HardwareIngestPayload {
  RFID_TagID: string;
  Weight: number;
  FarmerID: string;
  ImageFile: string; // Raw Base64 data URI OR pre-hosted URL
  DateRecorded?: string; // Device timestamp (for offline backfill)
  GoatName?: string;
  Breed?: string;
  Sex?: GoatSex;
  DeviceID?: string;
}

export interface IngestResponse {
  success: boolean;
  message: string;
  tagId?: string;
  dateRecorded?: string;
  imageUrl?: string;
  error?: string;
}

export interface SyncQueueItem {
  recordId: string; // Client-generated UUID for local queue tracking
  RFID_TagID: string; // Raw physical RFID tag (Firestore doc ID is `{FarmerID}-{RFID_TagID}`)
  FarmerID: string; // Cached FarmerID / Firebase UID of logged-in farmer
  collectedAt: string; // Device UTC ISO timestamp
  operation?: SyncQueueOperation; // Defaults to 'ble_ingest' for backwards compatibility
  payload: GoatProfile; // Normalized record with localImages / listing mirror
  syncStatus: RecordSyncStatus;
  attempts: number;
  lastError?: string;
  /** True when this queue entry represents a brand-new goat created in Net-edge */
  isCreate?: boolean;
  /** True once Livestock_Profiles/{FarmerID}-{RFID_TagID} has been written to Firestore (prevents resurrecting deleted docs on retry) */
  profileUploaded?: boolean;
  /** True when this operation should write a weight telemetry_logs entry */
  recordTelemetry?: boolean;
  /** True when this operation carries explicit Price/Status values for Marketplace_Listings */
  explicitListingUpdate?: boolean;
  /** Optional profile fields explicitly cleared by the farmer (removed via deleteField) */
  clearedFields?: ClearableProfileField[];
}

export interface SyncRunResult {
  goats: GoatProfile[];
  pendingCount: number;
  lastSyncedAt: string | null;
  needsReauth: boolean;
  error?: string;
}