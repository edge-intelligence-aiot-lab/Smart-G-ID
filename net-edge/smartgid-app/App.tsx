// smartgid-app/App.tsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  Platform,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { LoginScreen } from './src/screens/LoginScreen';
import { EdgeQrPayload } from './src/constants/ble';
import {
  EdgeLoginGoat,
  fetchPayloadFromEdgeDevice,
  sendLoginPayloadToEdgeDevice,
} from './src/services/bleService';
import { QrScannerModal } from './src/components/QrScannerModal';
import { GoatDetailModal } from './src/components/GoatDetailModal';
import { GcashPayoutModal } from './src/components/GcashPayoutModal';
import { FarmerOrdersView } from './src/components/FarmerOrdersView';
import {
  fetchGcashPayoutSettings,
  loadCachedGcashPayout,
} from './src/services/farmerPayout';
import {
  loadCachedFarmerTransactions,
  subscribeFarmerTransactions,
} from './src/services/farmerOrders';
import {
  getLastSuccessfulSync,
  getPendingSyncCount,
  hasRealInternet,
  ingestBlePayloadToInventory,
  loadLocalGoats,
  syncPendingRecords,
  toImageUriOrDataUri,
  updateGoatMarketplaceListing,
  upsertGoatFromApp,
} from './src/services/goatInventory';
import {
  CAMERA_ANGLE_ORDER,
  FarmerPayoutSettings,
  GoatProfile,
  GoatRecordUpsertInput,
  MarketplaceListingUpdateInput,
  MarketplaceStatus,
  Transaction,
  TransactionStatus,
} from './src/types/goat';

// Shared High-Contrast Agri-Tech Palette (matches End-Edge kiosk screens)
const COLORS = {
  canvasBg: '#F1F5F9',
  headerBg: '#FFFFFF',
  headerBorder: '#CBD5E1',
  surfaceBg: '#FFFFFF',
  subtleBg: '#F8FAFC',
  cardBorder: '#E2E8F0',
  imagePlaceholderBg: '#E2E8F0',
  buttonBorder: '#94A3B8',

  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',

  brandTeal: '#0D9488',
  brandTealHover: '#0F766E',
  brandTealSoft: '#F0FDFA',
  brandTealBorder: '#99F6E4',

  gcashBlue: '#007DFE',
  gcashBlueSoft: '#EFF6FF',
  gcashBlueBorder: '#BFDBFE',
  gcashBlueText: '#1D4ED8',

  weightBg: '#ECFDF5',
  weightBorder: '#A7F3D0',
  weightLabel: '#059669',
  weightValue: '#065F46',

  noticeBg: '#FFFBEB',
  noticeBorder: '#F59E0B',
  noticeLabel: '#B45309',
  noticeText: '#78350F',

  soldBg: '#E2E8F0',
  soldBorder: '#94A3B8',
  soldText: '#0F172A',

  errorBg: '#FEE2E2',
  errorBorder: '#EF4444',
  errorLabel: '#DC2626',
  errorText: '#B91C1C',
} as const;

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const TOP_PADDING =
  Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) + 12 : 48;

const ACTIVE_ORDER_STATUSES = new Set<TransactionStatus>([
  'requested',
  'awaiting_payment',
  'paid',
]);

type AppSection = 'inventory' | 'orders';

