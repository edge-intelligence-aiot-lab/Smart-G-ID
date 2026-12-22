export const PAYMENT_LOCK_DEFAULT_MINUTES = 120; // 2 hours
export const PAYMENT_LOCK_DEV_MINUTES = 2; // Quick expiry window for dev/testing

export interface Farmer {
  FarmerID: string;
  FullName: string;
  ContactNumber: string;
  FarmLocation: string;
  CreatedAt?: string;
  /** True when the farmer has configured payout details and accepts online checkout */
  OnlinePaymentsEnabled?: boolean;
}

/**
 * Public-safe farmer payload returned by marketplace browse/detail queries.
 * `ContactNumber` is intentionally omitted until a logged-in buyer submits "Request to Buy".
 */
export interface PublicFarmer extends Omit<Farmer, 'ContactNumber'> {
  ContactNumber?: string;
}

export type PayoutMethod = 'GCash' | 'Maya' | 'Bank';

/**
 * Private farmer payout record stored at `Farmers/{farmerId}/private/payout`.
 * Never exposed in public marketplace queries.
 */
export interface FarmerPayoutSettings {
  FarmerID: string;
  Method: PayoutMethod;
  AccountName: string;
  AccountNumber: string;
  BankName?: string;
  UpdatedAt: string;
}

/**
 * Registered buyer profile stored at `Buyers/{buyerId}`.
 */
export interface Buyer {
  BuyerID: string;
  FullName: string;
  Email: string;
  ContactNumber: string;
  Location: string;
  CreatedAt: string;
  UpdatedAt: string;
}

export type GoatSex = 'Male' | 'Female' | 'Buck' | 'Doe' | 'Wether';

export interface LivestockProfile {
  RFID_TagID: string; // Raw physical RFID tag (unique per FarmerID; Firestore doc ID is `{FarmerID}-{RFID_TagID}`)
  FarmerID: string;
  GoatName: string;
  Breed: string;
  Weight: number; // in kilograms (kg)
  Sex: GoatSex;
  Birthdate?: string; // ISO 8601 string or YYYY-MM-DD
  ImageFile: string; // Firebase Storage URL or Base64 Data URI
  DateRecorded: string; // Timestamp of scale reading (ISO 8601)
  sync_status: boolean; // true = synced to cloud, false = pending offline sync
  lastSyncedAt?: string;
  DeviceID?: string; // ESP32-S3 or Raspberry Pi Node ID
  HealthNotes?: string;
  GalleryImages?: string[]; // Multi-angle gallery images
}

export type MarketplaceStatus = 'Available' | 'Sold' | 'Pending';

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

export const ACTIVE_TRANSACTION_STATUSES: readonly TransactionStatus[] = [
  'requested',
  'awaiting_payment',
] as const;

export type PaymentProvider =
  | 'simulated_gcash'
  | 'simulated_maya'
  | 'simulated_bank'
  | 'direct_cash';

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
 * Immutable FIFO buyer request & sale record stored at `Transactions/{transactionId}`.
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
 * Shared Firestore document ID helpers for account-scoped records.
 */
export function buildProfileDocId(farmerId: string, rfidTagId: string): string {
  return `${farmerId.trim()}-${rfidTagId.trim()}`;
}

export function buildListingId(farmerId: string, rfidTagId: string): string {
  return `LIST-${buildProfileDocId(farmerId, rfidTagId)}`;
}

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
 * Derives the parent Livestock_Profiles document ID (`{FarmerID}-{RFID_TagID}`)
 * from a canonical ListingID (`LIST-{FarmerID}-{RFID_TagID}`).
 */
export function profileDocIdFromListingId(listingId: string): string {
  const trimmed = listingId.trim();
  return trimmed.startsWith('LIST-') ? trimmed.slice('LIST-'.length) : trimmed;
}

/**
 * Normalizes Philippine mobile numbers (`0917...`, `63917...`, `+63917...`)
 * into canonical `+639XXXXXXXXX` format for deduplication and 1-tap dialing.
 */
export function normalizePhPhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('09')) {
    return `+63${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith('639')) {
    return `+${digits}`;
  }
  if (digits.length === 10 && digits.startsWith('9')) {
    return `+63${digits}`;
  }
  return raw.trim();
}

/**
 * Checks whether a listing currently holds a non-expired online payment lock.
 */
export function isPaymentLockActive(
  listing: Pick<MarketplaceListing, 'ActiveTransactionId' | 'PaymentExpiresAt'>,
  nowMs = Date.now()
): boolean {
  if (!listing.ActiveTransactionId) return false;
  if (!listing.PaymentExpiresAt) return true;
  const expiresMs = Date.parse(listing.PaymentExpiresAt);
  if (Number.isNaN(expiresMs)) return true;
  return expiresMs > nowMs;
}

// Composite / Joined types for public directory workflows
export interface ListingWithProfile extends MarketplaceListing {
  profile: LivestockProfile | null;
  farmer: Farmer | null;
}

/**
 * Public-safe listing join used once Phase 2 strips `ContactNumber` from unrequested views.
 */
export interface PublicListingWithProfile extends MarketplaceListing {
  profile: LivestockProfile | null;
  farmer: PublicFarmer | null;
}

// Client-side local storage interaction tracking (retained for backwards compatibility until Phase 3 cleanup)
export interface ContactInteraction {
  goatId: string;
  goatName: string;
  breed?: string;
  weight?: number;
  sex?: GoatSex;
  price?: number;
  imageFile?: string;
  farmerName: string;
  phoneNumber: string;
  farmLocation?: string;
  timestamp: string; // ISO 8601 string
}

// --- Phase 2 Order & Simulated Payment API Contracts ---

export interface CreateOrderRequestInput {
  listingId: string;
  buyerMessage?: string;
}

export interface CreateOrderRequestResponse {
  success: boolean;
  transaction?: Transaction;
  queuePosition?: number;
  farmerContactNumber?: string;
  alreadyRequested?: boolean;
  error?: string;
}

export interface ApproveOrderInput {
  agreedPrice?: number;
  expiryMinutes?: number;
}

export interface DeclineOrderInput {
  reason?: string;
}

export interface MarkSoldDirectInput {
  listingId: string;
  /** Existing TransactionID from the FIFO queue, or `null` for walk-in/external buyer */
  winningTransactionId: string | null;
  agreedPrice?: number;
  externalBuyerName?: string;
  externalBuyerPhone?: string;
}

export interface SimulatePaymentInput {
  transactionId: string;
  outcome: 'success' | 'failed' | 'cancel';
  provider: Extract<
    PaymentProvider,
    'simulated_gcash' | 'simulated_maya' | 'simulated_bank'
  >;
}

// Payload contract received from ESP32-S3 or Raspberry Pi edge devices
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

// Ingest API response contract
export interface IngestResponse {
  success: boolean;
  message: string;
  tagId?: string;
  dateRecorded?: string;
  imageUrl?: string;
  error?: string;
}