"use server";

import { adminDb } from "@/lib/firebaseAdmin";
import {
  releaseAllExpiredLocks,
  releaseExpiredLockForListing,
} from "@/lib/orderEngine";
import { sanitizeFirestoreDoc } from "@/lib/serverAuth";
import {
  buildListingId,
  buildProfileDocId,
  Farmer,
  FarmerPayoutSettings,
  isPaymentLockActive,
  isValidGcashPayoutSettings,
  ListingWithProfile,
  LivestockProfile,
  MarketplaceListing,
  profileDocIdFromListingId,
} from "@/types/database";

/**
 * Attaches verified GCash payout status while preserving farmer ContactNumber
 * so buyers can call or text for pre-payment coordination.
 */
function withPayoutStatus(
  farmer: Farmer | null,
  hasValidGcashPayout: boolean
): Farmer | null {
  if (!farmer) return null;
  return {
    ...farmer,
    PayoutConfigured: hasValidGcashPayout,
  };
}

function mapMarketplaceListing(
  id: string,
  data: Record<string, any>
): MarketplaceListing {
  return sanitizeFirestoreDoc<MarketplaceListing>({
    ListingID: id,
    RFID_TagID: data.RFID_TagID,
    Price: Number(data.Price),
    Status: data.Status,
    ListedDate: data.ListedDate || new Date().toISOString(),
    ActiveTransactionId: data.ActiveTransactionId ?? null,
    LockedPrice:
      typeof data.LockedPrice === "number" ? data.LockedPrice : null,
    PaymentExpiresAt: data.PaymentExpiresAt ?? null,
    SaleChannel: data.SaleChannel ?? null,
    SoldTransactionId: data.SoldTransactionId ?? null,
    SoldAt: data.SoldAt ?? null,
  });
}

function isAccountScopedProfileDocId(
  profileDocId: string,
  rfidTagId?: string
): boolean {
  if (!rfidTagId) return false;
  return (
    profileDocId.length > rfidTagId.length + 1 &&
    profileDocId.endsWith(`-${rfidTagId}`)
  );
}

/**
 * Server Action: Fetches all active/available marketplace listings
 * with farmer ContactNumber included and GCash payout status verified.
 */