function resolveGoatImageUri(goat: GoatProfile): string | null {
  if (goat.localImages?.Face) {
    return toImageUriOrDataUri(goat.localImages.Face);
  }
  for (const angle of CAMERA_ANGLE_ORDER) {
    const uri = goat.localImages?.[angle];
    if (uri) return toImageUriOrDataUri(uri);
  }
  if (goat.ImageFile) {
    return toImageUriOrDataUri(goat.ImageFile);
  }
  if (Array.isArray(goat.GalleryImages) && goat.GalleryImages.length > 0) {
    return toImageUriOrDataUri(goat.GalleryImages[0]);
  }
  return null;
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatWeightKg(rawWeight: unknown): string {
  if (typeof rawWeight === 'number' && Number.isFinite(rawWeight)) {
    return `${rawWeight.toFixed(2)} kg`;
  }
  const text = String(rawWeight ?? '').trim();
  const match = text.replace(/,/g, '').match(/[-+]?\d*\.?\d+/);
  if (match) {
    const parsed = Number.parseFloat(match[0]);
    if (Number.isFinite(parsed)) {
      return `${parsed.toFixed(2)} kg`;
    }
  }
  return '0.00 kg';
}

function formatCardPrice(price?: number): string {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return 'Set price';
  }
  const isWhole = Math.abs(price - Math.round(price)) < 0.005;
  return `₱${price.toLocaleString(undefined, {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatAgeFromBirthdate(birthdate?: string): string {
  if (!birthdate) return 'N/A';
  const trimmed = birthdate.trim();
  if (!trimmed) return 'N/A';

  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const birth = ymdMatch
    ? new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]))
    : new Date(trimmed);

  if (Number.isNaN(birth.getTime())) return 'N/A';

  const now = new Date();
  let totalMonths =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth());
  if (now.getDate() < birth.getDate()) {
    totalMonths -= 1;
  }

  if (totalMonths < 0) return 'N/A';
  if (totalMonths < 1) return '< 1 mo';
  if (totalMonths < 12) {
    return `${totalMonths} ${totalMonths === 1 ? 'mo' : 'mos'}`;
  }

  const years = Math.floor(totalMonths / 12);
  const remMonths = totalMonths % 12;
  const yearLabel = `${years} ${years === 1 ? 'yr' : 'yrs'}`;
  return remMonths === 0
    ? yearLabel
    : `${yearLabel} ${remMonths} ${remMonths === 1 ? 'mo' : 'mos'}`;
}

async function uriOrBase64ToRawBase64(value?: string | null): Promise<string | null> {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.toLowerCase().startsWith('data:')) {
    const commaIdx = trimmed.indexOf(',');
    return commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : null;
  }

  if (/^(file|content|https?):\/\//i.test(trimmed)) {
    try {
      const response = await fetch(trimmed);
      if (!response.ok) return null;
      const blob = await response.blob();
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = result.indexOf(',');
          resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : null);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  return trimmed;
}

/**
 * Translates canonical LivestockProfile records into the BLE EdgeLoginGoat
 * payload expected by the Raspberry Pi 5 kiosk during Phone -> Pi login.
 */
async function buildEdgeLoginGoats(
  localGoats: GoatProfile[]
): Promise<EdgeLoginGoat[]> {
  const result: EdgeLoginGoat[] = [];

  for (const goat of localGoats) {
    const encodedImages: Record<string, string> = {};

    // Build an ordered fallback list from ImageFile + GalleryImages
    const galleryFallback: string[] = [];
    if (goat.ImageFile) {
      galleryFallback.push(goat.ImageFile);
    }
    if (Array.isArray(goat.GalleryImages)) {
      for (const img of goat.GalleryImages) {
        if (img && !galleryFallback.includes(img)) {
          galleryFallback.push(img);
        }
      }
    }

    for (let idx = 0; idx < CAMERA_ANGLE_ORDER.length; idx++) {
      const angle = CAMERA_ANGLE_ORDER[idx];
      const source = goat.localImages?.[angle] ?? galleryFallback[idx];
      const b64 = await uriOrBase64ToRawBase64(source);
      if (b64) {
        encodedImages[angle] = b64;
      }
    }

    let primaryBase64: string | undefined =
      encodedImages.Face ?? Object.values(encodedImages)[0];

    if (!primaryBase64) {
      const fallbackSource = resolveGoatImageUri(goat);
      const b64 = await uriOrBase64ToRawBase64(fallbackSource);
      if (b64) {
        primaryBase64 = b64;
        encodedImages.Face = b64;
      }
    }

    const entry: EdgeLoginGoat = {
      id: goat.RFID_TagID || 'Unknown',
      name: goat.GoatName || 'Unnamed',
      breed: goat.Breed || 'Unknown',
      weight: formatWeightKg(goat.Weight),
      sex: goat.Sex || 'Unknown',
      age: formatAgeFromBirthdate(goat.Birthdate),
      health: goat.HealthNotes || 'N/A',
      dateSaved: goat.DateRecorded || '',
    };

    if (Object.keys(encodedImages).length > 0) {
      entry.images = encodedImages;
    }
    if (primaryBase64) {
      entry.imageBase64 = primaryBase64;
    }

    result.push(entry);
  }

  return result;
}

function InventoryScreen() {
  const {
    session,
    refreshProfile,
    signOut,
    registerUnsyncedCountProvider,
  } = useAuth();

  const farmerId = session?.farmerId ?? session?.uid ?? '';

  const [activeSection, setActiveSection] = useState<AppSection>('inventory');
  const [ordersFilterListingId, setOrdersFilterListingId] = useState<
    string | null
  >(null);

  const [goats, setGoats] = useState<GoatProfile[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [payoutSettings, setPayoutSettings] =
    useState<FarmerPayoutSettings | null>(null);
  const [payoutLoaded, setPayoutLoaded] = useState(false);

  const [selectedRfid, setSelectedRfid] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [payoutModalReason, setPayoutModalReason] = useState<string | null>(
    null
  );

  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [isOnline, setIsOnline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);

  const selectedGoat = useMemo(
    () => goats.find((g) => g.RFID_TagID === selectedRfid) ?? null,
    [goats, selectedRfid]
  );

  const unsyncedGoatCount = useMemo(
    () => goats.filter((g) => g.sync_status !== true).length,
    [goats]
  );

  const activeOrderCount = useMemo(
    () =>
      transactions.filter((tx) => ACTIVE_ORDER_STATUSES.has(tx.Status)).length,
    [transactions]
  );

  const openRequestsByListing = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tx of transactions) {
      if (ACTIVE_ORDER_STATUSES.has(tx.Status)) {
        counts[tx.ListingID] = (counts[tx.ListingID] ?? 0) + 1;
      }
    }
    return counts;
  }, [transactions]);

  // Close stale detail selection if a goat is removed after cloud reconciliation
  useEffect(() => {
    if (selectedRfid && !goats.some((g) => g.RFID_TagID === selectedRfid)) {
      setSelectedRfid(null);
    }
  }, [goats, selectedRfid]);

  // Auto-dismiss transient success banner
  useEffect(() => {
    if (!successBanner) return;
    const timer = setTimeout(() => setSuccessBanner(null), 4000);
    return () => clearTimeout(timer);
  }, [successBanner]);

  // Durable logout guard backed directly by AsyncStorage sync queue
  useEffect(() => {
    if (!farmerId) return;
    return registerUnsyncedCountProvider(() => getPendingSyncCount(farmerId));
  }, [farmerId, registerUnsyncedCountProvider]);

  const refreshPayoutSettings = useCallback(async () => {
    if (!farmerId) return;
    const fetched = await fetchGcashPayoutSettings(farmerId);
    setPayoutSettings(fetched);
    setPayoutLoaded(true);
  }, [farmerId]);

  const applySyncResult = useCallback(
    (result: Awaited<ReturnType<typeof syncPendingRecords>>) => {
      setGoats(result.goats);
      setPendingCount(result.pendingCount);
      setLastSyncedAt(result.lastSyncedAt);
      setNeedsReauth(result.needsReauth);
      if (result.error) {
        setErrorBanner(result.error);
      } else {
        setErrorBanner(null);
      }
      if (result.conflicts && result.conflicts.length > 0) {
        setConflictBanner(result.conflicts.join(' '));
      }
    },
    []
  );

  const runCloudSync = useCallback(async () => {
    if (!farmerId) return;
    setIsSyncingCloud(true);
    try {
      const result = await syncPendingRecords(farmerId);
      applySyncResult(result);
    } finally {
      setIsSyncingCloud(false);
    }
  }, [farmerId, applySyncResult]);

  const handleSaveGoatRecord = useCallback(
    async (input: GoatRecordUpsertInput, isCreate: boolean) => {
      if (!farmerId) return;
      setErrorBanner(null);
      const result = await upsertGoatFromApp(farmerId, input, { isCreate });
      applySyncResult(result);
      if (isCreate) {
        setCreateModalOpen(false);
        setSelectedRfid(null);
      }
    },
    [farmerId, applySyncResult]
  );

  const handleSaveMarketplaceListing = useCallback(
    async (rfidTagId: string, update: MarketplaceListingUpdateInput) => {
      if (!farmerId) return;
      setErrorBanner(null);
      const result = await updateGoatMarketplaceListing(
        farmerId,
        rfidTagId,
        update
      );
      applySyncResult(result);
    },
    [farmerId, applySyncResult]
  );

  // 1. Hydrate local farmer inventory, cached payout, and cached transactions on startup
  useEffect(() => {
    if (!farmerId) return;
    let active = true;

    Promise.all([
      loadLocalGoats(farmerId, { markUnverified: true }),
      getPendingSyncCount(farmerId),
      getLastSuccessfulSync(farmerId),
      loadCachedGcashPayout(farmerId),
      loadCachedFarmerTransactions(farmerId),
    ]).then(([local, pending, lastSync, cachedPayout, cachedTxs]) => {
      if (!active) return;
      setGoats(local);
      setPendingCount(pending);
      setLastSyncedAt(lastSync);
      setPayoutSettings(cachedPayout);
      setTransactions(cachedTxs);
      setPayoutLoaded(true);
    });

    return () => {
      active = false;
    };
  }, [farmerId]);

  // 2. Real-time Firestore listener for buyer requests (Transactions)
  useEffect(() => {
    if (!farmerId) return;
    const unsubscribe = subscribeFarmerTransactions(
      farmerId,
      (items: Transaction[]) => {
        setTransactions(items);
      },
      (errMessage: string) => {
        console.warn('[Orders] Snapshot listener warning:', errMessage);
      }
    );

    return () => unsubscribe();
  }, [farmerId]);

  // 3. Monitor real internet reachability (ignores offline local-only Wi-Fi)
  useEffect(() => {
    if (!farmerId) return;

    NetInfo.fetch().then((state) => {
      const online = hasRealInternet(state);
      setIsOnline(online);
      if (online) {
        runCloudSync();
        refreshPayoutSettings();
      }
    });

    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = hasRealInternet(state);
      setIsOnline(online);
      if (online) {
        runCloudSync();
        refreshPayoutSettings();
        refreshProfile();
      }
    });

    return () => unsubscribe();
  }, [farmerId, runCloudSync, refreshPayoutSettings, refreshProfile]);

  // 4. Re-verify against Firestore automatically when returning to the app
  useEffect(() => {
    if (!farmerId) return;

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      NetInfo.fetch().then((netState) => {
        const online = hasRealInternet(netState);
        setIsOnline(online);
        if (online) {
          runCloudSync();
          refreshPayoutSettings();
        }
      });
    });

    return () => subscription.remove();
  }, [farmerId, runCloudSync, refreshPayoutSettings]);

  const handlePullRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        runCloudSync(),
        refreshPayoutSettings(),
        refreshProfile(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleManualSyncNow = async () => {
    if (!isOnline) {
      setErrorBanner(
        'No internet access detected. Your records remain safely queued offline.'
      );
      return;
    }
    setErrorBanner(null);
    await Promise.all([runCloudSync(), refreshPayoutSettings()]);
  };

  const handleOpenPayoutModal = useCallback((reason?: string) => {
    setPayoutModalReason(reason ?? null);
    setPayoutModalOpen(true);
  }, []);

  const handleClosePayoutModal = useCallback(() => {
    setPayoutModalOpen(false);
    setPayoutModalReason(null);
  }, []);

  const handlePayoutSaved = useCallback(
    (saved: FarmerPayoutSettings) => {
      setPayoutSettings(saved);
      setPayoutLoaded(true);
      setPayoutModalOpen(false);
      setPayoutModalReason(null);
      setSuccessBanner('GCash payout receiver saved.');
      refreshProfile();
      if (isOnline) {
        runCloudSync();
      }
    },
    [isOnline, refreshProfile, runCloudSync]
  );

  const handleViewOrdersForListing = useCallback((listingId: string) => {
    setOrdersFilterListingId(listingId);
    setActiveSection('orders');
  }, []);

  const handleOrderActionSuccess = useCallback(
    (message: string) => {
      setSuccessBanner(message);
      if (isOnline) {
        runCloudSync();
      }
    },
    [isOnline, runCloudSync]
  );

  const handleSignOutPress = () => {
    Alert.alert(
      'Sign Out',
      `Sign out of ${session?.fullName ?? 'this farmer account'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            const result = await signOut();
            if (result.blockedByUnsynced) {
              Alert.alert(
                'Unsynced Records Waiting',
                `You still have ${result.unsyncedCount} ${
                  result.unsyncedCount === 1 ? 'record' : 'records'
                } waiting to upload. Connect to the internet and tap "Sync Now" before signing out.`
              );
            }
          },
        },
      ]
    );
  };

  const handleReauthPress = () => {
    Alert.alert(
      'Re-Authenticate Account',
      `Your ${pendingCount} unsynced record(s) are safely stored on this device and will upload automatically after you sign back in.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Go to Sign In',
          onPress: () => {
            // Force sign-out clears session without deleting farmer-keyed AsyncStorage queue
            signOut({ force: true });
          },
        },
      ]
    );
  };

  const handleOpenCreateModal = () => {
    setSelectedRfid(null);
    setCreateModalOpen(true);
  };

  const handleCloseDetailModal = () => {
    setCreateModalOpen(false);
    setSelectedRfid(null);
  };

  const handleQrScanned = async (qr: EdgeQrPayload) => {
    if (!farmerId) return;
    setScannerOpen(false);
    setErrorBanner(null);
    setSuccessBanner(null);

    // --- PHONE -> PI LOGIN MODE ---
    if (qr.type === 'login') {
      setBusyStatus('Preparing account & goat photos...');
      try {
        const currentGoats =
          goats.length > 0 ? goats : await loadLocalGoats(farmerId);
        const edgeGoats = await buildEdgeLoginGoats(currentGoats);

        await sendLoginPayloadToEdgeDevice(
          qr,
          {
            account: {
              id: farmerId,
              name: session?.fullName || 'Verified Farmer',
              contactNumber: session?.contactNumber || '',
            },
            goats: edgeGoats,
          },
          setBusyStatus
        );

        Alert.alert(
          'Kiosk Login Complete',
          `Signed into ${qr.deviceId} and transferred ${edgeGoats.length} ${
            edgeGoats.length === 1 ? 'goat profile' : 'goat profiles'
          }.`
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'BLE kiosk login failed.';
        setErrorBanner(message);
      } finally {
        setBusyStatus(null);
      }
      return;
    }

    // --- PI -> PHONE SYNC MODE (Delta-Aware) ---
    setBusyStatus(`Connecting to ${qr.deviceId}...`);

    try {
      const payload = await fetchPayloadFromEdgeDevice(qr, setBusyStatus);
      const isDelta = payload.syncMode === 'delta';
      const incomingCount = Array.isArray(payload.goats)
        ? payload.goats.length
        : Array.isArray(payload.inventory)
        ? payload.inventory.length
        : isDelta
        ? 0
        : 1;
      const skippedCount =
        typeof payload.skippedCount === 'number' && payload.skippedCount > 0
          ? payload.skippedCount
          : 0;

      setBusyStatus(
        incomingCount === 0
          ? 'Kiosk is up to date — Verifying cloud status...'
          : `Saving ${incomingCount} updated ${
              incomingCount === 1 ? 'goat' : 'goats'
            }...`
      );

      const result = await ingestBlePayloadToInventory(
        payload,
        qr.deviceId,
        farmerId
      );
      applySyncResult(result);

      if (incomingCount === 0) {
        setSuccessBanner(
          skippedCount > 0
            ? `Kiosk is already up to date (${skippedCount} unchanged ${
                skippedCount === 1 ? 'goat' : 'goats'
              } skipped).`
            : 'Kiosk is already up to date (no new goat records).'
        );
      } else if (skippedCount > 0) {
        setSuccessBanner(
          `Synced ${incomingCount} updated ${
            incomingCount === 1 ? 'goat' : 'goats'
          } (${skippedCount} unchanged skipped).`
        );
      } else {
        setSuccessBanner(
          `Synced ${incomingCount} ${
            incomingCount === 1 ? 'goat' : 'goats'
          } from ${qr.deviceId}.`
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'BLE transfer failed.';
      setErrorBanner(message);
    } finally {
      setBusyStatus(null);
    }
  };

  const syncSummaryLabel =
    pendingCount > 0
      ? `${pendingCount} pending`
      : unsyncedGoatCount > 0
      ? `${unsyncedGoatCount} not synced`
      : 'All synced';

  const hasUnsyncedNotice = pendingCount > 0 || unsyncedGoatCount > 0;

  const renderGoatCard = ({ item }: { item: GoatProfile }) => {
    const displayTitle = item.GoatName || item.Breed || 'Unnamed Goat';
    const imageUri = resolveGoatImageUri(item);
    // Green "Synced" only when confirmed matching live database; yellow "Not Synced" otherwise
    const isSynced = item.sync_status === true;
    const rfidText = String(item.RFID_TagID || 'Unknown').trim();

    const breed = String(item.Breed || 'Unknown Breed').trim();
    const sex = String(item.Sex || '').trim();
    const metaLine =
      sex && sex.toLowerCase() !== 'unknown' ? `${breed}  •  ${sex}` : breed;

    const listingStatus: MarketplaceStatus =
      item.marketplaceStatus ?? 'Available';
    const effectivePrice =
      listingStatus !== 'Available' &&
      typeof item.lockedPrice === 'number' &&
      item.lockedPrice > 0
        ? item.lockedPrice
        : item.price;
    const hasPrice =
      typeof effectivePrice === 'number' &&
      Number.isFinite(effectivePrice) &&
      effectivePrice > 0;

    const requestCount = item.listingId
      ? openRequestsByListing[item.listingId] ?? 0
      : 0;

    const marketBoxStyle =
      listingStatus === 'Available'
        ? styles.marketBoxAvailable
        : listingStatus === 'Pending'
        ? styles.marketBoxPending
        : styles.marketBoxSold;

    const marketLabelStyle =
      listingStatus === 'Available'
        ? styles.marketLabelAvailable
        : listingStatus === 'Pending'
        ? styles.marketLabelPending
        : styles.marketLabelSold;

    const marketValueStyle =
      listingStatus === 'Available'
        ? styles.marketValueAvailable
        : listingStatus === 'Pending'
        ? styles.marketValuePending
        : styles.marketValueSold;

    return (
      <TouchableOpacity
        activeOpacity={0.82}
        style={styles.card}
        onPress={() => {
          setCreateModalOpen(false);
          setSelectedRfid(item.RFID_TagID);
        }}
      >
        {/* Photo Container (matches LandingScreen card image box) */}
        <View style={styles.imgBox}>
          {imageUri ? (
            <Image
              source={{ uri: imageUri }}
              style={styles.cardImage}
              resizeMode="cover"
            />
          ) : (
            <Text style={styles.noImageText}>No Photo Available</Text>
          )}
          {requestCount > 0 ? (
            <View style={styles.cardRequestPill}>
              <Text style={styles.cardRequestPillText}>
                {requestCount} {requestCount === 1 ? 'req' : 'reqs'}
              </Text>
            </View>
          ) : null}
          <View
            style={[
              styles.cardSyncPill,
              isSynced ? styles.cardSyncDone : styles.cardSyncPending,
            ]}
          >
            <Text
              style={[
                styles.cardSyncPillText,
                isSynced
                  ? styles.cardSyncPillTextDone
                  : styles.cardSyncPillTextPending,
              ]}
            >
              {isSynced ? 'Synced' : 'Not Synced'}
            </Text>
          </View>
        </View>

        {/* Left-Aligned Title & Breed/Sex Subtitle */}
        <Text style={styles.cardTitle} numberOfLines={1}>
          {displayTitle}
        </Text>
        <Text style={styles.cardSub} numberOfLines={1}>
          {metaLine}
        </Text>

        {/* Compact Monospace RFID Chip Row */}
        <View style={styles.rfidPill}>
          <Text style={styles.rfidPillText} numberOfLines={1}>
            RFID  {rfidText}
          </Text>
        </View>

        {/* Emerald Weight Badge */}
        <View style={styles.weightBox}>
          <Text style={styles.weightLabel}>WEIGHT</Text>
          <Text style={styles.weightValue}>{formatWeightKg(item.Weight)}</Text>
        </View>

        {/* Marketplace Listing Status & Price Badge */}
        <View style={[styles.marketBox, marketBoxStyle]}>
          <Text style={[styles.marketLabel, marketLabelStyle]} numberOfLines={1}>
            {listingStatus.toUpperCase()}
          </Text>
          <Text
            style={[
              styles.marketValue,
              marketValueStyle,
              !hasPrice && styles.marketValueUnset,
            ]}
            numberOfLines={1}
          >
            {formatCardPrice(effectivePrice)}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="dark-content" />

      {/* High-Contrast Top Navigation Bar (matches End-Edge LandingScreen) */}
      <View style={styles.header}>
        <View style={styles.titleBlock}>
          <View style={styles.accentBar} />
          <View style={styles.headerInfo}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              Smart G-ID
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              <Text style={styles.headerFarmer}>
                {session?.fullName || 'Verified Farmer'}
              </Text>
              {'  |  '}
              {goats.length} {goats.length === 1 ? 'goat' : 'goats'}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={[
              styles.gcashHeaderBtn,
              !payoutSettings && styles.gcashHeaderBtnMissing,
            ]}
            onPress={() => handleOpenPayoutModal()}
            activeOpacity={0.75}
          >
            <Text
              style={[
                styles.gcashHeaderBtnText,
                !payoutSettings && styles.gcashHeaderBtnTextMissing,
              ]}
            >
              {payoutSettings ? 'GCash ✓' : 'Set GCash'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.signOutButton}
            onPress={handleSignOutPress}
            activeOpacity={0.75}
          >
            <Text style={styles.signOutText}>Logout</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Primary Section Switcher: Inventory vs Buyer Requests */}
      <View style={styles.sectionSwitchBar}>
        <TouchableOpacity
          style={[
            styles.sectionTab,
            activeSection === 'inventory' && styles.sectionTabActive,
          ]}
          onPress={() => setActiveSection('inventory')}
          activeOpacity={0.8}
        >
          <Text
            style={[
              styles.sectionTabText,
              activeSection === 'inventory' && styles.sectionTabTextActive,
            ]}
          >
            Inventory ({goats.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.sectionTab,
            activeSection === 'orders' && styles.sectionTabActive,
          ]}
          onPress={() => setActiveSection('orders')}
          activeOpacity={0.8}
        >
          <View style={styles.sectionTabInner}>
            <Text
              style={[
                styles.sectionTabText,
                activeSection === 'orders' && styles.sectionTabTextActive,
              ]}
            >
              Buyer Requests
            </Text>
            {activeOrderCount > 0 ? (
              <View
                style={[
                  styles.sectionCountBadge,
                  activeSection === 'orders' && styles.sectionCountBadgeActive,
                ]}
              >
                <Text
                  style={[
                    styles.sectionCountText,
                    activeSection === 'orders' && styles.sectionCountTextActive,
                  ]}
                >
                  {activeOrderCount}
                </Text>
              </View>
            ) : null}
          </View>
        </TouchableOpacity>
      </View>

      {/* Persistent Sync & Connectivity Status Bar */}
      <View style={styles.syncStatusBar}>
        <View style={styles.syncStatusLeft}>
          <View style={styles.syncBadgeRow}>
            <View
              style={[
                styles.statusPill,
                isOnline ? styles.statusPillOnline : styles.statusPillOffline,
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  isOnline ? styles.dotOnline : styles.dotOffline,
                ]}
              />
              <Text
                style={[
                  styles.syncStateText,
                  isOnline
                    ? styles.syncStateTextOnline
                    : styles.syncStateTextOffline,
                ]}
              >
                {isOnline ? 'Online' : 'Offline'}
              </Text>
            </View>

            <Text
              style={[
                styles.pendingText,
                hasUnsyncedNotice && styles.pendingTextHighlight,
              ]}
            >
              {syncSummaryLabel}
            </Text>
          </View>
          <Text style={styles.lastSyncText}>
            Last DB verify: {formatSyncTimestamp(lastSyncedAt)}
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.syncNowButton,
            (isSyncingCloud || !isOnline) && styles.syncNowButtonDisabled,
          ]}
          disabled={isSyncingCloud}
          onPress={handleManualSyncNow}
          activeOpacity={0.75}
        >
          {isSyncingCloud ? (
            <ActivityIndicator size="small" color={COLORS.brandTeal} />
          ) : (
            <Text style={styles.syncNowText}>Sync Now</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Server-Side Session Revocation Banner */}
      {needsReauth && (
        <View style={styles.reauthBanner}>
          <Text style={styles.reauthText}>
            Session expired on server. Local records are safe—sign in again to
            resume cloud upload.
          </Text>
          <TouchableOpacity
            style={styles.reauthButton}
            onPress={handleReauthPress}
            activeOpacity={0.8}
          >
            <Text style={styles.reauthButtonText}>Sign In</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Mandatory GCash Setup Prompt on Inventory View */}
      {activeSection === 'inventory' && payoutLoaded && !payoutSettings ? (
        <View style={styles.payoutPromptBanner}>
          <Text style={styles.payoutPromptText}>
            Set up your GCash payout receiver before publishing new goats or
            approving buyer orders.
          </Text>
          <TouchableOpacity
            style={styles.payoutPromptBtn}
            onPress={() =>
              handleOpenPayoutModal(
                'Configure your GCash payout receiver to publish listings and accept online buyer payments.'
              )
            }
          >
            <Text style={styles.payoutPromptBtnText}>Set Up</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Active BLE Transfer Banner */}
      {busyStatus && (
        <View style={styles.statusBanner}>
          <ActivityIndicator size="small" color={COLORS.brandTeal} />
          <Text style={styles.statusBannerText}>{busyStatus}</Text>
        </View>
      )}

      {/* Transient Success Banner */}
      {successBanner && (
        <View style={styles.successBanner}>
          <Text style={styles.successBannerText}>{successBanner}</Text>
          <TouchableOpacity onPress={() => setSuccessBanner(null)}>
            <Text style={styles.successDismissText}>OK</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Sync Conflict Banner (e.g., offline price edit on a Pending/Sold listing) */}
      {conflictBanner && (
        <View style={styles.reauthBanner}>
          <Text style={styles.reauthText}>{conflictBanner}</Text>
          <TouchableOpacity
            style={styles.reauthButton}
            onPress={() => setConflictBanner(null)}
            activeOpacity={0.8}
          >
            <Text style={styles.reauthButtonText}>Got It</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Error Banner */}
      {errorBanner && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{errorBanner}</Text>
          <TouchableOpacity
            style={styles.dismissBtn}
            onPress={() => setErrorBanner(null)}
            activeOpacity={0.75}
          >
            <Text style={styles.dismissText}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Main Content: Inventory Grid OR Buyer Requests Inbox */}
      {activeSection === 'inventory' ? (
        <>
          <FlatList
            data={goats}
            keyExtractor={(item) => item.RFID_TagID}
            numColumns={2}
            renderItem={renderGoatCard}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.gridContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handlePullRefresh}
                colors={[COLORS.brandTeal]}
                tintColor={COLORS.brandTeal}
              />
            }
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <View style={styles.emptyCard}>
                  <View style={styles.emptyBadge}>
                    <Text style={styles.emptyBadgeText}>BLE</Text>
                  </View>
                  <Text style={styles.emptyOverline}>LOCAL INVENTORY</Text>
                  <Text style={styles.emptyTitle}>No Goats Listed Yet</Text>
                  <Text style={styles.emptyBody}>
                    Tap "+ Add Goat" to register a goat manually, or scan the
                    Raspberry Pi 5 kiosk QR code below to import profiles via
                    Bluetooth.
                  </Text>
                </View>
              </View>
            }
          />

          {/* Bottom Action Bar: Manual Add + BLE Kiosk Sync */}
          <View style={styles.bottomBar}>
            <TouchableOpacity
              style={[
                styles.addGoatButton,
                Boolean(busyStatus) && styles.scanButtonDisabled,
              ]}
              disabled={Boolean(busyStatus)}
              onPress={handleOpenCreateModal}
              activeOpacity={0.8}
            >
              <Text style={styles.addGoatButtonText}>+ Add Goat</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.scanButton,
                Boolean(busyStatus) && styles.scanButtonDisabled,
              ]}
              disabled={Boolean(busyStatus)}
              onPress={() => setScannerOpen(true)}
              activeOpacity={0.8}
            >
              <Text style={styles.scanButtonText} numberOfLines={1}>
                Scan Kiosk QR
              </Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <FarmerOrdersView
          transactions={transactions}
          goats={goats}
          payoutSettings={payoutSettings}
          isOnline={isOnline}
          filterListingId={ordersFilterListingId}
          onClearFilter={() => setOrdersFilterListingId(null)}
          onOpenPayoutModal={handleOpenPayoutModal}
          onActionSuccess={handleOrderActionSuccess}
        />
      )}

      {/* Goat Detail / Create / Edit Modal */}
      <GoatDetailModal
        visible={createModalOpen || Boolean(selectedGoat)}
        mode={createModalOpen ? 'create' : 'view'}
        goat={createModalOpen ? null : selectedGoat}
        payoutConfigured={Boolean(payoutSettings)}
        openRequestCount={
          selectedGoat?.listingId
            ? openRequestsByListing[selectedGoat.listingId] ?? 0
            : 0
        }
        onClose={handleCloseDetailModal}
        onSaveRecord={handleSaveGoatRecord}
        onSaveListing={handleSaveMarketplaceListing}
        onOpenPayoutModal={handleOpenPayoutModal}
        onViewOrdersForListing={handleViewOrdersForListing}
      />

      {/* GCash Payout Setup / Edit Modal */}
      <GcashPayoutModal
        visible={payoutModalOpen}
        farmerId={farmerId}
        initialPayout={payoutSettings}
        isOnline={isOnline}
        reasonMessage={payoutModalReason}
        onClose={handleClosePayoutModal}
        onSaved={handlePayoutSaved}
      />

      {/* QR Code Scanner Overlay */}
      <QrScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanValid={handleQrScanned}
      />
    </View>
  );
}

function AuthGate() {
  const { isHydrating, isAuthenticated } = useAuth();

  if (isHydrating) {
    return (
      <View style={styles.splashScreen}>
        <StatusBar barStyle="dark-content" />
        <ActivityIndicator size="large" color={COLORS.brandTeal} />
        <Text style={styles.splashText}>Restoring farmer session...</Text>
      </View>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <StatusBar barStyle="dark-content" />
        <LoginScreen />
      </>
    );
  }

  return <InventoryScreen />;
}

export default function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  splashScreen: {
    flex: 1,
    backgroundColor: COLORS.canvasBg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  splashText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasBg,
  },

  // --- High-Contrast Top Header Bar (matches LandingScreen) ---
  header: {
    backgroundColor: COLORS.headerBg,
    paddingTop: TOP_PADDING,
    paddingBottom: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleBlock: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  accentBar: {
    width: 4,
    borderRadius: 2,
    backgroundColor: COLORS.brandTeal,
    marginRight: 10,
    marginVertical: 2,
  },
  headerInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  headerTitle: {
    color: COLORS.textPrimary,
    fontSize: 19,
    fontWeight: '700',
  },
  headerSub: {
    color: COLORS.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  headerFarmer: {
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  gcashHeaderBtn: {
    backgroundColor: COLORS.gcashBlueSoft,
    borderWidth: 1,
    borderColor: COLORS.gcashBlueBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  gcashHeaderBtnMissing: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  gcashHeaderBtnText: {
    color: COLORS.gcashBlueText,
    fontSize: 12,
    fontWeight: '700',
  },
  gcashHeaderBtnTextMissing: {
    color: COLORS.noticeLabel,
  },
  signOutButton: {
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  signOutText: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '700',
  },

  // --- Section Switcher ---
  sectionSwitchBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.headerBg,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.headerBorder,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  sectionTab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: COLORS.canvasBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTabActive: {
    backgroundColor: COLORS.brandTeal,
  },
  sectionTabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTabText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  sectionTabTextActive: {
    color: '#FFFFFF',
  },
  sectionCountBadge: {
    backgroundColor: COLORS.gcashBlue,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionCountBadgeActive: {
    backgroundColor: '#FFFFFF',
  },
  sectionCountText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  sectionCountTextActive: {
    color: COLORS.brandTealHover,
  },

  // --- Sync & Connectivity Strip ---
  syncStatusBar: {
    backgroundColor: COLORS.subtleBg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  syncStatusLeft: {
    flex: 1,
  },
  syncBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    gap: 5,
  },
  statusPillOnline: {
    backgroundColor: COLORS.weightBg,
    borderColor: COLORS.weightBorder,
  },
  statusPillOffline: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: COLORS.weightLabel,
  },
  dotOffline: {
    backgroundColor: COLORS.noticeBorder,
  },
  syncStateText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  syncStateTextOnline: {
    color: COLORS.weightValue,
  },
  syncStateTextOffline: {
    color: COLORS.noticeLabel,
  },
  pendingText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  pendingTextHighlight: {
    color: COLORS.noticeLabel,
    fontWeight: '700',
  },
  lastSyncText: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    marginTop: 4,
  },
  syncNowButton: {
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 1,
    borderColor: COLORS.brandTealBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minWidth: 88,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncNowButtonDisabled: {
    opacity: 0.55,
  },
  syncNowText: {
    color: COLORS.brandTealHover,
    fontSize: 12.5,
    fontWeight: '700',
  },

  // --- Alert & Status Banners ---
  reauthBanner: {
    backgroundColor: COLORS.noticeBg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.noticeBorder,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  reauthText: {
    flex: 1,
    fontSize: 12.5,
    color: COLORS.noticeText,
    fontWeight: '600',
    lineHeight: 17,
  },
  reauthButton: {
    backgroundColor: COLORS.noticeBorder,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  reauthButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  payoutPromptBanner: {
    backgroundColor: COLORS.gcashBlueSoft,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.gcashBlueBorder,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  payoutPromptText: {
    flex: 1,
    fontSize: 12.5,
    color: '#1E3A8A',
    fontWeight: '600',
    lineHeight: 17,
  },
  payoutPromptBtn: {
    backgroundColor: COLORS.gcashBlue,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  payoutPromptBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.brandTealSoft,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.brandTealBorder,
    gap: 10,
  },
  statusBannerText: {
    flex: 1,
    color: COLORS.brandTealHover,
    fontSize: 13,
    fontWeight: '700',
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.weightBg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.weightBorder,
    paddingVertical: 9,
    paddingHorizontal: 16,
    gap: 10,
  },
  successBannerText: {
    flex: 1,
    color: COLORS.weightValue,
    fontSize: 12.5,
    fontWeight: '600',
  },
  successDismissText: {
    color: COLORS.weightValue,
    fontSize: 12,
    fontWeight: '800',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.errorBg,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.errorBorder,
    gap: 10,
  },
  errorBannerText: {
    color: COLORS.errorText,
    fontSize: 12.5,
    fontWeight: '600',
    flex: 1,
    lineHeight: 17,
  },
  dismissBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#FECACA',
  },
  dismissText: {
    color: COLORS.errorText,
    fontWeight: '700',
    fontSize: 12,
  },

  // --- 2-Column Goat Card Grid (matches LandingScreen cards) ---
  gridContent: {
    padding: 12,
    paddingBottom: 96,
    flexGrow: 1,
  },
  gridRow: {
    justifyContent: 'space-between',
  },
  card: {
    width: '48.4%',
    backgroundColor: COLORS.surfaceBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    padding: 10,
    marginBottom: 12,
  },
  imgBox: {
    width: '100%',
    height: 114,
    borderRadius: 10,
    backgroundColor: COLORS.imagePlaceholderBg,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  cardRequestPill: {
    position: 'absolute',
    top: 6,
    left: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: COLORS.gcashBlue,
  },
  cardRequestPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cardSyncPill: {
    position: 'absolute',
    top: 6,
    right: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  cardSyncPending: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  cardSyncDone: {
    backgroundColor: COLORS.weightBg,
    borderColor: COLORS.weightBorder,
  },
  cardSyncPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  cardSyncPillTextPending: {
    color: COLORS.noticeLabel,
  },
  cardSyncPillTextDone: {
    color: COLORS.weightValue,
  },
  noImageText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
    paddingHorizontal: 2,
  },
  cardSub: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
    marginTop: 2,
    marginBottom: 6,
    paddingHorizontal: 2,
  },
  rfidPill: {
    width: '100%',
    height: 24,
    borderRadius: 6,
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    justifyContent: 'center',
    paddingHorizontal: 8,
    marginBottom: 8,
  },
  rfidPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    color: COLORS.textMuted,
  },
  weightBox: {
    width: '100%',
    height: 36,
    borderRadius: 10,
    backgroundColor: COLORS.weightBg,
    borderWidth: 1,
    borderColor: COLORS.weightBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  weightLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: COLORS.weightLabel,
  },
  weightValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.weightValue,
  },
  marketBox: {
    width: '100%',
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    marginTop: 6,
    gap: 6,
  },
  marketBoxAvailable: {
    backgroundColor: COLORS.brandTealSoft,
    borderColor: COLORS.brandTealBorder,
  },
  marketBoxPending: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  marketBoxSold: {
    backgroundColor: COLORS.soldBg,
    borderColor: COLORS.soldBorder,
  },
  marketLabel: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  marketLabelAvailable: {
    color: COLORS.brandTeal,
  },
  marketLabelPending: {
    color: COLORS.noticeLabel,
  },
  marketLabelSold: {
    color: COLORS.textSecondary,
  },
  marketValue: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  marketValueAvailable: {
    color: COLORS.brandTealHover,
  },
  marketValuePending: {
    color: COLORS.noticeText,
  },
  marketValueSold: {
    color: COLORS.soldText,
  },
  marketValueUnset: {
    fontSize: 11,
    fontWeight: '600',
    opacity: 0.8,
  },

  // --- Empty State ---
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 40,
  },
  emptyCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.surfaceBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    padding: 24,
    alignItems: 'center',
  },
  emptyBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 2,
    borderColor: COLORS.brandTealBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyBadgeText: {
    color: COLORS.brandTealHover,
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  emptyOverline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.textMuted,
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.textPrimary,
    marginBottom: 8,
  },
  emptyBody: {
    fontSize: 13.5,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },

  // --- Bottom Action Bar ---
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.headerBg,
    borderTopWidth: 2,
    borderTopColor: COLORS.headerBorder,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  addGoatButton: {
    height: 50,
    paddingHorizontal: 18,
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 1.5,
    borderColor: COLORS.brandTeal,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addGoatButtonText: {
    color: COLORS.brandTealHover,
    fontSize: 14.5,
    fontWeight: '700',
  },
  scanButton: {
    flex: 1,
    height: 50,
    backgroundColor: COLORS.brandTeal,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  scanButtonDisabled: {
    opacity: 0.55,
  },
  scanButtonText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
});