// smartgid-app/App.tsx
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import {
  GoatDetailModal,
  resolveGoatImageUri,
} from './src/components/GoatDetailModal';
import {
  getLastSuccessfulSync,
  getPendingSyncCount,
  hasRealInternet,
  ingestBlePayloadToInventory,
  loadLocalGoats,
  syncPendingRecords,
} from './src/services/goatInventory';
import { GoatProfile } from './src/types/goat';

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

  weightBg: '#ECFDF5',
  weightBorder: '#A7F3D0',
  weightLabel: '#059669',
  weightValue: '#065F46',

  noticeBg: '#FFFBEB',
  noticeBorder: '#F59E0B',
  noticeLabel: '#B45309',
  noticeText: '#78350F',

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

type GoatWithOptionalFields = GoatProfile & {
  images?: Record<string, string | null | undefined>;
  imageBase64?: string | null;
  sex?: string;
  gender?: string;
  age?: string;
  health?: string;
  dateSaved?: string;
  date_saved?: string;
};

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatWeight(rawWeight: unknown): string {
  const text = String(rawWeight ?? '').trim();
  if (!text) return '0.0 kg';
  return text.toLowerCase().endsWith('kg') ? text : `${text} kg`;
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

async function buildEdgeLoginGoats(
  localGoats: GoatProfile[]
): Promise<EdgeLoginGoat[]> {
  const result: EdgeLoginGoat[] = [];

  for (const raw of localGoats) {
    const goat = raw as GoatWithOptionalFields;
    const encodedImages: Record<string, string> = {};

    if (goat.images && typeof goat.images === 'object') {
      for (const [angle, imgVal] of Object.entries(goat.images)) {
        const b64 = await uriOrBase64ToRawBase64(imgVal);
        if (b64) {
          encodedImages[angle] = b64;
        }
      }
    }

    let primaryBase64: string | undefined =
      encodedImages.Face ?? Object.values(encodedImages)[0];

    if (!primaryBase64) {
      const fallbackSource = goat.imageBase64 ?? resolveGoatImageUri(raw);
      const b64 = await uriOrBase64ToRawBase64(fallbackSource);
      if (b64) {
        primaryBase64 = b64;
        encodedImages.Face = b64;
      }
    }

    const entry: EdgeLoginGoat = {
      id: goat.id || 'Unknown',
      name: goat.name || 'Unnamed',
      breed: goat.breed || 'Unknown',
      weight: goat.weight || '0.00 kg',
      sex: goat.sex ?? goat.gender ?? 'Unknown',
      age: goat.age ?? 'N/A',
      health: goat.health ?? 'N/A',
      dateSaved: goat.dateSaved ?? goat.date_saved ?? '',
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

  const [goats, setGoats] = useState<GoatProfile[]>([]);
  const [selectedGoat, setSelectedGoat] = useState<GoatProfile | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [isOnline, setIsOnline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);

  // Durable logout guard backed directly by AsyncStorage sync queue
  useEffect(() => {
    if (!farmerId) return;
    return registerUnsyncedCountProvider(() => getPendingSyncCount(farmerId));
  }, [farmerId, registerUnsyncedCountProvider]);

  const runCloudSync = useCallback(async () => {
    if (!farmerId) return;
    setIsSyncingCloud(true);
    try {
      const result = await syncPendingRecords(farmerId);
      setGoats(result.goats);
      setPendingCount(result.pendingCount);
      setLastSyncedAt(result.lastSyncedAt);
      setNeedsReauth(result.needsReauth);
      if (result.error) {
        setErrorBanner(result.error);
      }
    } finally {
      setIsSyncingCloud(false);
    }
  }, [farmerId]);

  // 1. Hydrate local farmer inventory & queue immediately on mount (zero network needed)
  useEffect(() => {
    if (!farmerId) return;
    let active = true;

    Promise.all([
      loadLocalGoats(farmerId),
      getPendingSyncCount(farmerId),
      getLastSuccessfulSync(farmerId),
    ]).then(([local, pending, lastSync]) => {
      if (!active) return;
      setGoats(local);
      setPendingCount(pending);
      setLastSyncedAt(lastSync);
    });

    return () => {
      active = false;
    };
  }, [farmerId]);

  // 2. Monitor real internet reachability (ignores offline local-only Wi-Fi)
  useEffect(() => {
    if (!farmerId) return;

    NetInfo.fetch().then((state) => {
      const online = hasRealInternet(state);
      setIsOnline(online);
      if (online) {
        runCloudSync();
      }
    });

    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = hasRealInternet(state);
      setIsOnline(online);
      if (online) {
        runCloudSync();
        refreshProfile();
      }
    });

    return () => unsubscribe();
  }, [farmerId, runCloudSync, refreshProfile]);

  const handlePullRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([runCloudSync(), refreshProfile()]);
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
    await runCloudSync();
  };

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

  const handleQrScanned = async (qr: EdgeQrPayload) => {
    if (!farmerId) return;
    setScannerOpen(false);
    setErrorBanner(null);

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

    // --- PI -> PHONE SYNC MODE ---
    setBusyStatus(`Connecting to ${qr.deviceId}...`);

    try {
      const payload = await fetchPayloadFromEdgeDevice(qr, setBusyStatus);
      setBusyStatus('Saving & Queueing Goat Records...');
      const result = await ingestBlePayloadToInventory(
        payload,
        qr.deviceId,
        farmerId
      );
      setGoats(result.goats);
      setPendingCount(result.pendingCount);
      setLastSyncedAt(result.lastSyncedAt);
      setNeedsReauth(result.needsReauth);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'BLE transfer failed.';
      setErrorBanner(message);
    } finally {
      setBusyStatus(null);
    }
  };

  const renderGoatCard = ({ item }: { item: GoatProfile }) => {
    const rich = item as GoatWithOptionalFields;
    const displayTitle = item.name || item.breed || 'Unnamed Goat';
    const imageUri = resolveGoatImageUri(item);
    const isPending = item.syncStatus !== 'synced';
    const rfidText = String(item.id || 'Unknown').trim();

    const breed = String(item.breed || 'Unknown Breed').trim();
    const sex = String(rich.gender ?? rich.sex ?? '').trim();
    const metaLine =
      sex && sex.toLowerCase() !== 'unknown' ? `${breed}  •  ${sex}` : breed;

    return (
      <TouchableOpacity
        activeOpacity={0.82}
        style={styles.card}
        onPress={() => setSelectedGoat(item)}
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
          <View
            style={[
              styles.cardSyncPill,
              isPending ? styles.cardSyncPending : styles.cardSyncDone,
            ]}
          >
            <Text
              style={[
                styles.cardSyncPillText,
                isPending
                  ? styles.cardSyncPillTextPending
                  : styles.cardSyncPillTextDone,
              ]}
            >
              {isPending ? 'Pending' : 'Synced'}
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

        {/* Emerald Weight Footer Badge */}
        <View style={styles.weightBox}>
          <Text style={styles.weightLabel}>WEIGHT</Text>
          <Text style={styles.weightValue}>{formatWeight(item.weight)}</Text>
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

        <TouchableOpacity
          style={styles.signOutButton}
          onPress={handleSignOutPress}
          activeOpacity={0.75}
        >
          <Text style={styles.signOutText}>Logout</Text>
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
                pendingCount > 0 && styles.pendingTextHighlight,
              ]}
            >
              {pendingCount} pending
            </Text>
          </View>
          <Text style={styles.lastSyncText}>
            Last cloud sync: {formatSyncTimestamp(lastSyncedAt)}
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

      {/* Active BLE Transfer Banner */}
      {busyStatus && (
        <View style={styles.statusBanner}>
          <ActivityIndicator size="small" color={COLORS.brandTeal} />
          <Text style={styles.statusBannerText}>{busyStatus}</Text>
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

      {/* 2-Column Goat Inventory Grid */}
      <FlatList
        data={goats}
        keyExtractor={(item) => item.id}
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
                Tap the button below to scan the Raspberry Pi 5 kiosk QR code
                and import goat profiles via Bluetooth.
              </Text>
            </View>
          </View>
        }
      />

      {/* Bottom BLE Sync Action Bar */}
      <View style={styles.bottomBar}>
        <TouchableOpacity
          style={[
            styles.scanButton,
            Boolean(busyStatus) && styles.scanButtonDisabled,
          ]}
          disabled={Boolean(busyStatus)}
          onPress={() => setScannerOpen(true)}
          activeOpacity={0.8}
        >
          <Text style={styles.scanButtonText}>
            Scan Kiosk QR (Sync / Login)
          </Text>
        </TouchableOpacity>
      </View>

      {/* Goat Detail Modal */}
      <GoatDetailModal
        goat={selectedGoat}
        onClose={() => setSelectedGoat(null)}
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
    paddingBottom: 14,
    paddingHorizontal: 18,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.headerBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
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
    marginRight: 12,
    marginVertical: 2,
  },
  headerInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  headerTitle: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '700',
  },
  headerSub: {
    color: COLORS.textMuted,
    fontSize: 12.5,
    marginTop: 2,
  },
  headerFarmer: {
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  signOutButton: {
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  signOutText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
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
    height: 38,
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
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.weightValue,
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
  },
  scanButton: {
    height: 50,
    backgroundColor: COLORS.brandTeal,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanButtonDisabled: {
    opacity: 0.55,
  },
  scanButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});