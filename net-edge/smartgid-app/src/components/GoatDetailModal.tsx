// smartgid-app/src/components/GoatDetailModal.tsx
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  parsePrice,
  parseWeightKg,
  validateRfidTagId,
} from '../services/goatInventory';
import {
  CAMERA_ANGLE_ORDER,
  CameraAngle,
  GoatProfile,
  GoatRecordUpsertInput,
  GoatSex,
  MarketplaceListingUpdateInput,
  MarketplaceStatus,
} from '../types/goat';

const GOAT_SEX_OPTIONS: GoatSex[] = ['Buck', 'Doe', 'Male', 'Female', 'Wether'];

export interface GoatDetailModalProps {
  visible: boolean;
  goat: GoatProfile | null;
  mode?: 'view' | 'create';
  payoutConfigured: boolean;
  openRequestCount?: number;
  onClose: () => void;
  onSaveRecord: (
    input: GoatRecordUpsertInput,
    isCreate: boolean
  ) => Promise<void>;
  onSaveListing?: (
    rfidTagId: string,
    input: MarketplaceListingUpdateInput
  ) => Promise<void>;
  onOpenPayoutModal?: (reason?: string) => void;
  onViewOrdersForListing?: (listingId: string) => void;
}

function formatPhp(amount: number | null | undefined): string {
  const safe = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return `₱${safe.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getMarketplaceBadgeStyle(status: MarketplaceStatus): {
  bg: string;
  border: string;
  text: string;
  label: string;
} {
  switch (status) {
    case 'Pending':
      return {
        bg: '#DBEAFE',
        border: '#93C5FD',
        text: '#1E40AF',
        label: 'Pending (Payment Locked)',
      };
    case 'Sold':
      return {
        bg: '#D1FAE5',
        border: '#6EE7B7',
        text: '#065F46',
        label: 'Sold',
      };
    case 'Available':
    default:
      return {
        bg: '#ECFDF5',
        border: '#A7F3D0',
        text: '#047857',
        label: 'Available',
      };
  }
}

export const GoatDetailModal: React.FC<GoatDetailModalProps> = ({
  visible,
  goat,
  mode,
  payoutConfigured,
  openRequestCount = 0,
  onClose,
  onSaveRecord,
  onSaveListing,
  onOpenPayoutModal,
  onViewOrdersForListing,
}) => {
  const isCreate = mode === 'create' || !goat;

  const [rfidTagId, setRfidTagId] = useState('');
  const [goatName, setGoatName] = useState('');
  const [breed, setBreed] = useState('');
  const [weightInput, setWeightInput] = useState('');
  const [sex, setSex] = useState<GoatSex>('Buck');
  const [birthdate, setBirthdate] = useState('');
  const [healthNotes, setHealthNotes] = useState('');
  const [priceInput, setPriceInput] = useState('');

  const [selectedAngle, setSelectedAngle] = useState<CameraAngle>('Face');
  const [saving, setSaving] = useState(false);
  const [savingPriceOnly, setSavingPriceOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setSaving(false);
    setSavingPriceOnly(false);

    if (isCreate || !goat) {
      setRfidTagId('');
      setGoatName('');
      setBreed('');
      setWeightInput('');
      setSex('Buck');
      setBirthdate('');
      setHealthNotes('');
      setPriceInput('');
      setSelectedAngle('Face');
      return;
    }

    setRfidTagId(goat.RFID_TagID);
    setGoatName(goat.GoatName);
    setBreed(goat.Breed);
    setWeightInput(goat.Weight > 0 ? String(goat.Weight) : '');
    setSex(goat.Sex);
    setBirthdate(goat.Birthdate ?? '');
    setHealthNotes(goat.HealthNotes ?? '');
    setPriceInput(
      typeof goat.price === 'number' && goat.price > 0 ? String(goat.price) : ''
    );

    const firstAvailableAngle =
      CAMERA_ANGLE_ORDER.find((a) => Boolean(goat.localImages?.[a])) ?? 'Face';
    setSelectedAngle(firstAvailableAngle);
  }, [visible, goat, isCreate]);

  const marketplaceStatus: MarketplaceStatus = isCreate
    ? 'Available'
    : goat?.marketplaceStatus ?? 'Available';

  const isPending = !isCreate && marketplaceStatus === 'Pending';
  const isSold = !isCreate && marketplaceStatus === 'Sold';
  const isListingLocked = isPending || isSold;
  const isProfileLocked = isSold;

  const availablePhotos = useMemo(() => {
    if (isCreate || !goat) return [] as Array<{ angle: CameraAngle; uri: string }>;
    const items: Array<{ angle: CameraAngle; uri: string }> = [];

    if (goat.localImages) {
      for (const angle of CAMERA_ANGLE_ORDER) {
        const uri = goat.localImages[angle];
        if (uri) items.push({ angle, uri });
      }
    }

    if (items.length === 0 && Array.isArray(goat.GalleryImages)) {
      goat.GalleryImages.forEach((uri, idx) => {
        const angle = CAMERA_ANGLE_ORDER[idx];
        if (angle && uri) items.push({ angle, uri });
      });
    }

    if (items.length === 0 && goat.ImageFile) {
      items.push({ angle: 'Face', uri: goat.ImageFile });
    }

    return items;
  }, [goat, isCreate]);

  const activePhotoUri = useMemo(() => {
    const exact = availablePhotos.find((p) => p.angle === selectedAngle);
    return exact?.uri ?? availablePhotos[0]?.uri ?? '';
  }, [availablePhotos, selectedAngle]);

  const parsedPrice = useMemo(() => parsePrice(priceInput, 0), [priceInput]);
  const prevPrice = goat?.price ?? 0;
  const priceChanged =
    !isCreate && Math.abs(parsedPrice - parsePrice(prevPrice, 0)) > 0.001;

  const badgeMeta = getMarketplaceBadgeStyle(marketplaceStatus);
  const effectiveOpenRequests =
    openRequestCount || goat?.openRequestCount || 0;

  const needsPayoutSetupForPublish =
    !payoutConfigured && (isCreate || Boolean(goat?.listingMissingInCloud));

  const handleSavePriceOnly = async () => {
    if (!goat || !onSaveListing) return;
    setError(null);

    if (isListingLocked) {
      setError(
        `Listing price is locked while this goat is ${marketplaceStatus}.`
      );
      return;
    }

    if (needsPayoutSetupForPublish) {
      onOpenPayoutModal?.(
        'Configure your GCash payout receiver before publishing this listing.'
      );
      return;
    }

    if (parsedPrice <= 0) {
      setError('Enter a listing price greater than ₱0.');
      return;
    }

    setSavingPriceOnly(true);
    try {
      await onSaveListing(goat.RFID_TagID, { price: parsedPrice });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update listing price.'
      );
    } finally {
      setSavingPriceOnly(false);
    }
  };

  const handleSaveRecord = async () => {
    setError(null);

    if (isProfileLocked) {
      setError('Sold goats are archived and can no longer be edited.');
      return;
    }

    const rfidErr = validateRfidTagId(rfidTagId);
    if (rfidErr) {
      setError(rfidErr);
      return;
    }

    if (needsPayoutSetupForPublish) {
      onOpenPayoutModal?.(
        'Set up your GCash payout receiver before listing a goat on the marketplace.'
      );
      return;
    }

    const weightVal = parseWeightKg(weightInput, 0);
    if (weightVal <= 0) {
      setError('Enter a valid weight in kg greater than 0.');
      return;
    }

    const nextPrice = isListingLocked
      ? parsePrice(goat?.price, 0)
      : parsedPrice;

    if (!isListingLocked && nextPrice < 0) {
      setError('Listing price cannot be negative.');
      return;
    }

    const payload: GoatRecordUpsertInput = {
      RFID_TagID: rfidTagId.trim(),
      GoatName: goatName.trim() || `Capra-${rfidTagId.trim().slice(-4)}`,
      Breed: breed.trim() || 'Unknown',
      Weight: weightVal,
      Sex: sex,
      Birthdate: birthdate.trim() || undefined,
      HealthNotes: healthNotes.trim() || undefined,
      price: nextPrice,
    };

    setSaving(true);
    try {
      await onSaveRecord(payload, isCreate);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save goat record.'
      );
    } finally {
      setSaving(false);
    }
  };

  const busy = saving || savingPriceOnly;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={busy ? undefined : onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title} numberOfLines={1}>
                {isCreate ? 'Register New Goat' : goat?.GoatName || 'Goat Details'}
              </Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {isCreate
                  ? 'Creates Livestock Profile & Marketplace Listing'
                  : `RFID: ${goat?.RFID_TagID}${
                      goat?.DeviceID ? ` • ${goat.DeviceID}` : ''
                    }`}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              disabled={busy}
              style={styles.closeBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Photo Gallery (View/Edit mode) */}
            {!isCreate && availablePhotos.length > 0 ? (
              <View style={styles.galleryCard}>
                <Image
                  source={{ uri: activePhotoUri }}
                  style={styles.heroImage}
                  resizeMode="cover"
                />
                {availablePhotos.length > 1 ? (
                  <View style={styles.angleTabs}>
                    {availablePhotos.map((item) => {
                      const active = item.angle === selectedAngle;
                      return (
                        <TouchableOpacity
                          key={item.angle}
                          style={[
                            styles.angleChip,
                            active && styles.angleChipActive,
                          ]}
                          onPress={() => setSelectedAngle(item.angle)}
                        >
                          <Text
                            style={[
                              styles.angleChipText,
                              active && styles.angleChipTextActive,
                            ]}
                          >
                            {item.angle}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Sync Verification Status */}
            {!isCreate && goat ? (
              <View
                style={[
                  styles.syncCard,
                  goat.sync_status
                    ? styles.syncCardSynced
                    : styles.syncCardPending,
                ]}
              >
                <Text
                  style={[
                    styles.syncCardTitle,
                    goat.sync_status
                      ? styles.syncTextSynced
                      : styles.syncTextPending,
                  ]}
                >
                  {goat.sync_status
                    ? 'Verified with Cloud Database'
                    : goat.queueStatus === 'failed'
                    ? 'Sync Failed — Retry Needed'
                    : 'Pending Cloud Verification'}
                </Text>
                {goat.sync_status && goat.lastVerifiedAt ? (
                  <Text style={styles.syncCardSub}>
                    Last verified {formatDateTime(goat.lastVerifiedAt)}
                  </Text>
                ) : null}
                {!goat.sync_status &&
                goat.syncMismatchReasons &&
                goat.syncMismatchReasons.length > 0 ? (
                  <Text style={styles.syncCardSub}>
                    {goat.syncMismatchReasons.join(' • ')}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* GCash Payout Gate Warning */}
            {needsPayoutSetupForPublish ? (
              <View style={styles.payoutWarningBox}>
                <View style={styles.payoutWarningTextWrap}>
                  <Text style={styles.payoutWarningTitle}>
                    GCash Payout Required
                  </Text>
                  <Text style={styles.payoutWarningSub}>
                    Configure your GCash account before publishing this goat to
                    the online marketplace.
                  </Text>
                </View>
                {onOpenPayoutModal ? (
                  <TouchableOpacity
                    style={styles.payoutWarningBtn}
                    onPress={() =>
                      onOpenPayoutModal(
                        'Configure your GCash payout receiver before publishing marketplace listings.'
                      )
                    }
                  >
                    <Text style={styles.payoutWarningBtnText}>Set Up</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {/* Server-Managed Marketplace Status Section (Read-Only) */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>Marketplace Status</Text>
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor: badgeMeta.bg,
                      borderColor: badgeMeta.border,
                    },
                  ]}
                >
                  <Text
                    style={[styles.statusBadgeText, { color: badgeMeta.text }]}
                  >
                    {badgeMeta.label}
                  </Text>
                </View>
              </View>

              <Text style={styles.sectionHelper}>
                Status is managed automatically by online GCash orders and
                cannot be changed manually.
              </Text>

              {isPending && goat ? (
                <View style={styles.lockBannerBlue}>
                  <Text style={styles.lockBannerBlueTitle}>
                    Listing Locked for GCash Payment
                  </Text>
                  <Text style={styles.lockBannerBlueSub}>
                    Locked Price: {formatPhp(goat.lockedPrice ?? goat.price)}
                    {goat.paymentExpiresAt
                      ? ` • Expires ${formatDateTime(goat.paymentExpiresAt)}`
                      : ''}
                  </Text>
                </View>
              ) : null}

              {isSold && goat ? (
                <View style={styles.lockBannerGreen}>
                  <Text style={styles.lockBannerGreenTitle}>
                    Sold via Online Portal (GCash)
                  </Text>
                  <Text style={styles.lockBannerGreenSub}>
                    Final Price: {formatPhp(goat.lockedPrice ?? goat.price)}
                    {goat.soldAt ? ` • Sold ${formatDateTime(goat.soldAt)}` : ''}
                  </Text>
                </View>
              ) : null}

              {!isCreate &&
              goat?.listingId &&
              onViewOrdersForListing &&
              (effectiveOpenRequests > 0 || isPending || isSold) ? (
                <TouchableOpacity
                  style={styles.viewOrdersBtn}
                  onPress={() => {
                    const targetListingId = goat.listingId!;
                    onClose();
                    onViewOrdersForListing(targetListingId);
                  }}
                >
                  <Text style={styles.viewOrdersBtnText}>
                    {effectiveOpenRequests > 0
                      ? `View Buyer Requests (${effectiveOpenRequests} active)`
                      : 'View Order Details'}
                  </Text>
                </TouchableOpacity>
              ) : null}

              {/* Listing Price Field */}
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Listing Price (PHP)</Text>
                <View style={styles.priceInputRow}>
                  <TextInput
                    style={[
                      styles.input,
                      styles.priceInputFlex,
                      isListingLocked && styles.inputDisabled,
                    ]}
                    value={priceInput}
                    onChangeText={(t) => {
                      setPriceInput(t);
                      if (error) setError(null);
                    }}
                    placeholder="e.g. 12500"
                    placeholderTextColor="#94A3B8"
                    keyboardType="decimal-pad"
                    editable={!busy && !isListingLocked}
                  />
                  {!isCreate && !isListingLocked && onSaveListing ? (
                    <TouchableOpacity
                      style={[
                        styles.priceSaveBtn,
                        (!priceChanged && !goat?.listingMissingInCloud) &&
                          styles.priceSaveBtnMuted,
                        busy && styles.btnDisabled,
                      ]}
                      onPress={handleSavePriceOnly}
                      disabled={
                        busy || (!priceChanged && !goat?.listingMissingInCloud)
                      }
                    >
                      {savingPriceOnly ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.priceSaveBtnText}>
                          {goat?.listingMissingInCloud
                            ? 'Publish'
                            : 'Save Price'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                </View>
                <Text style={styles.helperText}>
                  {isListingLocked
                    ? `Price editing is locked while this listing is ${marketplaceStatus}.`
                    : 'Buyers see this price on the online marketplace.'}
                </Text>
              </View>
            </View>

            {/* Livestock Profile Form */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Livestock Profile</Text>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>RFID Tag ID</Text>
                <TextInput
                  style={[
                    styles.input,
                    (!isCreate || isProfileLocked) && styles.inputDisabled,
                  ]}
                  value={rfidTagId}
                  onChangeText={(t) => {
                    setRfidTagId(t);
                    if (error) setError(null);
                  }}
                  placeholder="e.g. E200001928374650"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="characters"
                  autoCorrect={false}
                  editable={isCreate && !busy}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Goat Name</Text>
                <TextInput
                  style={[
                    styles.input,
                    isProfileLocked && styles.inputDisabled,
                  ]}
                  value={goatName}
                  onChangeText={(t) => {
                    setGoatName(t);
                    if (error) setError(null);
                  }}
                  placeholder="e.g. Boer Prime #12"
                  placeholderTextColor="#94A3B8"
                  editable={!busy && !isProfileLocked}
                />
              </View>

              <View style={styles.twoColRow}>
                <View style={[styles.fieldGroup, styles.colHalf]}>
                  <Text style={styles.label}>Breed</Text>
                  <TextInput
                    style={[
                      styles.input,
                      isProfileLocked && styles.inputDisabled,
                    ]}
                    value={breed}
                    onChangeText={(t) => {
                      setBreed(t);
                      if (error) setError(null);
                    }}
                    placeholder="e.g. Boer"
                    placeholderTextColor="#94A3B8"
                    editable={!busy && !isProfileLocked}
                  />
                </View>
                <View style={[styles.fieldGroup, styles.colHalf]}>
                  <Text style={styles.label}>Weight (kg)</Text>
                  <TextInput
                    style={[
                      styles.input,
                      isProfileLocked && styles.inputDisabled,
                    ]}
                    value={weightInput}
                    onChangeText={(t) => {
                      setWeightInput(t);
                      if (error) setError(null);
                    }}
                    placeholder="e.g. 38.5"
                    placeholderTextColor="#94A3B8"
                    keyboardType="decimal-pad"
                    editable={!busy && !isProfileLocked}
                  />
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Sex</Text>
                <View style={styles.chipRow}>
                  {GOAT_SEX_OPTIONS.map((option) => {
                    const selected = sex === option;
                    return (
                      <TouchableOpacity
                        key={option}
                        style={[
                          styles.choiceChip,
                          selected && styles.choiceChipSelected,
                          isProfileLocked && styles.btnDisabled,
                        ]}
                        onPress={() => setSex(option)}
                        disabled={busy || isProfileLocked}
                      >
                        <Text
                          style={[
                            styles.choiceChipText,
                            selected && styles.choiceChipTextSelected,
                          ]}
                        >
                          {option}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Birthdate (Optional)</Text>
                <TextInput
                  style={[
                    styles.input,
                    isProfileLocked && styles.inputDisabled,
                  ]}
                  value={birthdate}
                  onChangeText={setBirthdate}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor="#94A3B8"
                  autoCorrect={false}
                  editable={!busy && !isProfileLocked}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Health Notes (Optional)</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.textarea,
                    isProfileLocked && styles.inputDisabled,
                  ]}
                  value={healthNotes}
                  onChangeText={setHealthNotes}
                  placeholder="Vaccination history, deworming, condition notes..."
                  placeholderTextColor="#94A3B8"
                  multiline
                  editable={!busy && !isProfileLocked}
                />
              </View>

              {!isCreate && goat?.DateRecorded ? (
                <Text style={styles.metaDateText}>
                  Recorded: {formatDateTime(goat.DateRecorded)}
                </Text>
              ) : null}
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
          </ScrollView>

          {/* Footer */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              disabled={busy}
            >
              <Text style={styles.cancelBtnText}>
                {isProfileLocked ? 'Close' : 'Cancel'}
              </Text>
            </TouchableOpacity>

            {!isProfileLocked ? (
              <TouchableOpacity
                style={[styles.saveBtn, busy && styles.btnDisabled]}
                onPress={handleSaveRecord}
                disabled={busy}
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveBtnText}>
                    {isCreate ? 'Save & List Goat' : 'Save Changes'}
                  </Text>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '92%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerTextWrap: {
    flex: 1,
    paddingRight: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#475569',
  },
  body: {
    flexGrow: 0,
  },
  bodyContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 28,
  },
  galleryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  heroImage: {
    width: '100%',
    height: 210,
    backgroundColor: '#E2E8F0',
  },
  angleTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    padding: 10,
  },
  angleChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  angleChipActive: {
    backgroundColor: '#0F172A',
  },
  angleChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  angleChipTextActive: {
    color: '#FFFFFF',
  },
  syncCard: {
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
  },
  syncCardSynced: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  syncCardPending: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
  },
  syncCardTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  syncTextSynced: {
    color: '#065F46',
  },
  syncTextPending: {
    color: '#92400E',
  },
  syncCardSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 3,
    lineHeight: 17,
  },
  payoutWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  payoutWarningTextWrap: {
    flex: 1,
  },
  payoutWarningTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
  },
  payoutWarningSub: {
    fontSize: 12,
    color: '#78350F',
    marginTop: 2,
  },
  payoutWarningBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#D97706',
  },
  payoutWarningBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  sectionHelper: {
    fontSize: 12,
    color: '#64748B',
    marginTop: -4,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  lockBannerBlue: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
  },
  lockBannerBlueTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E40AF',
  },
  lockBannerBlueSub: {
    fontSize: 12,
    color: '#1D4ED8',
    marginTop: 2,
  },
  lockBannerGreen: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    padding: 10,
  },
  lockBannerGreenTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  lockBannerGreenSub: {
    fontSize: 12,
    color: '#047857',
    marginTop: 2,
  },
  viewOrdersBtn: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  viewOrdersBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  fieldGroup: {
    gap: 5,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  inputDisabled: {
    backgroundColor: '#E2E8F0',
    color: '#64748B',
  },
  textarea: {
    minHeight: 74,
    textAlignVertical: 'top',
  },
  helperText: {
    fontSize: 11,
    color: '#64748B',
  },
  priceInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  priceInputFlex: {
    flex: 1,
  },
  priceSaveBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  priceSaveBtnMuted: {
    backgroundColor: '#94A3B8',
  },
  priceSaveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  colHalf: {
    flex: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  choiceChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  choiceChipSelected: {
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
  },
  choiceChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  choiceChipTextSelected: {
    color: '#065F46',
    fontWeight: '700',
  },
  metaDateText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    color: '#B91C1C',
    fontWeight: '500',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  saveBtn: {
    flex: 1.5,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.5,
  },
});

export default GoatDetailModal;