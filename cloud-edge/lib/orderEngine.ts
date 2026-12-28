import { randomUUID } from "crypto";
import { adminDb } from "@/lib/firebaseAdmin";
import { sanitizeFirestoreDoc, ApiError } from "@/lib/serverAuth";
import {
  ApproveOrderInput,
  Buyer,
  CreateOrderRequestInput,
  CreateOrderRequestResponse,
  DeclineOrderInput,
  Farmer,
  FarmerPayoutSettings,
  isPaymentLockActive,
  isValidGcashPayoutSettings,
  LivestockProfile,
  MarketplaceListing,
  normalizePhPhoneNumber,
  PAYMENT_LOCK_DEFAULT_MINUTES,
  profileDocIdFromListingId,
  SimulatePaymentInput,
  Transaction,
} from "@/types/database";

const LISTINGS_COL = "Marketplace_Listings";
const PROFILES_COL = "Livestock_Profiles";
const FARMERS_COL = "Farmers";
const BUYERS_COL = "Buyers";
const TRANSACTIONS_COL = "Transactions";

function generateTransactionId(): string {
  return `TX-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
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

function mapListingDoc(id: string, data: Record<string, any>): MarketplaceListing {
  return sanitizeFirestoreDoc<MarketplaceListing>({
    ListingID: id,
    RFID_TagID: data.RFID_TagID,
    Price: Number(data.Price ?? 0),
    Status: data.Status || "Available",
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

function buildClearedLockFields() {
  return {
    ActiveTransactionId: null,
    LockedPrice: null,
    PaymentExpiresAt: null,
  };
}

function farmerPayoutDocRef(farmerId: string) {
  return adminDb
    .collection(FARMERS_COL)
    .doc(farmerId)
    .collection("private")
    .doc("payout");
}

// ---------------------------------------------------------------------------
// 1. Lazy Lock-Expiry Helpers
// ---------------------------------------------------------------------------

/**
 * Releases an expired online payment lock on a single listing atomically.
 * Returns `true` if a lock was actually released.
 */
export async function releaseExpiredLockForListing(
  listingId: string
): Promise<boolean> {
  const listingRef = adminDb.collection(LISTINGS_COL).doc(listingId);

  return adminDb.runTransaction(async (tx) => {
    const listingSnap = await tx.get(listingRef);
    if (!listingSnap.exists) return false;

    const listing = mapListingDoc(listingSnap.id, listingSnap.data()!);
    if (!listing.ActiveTransactionId) return false;
    if (isPaymentLockActive(listing)) return false;

    const activeTxRef = adminDb
      .collection(TRANSACTIONS_COL)
      .doc(listing.ActiveTransactionId);
    const activeTxSnap = await tx.get(activeTxRef);

    if (activeTxSnap.exists) {
      const activeTx = activeTxSnap.data() as Transaction;
      if (activeTx.Status === "awaiting_payment") {
        tx.update(activeTxRef, {
          Status: "expired",
          PaymentExpiresAt: null,
        });
      }
    }

    if (listing.Status === "Pending") {
      tx.update(listingRef, {
        Status: "Available",
        ...buildClearedLockFields(),
      });
    } else {
      tx.update(listingRef, buildClearedLockFields());
    }

    return true;
  });
}

/**
 * Lightweight sweep over `Pending` listings (uses automatic single-field index on `Status`).
 * Automatically unlocks any goat whose online payment timer has expired.
 */
export async function releaseAllExpiredLocks(): Promise<number> {
  const pendingSnap = await adminDb
    .collection(LISTINGS_COL)
    .where("Status", "==", "Pending")
    .get();

  if (pendingSnap.empty) return 0;

  const nowMs = Date.now();
  const expiredIds = pendingSnap.docs
    .map((doc) => mapListingDoc(doc.id, doc.data()))
    .filter(
      (listing) =>
        Boolean(listing.ActiveTransactionId) &&
        !isPaymentLockActive(listing, nowMs)
    )
    .map((listing) => listing.ListingID);

  if (expiredIds.length === 0) return 0;

  const results = await Promise.allSettled(
    expiredIds.map((id) => releaseExpiredLockForListing(id))
  );

  return results.filter(
    (res) => res.status === "fulfilled" && res.value === true
  ).length;
}

// ---------------------------------------------------------------------------
// 2. Buyer Profile CRUD (`Buyers/{uid}`)
// ---------------------------------------------------------------------------

export async function getBuyerProfile(buyerUid: string): Promise<Buyer | null> {
  const snap = await adminDb.collection(BUYERS_COL).doc(buyerUid).get();
  if (!snap.exists) return null;
  return sanitizeFirestoreDoc<Buyer>(snap.data());
}

export interface UpsertBuyerProfileInput {
  FullName: string;
  ContactNumber: string;
  Location: string;
}

export async function upsertBuyerProfile(
  buyerUid: string,
  authEmail: string,
  input: UpsertBuyerProfileInput
): Promise<Buyer> {
  const fullName = input.FullName?.trim();
  const rawPhone = input.ContactNumber?.trim();
  const location = input.Location?.trim();

  if (!fullName || fullName.length > 120) {
    throw new ApiError(400, "Full name is required (max 120 characters).");
  }
  if (!rawPhone) {
    throw new ApiError(400, "Contact number is required.");
  }
  const normalizedPhone = normalizePhPhoneNumber(rawPhone);
  if (normalizedPhone.length < 7 || normalizedPhone.length > 32) {
    throw new ApiError(400, "Enter a valid mobile contact number.");
  }
  if (!location || location.length > 200) {
    throw new ApiError(400, "Location is required (max 200 characters).");
  }

  const buyerRef = adminDb.collection(BUYERS_COL).doc(buyerUid);
  const existingSnap = await buyerRef.get();
  const existing = existingSnap.exists
    ? sanitizeFirestoreDoc<Buyer>(existingSnap.data())
    : null;
  const nowIso = new Date().toISOString();

  const buyer: Buyer = {
    BuyerID: buyerUid,
    FullName: fullName,
    Email: authEmail || existing?.Email || "",
    ContactNumber: normalizedPhone,
    Location: location,
    CreatedAt: existing?.CreatedAt || nowIso,
    UpdatedAt: nowIso,
  };

  await buyerRef.set(buyer, { merge: true });
  return buyer;
}

// ---------------------------------------------------------------------------
// 3. Buyer Order Queries (Used by "My Requests" and Checkout page)
// ---------------------------------------------------------------------------

export interface BuyerTransactionView {
  transaction: Transaction;
  farmerName: string;
  farmLocation: string;
  /** Always visible so buyers can coordinate with the farmer before or after checkout */
  farmerContactNumber: string | null;
  listingStatus: MarketplaceListing["Status"] | null;
}

export async function getBuyerTransactions(
  buyerUid: string
): Promise<BuyerTransactionView[]> {
  // Uses Composite Index #3: BuyerID (Asc), CreatedAt (Desc)
  const snap = await adminDb
    .collection(TRANSACTIONS_COL)
    .where("BuyerID", "==", buyerUid)
    .orderBy("CreatedAt", "desc")
    .get();

  if (snap.empty) return [];

  let transactions = snap.docs.map((doc) =>
    sanitizeFirestoreDoc<Transaction>(doc.data())
  );

  // Lazily expire any overdue `awaiting_payment` orders owned by this buyer
  const nowMs = Date.now();
  const overdueListings = Array.from(
    new Set(
      transactions
        .filter(
          (t) =>
            t.Status === "awaiting_payment" &&
            t.PaymentExpiresAt &&
            Date.parse(t.PaymentExpiresAt) <= nowMs
        )
        .map((t) => t.ListingID)
    )
  );

  if (overdueListings.length > 0) {
    await Promise.allSettled(
      overdueListings.map((id) => releaseExpiredLockForListing(id))
    );
    const refreshed = await adminDb
      .collection(TRANSACTIONS_COL)
      .where("BuyerID", "==", buyerUid)
      .orderBy("CreatedAt", "desc")
      .get();
    transactions = refreshed.docs.map((doc) =>
      sanitizeFirestoreDoc<Transaction>(doc.data())
    );
  }

  const farmerIds = Array.from(
    new Set(transactions.map((t) => t.FarmerID).filter(Boolean))
  );
  const listingIds = Array.from(
    new Set(transactions.map((t) => t.ListingID).filter(Boolean))
  );

  const [farmerDocs, listingDocs] = await Promise.all([
    Promise.all(
      farmerIds.map((id) => adminDb.collection(FARMERS_COL).doc(id).get())
    ),
    Promise.all(
      listingIds.map((id) => adminDb.collection(LISTINGS_COL).doc(id).get())
    ),
  ]);

  const farmerMap = new Map<string, Farmer>();
  farmerDocs.forEach((doc) => {
    if (doc.exists) {
      const f = sanitizeFirestoreDoc<Farmer>(doc.data());
      farmerMap.set(doc.id, f);
    }
  });

  const listingStatusMap = new Map<string, MarketplaceListing["Status"]>();
  listingDocs.forEach((doc) => {
    if (doc.exists) {
      const data = doc.data()!;
      listingStatusMap.set(doc.id, data.Status || "Available");
    }
  });

  return transactions.map((transaction) => {
    const farmer = farmerMap.get(transaction.FarmerID);
    return {
      transaction,
      farmerName: farmer?.FullName || "Unknown Farmer",
      farmLocation: farmer?.FarmLocation || "",
      farmerContactNumber: farmer?.ContactNumber || null,
      listingStatus: listingStatusMap.get(transaction.ListingID) ?? null,
    };
  });
}

export interface OrderDetailView {
  transaction: Transaction;
  listing: MarketplaceListing | null;
  farmer: {
    FarmerID: string;
    FullName: string;
    FarmLocation: string;
    ContactNumber: string | null;
  } | null;
}

export async function getOrderDetailForUser(
  userUid: string,
  transactionId: string
): Promise<OrderDetailView> {
  const txRef = adminDb.collection(TRANSACTIONS_COL).doc(transactionId);
  let txSnap = await txRef.get();
  if (!txSnap.exists) {
    throw new ApiError(404, "Transaction not found.");
  }

  let transaction = sanitizeFirestoreDoc<Transaction>(txSnap.data());
  const isFarmer = transaction.FarmerID === userUid;
  const isBuyer = transaction.BuyerID === userUid;

  if (!isFarmer && !isBuyer) {
    throw new ApiError(403, "You do not have access to this transaction.");
  }

  // Lazy expiry unlock if payment deadline already passed
  if (
    transaction.Status === "awaiting_payment" &&
    transaction.PaymentExpiresAt &&
    Date.parse(transaction.PaymentExpiresAt) <= Date.now()
  ) {
    await releaseExpiredLockForListing(transaction.ListingID);
    txSnap = await txRef.get();
    if (txSnap.exists) {
      transaction = sanitizeFirestoreDoc<Transaction>(txSnap.data());
    }
  }

  const [listingSnap, farmerSnap] = await Promise.all([
    adminDb.collection(LISTINGS_COL).doc(transaction.ListingID).get(),
    adminDb.collection(FARMERS_COL).doc(transaction.FarmerID).get(),
  ]);

  const listing = listingSnap.exists
    ? mapListingDoc(listingSnap.id, listingSnap.data()!)
    : null;
  const farmerDoc = farmerSnap.exists
    ? sanitizeFirestoreDoc<Farmer>(farmerSnap.data())
    : null;

  return {
    transaction,
    listing,
    farmer: farmerDoc
      ? {
          FarmerID: farmerDoc.FarmerID,
          FullName: farmerDoc.FullName,
          FarmLocation: farmerDoc.FarmLocation,
          ContactNumber: farmerDoc.ContactNumber || null,
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// 4. Buyer Creates "Request to Buy" (`POST /api/orders/request`)
// ---------------------------------------------------------------------------

export async function createOrderRequest(
  buyerUid: string,
  input: CreateOrderRequestInput
): Promise<CreateOrderRequestResponse> {
  const listingId = input.listingId?.trim();
  const buyerMessage = input.buyerMessage?.trim().slice(0, 500);

  if (!listingId) {
    throw new ApiError(400, "listingId is required.");
  }

  const buyerRef = adminDb.collection(BUYERS_COL).doc(buyerUid);
  const listingRef = adminDb.collection(LISTINGS_COL).doc(listingId);
  const profileDocId = profileDocIdFromListingId(listingId);
  const queueQuery = adminDb
    .collection(TRANSACTIONS_COL)
    .where("ListingID", "==", listingId)
    .orderBy("CreatedAt", "asc"); // Composite Index #1

  const result = await adminDb.runTransaction<
    | { ok: true; data: CreateOrderRequestResponse }
    | { ok: false; status: number; error: string }
  >(async (tx) => {
    // --- READ PHASE ---
    const [buyerSnap, listingSnap, queueSnap] = await Promise.all([
      tx.get(buyerRef),
      tx.get(listingRef),
      tx.get(queueQuery),
    ]);

    if (!buyerSnap.exists) {
      return {
        ok: false,
        status: 400,
        error: "Please complete your buyer profile before requesting a goat.",
      };
    }
    if (!listingSnap.exists) {
      return { ok: false, status: 404, error: "Listing not found." };
    }

    const buyer = sanitizeFirestoreDoc<Buyer>(buyerSnap.data());
    const listing = mapListingDoc(listingSnap.id, listingSnap.data()!);

    // Fetch parent Livestock_Profile (canonical scoped doc ID first)
    let resolvedProfileDocId = profileDocId;
    let profileSnap = await tx.get(
      adminDb.collection(PROFILES_COL).doc(profileDocId)
    );
    if (
      !profileSnap.exists &&
      listing.RFID_TagID &&
      listing.RFID_TagID !== profileDocId &&
      !isAccountScopedProfileDocId(profileDocId, listing.RFID_TagID)
    ) {
      resolvedProfileDocId = listing.RFID_TagID;
      profileSnap = await tx.get(
        adminDb.collection(PROFILES_COL).doc(listing.RFID_TagID)
      );
    }

    if (!profileSnap.exists) {
      return { ok: false, status: 404, error: "Livestock profile not found." };
    }
    const profile = sanitizeFirestoreDoc<LivestockProfile>(profileSnap.data());

    if (profile.FarmerID === buyerUid) {
      return {
        ok: false,
        status: 400,
        error: "You cannot request to buy your own goat.",
      };
    }

    const farmerRef = adminDb.collection(FARMERS_COL).doc(profile.FarmerID);
    const payoutRef = farmerPayoutDocRef(profile.FarmerID);
    const [farmerSnap, payoutSnap] = await Promise.all([
      tx.get(farmerRef),
      tx.get(payoutRef),
    ]);

    const farmer = farmerSnap.exists
      ? sanitizeFirestoreDoc<Farmer>(farmerSnap.data())
      : null;
    const payout = payoutSnap.exists
      ? sanitizeFirestoreDoc<FarmerPayoutSettings>(payoutSnap.data())
      : null;

    if (!isValidGcashPayoutSettings(payout)) {
      return {
        ok: false,
        status: 400,
        error:
          "This farmer has not configured a GCash payout receiver yet. Online orders cannot be placed for this goat.",
      };
    }

    // Check whether an existing lock on this listing has expired
    const nowMs = Date.now();
    const hasExpiredLock =
      Boolean(listing.ActiveTransactionId) &&
      !isPaymentLockActive(listing, nowMs);
    const expiredTxRef = hasExpiredLock
      ? adminDb.collection(TRANSACTIONS_COL).doc(listing.ActiveTransactionId!)
      : null;
    const expiredTxSnap = expiredTxRef ? await tx.get(expiredTxRef) : null;

    const effectiveStatus: MarketplaceListing["Status"] =
      hasExpiredLock && listing.Status === "Pending"
        ? "Available"
        : listing.Status;

    // Collect currently active queue items (excluding any just-expired lock)
    const queueDocs = queueSnap.docs.map((d) =>
      sanitizeFirestoreDoc<Transaction>(d.data())
    );
    const activeQueue = queueDocs.filter((t) => {
      if (hasExpiredLock && t.TransactionID === listing.ActiveTransactionId) {
        return false;
      }
      return t.Status === "requested" || t.Status === "awaiting_payment";
    });

    // Deduplicate: if this buyer already has an active request on this goat, return it
    const existingIndex = activeQueue.findIndex((t) => t.BuyerID === buyerUid);
    if (existingIndex !== -1) {
      if (expiredTxRef && expiredTxSnap?.exists) {
        const expData = expiredTxSnap.data() as Transaction;
        if (expData.Status === "awaiting_payment") {
          tx.update(expiredTxRef, { Status: "expired", PaymentExpiresAt: null });
        }
        if (hasExpiredLock && listing.Status === "Pending") {
          tx.update(listingRef, {
            Status: "Available",
            ...buildClearedLockFields(),
          });
        }
      }
      return {
        ok: true,
        data: {
          success: true,
          transaction: activeQueue[existingIndex],
          queuePosition: existingIndex + 1,
          farmerContactNumber: farmer?.ContactNumber || "",
          alreadyRequested: true,
        },
      };
    }

    // Only allow new requests when goat is Available
    if (effectiveStatus !== "Available") {
      return {
        ok: false,
        status: 409,
        error:
          effectiveStatus === "Sold"
            ? "This goat has already been sold."
            : "This goat is currently reserved pending GCash payment.",
      };
    }

    // --- WRITE PHASE ---
    if (expiredTxRef && expiredTxSnap?.exists) {
      const expData = expiredTxSnap.data() as Transaction;
      if (expData.Status === "awaiting_payment") {
        tx.update(expiredTxRef, { Status: "expired", PaymentExpiresAt: null });
      }
    }
    if (hasExpiredLock) {
      tx.update(listingRef, {
        Status: "Available",
        ...buildClearedLockFields(),
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    const transactionId = generateTransactionId();

    const newTransaction: Transaction = {
      TransactionID: transactionId,
      ListingID: listing.ListingID,
      ProfileDocID: resolvedProfileDocId,
      FarmerID: profile.FarmerID,
      RFID_TagID: listing.RFID_TagID,
      BuyerID: buyerUid,
      BuyerName: buyer.FullName,
      BuyerPhone: buyer.ContactNumber,
      BuyerEmail: buyer.Email || "",
      BuyerLocation: buyer.Location || "",
      ...(buyerMessage ? { BuyerMessage: buyerMessage } : {}),
      SaleChannel: "online_portal",
      Status: "requested",
      ListedPrice: listing.Price,
      AgreedPrice: listing.Price,
      GoatNameSnapshot: profile.GoatName || listing.RFID_TagID,
      ...(typeof profile.Weight === "number"
        ? { WeightSnapshot: profile.Weight }
        : {}),
      ...(profile.ImageFile ? { ImageSnapshot: profile.ImageFile } : {}),
      FarmerContacted: false,
      FarmerContactedAt: null,
      PaymentProvider: null,
      PaymentReference: null,
      PaymentExpiresAt: null,
      CreatedAt: nowIso,
      ApprovedAt: null,
      PaidAt: null,
      CompletedAt: null,
      DeclinedAt: null,
      CancelledAt: null,
      DeclineReason: null,
    };

    tx.set(adminDb.collection(TRANSACTIONS_COL).doc(transactionId), newTransaction);

    return {
      ok: true,
      data: {
        success: true,
        transaction: newTransaction,
        queuePosition: activeQueue.length + 1,
        farmerContactNumber: farmer?.ContactNumber || "",
        alreadyRequested: false,
      },
    };
  });

  if (!result.ok) {
    throw new ApiError(result.status, result.error);
  }
  return result.data;
}

// ---------------------------------------------------------------------------
// 5. Farmer Approves Request & Locks Goat (`POST /api/orders/[id]/approve`)
// ---------------------------------------------------------------------------

export async function approveOrder(
  farmerUid: string,
  transactionId: string,
  input: ApproveOrderInput
): Promise<Transaction> {
  const orderRef = adminDb.collection(TRANSACTIONS_COL).doc(transactionId);

  const result = await adminDb.runTransaction<
    | { ok: true; transaction: Transaction }
    | { ok: false; status: number; error: string }
  >(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      return { ok: false, status: 404, error: "Transaction not found." };
    }

    const order = sanitizeFirestoreDoc<Transaction>(orderSnap.data());
    if (order.FarmerID !== farmerUid) {
      return {
        ok: false,
        status: 403,
        error: "Only the owning farmer can approve this request.",
      };
    }

    const listingRef = adminDb.collection(LISTINGS_COL).doc(order.ListingID);
    const payoutRef = farmerPayoutDocRef(farmerUid);

    const [listingSnap, payoutSnap] = await Promise.all([
      tx.get(listingRef),
      tx.get(payoutRef),
    ]);

    if (!listingSnap.exists) {
      return { ok: false, status: 404, error: "Listing not found." };
    }

    const listing = mapListingDoc(listingSnap.id, listingSnap.data()!);
    const payout = payoutSnap.exists
      ? sanitizeFirestoreDoc<FarmerPayoutSettings>(payoutSnap.data())
      : null;

    if (!isValidGcashPayoutSettings(payout)) {
      return {
        ok: false,
        status: 400,
        error:
          "Configure your GCash payout receiver before approving buyer requests.",
      };
    }

    const nowMs = Date.now();
    const hasExistingLock = Boolean(listing.ActiveTransactionId);
    const existingLockActive =
      hasExistingLock && isPaymentLockActive(listing, nowMs);

    if (existingLockActive) {
      return {
        ok: false,
        status: 409,
        error:
          "Another buyer currently holds an active GCash payment link for this goat.",
      };
    }

    const prevLockedRef =
      hasExistingLock && listing.ActiveTransactionId !== transactionId
        ? adminDb.collection(TRANSACTIONS_COL).doc(listing.ActiveTransactionId!)
        : null;
    const prevLockedSnap = prevLockedRef ? await tx.get(prevLockedRef) : null;

    const effectiveStatus: MarketplaceListing["Status"] =
      hasExistingLock && listing.Status === "Pending"
        ? "Available"
        : listing.Status;

    if (effectiveStatus !== "Available") {
      return {
        ok: false,
        status: 409,
        error: "This goat is not currently available for approval.",
      };
    }

    if (order.Status !== "requested") {
      return {
        ok: false,
        status: 409,
        error: `Cannot approve a request with status '${order.Status}'.`,
      };
    }

    const agreedPrice =
      input.agreedPrice !== undefined ? Number(input.agreedPrice) : order.ListedPrice;
    if (!Number.isFinite(agreedPrice) || agreedPrice <= 0) {
      return {
        ok: false,
        status: 400,
        error: "Agreed price must be a positive number.",
      };
    }

    const rawExpiry =
      input.expiryMinutes !== undefined
        ? Number(input.expiryMinutes)
        : PAYMENT_LOCK_DEFAULT_MINUTES;
    if (!Number.isFinite(rawExpiry) || rawExpiry < 1 || rawExpiry > 1440) {
      return {
        ok: false,
        status: 400,
        error: "expiryMinutes must be between 1 and 1440.",
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + rawExpiry * 60_000).toISOString();

    // --- WRITE PHASE ---
    if (prevLockedRef && prevLockedSnap?.exists) {
      const prevData = prevLockedSnap.data() as Transaction;
      if (prevData.Status === "awaiting_payment") {
        tx.update(prevLockedRef, {
          Status: "expired",
          PaymentExpiresAt: null,
        });
      }
    }

    const updatedOrder: Transaction = {
      ...order,
      Status: "awaiting_payment",
      SaleChannel: "online_portal",
      AgreedPrice: agreedPrice,
      ApprovedAt: nowIso,
      PaymentExpiresAt: expiresAtIso,
    };

    tx.update(orderRef, {
      Status: "awaiting_payment",
      SaleChannel: "online_portal",
      AgreedPrice: agreedPrice,
      ApprovedAt: nowIso,
      PaymentExpiresAt: expiresAtIso,
    });

    tx.update(listingRef, {
      Status: "Pending",
      ActiveTransactionId: transactionId,
      LockedPrice: agreedPrice,
      PaymentExpiresAt: expiresAtIso,
    });

    return { ok: true, transaction: updatedOrder };
  });

  if (!result.ok) {
    throw new ApiError(result.status, result.error);
  }
  return result.transaction;
}

// ---------------------------------------------------------------------------
// 6. Farmer Cancels Active Payment Lock (`POST /api/orders/[id]/cancel-lock`)
// ---------------------------------------------------------------------------

export async function cancelPaymentLock(
  farmerUid: string,
  transactionId: string
): Promise<Transaction> {
  const orderRef = adminDb.collection(TRANSACTIONS_COL).doc(transactionId);

  const result = await adminDb.runTransaction<
    | { ok: true; transaction: Transaction }
    | { ok: false; status: number; error: string }
  >(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      return { ok: false, status: 404, error: "Transaction not found." };
    }

    const order = sanitizeFirestoreDoc<Transaction>(orderSnap.data());
    if (order.FarmerID !== farmerUid) {
      return {
        ok: false,
        status: 403,
        error: "Only the owning farmer can cancel this payment lock.",
      };
    }

    const listingRef = adminDb.collection(LISTINGS_COL).doc(order.ListingID);
    const listingSnap = await tx.get(listingRef);
    const listing = listingSnap.exists
      ? mapListingDoc(listingSnap.id, listingSnap.data()!)
      : null;

    if (order.Status !== "awaiting_payment") {
      return {
        ok: false,
        status: 409,
        error: `Cannot cancel payment lock for status '${order.Status}'.`,
      };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const alreadyExpired =
      Boolean(order.PaymentExpiresAt) &&
      Date.parse(order.PaymentExpiresAt!) <= nowMs;
    const nextStatus: Transaction["Status"] = alreadyExpired
      ? "expired"
      : "cancelled";

    tx.update(orderRef, {
      Status: nextStatus,
      PaymentExpiresAt: null,
      ...(nextStatus === "cancelled" ? { CancelledAt: nowIso } : {}),
    });

    if (listing && listing.ActiveTransactionId === transactionId) {
      tx.update(listingRef, {
        ...(listing.Status === "Pending" ? { Status: "Available" } : {}),
        ...buildClearedLockFields(),
      });
    }

    return {
      ok: true,
      transaction: {
        ...order,
        Status: nextStatus,
        PaymentExpiresAt: null,
        CancelledAt: nextStatus === "cancelled" ? nowIso : order.CancelledAt,
      },
    };
  });

  if (!result.ok) {
    throw new ApiError(result.status, result.error);
  }
  return result.transaction;
}

// ---------------------------------------------------------------------------
// 7. Farmer Declines a Queued Request (`POST /api/orders/[id]/decline`)
// ---------------------------------------------------------------------------

export async function declineOrder(
  farmerUid: string,
  transactionId: string,
  input: DeclineOrderInput
): Promise<Transaction> {
  const orderRef = adminDb.collection(TRANSACTIONS_COL).doc(transactionId);
  const reason = input.reason?.trim().slice(0, 240) || null;

  const result = await adminDb.runTransaction<
    | { ok: true; transaction: Transaction }
    | { ok: false; status: number; error: string }
  >(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      return { ok: false, status: 404, error: "Transaction not found." };
    }

    const order = sanitizeFirestoreDoc<Transaction>(orderSnap.data());
    if (order.FarmerID !== farmerUid) {
      return {
        ok: false,
        status: 403,
        error: "Only the owning farmer can decline this request.",
      };
    }

    if (order.Status === "awaiting_payment") {
      return {
        ok: false,
        status: 409,
        error: "Cancel the active payment link first before declining this buyer.",
      };
    }

    if (order.Status !== "requested") {
      return {
        ok: false,
        status: 409,
        error: `Cannot decline a request with status '${order.Status}'.`,
      };
    }

    const nowIso = new Date().toISOString();
    tx.update(orderRef, {
      Status: "declined",
      DeclinedAt: nowIso,
      DeclineReason: reason,
    });

    return {
      ok: true,
      transaction: {
        ...order,
        Status: "declined",
        DeclinedAt: nowIso,
        DeclineReason: reason,
      },
    };
  });

  if (!result.ok) {
    throw new ApiError(result.status, result.error);
  }
  return result.transaction;
}

// ---------------------------------------------------------------------------
// 8. Farmer Marks Paid Order as Picked Up / Completed (`POST /api/orders/[id]/complete`)
// ---------------------------------------------------------------------------

export async function completeOrder(
  farmerUid: string,
  transactionId: string
): Promise<Transaction> {
  const orderRef = adminDb.collection(TRANSACTIONS_COL).doc(transactionId);

  const result = await adminDb.runTransaction<
    | { ok: true; transaction: Transaction }
    | { ok: false; status: number; error: string }
  >(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      return { ok: false, status: 404, error: "Transaction not found." };
    }

    const order = sanitizeFirestoreDoc<Transaction>(orderSnap.data());
    if (order.FarmerID !== farmerUid) {
      return {
        ok: false,
        status: 403,
        error: "Only the owning farmer can complete this order.",
      };
    }

    if (order.Status !== "paid") {
      return {
        ok: false,
        status: 409,
        error: `Only 'paid' online orders can be marked completed (current status: '${order.Status}').`,
      };
    }

    const nowIso = new Date().toISOString();
    tx.update(orderRef, {
      Status: "completed",
      CompletedAt: nowIso,
    });

    return {
      ok: true,
      transaction: { ...order, Status: "completed", CompletedAt: nowIso },
    };
  });

  if (!result.ok) {
    throw new ApiError(result.status, result.error);
  }
  return result.transaction;
}

// ---------------------------------------------------------------------------
// 9. Simulated GCash Payment Handler (`POST /api/payments/simulate`)
//    Mirrors what a real GCash/PayMongo webhook would execute atomically.
// ---------------------------------------------------------------------------

export async function processSimulatedPayment(
  buyerUid: string,
  input: SimulatePaymentInput
): Promise<{
  outcome: SimulatePaymentInput["outcome"];
  transaction: Transaction;
  autoDeclinedCount: number;
}> {
  const transactionId = input.transactionId?.trim();
  if (!transactionId) {
    throw new ApiError(400, "transactionId is required.");
  }
  if (!["success", "failed", "cancel"].includes(input.outcome)) {
    throw new ApiError(400, "outcome must be 'success', 'failed', or 'cancel'.");
  }
  if (input.provider !== "simulated_gcash") {
    throw new ApiError(
      400,
      "Only simulated_gcash is supported. Other payment methods are excluded in this release."
    );
  }

  const orderRef = adminDb.collection(TRANSACTIONS_COL).doc(transactionId);

  const result = await adminDb.runTransaction<
    | {
        ok: true;
        outcome: SimulatePaymentInput["outcome"];
        transaction: Transaction;
        autoDeclinedCount: number;
      }
    | { ok: false; status: number; error: string }
  >(async (tx) => {
    // --- READ PHASE ---
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      return { ok: false, status: 404, error: "Transaction not found." };
    }

    const order = sanitizeFirestoreDoc<Transaction>(orderSnap.data());
    if (order.BuyerID !== buyerUid) {
      return {
        ok: false,
        status: 403,
        error: "Only the approved buyer can pay for this order.",
      };
    }

    const listingRef = adminDb.collection(LISTINGS_COL).doc(order.ListingID);
    const listingSnap = await tx.get(listingRef);
    if (!listingSnap.exists) {
      return { ok: false, status: 404, error: "Listing not found." };
    }
    const listing = mapListingDoc(listingSnap.id, listingSnap.data()!);

    // Query queue upfront before writes when finalizing a payment
    const queueSnap =
      input.outcome === "success"
        ? await tx.get(
            adminDb
              .collection(TRANSACTIONS_COL)
              .where("ListingID", "==", order.ListingID)
              .orderBy("CreatedAt", "asc") // Composite Index #1
          )
        : null;

    if (
      order.Status !== "awaiting_payment" ||
      listing.ActiveTransactionId !== transactionId
    ) {
      return {
        ok: false,
        status: 409,
        error: "This payment link is no longer active.",
      };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const lockExpired =
      !isPaymentLockActive(listing, nowMs) ||
      (Boolean(order.PaymentExpiresAt) &&
        Date.parse(order.PaymentExpiresAt!) <= nowMs);

    // Commit expiry cleanup cleanly (never throw inside runTransaction)
    if (lockExpired) {
      tx.update(orderRef, {
        Status: "expired",
        PaymentExpiresAt: null,
      });
      tx.update(listingRef, {
        ...(listing.Status === "Pending" ? { Status: "Available" } : {}),
        ...buildClearedLockFields(),
      });
      return {
        ok: false,
        status: 410,
        error: "Your payment window has expired. This goat is available again.",
      };
    }

    // --- WRITE PHASE ---
    if (input.outcome === "failed") {
      // Lock stays active so the buyer can retry before expiry
      tx.update(orderRef, { PaymentProvider: "simulated_gcash" });
      return {
        ok: true,
        outcome: "failed",
        transaction: { ...order, PaymentProvider: "simulated_gcash" },
        autoDeclinedCount: 0,
      };
    }

    if (input.outcome === "cancel") {
      tx.update(orderRef, {
        Status: "cancelled",
        PaymentProvider: "simulated_gcash",
        PaymentExpiresAt: null,
        CancelledAt: nowIso,
      });
      tx.update(listingRef, {
        ...(listing.Status === "Pending" ? { Status: "Available" } : {}),
        ...buildClearedLockFields(),
      });
      return {
        ok: true,
        outcome: "cancel",
        transaction: {
          ...order,
          Status: "cancelled",
          PaymentProvider: "simulated_gcash",
          PaymentExpiresAt: null,
          CancelledAt: nowIso,
        },
        autoDeclinedCount: 0,
      };
    }

    // outcome === 'success'
    const paymentRef = `SIM-GCASH-${randomUUID().slice(0, 8).toUpperCase()}`;
    const paidOrder: Transaction = {
      ...order,
      Status: "paid",
      SaleChannel: "online_portal",
      PaymentProvider: "simulated_gcash",
      PaymentReference: paymentRef,
      PaymentExpiresAt: null,
      PaidAt: nowIso,
    };

    tx.update(orderRef, {
      Status: "paid",
      SaleChannel: "online_portal",
      PaymentProvider: "simulated_gcash",
      PaymentReference: paymentRef,
      PaymentExpiresAt: null,
      PaidAt: nowIso,
    });

    tx.update(listingRef, {
      Status: "Sold",
      ...buildClearedLockFields(),
      SaleChannel: "online_portal",
      SoldTransactionId: transactionId,
      SoldAt: nowIso,
    });

    let autoDeclinedCount = 0;
    queueSnap?.docs.forEach((doc) => {
      if (doc.id === transactionId) return;
      const other = doc.data() as Transaction;
      if (other.Status === "requested") {
        tx.update(doc.ref, {
          Status: "declined",
          DeclinedAt: nowIso,
          DeclineReason:
            "This goat was sold to another buyer via GCash online checkout.",
        });
        autoDeclinedCount += 1;
      }
    });

    return {
      ok: true,
      outcome: "success",
      transaction: paidOrder,
      autoDeclinedCount,
    };
  });

  if (!result.ok) {
    throw new ApiError(result.status, result.error);
  }
  return {
    outcome: result.outcome,
    transaction: result.transaction,
    autoDeclinedCount: result.autoDeclinedCount,
  };
}