export async function getAvailableListings(): Promise<ListingWithProfile[]> {
  try {
    // 1. Lazily release any expired online payment locks (best-effort)
    await releaseAllExpiredLocks().catch((err) =>
      console.warn("Expired lock sweep skipped:", err)
    );

    // 2. Fetch available marketplace listings with resilient fallback timeout
    const fetchPromise = adminDb
      .collection("Marketplace_Listings")
      .where("Status", "==", "Available")
      .get();

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Firestore fetch timeout")), 2500)
    );

    const listingsSnapshot = await Promise.race([fetchPromise, timeoutPromise]);

    if (listingsSnapshot.empty) {
      return [];
    }

    const listings: MarketplaceListing[] = listingsSnapshot.docs.map((doc) =>
      mapMarketplaceListing(doc.id, doc.data())
    );

    // 3. Deduplicate lookups by account-scoped Livestock_Profiles doc ID
    const lookupTargets = new Map<string, string>();
    listings.forEach((listing) => {
      const profileDocId = profileDocIdFromListingId(listing.ListingID);
      if (!lookupTargets.has(profileDocId)) {
        lookupTargets.set(profileDocId, listing.RFID_TagID);
      }
    });

    // 4. Concurrently fetch Livestock Profiles
    const profileEntries = await Promise.all(
      Array.from(lookupTargets.entries()).map(
        async ([profileDocId, fallbackRfid]) => {
          let doc = await adminDb
            .collection("Livestock_Profiles")
            .doc(profileDocId)
            .get();

          if (
            !doc.exists &&
            fallbackRfid &&
            fallbackRfid !== profileDocId &&
            !isAccountScopedProfileDocId(profileDocId, fallbackRfid)
          ) {
            doc = await adminDb
              .collection("Livestock_Profiles")
              .doc(fallbackRfid)
              .get();
          }

          if (!doc.exists) return [profileDocId, null] as const;
          return [
            profileDocId,
            sanitizeFirestoreDoc<LivestockProfile>(doc.data()),
          ] as const;
        }
      )
    );

    const profileMap = new Map<string, LivestockProfile>();
    profileEntries.forEach(([profileDocId, profile]) => {
      if (profile) {
        profileMap.set(profileDocId, profile);
      }
    });

    // 5. Concurrently fetch unique Farmer profiles + verify private GCash payout doc
    const farmerIds = Array.from(
      new Set(
        Array.from(profileMap.values())
          .map((p) => p.FarmerID)
          .filter(Boolean)
      )
    );

    const rawFarmers = await Promise.all(
      farmerIds.map(async (farmerId) => {
        const [farmerDoc, payoutDoc] = await Promise.all([
          adminDb.collection("Farmers").doc(farmerId).get(),
          adminDb
            .collection("Farmers")
            .doc(farmerId)
            .collection("private")
            .doc("payout")
            .get(),
        ]);

        if (!farmerDoc.exists) return null;

        const farmer = sanitizeFirestoreDoc<Farmer>(farmerDoc.data());
        const payout = payoutDoc.exists
          ? sanitizeFirestoreDoc<FarmerPayoutSettings>(payoutDoc.data())
          : null;

        return {
          farmer,
          hasValidGcashPayout: isValidGcashPayoutSettings(payout),
        };
      })
    );

    const farmerMap = new Map<string, Farmer>();
    rawFarmers.forEach((entry) => {
      if (entry?.farmer?.FarmerID) {
        const resolvedFarmer = withPayoutStatus(
          entry.farmer,
          entry.hasValidGcashPayout
        );
        if (resolvedFarmer) {
          farmerMap.set(entry.farmer.FarmerID, resolvedFarmer);
        }
      }
    });

    // 6. Join MarketplaceListing + LivestockProfile + Farmer
    return listings.map((listing) => {
      const profileDocId = profileDocIdFromListingId(listing.ListingID);
      const profile = profileMap.get(profileDocId) || null;
      const farmer = profile?.FarmerID
        ? farmerMap.get(profile.FarmerID) || null
        : null;

      return {
        ...listing,
        profile,
        farmer,
      };
    });
  } catch (error) {
    console.warn(
      "Firestore connection not ready or credentials not configured. Serving local fallback listings for dev preview.",
      error
    );
    return [
      {
        ListingID: buildListingId("FARMER-001", "RFID-982-0004128"),
        RFID_TagID: "RFID-982-0004128",
        Price: 320,
        Status: "Available",
        ListedDate: new Date().toISOString(),
        profile: {
          RFID_TagID: "RFID-982-0004128",
          FarmerID: "FARMER-001",
          GoatName: "Titan (Demo)",
          Breed: "Boer Fullblood",
          Weight: 54.2,
          Sex: "Buck",
          Birthdate: "2024-03-15",
          ImageFile:
            "https://images.unsplash.com/photo-1524024973431-2ad916746881?auto=format&fit=crop&w=800&q=80",
          GalleryImages: [
            "https://images.unsplash.com/photo-1524024973431-2ad916746881?auto=format&fit=crop&w=1200&q=80",
            "https://images.unsplash.com/photo-1533318087102-b3ceba202058?auto=format&fit=crop&w=1200&q=80",
            "https://images.unsplash.com/photo-1560493676-04071c5f467b?auto=format&fit=crop&w=1200&q=80",
          ],
          DateRecorded: new Date().toISOString(),
          sync_status: true,
          DeviceID: "ESP32-S3-GATEWAY-A",
        },
        farmer: {
          FarmerID: "FARMER-001",
          FullName: "Mateo Alvarez",
          ContactNumber: "+63 917 555 0192",
          FarmLocation: "Batangas Highland Pastures, PH",
          PayoutConfigured: true,
        },
      },
      {
        ListingID: buildListingId("FARMER-001", "RFID-982-0007891"),
        RFID_TagID: "RFID-982-0007891",
        Price: 245,
        Status: "Available",
        ListedDate: new Date().toISOString(),
        profile: {
          RFID_TagID: "RFID-982-0007891",
          FarmerID: "FARMER-001",
          GoatName: "Amber (Demo)",
          Breed: "Anglo-Nubian",
          Weight: 38.6,
          Sex: "Doe",
          Birthdate: "2024-06-20",
          ImageFile:
            "https://images.unsplash.com/photo-1548767797-d8c844163c4c?auto=format&fit=crop&w=800&q=80",
          GalleryImages: [
            "https://images.unsplash.com/photo-1548767797-d8c844163c4c?auto=format&fit=crop&w=1200&q=80",
            "https://images.unsplash.com/photo-1596733430284-f7437764b1a9?auto=format&fit=crop&w=1200&q=80",
            "https://images.unsplash.com/photo-1500595046743-cd271d694d30?auto=format&fit=crop&w=1200&q=80",
          ],
          DateRecorded: new Date().toISOString(),
          sync_status: true,
          DeviceID: "ESP32-S3-GATEWAY-A",
        },
        farmer: {
          FarmerID: "FARMER-001",
          FullName: "Mateo Alvarez",
          ContactNumber: "+63 917 555 0192",
          FarmLocation: "Batangas Highland Pastures, PH",
          PayoutConfigured: true,
        },
      },
      {
        ListingID: buildListingId("FARMER-001", "RFID-982-0003450"),
        RFID_TagID: "RFID-982-0003450",
        Price: 285,
        Status: "Available",
        ListedDate: new Date().toISOString(),
        profile: {
          RFID_TagID: "RFID-982-0003450",
          FarmerID: "FARMER-001",
          GoatName: "Zephyr (Demo)",
          Breed: "Kalahari Red Cross",
          Weight: 44.8,
          Sex: "Buck",
          Birthdate: "2024-04-10",
          ImageFile:
            "https://images.unsplash.com/photo-1588943211346-0908a1fb0b01?auto=format&fit=crop&w=800&q=80",
          GalleryImages: [
            "https://images.unsplash.com/photo-1588943211346-0908a1fb0b01?auto=format&fit=crop&w=1200&q=80",
            "https://images.unsplash.com/photo-1527153857715-3908f2ae5e81?auto=format&fit=crop&w=1200&q=80",
            "https://images.unsplash.com/photo-1516467508483-a7212febe31a?auto=format&fit=crop&w=1200&q=80",
          ],
          DateRecorded: new Date().toISOString(),
          sync_status: true,
          DeviceID: "ESP32-S3-GATEWAY-B",
        },
        farmer: {
          FarmerID: "FARMER-001",
          FullName: "Mateo Alvarez",
          ContactNumber: "+63 917 555 0192",
          FarmLocation: "Batangas Highland Pastures, PH",
          PayoutConfigured: true,
        },
      },
    ];
  }
}

