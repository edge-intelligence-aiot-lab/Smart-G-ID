"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getContactInteractions } from "@/lib/storage";
import { useBuyerAuth } from "@/contexts/BuyerAuthContext";

export function Navbar() {
  const [inquiryCount, setInquiryCount] = useState<number>(0);
  const [menuOpen, setMenuOpen] = useState(false);

  const {
    user,
    buyer,
    authPhone,
    loading,
    activeRequestsCount,
    openAuthModal,
    signOutBuyer,
  } = useBuyerAuth();

  useEffect(() => {
    const items = getContactInteractions();
    setInquiryCount(items.length);

    const handleUpdate = () => {
      const updated = getContactInteractions();
      setInquiryCount(updated.length);
    };

    window.addEventListener("smart-gid-inquiry-updated", handleUpdate);
    window.addEventListener("storage", handleUpdate);

    return () => {
      window.removeEventListener("smart-gid-inquiry-updated", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  const displayName =
    buyer?.FullName?.split(" ")[0] ||
    (authPhone ? authPhone.slice(-4) : "Buyer");

  return (
    <header className="border-b border-gray-200 bg-white sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
        {/* Logo & Directory Tag */}
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 bg-teal-600 rounded-lg flex items-center justify-center shadow-xs">
              <span className="text-white font-bold text-sm">G</span>
            </div>
            <span className="text-xl font-bold text-gray-900 tracking-tight">
              Smart<span className="text-teal-600">G-ID</span>
            </span>
          </Link>
          <span className="hidden md:inline-block text-xs bg-gray-100 text-gray-600 font-medium px-2 py-0.5 rounded">
            Livestock Directory
          </span>
        </div>

        {/* Navigation Actions */}
        <div className="flex items-center gap-2">
          {/* My Online Requests Link */}
          <Link
            href="/requests"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 hover:border-teal-600 bg-white hover:bg-teal-50/50 text-gray-700 hover:text-teal-700 text-xs sm:text-sm font-medium transition-all shadow-xs"
          >
            <svg
              className="w-4 h-4 text-teal-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
              />
            </svg>
            <span className="hidden xs:inline">My Requests</span>
            <span className="xs:hidden">Requests</span>
            {user && activeRequestsCount > 0 && (
              <span className="bg-blue-600 text-white text-[11px] font-bold px-1.5 py-0.2 rounded-full min-w-5 text-center">
                {activeRequestsCount}
              </span>
            )}
          </Link>

          {/* Inquiry / Contacted Listings Link */}
          <Link
            href="/history"
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 hover:border-teal-600 bg-white hover:bg-teal-50/50 text-gray-700 hover:text-teal-700 text-xs sm:text-sm font-medium transition-all shadow-xs"
          >
            <svg
              className="w-4 h-4 text-teal-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <span>Inquiries</span>
            {inquiryCount > 0 && (
              <span className="bg-teal-600 text-white text-[11px] font-bold px-1.5 py-0.2 rounded-full min-w-5 text-center">
                {inquiryCount}
              </span>
            )}
          </Link>

          {/* Buyer Account Control */}
          {!loading &&
            (user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs sm:text-sm font-semibold transition-colors"
                >
                  <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[11px] font-bold flex items-center justify-center uppercase">
                    {displayName.charAt(0)}
                  </span>
                  <span className="max-w-24 truncate">{displayName}</span>
                </button>

                {menuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMenuOpen(false)}
                    />
                    <div className="absolute right-0 mt-2 w-56 rounded-xl border border-gray-200 bg-white shadow-lg py-1.5 z-50 text-xs">
                      <div className="px-3.5 py-2 border-b border-gray-100">
                        <p className="font-semibold text-gray-900 truncate">
                          {buyer?.FullName || "Profile Incomplete"}
                        </p>
                        <p className="text-gray-500 font-mono truncate">
                          {authPhone || "Mobile Account"}
                        </p>
                      </div>
                      <Link
                        href="/requests"
                        onClick={() => setMenuOpen(false)}
                        className="block px-3.5 py-2 text-gray-700 hover:bg-gray-50 font-medium"
                      >
                        My Online Requests
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          openAuthModal({ mode: "profile" });
                        }}
                        className="w-full text-left px-3.5 py-2 text-gray-700 hover:bg-gray-50 font-medium"
                      >
                        {buyer ? "Edit Buyer Profile" : "Complete Buyer Profile"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setMenuOpen(false);
                          await signOutBuyer();
                        }}
                        className="w-full text-left px-3.5 py-2 text-rose-600 hover:bg-rose-50 font-medium border-t border-gray-100 mt-1"
                      >
                        Sign Out
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal({ mode: "signin" })}
                className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-semibold transition-colors shadow-xs"
              >
                Buyer Sign In
              </button>
            ))}
        </div>
      </div>
    </header>
  );
}