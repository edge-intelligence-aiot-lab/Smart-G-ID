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
    const displayTitle = item.name || item.breed || 'Unknown';
    const imageUri = resolveGoatImageUri(item);
    const isPending = item.syncStatus !== 'synced';

    return (
      <TouchableOpacity
        activeOpacity={0.85}
        style={styles.card}
        onPress={() => setSelectedGoat(item)}
      >
        <View style={styles.imgBox}>
          {imageUri ? (
            <Image
              source={{ uri: imageUri }}
              style={styles.cardImage}
              resizeMode="cover"
            />
          ) : (
            <Text style={styles.noImageText}>[ No Image Found ]</Text>
          )}
          <View
            style={[
              styles.cardSyncPill,
              isPending ? styles.cardSyncPending : styles.cardSyncDone,
            ]}
          >
            <Text style={styles.cardSyncPillText}>
              {isPending ? 'Pending' : 'Synced'}
            </Text>
          </View>
        </View>

        <Text style={styles.cardTitle} numberOfLines={1}>
          {displayTitle}
        </Text>
        <Text style={styles.cardSub} numberOfLines={1}>
          RFID: {item.id || 'Unknown'}
        </Text>

        <View style={styles.weightBox}>
          <Text style={styles.weightLabel}>WEIGHT:</Text>
          <Text style={styles.weightValue}>{item.weight || '0.0 kg'}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />

      {/* Top Header Bar */}
      <View style={styles.header}>
        <View style={styles.headerInfo}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Goat Profiling Inventory
          </Text>
          <Text style={styles.headerFarmer} numberOfLines={1}>
            {session?.fullName || 'Verified Farmer'}
            {session?.contactNumber ? ` • ${session.contactNumber}` : ''}
          </Text>
          <Text style={styles.headerSub}>
            {goats.length} {goats.length === 1 ? 'goat' : 'goats'} listed
          </Text>
        </View>

        <TouchableOpacity
          style={styles.signOutButton}
          onPress={handleSignOutPress}
          activeOpacity={0.8}
        >
          <Text style={styles.signOutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {/* Persistent Sync & Connectivity Status Bar (Requirement #4) */}
      <View style={styles.syncStatusBar}>
        <View style={styles.syncStatusLeft}>
          <View style={styles.syncBadgeRow}>
            <View
              style={[
                styles.statusDot,
                isOnline ? styles.dotOnline : styles.dotOffline,
              ]}
            />
            <Text style={styles.syncStateText}>
              {isOnline ? 'Online' : 'Offline'}
            </Text>
            <Text style={styles.syncDivider}>•</Text>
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
            Last sync: {formatSyncTimestamp(lastSyncedAt)}
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.syncNowButton,
            (isSyncingCloud || !isOnline) && styles.syncNowButtonDisabled,
          ]}
          disabled={isSyncingCloud}
          onPress={handleManualSyncNow}
        >
          {isSyncingCloud ? (
            <ActivityIndicator size="small" color="#1f538d" />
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
          >
            <Text style={styles.reauthButtonText}>Sign In</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Active BLE Transfer Banner */}
      {busyStatus && (
        <View style={styles.statusBanner}>
          <ActivityIndicator size="small" color="#1f538d" />
          <Text style={styles.statusBannerText}>{busyStatus}</Text>
        </View>
      )}

      {/* Error Banner */}
      {errorBanner && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{errorBanner}</Text>
          <TouchableOpacity onPress={() => setErrorBanner(null)}>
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
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handlePullRefresh}
            colors={['#1f538d']}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No Goats Listed Yet</Text>
            <Text style={styles.emptyBody}>
              Tap the button below to scan the Raspberry Pi 5 terminal QR code
              and import goat profiles via Bluetooth.
            </Text>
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
        >
          <Text style={styles.scanButtonText}>
            Scan Edge QR & Sync Inventory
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
        <ActivityIndicator size="large" color="#1f538d" />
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

const TOP_PADDING =
  Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) + 12 : 48;