/**
 * Server Action: Fetches details for a specific goat (including `Pending` and `Sold`
 * direct links) with farmer ContactNumber always included.
 */
export async function getGoatDetails(
  id: string
): Promise<ListingWithProfile | null> {
  const normalizedId = decodeURIComponent(id).trim();

  try {
    const listingRef = adminDb.collection("Marketplace_Listings").doc(normalizedId);
    const listingSnap = await Promise.race([
      listingRef.get(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Firestore lookup timeout")), 2500)
      ),
    ]);

    let listingData: MarketplaceListing | null = null;
    let profile: LivestockProfile | null = null;
    let profileDocId = normalizedId;
    let rfidTag = normalizedId;

    if (listingSnap.exists) {
      listingData = mapMarketplaceListing(listingSnap.id, listingSnap.data()!);
      rfidTag = listingData.RFID_TagID;
      profileDocId = profileDocIdFromListingId(listingData.ListingID);
    } else {
      if (!normalizedId.startsWith("LIST-")) {
        const scopedListingSnap = await adminDb
          .collection("Marketplace_Listings")
          .doc(`LIST-${normalizedId}`)
          .get();

        if (scopedListingSnap.exists) {
          listingData = mapMarketplaceListing(
            scopedListingSnap.id,
            scopedListingSnap.data()!
          );
          rfidTag = listingData.RFID_TagID;
          profileDocId = normalizedId;
        }
      }

      if (!listingData) {
        const querySnap = await adminDb
          .collection("Marketplace_Listings")
          .where("RFID_TagID", "==", normalizedId)
          .limit(1)
          .get();

        if (!querySnap.empty) {
          const doc = querySnap.docs[0];
          listingData = mapMarketplaceListing(doc.id, doc.data());
          rfidTag = listingData.RFID_TagID;
          profileDocId = profileDocIdFromListingId(listingData.ListingID);
        }
      }
    }

    // Lazily unlock if this direct-linked goat has an expired payment lock
    if (
      listingData &&
      listingData.Status === "Pending" &&
      listingData.ActiveTransactionId &&
      !isPaymentLockActive(listingData)
    ) {
      const released = await releaseExpiredLockForListing(listingData.ListingID);
      if (released) {
        listingData = {
          ...listingData,
          Status: "Available",
          ActiveTransactionId: null,
          LockedPrice: null,
          PaymentExpiresAt: null,
        };
      }
    }

    // Fetch corresponding LivestockProfile
    let profileDoc = await adminDb
      .collection("Livestock_Profiles")
      .doc(profileDocId)
      .get();

    if (
      !profileDoc.exists &&
      rfidTag &&
      rfidTag !== profileDocId &&
      !isAccountScopedProfileDocId(profileDocId, rfidTag)
    ) {
      profileDoc = await adminDb.collection("Livestock_Profiles").doc(rfidTag).get();
    }

    if (profileDoc.exists) {
      profile = sanitizeFirestoreDoc<LivestockProfile>(profileDoc.data());
    } else if (!listingData) {
      const profileQuery = await adminDb
        .collection("Livestock_Profiles")
        .where("RFID_TagID", "==", normalizedId)
        .limit(1)
        .get();

      if (!profileQuery.empty) {
        profile = sanitizeFirestoreDoc<LivestockProfile>(
          profileQuery.docs[0].data()
        );
      }
    }

    if (profile && !listingData && profile.FarmerID && profile.RFID_TagID) {
      const canonicalListingId = buildListingId(
        profile.FarmerID,
        profile.RFID_TagID
      );
      const canonicalListingSnap = await adminDb
        .collection("Marketplace_Listings")
        .doc(canonicalListingId)
        .get();

      if (canonicalListingSnap.exists) {
        listingData = mapMarketplaceListing(
          canonicalListingSnap.id,
          canonicalListingSnap.data()!
        );
      }
    }

    let farmer: Farmer | null = null;
    if (profile?.FarmerID) {
      const [farmerDoc, payoutDoc] = await Promise.all([
        adminDb.collection("Farmers").doc(profile.FarmerID).get(),
        adminDb
          .collection("Farmers")
          .doc(profile.FarmerID)
          .collection("private")
          .doc("payout")
          .get(),
      ]);

      if (farmerDoc.exists) {
        const payout = payoutDoc.exists
          ? sanitizeFirestoreDoc<FarmerPayoutSettings>(payoutDoc.data())
          : null;
        farmer = withPayoutStatus(
          sanitizeFirestoreDoc<Farmer>(farmerDoc.data()),
          isValidGcashPayoutSettings(payout)
        );
      }
    }

    if (listingData || profile) {
      const resolvedRfid =
        listingData?.RFID_TagID || profile?.RFID_TagID || rfidTag;
      const resolvedListingId =
        listingData?.ListingID ||
        (profile?.FarmerID
          ? buildListingId(profile.FarmerID, resolvedRfid)
          : `LIST-${resolvedRfid.slice(-4)}`);

      return {
        ...(listingData || {
          ListingID: resolvedListingId,
          RFID_TagID: resolvedRfid,
          Price: 300,
          Status: "Available" as const,
          ListedDate: new Date().toISOString(),
        }),
        ListingID: resolvedListingId,
        RFID_TagID: resolvedRfid,
        profile,
        farmer,
      };
    }
  } catch (error) {
    console.warn(
      "Firestore lookup failed or offline. Checking fallback listings:",
      error
    );
  }

  const allListings = await getAvailableListings();
  const found = allListings.find(
    (l) =>
      l.ListingID.toLowerCase() === normalizedId.toLowerCase() ||
      (l.profile?.FarmerID &&
        buildProfileDocId(l.profile.FarmerID, l.RFID_TagID).toLowerCase() ===
          normalizedId.toLowerCase()) ||
      l.RFID_TagID.toLowerCase() === normalizedId.toLowerCase() ||
      (l.profile?.GoatName &&
        l.profile.GoatName.toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .includes(normalizedId.toLowerCase().replace(/[^a-z0-9]/g, "")))
  );

  return found || null;
}

