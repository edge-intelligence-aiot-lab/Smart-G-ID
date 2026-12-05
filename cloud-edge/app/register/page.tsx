"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { createUserWithEmailAndPassword } from "firebase/auth";
import { doc, setDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { saveFarmerProfile } from "@/actions/marketplace";
import { Navbar } from "@/components/Navbar";
import { Farmer } from "@/types/database";
import {
  formatPhoneE164,
  isValidPhMobile,
  isValidPin,
  phoneToSyntheticEmail,
} from "@/lib/phoneAuth";

type RegisterStep = "FORM" | "SUCCESS";
type LocationMode = "DROPDOWN" | "MANUAL";

interface PsgcItem {
  code: string;
  name: string;
  regionName?: string;
}

const PSGC_BASE = "https://psgc.gitlab.io/api";

export default function FarmerRegistrationPage() {
  const [step, setStep] = useState<RegisterStep>("FORM");

  // Form Fields
  const [fullName, setFullName] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [farmLocation, setFarmLocation] = useState("");

  // Location Input Mode & Cascading PSGC States
  const [locationMode, setLocationMode] = useState<LocationMode>("DROPDOWN");
  const [regions, setRegions] = useState<PsgcItem[]>([]);
  const [provinces, setProvinces] = useState<PsgcItem[]>([]);
  const [cities, setCities] = useState<PsgcItem[]>([]);
  const [barangays, setBarangays] = useState<PsgcItem[]>([]);

  const [selectedRegion, setSelectedRegion] = useState<PsgcItem | null>(null);
  const [selectedProvince, setSelectedProvince] = useState<PsgcItem | null>(null);
  const [selectedCity, setSelectedCity] = useState<PsgcItem | null>(null);
  const [selectedBarangay, setSelectedBarangay] = useState<PsgcItem | null>(null);
  const [specificAddress, setSpecificAddress] = useState("");
  const [hasNoProvinces, setHasNoProvinces] = useState(false);

  const [loadingLocation, setLoadingLocation] = useState<{
    regions?: boolean;
    provinces?: boolean;
    cities?: boolean;
    barangays?: boolean;
  }>({});
  const [locationApiError, setLocationApiError] = useState(false);

  // States
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [registeredFarmer, setRegisteredFarmer] = useState<Farmer | null>(null);

  // 1. Fetch Philippine Regions on Mount
  useEffect(() => {
    let active = true;
    setLoadingLocation((prev) => ({ ...prev, regions: true }));

    fetch(`${PSGC_BASE}/regions.json`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load regions");
        return res.json();
      })
      .then((data: PsgcItem[]) => {
        if (!active) return;
        setRegions(data);
        setLocationApiError(false);
      })
      .catch((err) => {
        console.error("Error fetching regions:", err);
        if (active) setLocationApiError(true);
      })
      .finally(() => {
        if (active) setLoadingLocation((prev) => ({ ...prev, regions: false }));
      });

    return () => {
      active = false;
    };
  }, []);

  // 2. Fetch Provinces when Region changes (handles NCR / province-less regions)
  useEffect(() => {
    if (!selectedRegion) {
      setProvinces([]);
      setCities([]);
      setBarangays([]);
      setSelectedProvince(null);
      setSelectedCity(null);
      setSelectedBarangay(null);
      setHasNoProvinces(false);
      return;
    }

    let active = true;
    setLoadingLocation((prev) => ({ ...prev, provinces: true }));
    setProvinces([]);
    setCities([]);
    setBarangays([]);
    setSelectedProvince(null);
    setSelectedCity(null);
    setSelectedBarangay(null);
    setHasNoProvinces(false);

    fetch(`${PSGC_BASE}/regions/${selectedRegion.code}/provinces.json`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load provinces");
        return res.json();
      })
      .then(async (provData: PsgcItem[]) => {
        if (!active) return;

        if (provData.length === 0) {
          // Regions without provinces (e.g., NCR): fetch cities directly under region
          setHasNoProvinces(true);
          setLoadingLocation((prev) => ({ ...prev, provinces: false, cities: true }));
          const cityRes = await fetch(
            `${PSGC_BASE}/regions/${selectedRegion.code}/cities-municipalities.json`
          );
          const cityData: PsgcItem[] = await cityRes.json();
          if (!active) return;
          setCities(cityData.sort((a, b) => a.name.localeCompare(b.name)));
          setLoadingLocation((prev) => ({ ...prev, cities: false }));
        } else {
          setProvinces(provData.sort((a, b) => a.name.localeCompare(b.name)));
          setLoadingLocation((prev) => ({ ...prev, provinces: false }));
        }
      })
      .catch((err) => {
        console.error("Error fetching provinces:", err);
        if (active) {
          setLocationApiError(true);
          setLoadingLocation((prev) => ({ ...prev, provinces: false, cities: false }));
        }
      });

    return () => {
      active = false;
    };
  }, [selectedRegion]);

  // 3. Fetch Cities/Municipalities when Province changes (including HUCs under the same province prefix)
  useEffect(() => {
    if (!selectedProvince || hasNoProvinces) return;

    let active = true;
    setLoadingLocation((prev) => ({ ...prev, cities: true }));
    setCities([]);
    setBarangays([]);
    setSelectedCity(null);
    setSelectedBarangay(null);

    const provPrefix = selectedProvince.code.slice(0, 4);

    Promise.all([
      fetch(`${PSGC_BASE}/provinces/${selectedProvince.code}/cities-municipalities.json`).then((r) =>
        r.ok ? r.json() : []
      ),
      selectedRegion
        ? fetch(`${PSGC_BASE}/regions/${selectedRegion.code}/cities-municipalities.json`).then((r) =>
            r.ok ? r.json() : []
          )
        : Promise.resolve([]),
    ])
      .then(([provCities, regionCities]: [PsgcItem[], PsgcItem[]]) => {
        if (!active) return;

        // Merge province cities with any Highly Urbanized Cities sharing the 4-digit province code
        const mergedMap = new Map<string, PsgcItem>();
        for (const c of provCities) mergedMap.set(c.code, c);
        for (const c of regionCities) {
          if (c.code.startsWith(provPrefix)) {
            mergedMap.set(c.code, c);
          }
        }

        const sorted = Array.from(mergedMap.values()).sort((a, b) =>
          a.name.localeCompare(b.name)
        );
        setCities(sorted);
      })
      .catch((err) => {
        console.error("Error fetching cities:", err);
        if (active) setLocationApiError(true);
      })
      .finally(() => {
        if (active) setLoadingLocation((prev) => ({ ...prev, cities: false }));
      });

    return () => {
      active = false;
    };
  }, [selectedProvince, selectedRegion, hasNoProvinces]);

  // 4. Fetch Barangays when City/Municipality changes
  useEffect(() => {
    if (!selectedCity) {
      setBarangays([]);
      setSelectedBarangay(null);
      return;
    }

    let active = true;
    setLoadingLocation((prev) => ({ ...prev, barangays: true }));
    setBarangays([]);
    setSelectedBarangay(null);

    fetch(`${PSGC_BASE}/cities-municipalities/${selectedCity.code}/barangays.json`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load barangays");
        return res.json();
      })
      .then((data: PsgcItem[]) => {
        if (!active) return;
        setBarangays(data.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch((err) => {
        console.error("Error fetching barangays:", err);
        if (active) setLocationApiError(true);
      })
      .finally(() => {
        if (active) setLoadingLocation((prev) => ({ ...prev, barangays: false }));
      });

    return () => {
      active = false;
    };
  }, [selectedCity]);

  // 5. Concatenate Dropdown Selections into Single `farmLocation` String
  useEffect(() => {
    if (locationMode !== "DROPDOWN") return;

    const regionLabel = selectedRegion
      ? selectedRegion.regionName
        ? `${selectedRegion.name} (${selectedRegion.regionName})`
        : selectedRegion.name
      : "";

    const parts = [
      specificAddress.trim(),
      selectedBarangay?.name ? `Brgy. ${selectedBarangay.name}` : "",
      selectedCity?.name,
      !hasNoProvinces ? selectedProvince?.name : "",
      regionLabel,
      selectedRegion ? "Philippines" : "",
    ].filter(Boolean);

    setFarmLocation(parts.join(", "));
  }, [
    locationMode,
    specificAddress,
    selectedBarangay,
    selectedCity,
    selectedProvince,
    selectedRegion,
    hasNoProvinces,
  ]);

  /**
   * Client-side field validation before creating the Firebase account.
   */
  const validateForm = (): boolean => {
    const errs: Record<string, string> = {};

    if (!fullName.trim() || fullName.trim().length < 2) {
      errs.fullName = "Please enter the farmer's full name (at least 2 characters).";
    }

    if (!isValidPhMobile(contactNumber)) {
      errs.contactNumber =
        "Please enter a valid Philippine mobile number (e.g. 0917 555 0192 or +63 917 555 0192).";
    }

    if (!isValidPin(pin)) {
      errs.pin = "PIN must be exactly 6 numeric digits.";
    }

    if (pin !== confirmPin) {
      errs.confirmPin = "PINs do not match. Please re-enter the same 6-digit PIN.";
    }

    if (locationMode === "DROPDOWN") {
      if (
        !selectedRegion ||
        (!hasNoProvinces && !selectedProvince) ||
        !selectedCity ||
        !selectedBarangay
      ) {
        errs.farmLocation =
          "Please select your Region, Province, City/Municipality, and Barangay—or switch to manual entry.";
      }
    } else if (!farmLocation.trim() || farmLocation.trim().length < 5) {
      errs.farmLocation =
        "Please enter your complete farm address (Barangay, City/Municipality, Province, Region).";
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  /**
   * Create Firebase Auth user (using hidden synthetic email + 6-digit PIN)
   * and save the Farmer profile document to Firestore.
   */
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;

    setLoading(true);
    setErrors({});

    try {
      const syntheticEmail = phoneToSyntheticEmail(contactNumber);
      const formattedPhone = formatPhoneE164(contactNumber);

      // 1. Create account in Firebase Authentication (free on Spark plan)
      const userCredential = await createUserWithEmailAndPassword(
        auth,
        syntheticEmail,
        pin
      );
      const user = userCredential.user;

      if (!user || !user.uid) {
        throw new Error("Account creation succeeded but no user UID was returned.");
      }

      const farmerData: Farmer = {
        FarmerID: user.uid,
        FullName: fullName.trim(),
        ContactNumber: formattedPhone,
        FarmLocation: farmLocation.trim(),
        CreatedAt: new Date().toISOString(),
      };

      // 2. Persist Farmer profile to Firestore (Server Action first, client fallback)
      const serverResult = await saveFarmerProfile(farmerData);
      if (!serverResult?.success) {
        await setDoc(doc(db, "Farmers", user.uid), farmerData, { merge: true });
      }

      setRegisteredFarmer(farmerData);
      setStep("SUCCESS");
    } catch (err: any) {
      console.error("Farmer registration error:", err);
      let message = "Failed to create farmer account. Please check your connection and try again.";

      if (err?.code === "auth/email-already-in-use") {
        message =
          "This mobile number is already registered. Please log in instead or use a different number.";
      } else if (err?.code === "auth/operation-not-allowed") {
        message =
          "Email/Password authentication is not enabled yet in Firebase Console. Enable it under Authentication -> Sign-in method.";
      } else if (err?.code === "auth/weak-password") {
        message = "Your PIN must be 6 digits.";
      } else if (err?.code === "auth/too-many-requests") {
        message = "Too many attempts. Please wait a moment before trying again.";
      } else if (err?.code === "auth/network-request-failed") {
        message = "Network error. Please check your internet connection and try again.";
      }

      setErrors({ general: message });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Reset form for registering another farmer
   */
  const handleReset = () => {
    setFullName("");
    setContactNumber("");
    setPin("");
    setConfirmPin("");
    setShowPin(false);
    setFarmLocation("");
    setLocationMode("DROPDOWN");
    setSelectedRegion(null);
    setSelectedProvince(null);
    setSelectedCity(null);
    setSelectedBarangay(null);
    setSpecificAddress("");
    setHasNoProvinces(false);
    setRegisteredFarmer(null);
    setErrors({});
    setStep("FORM");
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col justify-between">
      <div>
        <Navbar />

        {/* Breadcrumb */}
        <div className="max-w-3xl mx-auto px-4 py-4">
          <nav className="text-xs text-gray-400 flex items-center gap-1.5">
            <Link href="/" className="hover:text-teal-600 transition-colors">
              Home
            </Link>
            <span>›</span>
            <span className="text-gray-700 font-medium">Farmer Onboarding</span>
          </nav>
        </div>

        {/* Main Form Container */}
        <main className="max-w-xl mx-auto px-4 py-4 sm:py-8">
          <div className="bg-white border border-gray-200 rounded-3xl p-6 sm:p-10 shadow-sm">
            {/* Header Badge & Title */}
            <div className="text-center mb-8">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-gray-900 tracking-tight">
                {step === "SUCCESS"
                  ? "Registration Complete"
                  : "Register as a Verified Farmer"}
              </h1>
              <p className="text-xs sm:text-sm text-gray-500 mt-2 max-w-sm mx-auto">
                {step === "SUCCESS"
                  ? "Your farmer profile is ready and can now be used to sign into the Smart G-ID mobile app."
                  : "Onboard your farm into the Smart G-ID livestock directory using your mobile number and a 6-digit PIN."}
              </p>
            </div>

            {/* General Error Banner */}
            {errors.general && (
              <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-3 text-red-700 text-xs sm:text-sm">
                <svg
                  className="w-5 h-5 shrink-0 text-red-500 mt-0.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
                <div className="flex-1 leading-relaxed">{errors.general}</div>
              </div>
            )}

            {/* STEP 1: Main Farmer Registration Form */}
            {step === "FORM" && (
              <form onSubmit={handleRegister} className="space-y-5">
                {/* Full Name */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">
                    Full Name <span className="text-teal-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Mateo Alvarez"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className={`w-full px-4 py-3 text-sm bg-gray-50/50 border rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all ${
                      errors.fullName ? "border-red-400 focus:ring-red-400" : "border-gray-200"
                    }`}
                  />
                  {errors.fullName && (
                    <p className="text-xs text-red-600 mt-1">{errors.fullName}</p>
                  )}
                </div>

                {/* Contact Number */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">
                    Mobile Number <span className="text-teal-600">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="e.g. 0917 555 0192 or +63 917 555 0192"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    className={`w-full px-4 py-3 text-sm bg-gray-50/50 border rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all ${
                      errors.contactNumber ? "border-red-400 focus:ring-red-400" : "border-gray-200"
                    }`}
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Used as your login ID on both the web directory and the Smart G-ID mobile app.
                  </p>
                  {errors.contactNumber && (
                    <p className="text-xs text-red-600 mt-1">{errors.contactNumber}</p>
                  )}
                </div>

                {/* 6-Digit Security PIN & Confirm PIN */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-700">
                      Create 6-Digit PIN <span className="text-teal-600">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      className="text-xs font-semibold text-teal-700 hover:text-teal-800 underline transition-colors"
                    >
                      {showPin ? "Hide PIN" : "Show PIN"}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                        6-Digit PIN
                      </label>
                      <input
                        type={showPin ? "text" : "password"}
                        inputMode="numeric"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        placeholder="••••••"
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        className={`w-full px-4 py-3 text-center tracking-[0.35em] text-base font-mono bg-gray-50/50 border rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all ${
                          errors.pin ? "border-red-400 focus:ring-red-400" : "border-gray-200"
                        }`}
                      />
                      {errors.pin && (
                        <p className="text-xs text-red-600 mt-1">{errors.pin}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                        Confirm 6-Digit PIN
                      </label>
                      <input
                        type={showPin ? "text" : "password"}
                        inputMode="numeric"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        placeholder="••••••"
                        value={confirmPin}
                        onChange={(e) =>
                          setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                        }
                        className={`w-full px-4 py-3 text-center tracking-[0.35em] text-base font-mono bg-gray-50/50 border rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all ${
                          errors.confirmPin ? "border-red-400 focus:ring-red-400" : "border-gray-200"
                        }`}
                      />
                      {errors.confirmPin && (
                        <p className="text-xs text-red-600 mt-1">{errors.confirmPin}</p>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] text-gray-400">
                    Choose 6 numbers you can easily remember (no email address required).
                  </p>
                </div>

                {/* Farm Location (Cascading Philippine Dropdowns OR Manual Input) */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-700">
                      Farm Location <span className="text-teal-600">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setErrors((prev) => {
                          const next = { ...prev };
                          delete next.farmLocation;
                          return next;
                        });
                        setLocationMode((prev) => (prev === "DROPDOWN" ? "MANUAL" : "DROPDOWN"));
                      }}
                      className="text-xs font-semibold text-teal-700 hover:text-teal-800 underline transition-colors"
                    >
                      {locationMode === "DROPDOWN"
                        ? "Type address manually instead"
                        : "Use location dropdowns"}
                    </button>
                  </div>

                  {locationMode === "DROPDOWN" ? (
                    <div className="space-y-2.5">
                      {locationApiError && (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-center justify-between gap-2">
                          <span>Unable to load Philippine directory right now.</span>
                          <button
                            type="button"
                            onClick={() => setLocationMode("MANUAL")}
                            className="font-bold underline shrink-0"
                          >
                            Type manually
                          </button>
                        </div>
                      )}

                      {/* 1. Region */}
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                          Region
                        </label>
                        <select
                          required
                          disabled={loadingLocation.regions}
                          value={selectedRegion?.code || ""}
                          onChange={(e) => {
                            const reg = regions.find((r) => r.code === e.target.value);
                            setSelectedRegion(reg || null);
                          }}
                          className="w-full px-4 py-3 text-sm bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all disabled:opacity-50 text-gray-800"
                        >
                          <option value="">
                            {loadingLocation.regions ? "Loading regions..." : "-- Select Region --"}
                          </option>
                          {regions.map((r) => (
                            <option key={r.code} value={r.code}>
                              {r.regionName ? `${r.name} — ${r.regionName}` : r.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* 2. Province */}
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                          Province
                        </label>
                        <select
                          required={!hasNoProvinces}
                          disabled={!selectedRegion || hasNoProvinces || loadingLocation.provinces}
                          value={selectedProvince?.code || ""}
                          onChange={(e) => {
                            const prov = provinces.find((p) => p.code === e.target.value);
                            setSelectedProvince(prov || null);
                          }}
                          className="w-full px-4 py-3 text-sm bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all disabled:opacity-50 text-gray-800"
                        >
                          <option value="">
                            {!selectedRegion
                              ? "Select Region first"
                              : loadingLocation.provinces
                                ? "Loading provinces..."
                                : hasNoProvinces
                                  ? "Not applicable (NCR / Independent Region)"
                                  : "-- Select Province --"}
                          </option>
                          {provinces.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* 3. City / Municipality */}
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                          City / Municipality
                        </label>
                        <select
                          required
                          disabled={
                            (!selectedProvince && !hasNoProvinces) || loadingLocation.cities
                          }
                          value={selectedCity?.code || ""}
                          onChange={(e) => {
                            const city = cities.find((c) => c.code === e.target.value);
                            setSelectedCity(city || null);
                          }}
                          className="w-full px-4 py-3 text-sm bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all disabled:opacity-50 text-gray-800"
                        >
                          <option value="">
                            {!selectedProvince && !hasNoProvinces
                              ? "Select Province first"
                              : loadingLocation.cities
                                ? "Loading cities & municipalities..."
                                : "-- Select City / Municipality --"}
                          </option>
                          {cities.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* 4. Barangay */}
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                          Barangay
                        </label>
                        <select
                          required
                          disabled={!selectedCity || loadingLocation.barangays}
                          value={selectedBarangay?.code || ""}
                          onChange={(e) => {
                            const brgy = barangays.find((b) => b.code === e.target.value);
                            setSelectedBarangay(brgy || null);
                          }}
                          className="w-full px-4 py-3 text-sm bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all disabled:opacity-50 text-gray-800"
                        >
                          <option value="">
                            {!selectedCity
                              ? "Select City / Municipality first"
                              : loadingLocation.barangays
                                ? "Loading barangays..."
                                : "-- Select Barangay --"}
                          </option>
                          {barangays.map((b) => (
                            <option key={b.code} value={b.code}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* 5. Optional Purok / Street / Farm Name */}
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-500 mb-1">
                          Purok / Sitio / Street / Farm Name (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Purok 4, Alvarez Highland Farm"
                          value={specificAddress}
                          onChange={(e) => setSpecificAddress(e.target.value)}
                          className="w-full px-4 py-3 text-sm bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all text-gray-800"
                        />
                      </div>

                      {/* Concatenated Address Preview */}
                      {farmLocation && (
                        <div className="p-3 bg-teal-50/60 border border-teal-200/80 rounded-xl text-xs text-teal-900">
                          <span className="font-bold block text-[10px] uppercase text-teal-700 tracking-wider">
                            Saved Farm Location String:
                          </span>
                          <p className="font-medium mt-0.5 leading-relaxed">📍 {farmLocation}</p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Purok 4, Brgy. Abuno, Iligan City, Lanao del Norte, Region X"
                        value={farmLocation}
                        onChange={(e) => setFarmLocation(e.target.value)}
                        className={`w-full px-4 py-3 text-sm bg-gray-50/50 border rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 transition-all ${
                          errors.farmLocation ? "border-red-400 focus:ring-red-400" : "border-gray-200"
                        }`}
                      />
                      <p className="text-[11px] text-gray-400 mt-1">
                        Enter your full farm address including Purok/Street, Barangay, City/Municipality, Province, and Region.
                      </p>
                    </div>
                  )}

                  {errors.farmLocation && (
                    <p className="text-xs text-red-600 mt-1">{errors.farmLocation}</p>
                  )}
                </div>

                {/* Submit Action */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 py-3.5 px-4 bg-teal-600 hover:bg-teal-700 active:bg-teal-800 disabled:opacity-50 text-white rounded-xl text-sm font-bold transition-all shadow-sm hover:shadow"
                >
                  {loading ? (
                    <>
                      <svg
                        className="animate-spin -ml-1 mr-2 h-4 w-4 text-white"
                        fill="none"
                        viewBox="0 0 24 24"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        />
                      </svg>
                      Creating Farmer Account...
                    </>
                  ) : (
                    <>
                      <span>Create Farmer Account</span>
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                    </>
                  )}
                </button>
              </form>
            )}

            {/* STEP 2: Success Confirmation State */}
            {step === "SUCCESS" && registeredFarmer && (
              <div className="space-y-6 text-center animate-fadeIn">
                {/* Checkmark Icon */}
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-xs">
                  <svg className="w-9 h-9" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2.5}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>

                <div className="space-y-1">
                  <h2 className="text-xl sm:text-2xl font-extrabold text-gray-900">
                    Welcome, {registeredFarmer.FullName}!
                  </h2>
                  <p className="text-xs sm:text-sm text-gray-500">
                    Your farmer profile has been securely recorded in the Smart G-ID database.
                  </p>
                </div>

                {/* Profile Details Card */}
                <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 text-left text-xs sm:text-sm space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-gray-200/80">
                    <span className="text-gray-400 uppercase text-[10px] font-bold tracking-wider">
                      Farmer ID (UID)
                    </span>
                    <span className="font-mono text-xs text-gray-700 bg-white px-2 py-0.5 rounded border border-gray-200">
                      {registeredFarmer.FarmerID}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500 font-medium">Mobile Number</span>
                    <span className="font-mono font-bold text-gray-900">
                      {registeredFarmer.ContactNumber}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span className="text-gray-500 font-medium shrink-0">Farm Location</span>
                    <span className="text-gray-900 font-semibold text-right">
                      📍 {registeredFarmer.FarmLocation}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500 font-medium">Status</span>
                    <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full text-xs">
                      ✓ Active Verified Farmer
                    </span>
                  </div>
                </div>

                {/* Informative Guidance */}
                <div className="bg-teal-50/50 border border-teal-200/60 rounded-xl p-3.5 text-xs text-teal-900 text-left space-y-1">
                  <span className="font-bold text-teal-950 block">📱 What happens next?</span>
                  <p className="text-teal-800 leading-relaxed">
                    Sign into the Smart G-ID mobile app using{" "}
                    <span className="font-mono font-semibold">{registeredFarmer.ContactNumber}</span>{" "}
                    and your 6-digit PIN. When you connect to the scale over Bluetooth, your account and livestock inventory will sync automatically.
                  </p>
                </div>

                {/* Actions */}
                <div className="space-y-2 pt-2">
                  <Link
                    href="/"
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-sm font-bold transition-all shadow-xs"
                  >
                    <span>Return to Livestock Directory</span>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M14 5l7 7m0 0l-7 7m7-7H3"
                      />
                    </svg>
                  </Link>

                  <button
                    type="button"
                    onClick={handleReset}
                    className="w-full py-2.5 px-4 text-xs font-semibold text-gray-500 hover:text-gray-800 transition-colors"
                  >
                    Register another farmer
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Footer */}
      <footer className="border-t border-gray-200 bg-white py-6">
        <div className="max-w-7xl mx-auto px-4 text-center text-xs text-gray-400">
          <p>© 2026 Smart G-ID. Dedicated farmer onboarding portal.</p>
        </div>
      </footer>
    </div>
  );
}