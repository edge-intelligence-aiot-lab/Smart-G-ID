export interface Farmer {
  FarmerID: string;
  FullName: string;
  ContactNumber: string;
  FarmLocation: string;
  CreatedAt?: string;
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
  ImageFile: string; // Firebase Storage URL
  DateRecorded: string; // Timestamp of scale reading (ISO 8601)
  sync_status: boolean; // true = synced to cloud, false = pending offline sync
  lastSyncedAt?: string;
  DeviceID?: string; // ESP32-S3 or Raspberry Pi Node ID
  HealthNotes?: string;
  GalleryImages?: string[]; // Multi-angle gallery images
}

export type MarketplaceStatus = 'Available' | 'Sold' | 'Pending';

export interface MarketplaceListing {
  ListingID: string; // `LIST-{FarmerID}-{RFID_TagID}`
  RFID_TagID: string; // Raw physical RFID tag
  Price: number;
  Status: MarketplaceStatus;
  ListedDate?: string;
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

// Composite / Joined types for public directory workflows
export interface ListingWithProfile extends MarketplaceListing {
  profile: LivestockProfile | null;
  farmer: Farmer | null;
}

// Client-side local storage interaction tracking for unauthenticated buyers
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