/**
 * Convenience Server Action: Seeds realistic mock data into Firestore
 * if the database is fresh/empty, including a valid GCash payout receiver.
 */
export async function seedInitialMarketplaceData(): Promise<{
  success: boolean;
  count: number;
}> {
  try {
    const existing = await adminDb
      .collection("Marketplace_Listings")
      .limit(1)
      .get();
    if (!existing.empty) {
      return { success: true, count: 0 };
    }

    const batch = adminDb.batch();
    const demoFarmerId = "FARMER-001";
    const nowIso = new Date().toISOString();

    const farmerRef = adminDb.collection("Farmers").doc(demoFarmerId);
    batch.set(farmerRef, {
      FarmerID: demoFarmerId,
      FullName: "Mateo Alvarez",
      ContactNumber: "+63 917 555 0192",
      FarmLocation: "Batangas Highland Pastures, PH",
      PayoutConfigured: true,
      CreatedAt: nowIso,
    });

    const payoutRef = farmerRef.collection("private").doc("payout");
    const demoPayout: FarmerPayoutSettings = {
      FarmerID: demoFarmerId,
      Method: "GCash",
      AccountName: "Mateo Alvarez",
      AccountNumber: "+639175550192",
      UpdatedAt: nowIso,
    };
    batch.set(payoutRef, demoPayout);

    const sampleGoats = [
      {
        RFID_TagID: "RFID-982-0004128",
        FarmerID: demoFarmerId,
        GoatName: "Titan",
        Breed: "Boer Fullblood",
        Weight: 54.2,
        Sex: "Buck" as const,
        Birthdate: "2024-03-15",
        ImageFile:
          "https://images.unsplash.com/photo-1524024973431-2ad916746881?auto=format&fit=crop&w=800&q=80",
        DateRecorded: nowIso,
        sync_status: true,
        DeviceID: "ESP32-S3-GATEWAY-A",
      },
      {
        RFID_TagID: "RFID-982-0007891",
        FarmerID: demoFarmerId,
        GoatName: "Amber",
        Breed: "Anglo-Nubian",
        Weight: 38.6,
        Sex: "Doe" as const,
        Birthdate: "2024-06-20",
        ImageFile:
          "https://images.unsplash.com/photo-1548767797-d8c844163c4c?auto=format&fit=crop&w=800&q=80",
        DateRecorded: nowIso,
        sync_status: true,
        DeviceID: "ESP32-S3-GATEWAY-A",
      },
      {
        RFID_TagID: "RFID-982-0003450",
        FarmerID: demoFarmerId,
        GoatName: "Zephyr",
        Breed: "Kalahari Red Cross",
        Weight: 44.8,
        Sex: "Buck" as const,
        Birthdate: "2024-04-10",
        ImageFile:
          "https://images.unsplash.com/photo-1588943211346-0908a1fb0b01?auto=format&fit=crop&w=800&q=80",
        DateRecorded: nowIso,
        sync_status: true,
        DeviceID: "ESP32-S3-GATEWAY-B",
      },
    ];

    sampleGoats.forEach((goat) => {
      const profileDocId = buildProfileDocId(goat.FarmerID, goat.RFID_TagID);
      const ref = adminDb.collection("Livestock_Profiles").doc(profileDocId);
      batch.set(ref, goat);
    });

    const sampleListings: MarketplaceListing[] = [
      {
        ListingID: buildListingId(demoFarmerId, "RFID-982-0004128"),
        RFID_TagID: "RFID-982-0004128",
        Price: 320,
        Status: "Available",
        ListedDate: nowIso,
      },
      {
        ListingID: buildListingId(demoFarmerId, "RFID-982-0007891"),
        RFID_TagID: "RFID-982-0007891",
        Price: 245,
        Status: "Available",
        ListedDate: nowIso,
      },
      {
        ListingID: buildListingId(demoFarmerId, "RFID-982-0003450"),
        RFID_TagID: "RFID-982-0003450",
        Price: 285,
        Status: "Available",
        ListedDate: nowIso,
      },
    ];

    sampleListings.forEach((listing) => {
      const ref = adminDb
        .collection("Marketplace_Listings")
        .doc(listing.ListingID);
      batch.set(ref, listing);
    });

    await batch.commit();
    return { success: true, count: sampleListings.length };
  } catch (error) {
    console.error("Error seeding initial data:", error);
    return { success: false, count: 0 };
  }
}