const styles = StyleSheet.create({
  splashScreen: {
    flex: 1,
    backgroundColor: '#f4f6f9',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  splashText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  screen: {
    flex: 1,
    backgroundColor: '#f4f6f9',
  },
  header: {
    backgroundColor: '#1f538d',
    paddingTop: TOP_PADDING,
    paddingBottom: 14,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerInfo: {
    flex: 1,
  },
  headerTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '700',
  },
  headerFarmer: {
    color: '#eff6ff',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
  },
  headerSub: {
    color: '#bfdbfe',
    fontSize: 12,
    marginTop: 2,
  },
  signOutButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  signOutText: {
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '700',
  },
  syncStatusBar: {
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#dce4ee',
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
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: '#16a34a',
  },
  dotOffline: {
    backgroundColor: '#d97706',
  },
  syncStateText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1e293b',
  },
  syncDivider: {
    color: '#94a3b8',
    fontSize: 12,
  },
  pendingText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  pendingTextHighlight: {
    color: '#b45309',
    fontWeight: '700',
  },
  lastSyncText: {
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 2,
  },
  syncNowButton: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minWidth: 82,
    alignItems: 'center',
  },
  syncNowButtonDisabled: {
    opacity: 0.6,
  },
  syncNowText: {
    color: '#1f538d',
    fontSize: 12.5,
    fontWeight: '700',
  },
  reauthBanner: {
    backgroundColor: '#fef3c7',
    borderBottomWidth: 1,
    borderBottomColor: '#fde68a',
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
    color: '#92400e',
    fontWeight: '600',
  },
  reauthButton: {
    backgroundColor: '#d97706',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  reauthButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#e0f2fe',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#bae6fd',
    gap: 10,
  },
  statusBannerText: {
    color: '#0c4a6e',
    fontSize: 13.5,
    fontWeight: '600',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fee2e2',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#fecaca',
  },
  errorBannerText: {
    color: '#991b1b',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
    marginRight: 10,
  },
  dismissText: {
    color: '#991b1b',
    fontWeight: '700',
    fontSize: 12,
  },
  gridContent: {
    padding: 12,
    paddingBottom: 96,
    flexGrow: 1,
  },
  gridRow: {
    justifyContent: 'space-between',
  },
  card: {
    width: '48.3%',
    backgroundColor: '#ffffff',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#dce4ee',
    padding: 12,
    marginBottom: 12,
    alignItems: 'center',
    elevation: 1,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
  },
  imgBox: {
    width: '100%',
    height: 112,
    borderRadius: 10,
    backgroundColor: '#e9ecef',
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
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
    borderRadius: 999,
  },
  cardSyncPending: {
    backgroundColor: 'rgba(217, 119, 6, 0.92)',
  },
  cardSyncDone: {
    backgroundColor: 'rgba(22, 163, 74, 0.9)',
  },
  cardSyncPillText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  noImageText: {
    fontSize: 12,
    color: '#6c757d',
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    textAlign: 'center',
  },
  cardSub: {
    fontSize: 12.5,
    color: '#6c757d',
    marginTop: 2,
    marginBottom: 10,
    textAlign: 'center',
  },
  weightBox: {
    width: '100%',
    height: 40,
    borderRadius: 8,
    backgroundColor: '#F0FDF4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  weightLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#48BB78',
  },
  weightValue: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#2F855A',
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 8,
  },
  emptyBody: {
    fontSize: 14,
    color: '#6c757d',
    textAlign: 'center',
    lineHeight: 20,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: '#dce4ee',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  scanButton: {
    backgroundColor: '#1f538d',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  scanButtonDisabled: {
    opacity: 0.6,
  },
  scanButtonText: {
    color: '#ffffff',
    fontSize: 15.5,
    fontWeight: '700',
  },
});