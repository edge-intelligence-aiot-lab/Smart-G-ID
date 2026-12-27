// smartgid-app/src/components/FarmerOrdersView.tsx
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  approveOrderApi,
  cancelPaymentLockApi,
  completeOrderApi,
  declineOrderApi,
  setFarmerContacted,
} from '../services/farmerOrders';
import { maskGcashNumber } from '../services/farmerPayout';
import {
  FarmerPayoutSettings,
  GoatProfile,
  PAYMENT_LOCK_DEFAULT_MINUTES,
  PAYMENT_LOCK_DEV_MINUTES,
  Transaction,
  TransactionStatus,
} from '../types/goat';

interface FarmerOrdersViewProps {
  transactions: Transaction[];
  goats: GoatProfile[];
  payoutSettings: FarmerPayoutSettings | null;
  isOnline: boolean;
  filterListingId?: string | null;
  onClearFilter?: () => void;
  onOpenPayoutModal: (reason?: string) => void;
  onActionSuccess?: (message: string) => void;
}

type OrderTab = 'active' | 'history';

const ACTIVE_STATUSES = new Set<TransactionStatus>([
  'requested',
  'awaiting_payment',
  'paid',
]);

const EXPIRY_PRESETS = [
  ...(__DEV__
    ? [{ label: `${PAYMENT_LOCK_DEV_MINUTES} min (Dev)`, minutes: PAYMENT_LOCK_DEV_MINUTES }]
    : []),
  { label: '30 min', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '2 hours', minutes: PAYMENT_LOCK_DEFAULT_MINUTES },
  { label: '24 hours', minutes: 1440 },
];

function formatPhp(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₱${safe.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getLatestOrderTimestamp(tx: Transaction): string {
  return (
    tx.CompletedAt ||
    tx.DeclinedAt ||
    tx.CancelledAt ||
    tx.PaidAt ||
    tx.ApprovedAt ||
    tx.CreatedAt
  );
}

function formatCountdown(
  expiresAt: string | null | undefined,
  nowMs: number
): string {
  if (!expiresAt) return 'No expiry set';
  const targetMs = Date.parse(expiresAt);
  if (Number.isNaN(targetMs)) return 'Unknown expiry';
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) return 'Lock expired';
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hours > 0) return `${hours}h ${mins}m left`;
  if (mins > 0) return `${mins}m ${secs}s left`;
  return `${secs}s left`;
}

function getStatusMeta(status: TransactionStatus): {
  label: string;
  bg: string;
  text: string;
  border: string;
} {
  switch (status) {
    case 'requested':
      return {
        label: 'Pending Approval',
        bg: '#FEF3C7',
        text: '#92400E',
        border: '#FCD34D',
      };
    case 'awaiting_payment':
      return {
        label: 'Awaiting GCash',
        bg: '#DBEAFE',
        text: '#1E40AF',
        border: '#93C5FD',
      };
    case 'paid':
      return {
        label: 'Paid — Ready for Handover',
        bg: '#D1FAE5',
        text: '#065F46',
        border: '#6EE7B7',
      };
    case 'completed':
      return {
        label: 'Completed',
        bg: '#ECFDF5',
        text: '#047857',
        border: '#A7F3D0',
      };
    case 'declined':
      return {
        label: 'Declined',
        bg: '#FEE2E2',
        text: '#991B1B',
        border: '#FCA5A5',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        bg: '#F1F5F9',
        text: '#475569',
        border: '#CBD5E1',
      };
    case 'expired':
      return {
        label: 'Expired',
        bg: '#F3F4F6',
        text: '#6B7280',
        border: '#D1D5DB',
      };
  }
}