/**
 * Server Action: Creates or updates a Farmer document in Firestore using
 * the authenticated user's UID as the document ID.
 */
export async function saveFarmerProfile(
  farmerData: Farmer
): Promise<{ success: boolean; error?: string }> {
  try {
    const { FarmerID, FullName, ContactNumber, FarmLocation } = farmerData;

    if (
      !FarmerID ||
      !FullName?.trim() ||
      !ContactNumber?.trim() ||
      !FarmLocation?.trim()
    ) {
      return {
        success: false,
        error:
          "Missing mandatory farmer profile fields (ID, Full Name, Contact Number, or Location).",
      };
    }

    const docRef = adminDb.collection("Farmers").doc(FarmerID);
    const payload: Record<string, any> = {
      FarmerID,
      FullName: FullName.trim(),
      ContactNumber: ContactNumber.trim(),
      FarmLocation: FarmLocation.trim(),
      CreatedAt: farmerData.CreatedAt || new Date().toISOString(),
    };
    if (typeof farmerData.PayoutConfigured === "boolean") {
      payload.PayoutConfigured = farmerData.PayoutConfigured;
    }

    await docRef.set(payload, { merge: true });

    return { success: true };
  } catch (err: any) {
    console.error("Error writing farmer profile via Admin SDK:", err);
    return {
      success: false,
      error: err?.message || "Failed to persist farmer profile to database.",
    };
  }
}