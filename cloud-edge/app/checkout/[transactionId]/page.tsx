"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { OrderStatusBadge } from "@/components/OrderStatusBadge";
import { useBuyerAuth } from "@/contexts/BuyerAuthContext";
import {
  fetchOrderDetail,
  simulateGcashPayment,
  type OrderDetailView,
} from "@/lib/buyerApi";

function formatClock(expiresAt?: string | null): {
  label: string;
  expired: boolean;
} {
  if (!expiresAt) return { label: "--:--", expired: false };
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) {
    return { label: "00:00", expired: true };
  }
  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const label =
    hours > 0
      ? `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return { label, expired: false };
}

export default function SimulatedGcashCheckoutPage() {
  const params = useParams<{ transactionId: string }>();
  const transactionId = decodeURIComponent(params?.transactionId || "");

  const {
    user,
    loading,
    openAuthModal,
    getIdToken,
    refreshActiveRequestsCount,
  } = useBuyerAuth();

  const [detail, setDetail] = useState<OrderDetailView | null>(null);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState<
    "success" | "failed" | "cancel" | null
  >(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [clock, setClock] = useState<{ label: string; expired: boolean }>({
    label: "--:--",
    expired: false,
  });

  const loadOrder = useCallback(async () => {
    if (!user || !transactionId) return;
    setFetching(true);
    setError(null);
    try {
      const token = await getIdToken();
      const data = await fetchOrderDetail(token, transactionId);
      setDetail(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load checkout details."
      );
    } finally {
      setFetching(false);
    }
  }, [user, transactionId, getIdToken]);

  useEffect(() => {
    if (user && transactionId) {
      loadOrder();
    }
  }, [user, transactionId, loadOrder]);

  // Countdown tick while awaiting_payment; reload once timer hits zero so lazy expiry runs
  useEffect(() => {
    const tx = detail?.transaction;
    if (!tx || tx.Status !== "awaiting_payment" || !tx.PaymentExpiresAt) {
      return;
    }

    const update = () => {
      const next = formatClock(tx.PaymentExpiresAt);
      setClock(next);
      if (next.expired) {
        loadOrder();
      }
    };

    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [detail?.transaction, loadOrder]);

  const handleSimulate = async (outcome: "success" | "failed" | "cancel") => {
    if (!detail?.transaction) return;

    if (outcome === "cancel") {
      const confirmed = window.confirm(
        "Cancel this GCash payment link and release the reservation on this goat?"
      );
      if (!confirmed) return;
    }

    setSimulating(outcome);
    setFeedback(null);
    setError(null);

    try {
      const token = await getIdToken();
      const res = await simulateGcashPayment(token, {
        transactionId: detail.transaction.TransactionID,
        outcome,
      });

      setDetail((prev) =>
        prev ? { ...prev, transaction: res.transaction } : prev
      );
      await refreshActiveRequestsCount();

      if (outcome === "success") {
        setFeedback({
          type: "success",
          text: `GCash payment confirmed! Reference: ${res.transaction.PaymentReference}. The goat is now marked Sold to you.`,
        });
      } else if (outcome === "failed") {
        setFeedback({
          type: "warning",
          text: "Simulated GCash payment failed. Your reservation lock is still active—you can retry before the countdown expires.",
        });
      } else {
        setFeedback({
          type: "warning",
          text: "Payment cancelled. This goat has been unlocked and returned to Available.",
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Payment simulation failed."
      );
      await loadOrder();
    } finally {
      setSimulating(null);
    }
  };

  const tx = detail?.transaction;
  const farmer = detail?.farmer;
  const cleanDial = farmer?.ContactNumber
    ? farmer.ContactNumber.replace(/[^\d+]/g, "")
    : "";

  return (
    <div className="min-h-screen bg-gray-50/50 flex flex-col">
      <Navbar />

      <main className="max-w-3xl w-full mx-auto px-4 py-8 flex-1 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <Link
            href="/requests"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800"
          >
            ← Back to My Requests
          </Link>
          {tx && <OrderStatusBadge status={tx.Status} />}
        </div>

        {loading || (fetching && !detail) ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-sm text-gray-500">
            Loading GCash checkout...
          </div>
        ) : !user ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center space-y-4">
            <h1 className="text-lg font-bold text-gray-900">
              Sign in to access GCash checkout
            </h1>
            <p className="text-xs text-gray-500">
              Only the approved buyer for this order can view and complete
              payment.
            </p>
            <button
              type="button"
              onClick={() => openAuthModal({ mode: "signin" })}
              className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold"
            >
              Buyer Sign In
            </button>
          </div>
        ) : error && !tx ? (
          <div className="bg-white border border-rose-200 rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm font-bold text-rose-700">{error}</p>
            <Link
              href="/requests"
              className="inline-block text-xs font-semibold text-teal-700 hover:underline"
            >
              Return to My Requests
            </Link>
          </div>
        ) : tx ? (
          <>
            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
                {error}
              </div>
            )}

            {feedback && (
              <div
                className={`rounded-xl px-4 py-3 text-xs border ${
                  feedback.type === "success"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Order Summary Card */}
            <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row gap-4 items-start">
                <img
                  src={
                    tx.ImageSnapshot ||
                    "https://images.unsplash.com/photo-1524024973431-2ad916746881?auto=format&fit=crop&w=400&q=80"
                  }
                  alt={tx.GoatNameSnapshot}
                  className="w-24 h-24 rounded-xl object-cover bg-gray-100 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <span className="text-[11px] font-mono text-gray-400">
                    {tx.TransactionID}
                  </span>
                  <h1 className="text-xl font-extrabold text-gray-900">
                    {tx.GoatNameSnapshot}
                  </h1>
                  <p className="text-xs text-gray-500 mt-0.5">
                    RFID: <span className="font-mono">{tx.RFID_TagID}</span>
                    {typeof tx.WeightSnapshot === "number"
                      ? ` • ${tx.WeightSnapshot.toFixed(1)} kg`
                      : ""}
                  </p>
                </div>
                <div className="sm:text-right">
                  <span className="text-[11px] text-gray-400 block">
                    Total Due (PHP)
                  </span>
                  <span className="text-2xl font-extrabold text-blue-700">
                    ₱{tx.AgreedPrice.toLocaleString("en-PH")}
                  </span>
                  {tx.AgreedPrice !== tx.ListedPrice && (
                    <span className="block text-xs text-gray-400 line-through">
                      Listed: ₱{tx.ListedPrice.toLocaleString("en-PH")}
                    </span>
                  )}
                </div>
              </div>

              {/* System Limitation Notice */}
              <div className="rounded-xl bg-blue-50/70 border border-blue-100 px-4 py-3 text-xs text-blue-900">
                <span className="font-bold">Payment Method:</span> GCash is the
                sole supported online payment channel in this release. Maya,
                bank transfers, cards, and direct cash checkout are not
                supported.
              </div>

              {/* Active Payment Box */}
              {tx.Status === "awaiting_payment" && (
                <div className="rounded-2xl border-2 border-blue-200 bg-linear-to-b from-blue-50/60 to-white p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-blue-600 text-white font-extrabold text-sm">
                        G
                      </span>
                      <div>
                        <h2 className="text-sm font-bold text-gray-900">
                          Simulated GCash Express Pay
                        </h2>
                        <p className="text-[11px] text-gray-500">
                          Sandbox webhook simulator (`simulated_gcash`)
                        </p>
                      </div>
                    </div>

                    <div className="px-3 py-1.5 rounded-lg bg-white border border-blue-200 text-right">
                      <span className="text-[10px] uppercase tracking-wider text-gray-400 block">
                        Payment Window
                      </span>
                      <span className="text-sm font-mono font-bold text-blue-700">
                        {clock.label}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      disabled={simulating !== null || clock.expired}
                      onClick={() => handleSimulate("success")}
                      className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm transition-colors shadow-xs"
                    >
                      {simulating === "success"
                        ? "Confirming GCash Payment..."
                        : `Pay ₱${tx.AgreedPrice.toLocaleString("en-PH")} via Simulated GCash`}
                    </button>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={simulating !== null || clock.expired}
                        onClick={() => handleSimulate("failed")}
                        className="py-2.5 px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-60 text-amber-900 text-xs font-semibold transition-colors"
                      >
                        {simulating === "failed"
                          ? "Simulating Failure..."
                          : "Simulate Failed Payment"}
                      </button>

                      <button
                        type="button"
                        disabled={simulating !== null || clock.expired}
                        onClick={() => handleSimulate("cancel")}
                        className="py-2.5 px-3 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-60 text-gray-700 text-xs font-semibold transition-colors"
                      >
                        {simulating === "cancel"
                          ? "Cancelling..."
                          : "Cancel & Release Lock"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Paid / Completed Receipt */}
              {(tx.Status === "paid" || tx.Status === "completed") && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-emerald-950">
                      {tx.Status === "completed"
                        ? "Order Paid & Handover Completed"
                        : "GCash Payment Confirmed"}
                    </h2>
                    <span className="text-xs font-mono font-bold text-emerald-700">
                      {tx.PaymentReference || "SIM-GCASH"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-emerald-900">
                    <div>
                      <span className="text-emerald-700/80 block">
                        Amount Paid
                      </span>
                      <span className="font-bold">
                        ₱{tx.AgreedPrice.toLocaleString("en-PH")} (GCash)
                      </span>
                    </div>
                    {tx.PaidAt && (
                      <div>
                        <span className="text-emerald-700/80 block">
                          Paid At
                        </span>
                        <span className="font-semibold">
                          {new Date(tx.PaidAt).toLocaleString("en-PH")}
                        </span>
                      </div>
                    )}
                    {tx.CompletedAt && (
                      <div>
                        <span className="text-emerald-700/80 block">
                          Handover Completed
                        </span>
                        <span className="font-semibold">
                          {new Date(tx.CompletedAt).toLocaleString("en-PH")}
                        </span>
                      </div>
                    )}
                  </div>

                  {tx.Status === "paid" && (
                    <p className="text-xs text-emerald-900 pt-1">
                      Coordinate farm pickup or delivery using the farmer&apos;s
                      contact info below. Once you receive the goat, the farmer
                      will mark the handover as completed.
                    </p>
                  )}
                </div>
              )}

              {/* Non-payable States */}
              {(tx.Status === "requested" ||
                tx.Status === "expired" ||
                tx.Status === "cancelled" ||
                tx.Status === "declined") && (
                <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 text-xs text-gray-700 space-y-2">
                  <p className="font-semibold text-gray-900">
                    {tx.Status === "requested"
                      ? "Waiting for farmer approval before GCash checkout opens."
                      : tx.Status === "expired"
                        ? "This GCash payment window has expired and the goat was unlocked."
                        : tx.Status === "cancelled"
                          ? "This payment link was cancelled."
                          : "This buy request was declined."}
                  </p>
                  {tx.DeclineReason && (
                    <p className="text-rose-700">Reason: {tx.DeclineReason}</p>
                  )}
                  <Link
                    href={`/goat/${encodeURIComponent(tx.ListingID)}`}
                    className="inline-block font-semibold text-teal-700 hover:underline"
                  >
                    View Goat Listing →
                  </Link>
                </div>
              )}
            </div>

            {/* Always-Visible Farmer Contact Card */}
            {farmer && (
              <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
                    Farmer Contact for Coordination &amp; Pickup
                  </span>
                  <h3 className="text-base font-bold text-gray-900 mt-0.5">
                    {farmer.FullName}
                  </h3>
                  <p className="text-xs text-gray-500">
                    📍 {farmer.FarmLocation}
                  </p>
                  {farmer.ContactNumber && (
                    <p className="text-sm font-mono font-bold text-gray-900 mt-1">
                      {farmer.ContactNumber}
                    </p>
                  )}
                </div>

                {farmer.ContactNumber && (
                  <div className="flex items-center gap-2">
                    <a
                      href={`tel:${cleanDial}`}
                      className="px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold transition-colors"
                    >
                      📞 Call Farmer
                    </a>
                    <a
                      href={`sms:${cleanDial}`}
                      className="px-4 py-2 rounded-xl border border-gray-300 hover:border-teal-600 bg-white text-gray-800 hover:text-teal-700 text-xs font-semibold transition-colors"
                    >
                      💬 SMS
                    </a>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}