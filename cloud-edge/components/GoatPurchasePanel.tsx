"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useBuyerAuth } from "@/contexts/BuyerAuthContext";
import {
  fetchMyRequests,
  submitOrderRequest,
} from "@/lib/buyerApi";
import { OrderStatusBadge } from "@/components/OrderStatusBadge";
import type { MarketplaceStatus, Transaction } from "@/types/database";

interface GoatPurchasePanelProps {
  listingId: string;
  goatName: string;
  price: number;
  lockedPrice?: number | null;
  status: MarketplaceStatus;
  activeTransactionId?: string | null;
  paymentExpiresAt?: string | null;
  farmerId?: string | null;
  farmerName: string;
  farmLocation: string;
  farmerContactNumber: string;
  payoutConfigured: boolean;
}

function formatCountdown(expiresAt?: string | null): string | null {
  if (!expiresAt) return null;
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) return "Expired";
  const totalSeconds = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function GoatPurchasePanel({
  listingId,
  goatName,
  price,
  lockedPrice,
  status,
  activeTransactionId,
  paymentExpiresAt,
  farmerId,
  farmerName,
  farmLocation,
  farmerContactNumber,
  payoutConfigured,
}: GoatPurchasePanelProps) {
  const {
    user,
    buyer,
    loading,
    openAuthModal,
    getIdToken,
    refreshActiveRequestsCount,
  } = useBuyerAuth();

  const [buyerMessage, setBuyerMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [existingTx, setExistingTx] = useState<Transaction | null>(null);
  const [queuePosition, setQueuePosition] = useState<number | null>(null);
  const [checkingExisting, setCheckingExisting] = useState(false);
  const [countdown, setCountdown] = useState<string | null>(() =>
    formatCountdown(paymentExpiresAt)
  );

  // Live timer if listing is currently Pending
  useEffect(() => {
    if (status !== "Pending" || !paymentExpiresAt) {
      setCountdown(null);
      return;
    }
    setCountdown(formatCountdown(paymentExpiresAt));
    const timer = setInterval(() => {
      setCountdown(formatCountdown(paymentExpiresAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [status, paymentExpiresAt]);

  // Check whether the logged-in buyer already has a request for this goat
  useEffect(() => {
    let cancelled = false;
    async function checkExistingRequest() {
      if (!user) {
        setExistingTx(null);
        setQueuePosition(null);
        return;
      }
      setCheckingExisting(true);
      try {
        const token = await getIdToken();
        const requests = await fetchMyRequests(token);
        const activeMatch = requests.find(
          (item) =>
            item.transaction.ListingID === listingId &&
            (item.transaction.Status === "requested" ||
              item.transaction.Status === "awaiting_payment" ||
              item.transaction.Status === "paid" ||
              item.transaction.Status === "completed")
        );
        if (!cancelled) {
          setExistingTx(activeMatch?.transaction ?? null);
        }
      } catch (err) {
        console.warn("Could not check existing buyer requests:", err);
      } finally {
        if (!cancelled) setCheckingExisting(false);
      }
    }
    checkExistingRequest();
    return () => {
      cancelled = true;
    };
  }, [user, listingId, getIdToken]);

  const cleanDialNumber = farmerContactNumber.replace(/[^\d+]/g, "");
  const isOwnListing = Boolean(user && farmerId && user.uid === farmerId);

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(farmerContactNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in insecure context
    }
  };

  const handleRequestToBuy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!user) {
      openAuthModal({
        mode: "signin",
        reason: `Sign in as a buyer to request ${goatName} for online GCash checkout.`,
      });
      return;
    }

    if (!buyer) {
      openAuthModal({
        mode: "profile",
        reason:
          "Complete your buyer contact details once so the farmer can coordinate with you.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const token = await getIdToken();
      const response = await submitOrderRequest(token, {
        listingId,
        buyerMessage: buyerMessage.trim() || undefined,
      });

      if (response.transaction) {
        setExistingTx(response.transaction);
      }
      if (typeof response.queuePosition === "number") {
        setQueuePosition(response.queuePosition);
      }
      setBuyerMessage("");
      await refreshActiveRequestsCount();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit buy request."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isWinningBuyer =
    existingTx &&
    existingTx.Status === "awaiting_payment" &&
    (!activeTransactionId ||
      existingTx.TransactionID === activeTransactionId);

  return (
    <div className="space-y-4">
      {/* Online GCash Order Card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-gray-900">
              Online Order &amp; GCash Checkout
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              FIFO buyer queue • Farmer approval locks the goat for GCash payment
            </p>
          </div>
          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
            GCash Only
          </span>
        </div>

        {/* Listing Sold State */}
        {status === "Sold" ? (
          <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 space-y-2">
            <p className="text-sm font-bold text-gray-900">
              This goat has been sold
            </p>
            <p className="text-xs text-gray-600">
              {existingTx &&
              (existingTx.Status === "paid" || existingTx.Status === "completed")
                ? "You purchased this goat via online GCash checkout."
                : "Another buyer completed online GCash checkout for this listing."}
            </p>
            {existingTx &&
              (existingTx.Status === "paid" ||
                existingTx.Status === "completed") && (
                <Link
                  href={`/checkout/${existingTx.TransactionID}`}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 pt-1"
                >
                  View GCash Payment Receipt →
                </Link>
              )}
          </div>
        ) : isWinningBuyer && existingTx ? (
          /* Approved Buyer Ready to Pay */
          <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-blue-900 uppercase tracking-wide">
                Your Request Was Approved
              </span>
              <OrderStatusBadge status={existingTx.Status} />
            </div>
            <p className="text-xs text-blue-900 leading-relaxed">
              This goat is locked for you at{" "}
              <span className="font-bold">
                ₱{(existingTx.AgreedPrice ?? lockedPrice ?? price).toLocaleString("en-PH")}
              </span>
              . Complete your GCash payment before the timer expires.
            </p>
            {countdown && (
              <p className="text-xs font-mono font-semibold text-blue-800">
                Time remaining: {countdown}
              </p>
            )}
            <Link
              href={`/checkout/${existingTx.TransactionID}`}
              className="block w-full text-center py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm transition-colors shadow-xs"
            >
              Proceed to GCash Checkout
            </Link>
          </div>
        ) : status === "Pending" ? (
          /* Reserved by Another Buyer */
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2">
            <p className="text-sm font-bold text-amber-900">
              Reserved — Awaiting GCash Payment
            </p>
            <p className="text-xs text-amber-800 leading-relaxed">
              The farmer approved an earlier buyer in the queue. If payment is
              not completed before the reservation expires, this goat will
              automatically return to Available.
            </p>
            {countdown && (
              <p className="text-xs font-mono font-semibold text-amber-900">
                Lock expires in: {countdown}
              </p>
            )}
          </div>
        ) : !payoutConfigured ? (
          /* Mandatory GCash Payout Receiver Gate */
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-1.5">
            <p className="text-sm font-bold text-amber-900">
              Online Ordering Temporarily Unavailable
            </p>
            <p className="text-xs text-amber-800 leading-relaxed">
              This farmer has not configured a GCash payout receiver yet. You
              can still contact the farmer below to ask questions or let them
              know you&apos;re interested once their GCash account is set up.
            </p>
          </div>
        ) : isOwnListing ? (
          <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 text-xs text-gray-600">
            You are signed in as the farmer who owns this listing. Manage
            incoming buyer requests from your Smart G-ID Net-Edge mobile app.
          </div>
        ) : existingTx ? (
          /* Buyer Already Submitted a Request */
          <div className="rounded-xl bg-teal-50 border border-teal-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-teal-950">
                Buy Request Submitted
              </span>
              <OrderStatusBadge status={existingTx.Status} />
            </div>
            <p className="text-xs text-teal-900 leading-relaxed">
              {queuePosition
                ? `You are #${queuePosition} in the FIFO buyer queue for ${goatName}.`
                : `Your buy request for ${goatName} is in the farmer's queue.`}{" "}
              Feel free to call or text the farmer below to ask questions or
              negotiate before they approve your GCash payment link.
            </p>
            <div className="flex items-center gap-3 pt-1">
              <Link
                href="/requests"
                className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors"
              >
                Track in My Requests
              </Link>
              <span className="text-[11px] font-mono text-teal-800">
                Ref: {existingTx.TransactionID}
              </span>
            </div>
          </div>
        ) : (
          /* Request to Buy Form */
          <form onSubmit={handleRequestToBuy} className="space-y-3">
            {error && (
              <div className="text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="buyer-message"
                className="block text-xs font-semibold text-gray-700 mb-1"
              >
                Note to Farmer{" "}
                <span className="font-normal text-gray-400">(Optional)</span>
              </label>
              <textarea
                id="buyer-message"
                rows={2}
                maxLength={500}
                value={buyerMessage}
                onChange={(e) => setBuyerMessage(e.target.value)}
                placeholder="Preferred pickup date, questions, or price inquiry..."
                className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100 resize-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || loading || checkingExisting}
              className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-bold text-sm transition-colors shadow-xs"
            >
              {submitting
                ? "Submitting Request..."
                : !user
                  ? "Sign In to Request to Buy"
                  : !buyer
                    ? "Complete Profile to Request to Buy"
                    : `Request to Buy — ₱${price.toLocaleString("en-PH")}`}
            </button>

            <p className="text-[11px] text-gray-500 leading-relaxed">
              No payment is charged yet. Once the farmer approves your request
              and confirms the final price, you will receive a timed{" "}
              <span className="font-semibold text-gray-700">GCash</span>{" "}
              checkout link.
            </p>
          </form>
        )}
      </div>

      {/* Always-Visible Farmer Contact Card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
              Direct Farmer Coordination
            </span>
            <h3 className="text-base font-bold text-gray-900 mt-0.5">
              {farmerName}
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">📍 {farmLocation}</p>
          </div>
          <span className="text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full font-semibold">
            Verified Farmer
          </span>
        </div>

        <p className="text-xs text-gray-600 leading-relaxed">
          Need to inspect, negotiate, or arrange pickup before finalizing
          payment? Contact the farmer directly—final checkout stays online via{" "}
          <span className="font-semibold text-gray-800">GCash</span>.
        </p>

        <div className="rounded-xl bg-gray-50 border border-gray-200 px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] text-gray-400 block">
              Farmer Contact Number
            </span>
            <span className="text-base font-mono font-bold text-gray-900">
              {farmerContactNumber}
            </span>
          </div>
          <button
            type="button"
            onClick={handleCopyPhone}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:border-teal-600 hover:text-teal-700 text-gray-700 transition-colors"
          >
            {copied ? "Copied!" : "Copy"}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={`tel:${cleanDialNumber}`}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold transition-colors"
          >
            <span>📞</span> Call Farmer
          </a>
          <a
            href={`sms:${cleanDialNumber}`}
            className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-gray-300 hover:border-teal-600 bg-white hover:bg-teal-50/50 text-gray-800 hover:text-teal-700 text-xs font-semibold transition-colors"
          >
            <span>💬</span> Send SMS
          </a>
        </div>
      </div>
    </div>
  );
}