export const FarmerOrdersView: React.FC<FarmerOrdersViewProps> = ({
  transactions,
  goats,
  payoutSettings,
  isOnline,
  filterListingId,
  onClearFilter,
  onOpenPayoutModal,
  onActionSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<OrderTab>('active');
  const [busyTxId, setBusyTxId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Approve modal state
  const [approveTarget, setApproveTarget] = useState<Transaction | null>(null);
  const [agreedPriceInput, setAgreedPriceInput] = useState('');
  const [expiryMinutes, setExpiryMinutes] = useState<number>(
    PAYMENT_LOCK_DEFAULT_MINUTES
  );
  const [modalError, setModalError] = useState<string | null>(null);

  // Decline modal state
  const [declineTarget, setDeclineTarget] = useState<Transaction | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  // Tick countdown clock only while there is at least one awaiting_payment order
  const hasAwaitingPayment = useMemo(
    () => transactions.some((tx) => tx.Status === 'awaiting_payment'),
    [transactions]
  );

  useEffect(() => {
    if (!hasAwaitingPayment) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 15000);
    return () => clearInterval(interval);
  }, [hasAwaitingPayment]);

  const goatByListingId = useMemo(() => {
    const map = new Map<string, GoatProfile>();
    for (const g of goats) {
      if (g.listingId) map.set(g.listingId, g);
    }
    return map;
  }, [goats]);

  const goatByRfid = useMemo(() => {
    const map = new Map<string, GoatProfile>();
    for (const g of goats) {
      map.set(g.RFID_TagID, g);
    }
    return map;
  }, [goats]);

  const filteredByListing = useMemo(() => {
    if (!filterListingId) return transactions;
    return transactions.filter((tx) => tx.ListingID === filterListingId);
  }, [transactions, filterListingId]);

  const activeTransactions = useMemo(
    () => filteredByListing.filter((tx) => ACTIVE_STATUSES.has(tx.Status)),
    [filteredByListing]
  );

  const historyTransactions = useMemo(() => {
    const history = filteredByListing.filter(
      (tx) => !ACTIVE_STATUSES.has(tx.Status)
    );
    // History shows newest updates first
    return [...history].sort((a, b) =>
      getLatestOrderTimestamp(b).localeCompare(getLatestOrderTimestamp(a))
    );
  }, [filteredByListing]);

  // Compute per-listing FIFO position for requested orders & detect active locks
  const listingQueueMeta = useMemo(() => {
    const pendingRank = new Map<string, number>();
    const lockedListingIds = new Set<string>();
    const pendingCountByListing = new Map<string, number>();

    for (const tx of transactions) {
      if (tx.Status === 'awaiting_payment' || tx.Status === 'paid') {
        lockedListingIds.add(tx.ListingID);
      }
      if (tx.Status === 'requested') {
        const nextRank = (pendingCountByListing.get(tx.ListingID) ?? 0) + 1;
        pendingCountByListing.set(tx.ListingID, nextRank);
        pendingRank.set(tx.TransactionID, nextRank);
      }
    }

    return { pendingRank, lockedListingIds };
  }, [transactions]);

  const visibleList =
    activeTab === 'active' ? activeTransactions : historyTransactions;

  const filteredGoatLabel = useMemo(() => {
    if (!filterListingId) return null;
    const match = goatByListingId.get(filterListingId);
    return match ? `${match.GoatName} (${match.RFID_TagID})` : filterListingId;
  }, [filterListingId, goatByListingId]);

  const handleCallBuyer = (contact: string) => {
    const cleaned = contact.replace(/[^+\d]/g, '');
    if (!cleaned) return;
    void Linking.openURL(`tel:${cleaned}`).catch(() => {
      Alert.alert(
        'Cannot Call',
        'Unable to open the phone dialer on this device.'
      );
    });
  };

  const handleSmsBuyer = (contact: string) => {
    const cleaned = contact.replace(/[^+\d]/g, '');
    if (!cleaned) return;
    void Linking.openURL(`sms:${cleaned}`).catch(() => {
      Alert.alert(
        'Cannot Text',
        'Unable to open the messaging app on this device.'
      );
    });
  };

  const handleToggleContacted = async (tx: Transaction) => {
    if (!isOnline) {
      Alert.alert(
        'Offline',
        'Connect to the internet to update contact status.'
      );
      return;
    }
    setBusyTxId(tx.TransactionID);
    try {
      const nextValue = !tx.FarmerContacted;
      await setFarmerContacted(tx.TransactionID, nextValue);
      onActionSuccess?.(
        nextValue
          ? 'Marked buyer as contacted.'
          : 'Unmarked buyer contact status.'
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to update contact status.';
      Alert.alert('Update Failed', msg);
    } finally {
      setBusyTxId(null);
    }
  };

  const openApproveFlow = (tx: Transaction) => {
    if (!isOnline) {
      Alert.alert(
        'Offline',
        'Connect to the internet to approve buyer requests.'
      );
      return;
    }
    if (!payoutSettings) {
      onOpenPayoutModal(
        'Set up your GCash payout receiver before approving a buyer request.'
      );
      return;
    }
    setModalError(null);
    setAgreedPriceInput(String(tx.AgreedPrice || tx.ListedPrice || ''));
    setExpiryMinutes(PAYMENT_LOCK_DEFAULT_MINUTES);
    setApproveTarget(tx);
  };

  const submitApprove = async () => {
    if (!approveTarget) return;
    const parsedPrice = Number.parseFloat(
      agreedPriceInput.replace(/[^0-9.]/g, '')
    );
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setModalError('Enter a valid agreed price greater than ₱0.');
      return;
    }

    setModalError(null);
    setBusyTxId(approveTarget.TransactionID);
    try {
      await approveOrderApi(approveTarget.TransactionID, {
        agreedPrice: Math.round(parsedPrice * 100) / 100,
        expiryMinutes,
      });
      setApproveTarget(null);
      onActionSuccess?.(
        `Approved ${approveTarget.BuyerName}'s request and locked listing for GCash payment.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to approve buyer request.';
      setModalError(msg);
    } finally {
      setBusyTxId(null);
    }
  };

  const openDeclineFlow = (tx: Transaction) => {
    if (!isOnline) {
      Alert.alert(
        'Offline',
        'Connect to the internet to decline buyer requests.'
      );
      return;
    }
    setModalError(null);
    setDeclineReason('');
    setDeclineTarget(tx);
  };

  const submitDecline = async () => {
    if (!declineTarget) return;
    setModalError(null);
    setBusyTxId(declineTarget.TransactionID);
    try {
      await declineOrderApi(declineTarget.TransactionID, declineReason);
      setDeclineTarget(null);
      onActionSuccess?.(`Declined ${declineTarget.BuyerName}'s request.`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to decline buyer request.';
      setModalError(msg);
    } finally {
      setBusyTxId(null);
    }
  };

  const confirmCancelLock = (tx: Transaction) => {
    if (!isOnline) {
      Alert.alert(
        'Offline',
        'Connect to the internet to cancel a payment lock.'
      );
      return;
    }
    Alert.alert(
      'Cancel Payment Lock?',
      `This cancels ${tx.BuyerName}'s GCash payment window and returns the goat to Available so you can approve another buyer.`,
      [
        { text: 'Keep Lock', style: 'cancel' },
        {
          text: 'Cancel Lock',
          style: 'destructive',
          onPress: async () => {
            setBusyTxId(tx.TransactionID);
            try {
              await cancelPaymentLockApi(tx.TransactionID);
              onActionSuccess?.(
                'Payment lock cancelled. Listing is Available again.'
              );
            } catch (err) {
              const msg =
                err instanceof Error
                  ? err.message
                  : 'Failed to cancel payment lock.';
              Alert.alert('Action Failed', msg);
            } finally {
              setBusyTxId(null);
            }
          },
        },
      ]
    );
  };

  const confirmCompleteOrder = (tx: Transaction) => {
    if (!isOnline) {
      Alert.alert('Offline', 'Connect to the internet to complete this sale.');
      return;
    }
    Alert.alert(
      'Confirm Handover & Complete?',
      `Confirm that you have handed over the goat to ${tx.BuyerName}. This permanently marks the listing as Sold.`,
      [
        { text: 'Not Yet', style: 'cancel' },
        {
          text: 'Mark Completed',
          onPress: async () => {
            setBusyTxId(tx.TransactionID);
            try {
              await completeOrderApi(tx.TransactionID);
              onActionSuccess?.('Sale completed and goat marked as Sold.');
            } catch (err) {
              const msg =
                err instanceof Error ? err.message : 'Failed to complete order.';
              Alert.alert('Action Failed', msg);
            } finally {
              setBusyTxId(null);
            }
          },
        },
      ]
    );
  };

  const renderOrderCard = ({ item: tx }: { item: Transaction }) => {
    const goat =
      goatByListingId.get(tx.ListingID) ?? goatByRfid.get(tx.RFID_TagID);
    const statusMeta = getStatusMeta(tx.Status);
    const isBusy = busyTxId === tx.TransactionID;
    const fifoRank = listingQueueMeta.pendingRank.get(tx.TransactionID);
    const listingIsLocked = listingQueueMeta.lockedListingIds.has(tx.ListingID);
    const approveBlockedByLock = tx.Status === 'requested' && listingIsLocked;

    const goatTitle =
      goat?.GoatName || tx.GoatNameSnapshot || `RFID ${tx.RFID_TagID}`;
    const goatSub = goat
      ? `${goat.Breed} • ${goat.Weight} kg • ${tx.RFID_TagID}`
      : tx.WeightSnapshot
      ? `${tx.WeightSnapshot} kg • ${tx.RFID_TagID}`
      : tx.ListingID;

    const hasPhone = Boolean(tx.BuyerPhone && tx.BuyerPhone.trim());

    return (
      <View style={styles.card}>
        {/* Top Row: Goat identity + Status badge */}
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleWrap}>
            <Text style={styles.goatTitle} numberOfLines={1}>
              {goatTitle}
            </Text>
            <Text style={styles.goatSub} numberOfLines={1}>
              {goatSub}
            </Text>
          </View>
          <View
            style={[
              styles.statusBadge,
              {
                backgroundColor: statusMeta.bg,
                borderColor: statusMeta.border,
              },
            ]}
          >
            <Text style={[styles.statusBadgeText, { color: statusMeta.text }]}>
              {statusMeta.label}
            </Text>
          </View>
        </View>

        {/* FIFO queue pill + requested timestamp */}
        <View style={styles.metaRow}>
          {fifoRank ? (
            <View style={styles.fifoChip}>
              <Text style={styles.fifoChipText}>FIFO #{fifoRank}</Text>
            </View>
          ) : null}
          <Text style={styles.metaTimestamp}>
            Requested {formatDateTime(tx.CreatedAt)}
          </Text>
        </View>

        {/* Buyer details + direct call/SMS */}
        <View style={styles.buyerBox}>
          <View style={styles.buyerInfo}>
            <Text style={styles.buyerName}>{tx.BuyerName}</Text>
            {hasPhone ? (
              <Text style={styles.buyerContact}>{tx.BuyerPhone}</Text>
            ) : null}
            {tx.BuyerLocation ? (
              <Text style={styles.buyerLocation}>{tx.BuyerLocation}</Text>
            ) : null}
            {tx.BuyerMessage ? (
              <Text style={styles.buyerNote}>“{tx.BuyerMessage}”</Text>
            ) : null}
          </View>
          {hasPhone ? (
            <View style={styles.contactButtons}>
              <TouchableOpacity
                style={styles.contactBtn}
                onPress={() => handleCallBuyer(tx.BuyerPhone)}
              >
                <Text style={styles.contactBtnText}>Call</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.contactBtn}
                onPress={() => handleSmsBuyer(tx.BuyerPhone)}
              >
                <Text style={styles.contactBtnText}>SMS</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {/* Price & Payment info */}
        <View style={styles.priceRow}>
          <View style={styles.priceCol}>
            <Text style={styles.priceLabel}>Listed Price</Text>
            <Text style={styles.priceValue}>{formatPhp(tx.ListedPrice)}</Text>
          </View>
          <View style={styles.priceCol}>
            <Text style={styles.priceLabel}>Agreed Price</Text>
            <Text style={styles.priceValueHighlight}>
              {formatPhp(tx.AgreedPrice || tx.ListedPrice)}
            </Text>
          </View>
        </View>

        {/* Status-specific info banners */}
        {tx.Status === 'awaiting_payment' ? (
          <View style={styles.infoBannerBlue}>
            <Text style={styles.infoBannerBlueTitle}>
              GCash Payment Window:{' '}
              {formatCountdown(tx.PaymentExpiresAt, nowMs)}
            </Text>
            <Text style={styles.infoBannerBlueSub}>
              Expires {formatDateTime(tx.PaymentExpiresAt)}. Other buyer
              requests are paused until payment settles or lock is cancelled.
            </Text>
          </View>
        ) : null}

        {tx.Status === 'paid' ? (
          <View style={styles.infoBannerGreen}>
            <Text style={styles.infoBannerGreenTitle}>
              GCash Payment Received • Ref: {tx.PaymentReference || 'Verified'}
            </Text>
            <Text style={styles.infoBannerGreenSub}>
              Paid {formatDateTime(tx.PaidAt)}. Coordinate pickup/delivery and
              confirm handover once complete.
            </Text>
          </View>
        ) : null}

        {tx.Status === 'completed' ? (
          <View style={styles.infoBannerMuted}>
            <Text style={styles.infoBannerMutedText}>
              Completed {formatDateTime(tx.CompletedAt)}
              {tx.PaymentReference
                ? ` • GCash Ref: ${tx.PaymentReference}`
                : ''}
            </Text>
          </View>
        ) : null}

        {(tx.Status === 'declined' ||
          tx.Status === 'cancelled' ||
          tx.Status === 'expired') &&
        tx.DeclineReason ? (
          <View style={styles.infoBannerMuted}>
            <Text style={styles.infoBannerMutedText}>
              Reason: {tx.DeclineReason}
            </Text>
          </View>
        ) : null}

        {/* Coordination contacted toggle for requested & awaiting_payment */}
        {(tx.Status === 'requested' || tx.Status === 'awaiting_payment') && (
          <TouchableOpacity
            style={[
              styles.contactedRow,
              tx.FarmerContacted && styles.contactedRowActive,
            ]}
            onPress={() => handleToggleContacted(tx)}
            disabled={isBusy || !isOnline}
          >
            <Text
              style={[
                styles.contactedCheck,
                tx.FarmerContacted && styles.contactedCheckActive,
              ]}
            >
              {tx.FarmerContacted ? '✓' : '○'}
            </Text>
            <Text
              style={[
                styles.contactedLabel,
                tx.FarmerContacted && styles.contactedLabelActive,
              ]}
            >
              {tx.FarmerContacted
                ? `Buyer contacted (${formatDateTime(tx.FarmerContactedAt)})`
                : 'Mark buyer as contacted'}
            </Text>
          </TouchableOpacity>
        )}

        {/* Action buttons */}
        {tx.Status === 'requested' ? (
          <View style={styles.actionsWrap}>
            {approveBlockedByLock ? (
              <Text style={styles.lockHintText}>
                Another buyer currently holds an active payment lock on this
                goat.
              </Text>
            ) : null}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={[
                  styles.btnSecondaryDanger,
                  (!isOnline || isBusy) && styles.btnDisabled,
                ]}
                onPress={() => openDeclineFlow(tx)}
                disabled={!isOnline || isBusy}
              >
                <Text style={styles.btnSecondaryDangerText}>Decline</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.btnPrimary,
                  (!isOnline || isBusy || approveBlockedByLock) &&
                    styles.btnDisabled,
                ]}
                onPress={() => openApproveFlow(tx)}
                disabled={!isOnline || isBusy || approveBlockedByLock}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.btnPrimaryText}>Approve & Lock</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {tx.Status === 'awaiting_payment' ? (
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[
                styles.btnSecondaryDanger,
                (!isOnline || isBusy) && styles.btnDisabled,
              ]}
              onPress={() => confirmCancelLock(tx)}
              disabled={!isOnline || isBusy}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#B91C1C" />
              ) : (
                <Text style={styles.btnSecondaryDangerText}>
                  Cancel Payment Lock
                </Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        {tx.Status === 'paid' ? (
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[
                styles.btnComplete,
                (!isOnline || isBusy) && styles.btnDisabled,
              ]}
              onPress={() => confirmCompleteOrder(tx)}
              disabled={!isOnline || isBusy}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.btnPrimaryText}>
                  Confirm Handover & Complete
                </Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Payout receiver bar */}
      {payoutSettings ? (
        <View style={styles.payoutConfiguredBar}>
          <View style={styles.payoutTextWrap}>
            <Text style={styles.payoutConfiguredLabel}>
              GCash Payout Ready
            </Text>
            <Text style={styles.payoutConfiguredValue} numberOfLines={1}>
              {payoutSettings.AccountName} •{' '}
              {maskGcashNumber(payoutSettings.AccountNumber)}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.payoutEditBtn}
            onPress={() => onOpenPayoutModal()}
          >
            <Text style={styles.payoutEditBtnText}>Edit</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.payoutMissingBar}>
          <View style={styles.payoutTextWrap}>
            <Text style={styles.payoutMissingTitle}>
              GCash Payout Not Configured
            </Text>
            <Text style={styles.payoutMissingSub}>
              Add your GCash number before publishing listings or approving
              buyers.
            </Text>
          </View>
          <TouchableOpacity
            style={styles.payoutSetupBtn}
            onPress={() =>
              onOpenPayoutModal(
                'Configure your GCash account to receive online buyer payments.'
              )
            }
          >
            <Text style={styles.payoutSetupBtnText}>Set Up</Text>
          </TouchableOpacity>
        </View>
      )}

      {!isOnline ? (
        <View style={styles.offlineNotice}>
          <Text style={styles.offlineNoticeText}>
            Offline — showing cached requests. Go online to approve, decline, or
            complete orders.
          </Text>
        </View>
      ) : null}

      {filteredGoatLabel ? (
        <View style={styles.filterBanner}>
          <Text style={styles.filterBannerText} numberOfLines={1}>
            Filtered: {filteredGoatLabel}
          </Text>
          {onClearFilter ? (
            <TouchableOpacity onPress={onClearFilter}>
              <Text style={styles.filterClearText}>Show All</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {/* Active / History segmented tabs */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'active' && styles.tabBtnActive]}
          onPress={() => setActiveTab('active')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'active' && styles.tabTextActive,
            ]}
          >
            Active ({activeTransactions.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.tabBtn,
            activeTab === 'history' && styles.tabBtnActive,
          ]}
          onPress={() => setActiveTab('history')}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === 'history' && styles.tabTextActive,
            ]}
          >
            History ({historyTransactions.length})
          </Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={visibleList}
        keyExtractor={(item) => item.TransactionID}
        renderItem={renderOrderCard}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>
              {activeTab === 'active'
                ? 'No Active Buyer Requests'
                : 'No Order History Yet'}
            </Text>
            <Text style={styles.emptySub}>
              {activeTab === 'active'
                ? 'Buyer inquiries from the marketplace will appear here in FIFO order.'
                : 'Completed, declined, cancelled, and expired orders will show up here.'}
            </Text>
          </View>
        }
      />

      {/* Approve & Lock Modal */}
      <Modal
        visible={Boolean(approveTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => (busyTxId ? undefined : setApproveTarget(null))}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Approve & Lock for GCash</Text>
            <Text style={styles.modalSub}>
              Confirm the agreed price and payment window for{' '}
              {approveTarget?.BuyerName}. The listing will be locked while they
              complete GCash payment.
            </Text>

            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>Agreed Price (PHP)</Text>
              <TextInput
                style={styles.modalInput}
                value={agreedPriceInput}
                onChangeText={(t) => {
                  setAgreedPriceInput(t);
                  if (modalError) setModalError(null);
                }}
                keyboardType="decimal-pad"
                placeholder="e.g. 12500"
                editable={!busyTxId}
              />
            </View>

            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>GCash Payment Lock Window</Text>
              <View style={styles.presetRow}>
                {EXPIRY_PRESETS.map((preset) => {
                  const selected = expiryMinutes === preset.minutes;
                  return (
                    <TouchableOpacity
                      key={preset.minutes}
                      style={[
                        styles.presetChip,
                        selected && styles.presetChipSelected,
                      ]}
                      onPress={() => setExpiryMinutes(preset.minutes)}
                      disabled={Boolean(busyTxId)}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          selected && styles.presetChipTextSelected,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {modalError ? (
              <Text style={styles.modalError}>{modalError}</Text>
            ) : null}

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setApproveTarget(null)}
                disabled={Boolean(busyTxId)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={submitApprove}
                disabled={Boolean(busyTxId)}
              >
                {busyTxId ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalConfirmText}>Confirm & Lock</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Decline Modal */}
      <Modal
        visible={Boolean(declineTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => (busyTxId ? undefined : setDeclineTarget(null))}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Decline Buyer Request</Text>
            <Text style={styles.modalSub}>
              Decline {declineTarget?.BuyerName}’s request? You can optionally
              include a short note for the buyer.
            </Text>

            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>Reason (Optional)</Text>
              <TextInput
                style={[styles.modalInput, styles.modalTextarea]}
                value={declineReason}
                onChangeText={setDeclineReason}
                placeholder="e.g. Price below minimum or buyer unresponsive"
                multiline
                maxLength={200}
                editable={!busyTxId}
              />
            </View>

            {modalError ? (
              <Text style={styles.modalError}>{modalError}</Text>
            ) : null}

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setDeclineTarget(null)}
                disabled={Boolean(busyTxId)}
              >
                <Text style={styles.modalCancelText}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalDangerBtn}
                onPress={submitDecline}
                disabled={Boolean(busyTxId)}
              >
                {busyTxId ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalConfirmText}>Decline Request</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  payoutConfiguredBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EFF6FF',
    borderBottomWidth: 1,
    borderBottomColor: '#BFDBFE',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
  },
  payoutMissingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderBottomColor: '#F59E0B',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
  },
  payoutTextWrap: {
    flex: 1,
  },
  payoutConfiguredLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
    textTransform: 'uppercase',
  },
  payoutConfiguredValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1E3A8A',
    marginTop: 1,
  },
  payoutEditBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  payoutEditBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  payoutMissingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
  },
  payoutMissingSub: {
    fontSize: 12,
    color: '#78350F',
    marginTop: 2,
  },
  payoutSetupBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#D97706',
  },
  payoutSetupBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  offlineNotice: {
    backgroundColor: '#F1F5F9',
    borderBottomWidth: 1,
    borderBottomColor: '#CBD5E1',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  offlineNoticeText: {
    fontSize: 12,
    color: '#334155',
  },
  filterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ECFDF5',
    borderBottomWidth: 1,
    borderBottomColor: '#A7F3D0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 10,
  },
  filterBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#065F46',
  },
  filterClearText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#047857',
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#0F172A',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitleWrap: {
    flex: 1,
  },
  goatTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  goatSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fifoChip: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  fifoChipText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  metaTimestamp: {
    fontSize: 12,
    color: '#64748B',
  },
  buyerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  buyerInfo: {
    flex: 1,
  },
  buyerName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E293B',
  },
  buyerContact: {
    fontSize: 13,
    color: '#334155',
    marginTop: 1,
  },
  buyerLocation: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  buyerNote: {
    fontSize: 12,
    color: '#475569',
    fontStyle: 'italic',
    marginTop: 4,
  },
  contactButtons: {
    flexDirection: 'row',
    gap: 6,
  },
  contactBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  contactBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  priceRow: {
    flexDirection: 'row',
    gap: 12,
  },
  priceCol: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  priceLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  priceValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    marginTop: 2,
  },
  priceValueHighlight: {
    fontSize: 15,
    fontWeight: '800',
    color: '#059669',
    marginTop: 2,
  },
  infoBannerBlue: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
  },
  infoBannerBlueTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E40AF',
  },
  infoBannerBlueSub: {
    fontSize: 12,
    color: '#1D4ED8',
    marginTop: 2,
  },
  infoBannerGreen: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    padding: 10,
  },
  infoBannerGreenTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  infoBannerGreenSub: {
    fontSize: 12,
    color: '#047857',
    marginTop: 2,
  },
  infoBannerMuted: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  infoBannerMutedText: {
    fontSize: 12,
    color: '#475569',
  },
  contactedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  contactedRowActive: {
    borderColor: '#6EE7B7',
    backgroundColor: '#ECFDF5',
  },
  contactedCheck: {
    fontSize: 14,
    fontWeight: '800',
    color: '#64748B',
  },
  contactedCheckActive: {
    color: '#059669',
  },
  contactedLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  contactedLabelActive: {
    color: '#065F46',
  },
  actionsWrap: {
    gap: 6,
  },
  lockHintText: {
    fontSize: 12,
    color: '#B45309',
    fontWeight: '500',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  btnPrimary: {
    flex: 1.4,
    backgroundColor: '#007DFE',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnComplete: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  btnSecondaryDanger: {
    flex: 1,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondaryDangerText: {
    color: '#B91C1C',
    fontSize: 13,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1E293B',
  },
  emptySub: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    gap: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
  },
  modalSub: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 19,
  },
  modalField: {
    gap: 6,
  },
  modalLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
  },
  modalInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  modalTextarea: {
    minHeight: 76,
    textAlignVertical: 'top',
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  presetChipSelected: {
    borderColor: '#007DFE',
    backgroundColor: '#EFF6FF',
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  presetChipTextSelected: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  modalError: {
    fontSize: 12,
    color: '#B91C1C',
    fontWeight: '600',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  modalConfirmBtn: {
    flex: 1.4,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: '#007DFE',
    alignItems: 'center',
  },
  modalDangerBtn: {
    flex: 1.4,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
  },
  modalConfirmText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});

export default FarmerOrdersView;