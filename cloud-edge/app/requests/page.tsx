"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { OrderStatusBadge } from "@/components/OrderStatusBadge";
import { useBuyerAuth } from "@/contexts/BuyerAuthContext";
import {
  fetchMyRequests,
  type BuyerTransactionView,
} from "@/lib/buyerApi";

type FilterTab = "all" | "active" | "paid" | "closed";

function formatRemaining(expiresAt?: string | null): string | null {
  if (!expiresAt) return null;
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) return "Expired";
  const mins = Math.floor(diffMs / 60_000);
  const secs = Math.floor((diffMs % 60_000) / 1000);
  return `${mins}m ${String(secs).padStart(2, "0")}s left`;
}

export default function MyRequestsPage() {
  const {
    user,
    buyer,
    loading,
    openAuthModal,
    getIdToken,
    refreshActiveRequestsCount,
  } = useBuyerAuth();

  const [requests, setRequests] = useState<BuyerTransactionView[]>([]);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<FilterTab>("all");
  const [, setTick] = useState(0);

  const loadRequests = useCallback(async () => {
    if (!user) return;
    setFetching(true);
    setError(null);
    try {
      const token = await getIdToken();
      const data = await fetchMyRequests(token);
      setRequests(data);
      await refreshActiveRequestsCount();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load your requests."
      );
    } finally {
      setFetching(false);
    }
  }, [user, getIdToken, refreshActiveRequestsCount]);

  useEffect(() => {
    if (user) {
      loadRequests();
    } else {
      setRequests([]);
    }
  }, [user, loadRequests]);

  // Refresh live countdown labels every second when awaiting_payment orders exist
  useEffect(() => {
    const hasTimer = requests.some(
      (r) =>
        r.transaction.Status === "awaiting_payment" &&
        Boolean(r.transaction.PaymentExpiresAt)
    );
    if (!hasTimer) return;
    const interval = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, [requests]);

  const filteredRequests = requests.filter(({ transaction }) => {
    if (tab === "active") {
      return (
        transaction.Status === "requested" ||
        transaction.Status === "awaiting_payment"
      );
    }
    if (tab === "paid") {
      return (
        transaction.Status === "paid" || transaction.Status === "completed"
      );
    }
    if (tab === "closed") {
      return (
        transaction.Status === "declined" ||
        transaction.Status === "cancelled" ||
        transaction.Status === "expired"
      );
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-gray-50/50 flex flex-col">
      <Navbar />

      <main className="max-w-5xl w-full mx-auto px-4 py-8 flex-1">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight">
              My Buy Requests
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">
              Track farmer approvals, contact farmers directly, and complete
              GCash payments.
            </p>
          </div>

          {user && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openAuthModal({ mode: "profile" })}
                className="px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:border-teal-600 text-xs font-semibold text-gray-700 hover:text-teal-700 transition-colors"
              >
                {buyer ? "Edit Profile" : "Complete Profile"}
              </button>
              <button
                type="button"
                onClick={loadRequests}
                disabled={fetching}
                className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
              >
                {fetching ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-sm text-gray-500">
            Checking your session...
          </div>
        ) : !user ? (
          <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center space-y-4">
            <h2 className="text-lg font-bold text-gray-900">
              Sign in to view your buy requests
            </h2>
            <p className="text-sm text-gray-500 max-w-md mx-auto">
              Create or sign in to your Smart G-ID buyer account to track order
              approvals and pay via GCash.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => openAuthModal({ mode: "signin" })}
                className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold transition-colors"
              >
                Buyer Sign In
              </button>
              <Link
                href="/"
                className="px-5 py-2.5 rounded-xl border border-gray-200 hover:border-teal-600 text-gray-700 text-sm font-semibold transition-colors"
              >
                Browse Goats
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "all", label: `All (${requests.length})` },
                  { id: "active", label: "Active" },
                  { id: "paid", label: "Paid & Completed" },
                  { id: "closed", label: "Declined / Closed" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    tab === item.id
                      ? "bg-teal-600 text-white border-teal-600"
                      : "bg-white text-gray-600 border-gray-200 hover:border-teal-500"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-700">
                {error}
              </div>
            )}

            {fetching && requests.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-sm text-gray-500">
                Loading your requests...
              </div>
            ) : filteredRequests.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center space-y-3">
                <p className="text-base font-bold text-gray-900">
                  No requests found
                </p>
                <p className="text-xs text-gray-500">
                  Browse the marketplace and tap &ldquo;Request to Buy&rdquo; on
                  any available goat to start an online GCash order.
                </p>
                <Link
                  href="/"
                  className="inline-block px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
                >
                  Explore Marketplace
                </Link>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredRequests.map((item) => {
                  const {
                    transaction: tx,
                    farmerName,
                    farmLocation,
                    farmerContactNumber,
                  } = item;
                  const cleanDial = farmerContactNumber
                    ? farmerContactNumber.replace(/[^\d+]/g, "")
                    : "";
                  const remaining =
                    tx.Status === "awaiting_payment"
                      ? formatRemaining(tx.PaymentExpiresAt)
                      : null;

                  return (
                    <div
                      key={tx.TransactionID}
                      className="bg-white border border-gray-200 rounded-2xl p-5 shadow-xs flex flex-col md:flex-row gap-5"
                    >
                      {/* Thumbnail */}
                      <Link
                        href={`/goat/${encodeURIComponent(tx.ListingID)}`}
                        className="w-full md:w-32 h-32 rounded-xl overflow-hidden bg-gray-100 shrink-0 block"
                      >
                        <img
                          src={
                            tx.ImageSnapshot ||
                            "https://images.unsplash.com/photo-1524024973431-2ad916746881?auto=format&fit=crop&w=400&q=80"
                          }
                          alt={tx.GoatNameSnapshot}
                          className="w-full h-full object-cover"
                        />
                      </Link>

                      {/* Core Details */}
                      <div className="flex-1 min-w-0 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <Link
                              href={`/goat/${encodeURIComponent(tx.ListingID)}`}
                              className="text-lg font-bold text-gray-900 hover:text-teal-700 transition-colors"
                            >
                              {tx.GoatNameSnapshot}
                            </Link>
                            <p className="text-xs text-gray-500 font-mono">
                              {tx.RFID_TagID}
                              {typeof tx.WeightSnapshot === "number"
                                ? ` • ${tx.WeightSnapshot.toFixed(1)} kg`
                                : ""}
                            </p>
                          </div>
                          <OrderStatusBadge status={tx.Status} />
                        </div>

                        {/* Pricing */}
                        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
                          <span className="text-base font-extrabold text-teal-700">
                            ₱{tx.AgreedPrice.toLocaleString("en-PH")}
                          </span>
                          {tx.AgreedPrice !== tx.ListedPrice && (
                            <span className="text-gray-400 line-through">
                              ₱{tx.ListedPrice.toLocaleString("en-PH")}
                            </span>
                          )}
                          <span className="text-gray-400">
                            Requested{" "}
                            {new Date(tx.CreatedAt).toLocaleString("en-PH", {
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>

                        {/* Always-Visible Farmer Contact */}
                        <div className="rounded-xl bg-gray-50 border border-gray-100 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-semibold text-gray-900">
                              {farmerName}
                            </span>
                            {farmLocation && (
                              <span className="text-gray-500">
                                {" "}
                                • {farmLocation}
                              </span>
                            )}
                            {farmerContactNumber && (
                              <span className="block font-mono text-gray-700 mt-0.5">
                                {farmerContactNumber}
                              </span>
                            )}
                          </div>
                          {farmerContactNumber && (
                            <div className="flex items-center gap-2">
                              <a
                                href={`tel:${cleanDial}`}
                                className="px-2.5 py-1 rounded-lg bg-white border border-gray-200 hover:border-teal-600 text-gray-700 hover:text-teal-700 font-semibold"
                              >
                                Call
                              </a>
                              <a
                                href={`sms:${cleanDial}`}
                                className="px-2.5 py-1 rounded-lg bg-white border border-gray-200 hover:border-teal-600 text-gray-700 hover:text-teal-700 font-semibold"
                              >
                                SMS
                              </a>
                            </div>
                          )}
                        </div>

                        {tx.DeclineReason && tx.Status === "declined" && (
                          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
                            Note: {tx.DeclineReason}
                          </p>
                        )}

                        {tx.PaymentReference && (
                          <p className="text-xs font-mono text-emerald-700">
                            GCash Reference: {tx.PaymentReference}
                          </p>
                        )}

                        {/* Action Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <span className="text-[11px] font-mono text-gray-400">
                            {tx.TransactionID}
                          </span>

                          <div className="flex items-center gap-2.5">
                            {remaining && (
                              <span className="text-xs font-mono font-semibold text-blue-700">
                                ⏱ {remaining}
                              </span>
                            )}

                            {tx.Status === "awaiting_payment" && (
                              <Link
                                href={`/checkout/${tx.TransactionID}`}
                                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors shadow-xs"
                              >
                                Pay via GCash →
                              </Link>
                            )}

                            {(tx.Status === "paid" ||
                              tx.Status === "completed") && (
                              <Link
                                href={`/checkout/${tx.TransactionID}`}
                                className="px-4 py-2 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold transition-colors"
                              >
                                View Receipt
                              </Link>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}