"use client";

import React, { useEffect, useState } from "react";
import {
  formatFirebaseAuthError,
  useBuyerAuth,
  type AuthModalMode,
} from "@/contexts/BuyerAuthContext";
import {
  formatPhoneE164,
  isValidPhMobile,
  isValidPin,
  syntheticEmailToPhone,
} from "@/lib/phoneAuth";

export function BuyerAuthModal() {
  const {
    user,
    buyer,
    authPhone,
    isAuthModalOpen,
    authModalMode,
    authModalReason,
    closeAuthModal,
    signInWithPhonePin,
    signUpWithPhonePin,
    updateBuyerProfile,
    signOutBuyer,
  } = useBuyerAuth();

  const [mode, setMode] = useState<AuthModalMode>(authModalMode);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showPin, setShowPin] = useState(false);

  const [fullName, setFullName] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [location, setLocation] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthModalOpen) return;
    setError(null);
    setPin("");
    setConfirmPin("");
    setShowPin(false);

    if (user) {
      setMode("profile");
      setFullName(buyer?.FullName || "");
      setContactNumber(
        buyer?.ContactNumber ||
          authPhone ||
          syntheticEmailToPhone(user.email) ||
          ""
      );
      setLocation(buyer?.Location || "");
    } else {
      setMode(authModalMode === "signup" ? "signup" : "signin");
    }
  }, [isAuthModalOpen, authModalMode, user, buyer, authPhone]);

  if (!isAuthModalOpen) return null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isValidPhMobile(phoneNumber)) {
      setError(
        "Please enter a valid Philippine mobile number (e.g. 0917 555 0192 or +63 917 555 0192)."
      );
      return;
    }

    if (!isValidPin(pin)) {
      setError("PIN must be exactly 6 numeric digits.");
      return;
    }

    if (mode === "signup" && pin !== confirmPin) {
      setError("PINs do not match. Please re-enter the same 6-digit PIN.");
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "signin") {
        await signInWithPhonePin(phoneNumber, pin);
      } else {
        await signUpWithPhonePin(phoneNumber, pin);
        setContactNumber(formatPhoneE164(phoneNumber));
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim() || fullName.trim().length < 2) {
      setError("Please enter your full name (at least 2 characters).");
      return;
    }

    if (!isValidPhMobile(contactNumber)) {
      setError(
        "Please enter a valid Philippine mobile number (e.g. 0917 555 0192)."
      );
      return;
    }

    if (!location.trim() || location.trim().length < 3) {
      setError("Please enter your city/municipality and province.");
      return;
    }

    setSubmitting(true);
    try {
      await updateBuyerProfile({
        FullName: fullName.trim(),
        ContactNumber: formatPhoneE164(contactNumber),
        Location: location.trim(),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save buyer profile."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-100 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-gray-900">
              {mode === "profile"
                ? buyer
                  ? "Edit Buyer Profile"
                  : "Complete Buyer Profile"
                : mode === "signup"
                  ? "Create Buyer Account"
                  : "Buyer Sign In"}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {mode === "profile"
                ? "Farmers use these details to coordinate pickup after GCash approval."
                : "Use your Philippine mobile number and 6-digit PIN—no email needed."}
            </p>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            className="text-gray-400 hover:text-gray-600 p-1 rounded-lg transition-colors"
            aria-label="Close modal"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4">
          {authModalReason && (
            <div className="text-xs bg-teal-50 border border-teal-100 text-teal-900 rounded-xl px-3.5 py-2.5">
              {authModalReason}
            </div>
          )}

          {error && (
            <div className="text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2.5">
              {error}
            </div>
          )}

          {mode === "profile" ? (
            <form onSubmit={handleProfileSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Juan Dela Cruz"
                  className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Mobile Contact Number (PH){" "}
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  value={contactNumber}
                  onChange={(e) => setContactNumber(e.target.value)}
                  placeholder="0917 555 0192"
                  className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm font-mono text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Saved in +63 format so farmers can call or text you for
                  coordination.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  City / Municipality &amp; Province{" "}
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Iligan City, Lanao del Norte"
                  className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-semibold text-sm transition-colors shadow-xs"
              >
                {submitting ? "Saving Profile..." : "Save Buyer Profile"}
              </button>

              {!buyer && (
                <button
                  type="button"
                  onClick={async () => {
                    await signOutBuyer();
                    setMode("signin");
                  }}
                  className="w-full text-xs text-gray-500 hover:text-gray-700 py-1"
                >
                  Use a different mobile number
                </button>
              )}
            </form>
          ) : (
            <>
              {/* Mode Toggle */}
              <div className="grid grid-cols-2 gap-1 bg-gray-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode("signin");
                  }}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                    mode === "signin"
                      ? "bg-white text-gray-900 shadow-xs"
                      : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode("signup");
                  }}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                    mode === "signup"
                      ? "bg-white text-gray-900 shadow-xs"
                      : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Mobile Number (PH)
                  </label>
                  <input
                    type="tel"
                    required
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="0917 555 0192 or +63 917 555 0192"
                    className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm font-mono text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-gray-700">
                      6-Digit PIN
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 underline"
                    >
                      {showPin ? "Hide PIN" : "Show PIN"}
                    </button>
                  </div>
                  <input
                    type={showPin ? "text" : "password"}
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    value={pin}
                    onChange={(e) =>
                      setPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="••••••"
                    className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-center tracking-[0.35em] text-base font-mono text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                  />
                </div>

                {mode === "signup" && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Confirm 6-Digit PIN
                    </label>
                    <input
                      type={showPin ? "text" : "password"}
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={confirmPin}
                      onChange={(e) =>
                        setConfirmPin(
                          e.target.value.replace(/\D/g, "").slice(0, 6)
                        )
                      }
                      placeholder="••••••"
                      className="w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-center tracking-[0.35em] text-base font-mono text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-semibold text-sm transition-colors shadow-xs"
                >
                  {submitting
                    ? mode === "signin"
                      ? "Signing In..."
                      : "Creating Account..."
                    : mode === "signin"
                      ? "Sign In with PIN"
                      : "Continue to Profile Setup"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}