// smartgid-app/src/components/GoatDetailModal.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { validateRfidTagId } from '../services/goatInventory';
import {
  CAMERA_ANGLE_ORDER,
  CameraAngle,
  GOAT_SEX_OPTIONS,
  GoatProfile,
  GoatRecordUpsertInput,
  GoatSex,
  MARKETPLACE_STATUS_OPTIONS,
  MarketplaceListingUpdateInput,
  MarketplaceStatus,
} from '../types/goat';

interface Props {
  visible?: boolean;
  mode?: 'detail' | 'create';
  goat: GoatProfile | null;
  onClose: () => void;
  onSaveRecord?: (
    input: GoatRecordUpsertInput,
    options: { isCreate: boolean }
  ) => Promise<void>;
  onSaveListing?: (
    rfidTagId: string,
    update: MarketplaceListingUpdateInput
  ) => Promise<void>;
}

interface PhotoSlide {
  key: string;
  label: string;
  uri: string;
}

interface DetailRow {
  key: string;
  label: string;
  value: string;
  mono?: boolean;
}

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

  soldBg: '#E2E8F0',
  soldBorder: '#64748B',
  soldText: '#0F172A',

  errorBg: '#FEE2E2',
  errorBorder: '#EF4444',
  errorText: '#B91C1C',
} as const;

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const ANGLE_LABELS: Record<CameraAngle, string> = {
  Face: 'Face',
  LeftSide: 'Left Side',
  RightSide: 'Right Side',
  Rear: 'Rear',
};

function normalizeImageUri(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('file://') ||
    trimmed.startsWith('content://')
  ) {
    return trimmed;
  }

  return `data:image/jpeg;base64,${trimmed}`;
}

function getOrderedGalleryList(goat: GoatProfile): string[] {
  const gallery = Array.isArray(goat.GalleryImages)
    ? goat.GalleryImages.map((u) => normalizeImageUri(u)).filter(
        (u): u is string => Boolean(u)
      )
    : [];
  const primary = normalizeImageUri(goat.ImageFile);

  if (gallery.length === 0) {
    return primary ? [primary] : [];
  }

  // Handle Spark-tier docs where Face lives in ImageFile and GalleryImages holds extra angles
  if (primary && !gallery.includes(primary)) {
    return [primary, ...gallery];
  }

  return gallery;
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

function formatWeightInputValue(weight?: number): string {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
    return '0';
  }
  return Number.isInteger(weight) ? String(weight) : weight.toFixed(2);
}

function formatPriceInputValue(price?: number): string {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return '';
  }
  return Number.isInteger(price) ? String(price) : price.toFixed(2);
}

function formatCurrencyDisplay(price?: number): string {
  const value =
    typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : 0;
  if (value <= 0) return 'Price not set';
  return `₱${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function sanitizeDecimalInput(text: string): string {
  const sanitized = text.replace(/[^0-9.]/g, '');
  const parts = sanitized.split('.');
  return parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : sanitized;
}

function parseDraftDecimal(input: string): { valid: boolean; value: number } {
  const trimmed = input.replace(/,/g, '').trim();
  if (!trimmed) {
    return { valid: true, value: 0 };
  }
  if (trimmed === '.' || !/^\d*(\.\d{0,2})?$/.test(trimmed)) {
    return { valid: false, value: 0 };
  }
  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { valid: false, value: 0 };
  }
  return { valid: true, value: Math.round(parsed * 100) / 100 };
}

function toBirthdateInputValue(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoPrefix ? isoPrefix[1] : trimmed;
}

function isValidYmdDate(raw: string): boolean {
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function formatDateTime(iso?: string): string {
  if (!iso) return 'N/A';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBirthdateWithAge(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const birth = ymdMatch
    ? new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]))
    : new Date(trimmed);

  if (Number.isNaN(birth.getTime())) return trimmed;

  const formatted = birth.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const now = new Date();
  let totalMonths =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth());
  if (now.getDate() < birth.getDate()) {
    totalMonths -= 1;
  }

  if (totalMonths < 0) return formatted;
  if (totalMonths < 1) return `${formatted} (< 1 mo)`;
  if (totalMonths < 12) {
    return `${formatted} (${totalMonths} ${totalMonths === 1 ? 'mo' : 'mos'})`;
  }

  const years = Math.floor(totalMonths / 12);
  const remMonths = totalMonths % 12;
  const yearLabel = `${years} ${years === 1 ? 'yr' : 'yrs'}`;
  const ageText =
    remMonths === 0
      ? yearLabel
      : `${yearLabel} ${remMonths} ${remMonths === 1 ? 'mo' : 'mos'}`;

  return `${formatted} (${ageText})`;
}

export function resolveGoatImageUri(
  goat: GoatProfile,
  angle?: CameraAngle
): string | null {
  if (angle) {
    const localForAngle = normalizeImageUri(goat.localImages?.[angle]);
    if (localForAngle) return localForAngle;

    const orderedGallery = getOrderedGalleryList(goat);
    const angleIdx = CAMERA_ANGLE_ORDER.indexOf(angle);
    if (angleIdx !== -1 && orderedGallery[angleIdx]) {
      return orderedGallery[angleIdx];
    }
  }

  const localFace = normalizeImageUri(goat.localImages?.Face);
  if (localFace) return localFace;

  const primary = normalizeImageUri(goat.ImageFile);
  if (primary) return primary;

  if (goat.localImages) {
    for (const a of CAMERA_ANGLE_ORDER) {
      const uri = normalizeImageUri(goat.localImages[a]);
      if (uri) return uri;
    }
  }

  const orderedGallery = getOrderedGalleryList(goat);
  return orderedGallery[0] ?? null;
}

export function GoatDetailModal({
  visible,
  mode = 'detail',
  goat,
  onClose,
  onSaveRecord,
  onSaveListing,
}: Props) {
  const isModalVisible = visible ?? Boolean(goat);
  const isCreateMode = isModalVisible && (mode === 'create' || !goat);

  const photoSlides = useMemo<PhotoSlide[]>(() => {
    if (!goat || isCreateMode) return [];

    const slides: PhotoSlide[] = [];
    if (goat.localImages) {
      for (const angle of CAMERA_ANGLE_ORDER) {
        const uri = normalizeImageUri(goat.localImages[angle]);
        if (uri) {
          slides.push({
            key: angle,
            label: ANGLE_LABELS[angle],
            uri,
          });
        }
      }
    }

    const primary = normalizeImageUri(goat.ImageFile);
    if (slides.length > 0) {
      if (primary && !slides.some((s) => s.uri === primary)) {
        slides.unshift({
          key: 'Face',
          label: ANGLE_LABELS.Face,
          uri: primary,
        });
      }
      return slides;
    }

    const orderedGallery = getOrderedGalleryList(goat);
    return orderedGallery.map((uri, idx) => {
      const angle = CAMERA_ANGLE_ORDER[idx];
      return {
        key: angle ?? `photo-${idx}`,
        label: angle ? ANGLE_LABELS[angle] : `Photo ${idx + 1}`,
        uri,
      };
    });
  }, [goat, isCreateMode]);

  const [activeKey, setActiveKey] = useState<string>('Face');
  const [isEditingProfile, setIsEditingProfile] = useState(false);

  // Unified create / profile-edit form state
  const [rfidInput, setRfidInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [breedInput, setBreedInput] = useState('');
  const [weightInput, setWeightInput] = useState('');
  const [sexDraft, setSexDraft] = useState<GoatSex>('Buck');
  const [birthdateInput, setBirthdateInput] = useState('');
  const [healthNotesInput, setHealthNotesInput] = useState('');
  const [formPriceInput, setFormPriceInput] = useState('');
  const [formStatusDraft, setFormStatusDraft] =
    useState<MarketplaceStatus>('Available');
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [profileSavedNote, setProfileSavedNote] = useState<string | null>(null);

  // Quick inline Marketplace Listing state (used in detail view)
  const [priceInput, setPriceInput] = useState<string>('');
  const [statusDraft, setStatusDraft] = useState<MarketplaceStatus>('Available');
  const [isSavingListing, setIsSavingListing] = useState(false);
  const [listingError, setListingError] = useState<string | null>(null);
  const [listingSavedNote, setListingSavedNote] = useState<string | null>(null);

  const lastRfidRef = useRef<string | null>(null);
  const lastListingSnapshotRef = useRef<{
    rfid: string | null;
    price: number;
    status: MarketplaceStatus;
  }>({ rfid: null, price: 0, status: 'Available' });

  const savedPrice =
    typeof goat?.price === 'number' && Number.isFinite(goat.price)
      ? Math.max(0, Math.round(goat.price * 100) / 100)
      : 0;
  const savedStatus: MarketplaceStatus = goat?.marketplaceStatus ?? 'Available';

  const populateFormFromGoat = (target: GoatProfile) => {
    setRfidInput(target.RFID_TagID);
    setNameInput(target.GoatName ?? '');
    setBreedInput(target.Breed ?? '');
    setWeightInput(formatWeightInputValue(target.Weight));
    setSexDraft(target.Sex ?? 'Buck');
    setBirthdateInput(toBirthdateInputValue(target.Birthdate));
    setHealthNotesInput(target.HealthNotes ?? '');
    setFormPriceInput(formatPriceInputValue(target.price));
    setFormStatusDraft(target.marketplaceStatus ?? 'Available');
    setFormError(null);
  };

  const resetCreateForm = () => {
    setRfidInput('');
    setNameInput('');
    setBreedInput('');
    setWeightInput('');
    setSexDraft('Buck');
    setBirthdateInput('');
    setHealthNotesInput('');
    setFormPriceInput('');
    setFormStatusDraft('Available');
    setFormError(null);
    setProfileSavedNote(null);
  };

  // Sync active photo slide on goat change
  useEffect(() => {
    const currentRfid = goat?.RFID_TagID ?? null;
    if (photoSlides.length === 0) {
      lastRfidRef.current = currentRfid;
      return;
    }

    if (currentRfid !== lastRfidRef.current) {
      lastRfidRef.current = currentRfid;
      setActiveKey(photoSlides[0].key);
      return;
    }

    setActiveKey((prev) =>
      photoSlides.some((slide) => slide.key === prev) ? prev : photoSlides[0].key
    );
  }, [goat?.RFID_TagID, photoSlides]);

  // Reset form state whenever modal opens/closes, switches mode, or switches goat
  useEffect(() => {
    if (!isModalVisible) {
      setIsEditingProfile(false);
      setFormError(null);
      setProfileSavedNote(null);
      setListingError(null);
      setListingSavedNote(null);
      return;
    }

    if (isCreateMode) {
      setIsEditingProfile(false);
      resetCreateForm();
      return;
    }

    if (goat) {
      setIsEditingProfile(false);
      setFormError(null);
      setProfileSavedNote(null);
    }
  }, [isModalVisible, isCreateMode, goat?.RFID_TagID]);

  // Reset inline listing draft when switching goats or when background sync updates an unedited draft
  useEffect(() => {
    if (!isModalVisible || isCreateMode) return;

    const currentRfid = goat?.RFID_TagID ?? null;
    const prev = lastListingSnapshotRef.current;

    if (currentRfid !== prev.rfid) {
      lastListingSnapshotRef.current = {
        rfid: currentRfid,
        price: savedPrice,
        status: savedStatus,
      };
      setPriceInput(formatPriceInputValue(savedPrice));
      setStatusDraft(savedStatus);
      setListingError(null);
      setListingSavedNote(null);
      return;
    }

    if (prev.price !== savedPrice || prev.status !== savedStatus) {
      const parsedCurrent = parseDraftDecimal(priceInput);
      const userHasEdits =
        !parsedCurrent.valid ||
        Math.abs(parsedCurrent.value - prev.price) > 0.001 ||
        statusDraft !== prev.status;

      lastListingSnapshotRef.current = {
        rfid: currentRfid,
        price: savedPrice,
        status: savedStatus,
      };

      if (!userHasEdits) {
        setPriceInput(formatPriceInputValue(savedPrice));
        setStatusDraft(savedStatus);
      }
    }
  }, [
    isModalVisible,
    isCreateMode,
    goat?.RFID_TagID,
    savedPrice,
    savedStatus,
    priceInput,
    statusDraft,
  ]);

  if (!isModalVisible) return null;
  if (!isCreateMode && !goat) return null;

  const showUnifiedForm = isCreateMode || isEditingProfile;
  const canInlineSaveListing = Boolean(onSaveListing || onSaveRecord);

  const handleOpenEditMode = () => {
    if (!goat) return;
    populateFormFromGoat(goat);
    setProfileSavedNote(null);
    setListingSavedNote(null);
    setListingError(null);
    setIsEditingProfile(true);
  };

  const handleCancelEditMode = () => {
    setIsEditingProfile(false);
    setFormError(null);
  };

  const handleInlinePriceChange = (text: string) => {
    setPriceInput(sanitizeDecimalInput(text));
    setListingError(null);
    setListingSavedNote(null);
  };

  const handleInlineStatusSelect = (nextStatus: MarketplaceStatus) => {
    setStatusDraft(nextStatus);
    setListingError(null);
    setListingSavedNote(null);
  };

  const handleSaveListingPress = async () => {
    if (!goat || !canInlineSaveListing || isSavingListing) return;

    const parsed = parseDraftDecimal(priceInput);
    if (!parsed.valid) {
      setListingError('Enter a valid non-negative price (up to 2 decimals).');
      return;
    }

    setIsSavingListing(true);
    setListingError(null);
    setListingSavedNote(null);

    try {
      if (onSaveListing) {
        await onSaveListing(goat.RFID_TagID, {
          price: parsed.value,
          status: statusDraft,
        });
      } else if (onSaveRecord) {
        await onSaveRecord(
          {
            RFID_TagID: goat.RFID_TagID,
            GoatName: goat.GoatName,
            Breed: goat.Breed,
            Weight: goat.Weight,
            Sex: goat.Sex,
            Birthdate: goat.Birthdate,
            HealthNotes: goat.HealthNotes,
            price: parsed.value,
            marketplaceStatus: statusDraft,
          },
          { isCreate: false }
        );
      }
      setPriceInput(formatPriceInputValue(parsed.value));
      setListingSavedNote('Listing saved.');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not save marketplace listing.';
      setListingError(message);
    } finally {
      setIsSavingListing(false);
    }
  };

  const handleSaveFormPress = async () => {
    if (!onSaveRecord || isSavingForm) return;

    const trimmedRfid = isCreateMode
      ? rfidInput.trim()
      : goat?.RFID_TagID.trim() ?? '';

    const rfidValidationError = validateRfidTagId(trimmedRfid);
    if (rfidValidationError) {
      setFormError(rfidValidationError);
      return;
    }

    const parsedWeight = parseDraftDecimal(weightInput);
    if (!parsedWeight.valid) {
      setFormError('Enter a valid non-negative weight in kg (up to 2 decimals).');
      return;
    }

    const trimmedBirthdate = birthdateInput.trim();
    if (trimmedBirthdate && !isValidYmdDate(trimmedBirthdate)) {
      setFormError('Birthdate must use YYYY-MM-DD format (e.g., 2025-04-15).');
      return;
    }

    const parsedPrice = parseDraftDecimal(formPriceInput);
    if (!parsedPrice.valid) {
      setFormError('Enter a valid non-negative price (up to 2 decimals).');
      return;
    }

    setIsSavingForm(true);
    setFormError(null);

    try {
      await onSaveRecord(
        {
          RFID_TagID: trimmedRfid,
          GoatName: nameInput.trim(),
          Breed: breedInput.trim(),
          Weight: parsedWeight.value,
          Sex: sexDraft,
          Birthdate: trimmedBirthdate,
          HealthNotes: healthNotesInput.trim(),
          price: parsedPrice.value,
          marketplaceStatus: formStatusDraft,
        },
        { isCreate: isCreateMode }
      );

      if (!isCreateMode) {
        setIsEditingProfile(false);
        setPriceInput(formatPriceInputValue(parsedPrice.value));
        setStatusDraft(formStatusDraft);
        setProfileSavedNote('Changes saved.');
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not save goat record.';
      setFormError(message);
    } finally {
      setIsSavingForm(false);
    }
  };

  const formHasChanges = (() => {
    if (isCreateMode) {
      return rfidInput.trim().length > 0;
    }
    if (!goat) return false;
    const parsedWeight = parseDraftDecimal(weightInput);
    const parsedPrice = parseDraftDecimal(formPriceInput);
    return (
      !parsedWeight.valid ||
      !parsedPrice.valid ||
      nameInput.trim() !== (goat.GoatName ?? '').trim() ||
      breedInput.trim() !== (goat.Breed ?? '').trim() ||
      Math.abs(parsedWeight.value - goat.Weight) > 0.001 ||
      sexDraft !== goat.Sex ||
      birthdateInput.trim() !== toBirthdateInputValue(goat.Birthdate) ||
      healthNotesInput.trim() !== (goat.HealthNotes ?? '').trim() ||
      Math.abs(parsedPrice.value - savedPrice) > 0.001 ||
      formStatusDraft !== savedStatus
    );
  })();

  // Detail-mode derived values
  const activeSlide =
    photoSlides.find((slide) => slide.key === activeKey) ?? photoSlides[0] ?? null;
  const imageUri = goat ? activeSlide?.uri ?? resolveGoatImageUri(goat) : null;
  const displayTitle = isCreateMode
    ? 'Add New Goat'
    : isEditingProfile
    ? 'Edit Goat Record'
    : goat?.GoatName || goat?.Breed || 'Unnamed Goat';
  const rfidText = goat ? String(goat.RFID_TagID || 'N/A').trim() : '';
  const headerSubtitle = isCreateMode
    ? 'Creates Livestock Profile & Marketplace Listing'
    : `RFID  ${rfidText}`;

  const parsedInlineDraft = parseDraftDecimal(priceInput);
  const hasListingChanges =
    Boolean(goat?.listingMissingInCloud) ||
    !parsedInlineDraft.valid ||
    Math.abs(parsedInlineDraft.value - savedPrice) > 0.001 ||
    statusDraft !== savedStatus;

  // Database-verified Sync Badge: Green "Synced" only when confirmed matching DB, otherwise Yellow "Not Synced"
  const isConfirmedSynced = goat?.sync_status === true;
  const syncBadge = isConfirmedSynced
    ? {
        label: 'Synced',
        pillStyle: styles.syncPillSynced,
        textStyle: styles.syncPillTextSynced,
      }
    : {
        label: 'Not Synced',
        pillStyle: styles.syncPillPending,
        textStyle: styles.syncPillTextPending,
      };

  const mismatchReasons =
    !isConfirmedSynced && Array.isArray(goat?.syncMismatchReasons)
      ? goat.syncMismatchReasons.filter(Boolean)
      : [];

  const listingStatusPillStyle =
    savedStatus === 'Available'
      ? styles.statusPillAvailable
      : savedStatus === 'Pending'
      ? styles.statusPillPending
      : styles.statusPillSold;

  const listingStatusTextStyle =
    savedStatus === 'Available'
      ? styles.statusPillTextAvailable
      : savedStatus === 'Pending'
      ? styles.statusPillTextPending
      : styles.statusPillTextSold;

  const formattedBirthdate = goat ? formatBirthdateWithAge(goat.Birthdate) : null;
  const detailRows: DetailRow[] = goat
    ? [
        { key: 'Breed', label: 'Breed', value: goat.Breed || 'Unknown' },
        { key: 'Sex', label: 'Sex', value: goat.Sex || 'Unknown' },
        ...(formattedBirthdate
          ? [{ key: 'Birthdate', label: 'Birthdate', value: formattedBirthdate }]
          : []),
        {
          key: 'DateRecorded',
          label: 'Date Recorded',
          value: formatDateTime(goat.DateRecorded),
        },
        ...(goat.DeviceID
          ? [{ key: 'DeviceID', label: 'Device ID', value: goat.DeviceID, mono: true }]
          : []),
        {
          key: 'lastVerifiedAt',
          label: 'DB Verified',
          value: isConfirmedSynced
            ? formatDateTime(goat.lastVerifiedAt ?? goat.lastSyncedAt)
            : 'Not confirmed',
        },
      ]
    : [];

  const healthNotes = goat?.HealthNotes?.trim();

  return (
    <Modal
      visible={isModalVisible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          {/* High-Contrast Top Header Bar */}
          <View style={styles.sheetHeader}>
            <View style={styles.titleBlock}>
              <View style={styles.accentBar} />
              <View style={styles.titleCol}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {displayTitle}
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    isCreateMode && styles.sheetSubtitlePlain,
                  ]}
                  numberOfLines={1}
                >
                  {headerSubtitle}
                </Text>
              </View>
            </View>

            <View style={styles.headerActions}>
              {!isCreateMode && onSaveRecord && !isEditingProfile && (
                <TouchableOpacity
                  style={styles.editHeaderBtn}
                  onPress={handleOpenEditMode}
                  activeOpacity={0.75}
                >
                  <Text style={styles.editHeaderBtnText}>Edit</Text>
                </TouchableOpacity>
              )}

              {!isCreateMode && isEditingProfile && (
                <TouchableOpacity
                  style={styles.closeBtn}
                  onPress={handleCancelEditMode}
                  disabled={isSavingForm}
                  activeOpacity={0.75}
                >
                  <Text style={styles.closeBtnText}>Cancel</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.closeBtn}
                onPress={onClose}
                disabled={isSavingForm || isSavingListing}
                activeOpacity={0.75}
              >
                <Text style={styles.closeBtnText}>Close</Text>
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {showUnifiedForm ? (
              <>
                {/* Unified Form Card 1: Livestock Profile */}
                <View style={styles.card}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={styles.cardSectionLabel}>Livestock Profile</Text>
                    <Text style={styles.requiredHint}>* Required</Text>
                  </View>

                  <View style={styles.formFields}>
                    <View style={styles.fieldGroup}>
                      <Text style={styles.inputLabel}>
                        RFID Tag ID {isCreateMode ? '*' : '(Locked)'}
                      </Text>
                      {isCreateMode ? (
                        <TextInput
                          value={rfidInput}
                          onChangeText={(text) => {
                            setRfidInput(text);
                            setFormError(null);
                          }}
                          placeholder="e.g. RFID-0001 or E20000123456"
                          placeholderTextColor={COLORS.textMuted}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          editable={!isSavingForm}
                          style={[styles.textInput, styles.textInputMono]}
                        />
                      ) : (
                        <View style={styles.lockedInputBox}>
                          <Text style={styles.lockedInputText}>{rfidInput}</Text>
                        </View>
                      )}
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={styles.inputLabel}>Goat Name</Text>
                      <TextInput
                        value={nameInput}
                        onChangeText={(text) => {
                          setNameInput(text);
                          setFormError(null);
                        }}
                        placeholder="Leave blank to auto-name from RFID"
                        placeholderTextColor={COLORS.textMuted}
                        editable={!isSavingForm}
                        style={styles.textInput}
                      />
                    </View>

                    <View style={styles.fieldRow}>
                      <View style={styles.fieldHalf}>
                        <Text style={styles.inputLabel}>Breed</Text>
                        <TextInput
                          value={breedInput}
                          onChangeText={(text) => {
                            setBreedInput(text);
                            setFormError(null);
                          }}
                          placeholder="e.g. Boer, Native"
                          placeholderTextColor={COLORS.textMuted}
                          editable={!isSavingForm}
                          style={styles.textInput}
                        />
                      </View>

                      <View style={styles.fieldHalf}>
                        <Text style={styles.inputLabel}>Weight (kg)</Text>
                        <View style={styles.unitInputWrap}>
                          <TextInput
                            value={weightInput}
                            onChangeText={(text) => {
                              setWeightInput(sanitizeDecimalInput(text));
                              setFormError(null);
                            }}
                            placeholder="0.00"
                            placeholderTextColor={COLORS.textMuted}
                            keyboardType="decimal-pad"
                            editable={!isSavingForm}
                            style={styles.unitInput}
                          />
                          <Text style={styles.unitSuffix}>kg</Text>
                        </View>
                      </View>
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={styles.inputLabel}>Sex</Text>
                      <View style={styles.sexChipRow}>
                        {GOAT_SEX_OPTIONS.map((option) => {
                          const selected = sexDraft === option;
                          return (
                            <TouchableOpacity
                              key={option}
                              style={[
                                styles.sexChip,
                                selected && styles.sexChipActive,
                              ]}
                              onPress={() => {
                                setSexDraft(option);
                                setFormError(null);
                              }}
                              disabled={isSavingForm}
                              activeOpacity={0.75}
                            >
                              <Text
                                style={[
                                  styles.sexChipText,
                                  selected && styles.sexChipTextActive,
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
                      <Text style={styles.inputLabel}>Birthdate (Optional)</Text>
                      <TextInput
                        value={birthdateInput}
                        onChangeText={(text) => {
                          setBirthdateInput(text);
                          setFormError(null);
                        }}
                        placeholder="YYYY-MM-DD (e.g. 2025-04-15)"
                        placeholderTextColor={COLORS.textMuted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!isSavingForm}
                        style={[styles.textInput, styles.textInputMono]}
                      />
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={styles.inputLabel}>Health Notes (Optional)</Text>
                      <TextInput
                        value={healthNotesInput}
                        onChangeText={(text) => {
                          setHealthNotesInput(text);
                          setFormError(null);
                        }}
                        placeholder="Vaccinations, deworming, hoof trim, observations..."
                        placeholderTextColor={COLORS.textMuted}
                        multiline
                        numberOfLines={3}
                        textAlignVertical="top"
                        editable={!isSavingForm}
                        style={[styles.textInput, styles.multilineInput]}
                      />
                    </View>
                  </View>
                </View>

                {/* Unified Form Card 2: Marketplace Listing */}
                <View style={styles.card}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={styles.cardSectionLabel}>Marketplace Listing</Text>
                    <Text style={styles.activeAngleBadge}>Auto-linked</Text>
                  </View>

                  <View style={styles.listingEditor}>
                    <Text style={styles.inputLabel}>Asking Price (PHP)</Text>
                    <View style={styles.priceInputWrap}>
                      <Text style={styles.currencyPrefix}>₱</Text>
                      <TextInput
                        value={formPriceInput}
                        onChangeText={(text) => {
                          setFormPriceInput(sanitizeDecimalInput(text));
                          setFormError(null);
                        }}
                        placeholder="0.00"
                        placeholderTextColor={COLORS.textMuted}
                        keyboardType="decimal-pad"
                        returnKeyType="done"
                        editable={!isSavingForm}
                        style={styles.priceInput}
                      />
                    </View>

                    <Text style={styles.inputLabel}>Listing Status</Text>
                    <View style={styles.statusChipRow}>
                      {MARKETPLACE_STATUS_OPTIONS.map((option) => {
                        const selected = formStatusDraft === option;
                        return (
                          <TouchableOpacity
                            key={option}
                            style={[
                              styles.statusChip,
                              selected &&
                                (option === 'Available'
                                  ? styles.statusChipAvailableActive
                                  : option === 'Pending'
                                  ? styles.statusChipPendingActive
                                  : styles.statusChipSoldActive),
                            ]}
                            onPress={() => {
                              setFormStatusDraft(option);
                              setFormError(null);
                            }}
                            disabled={isSavingForm}
                            activeOpacity={0.75}
                          >
                            <Text
                              style={[
                                styles.statusChipText,
                                selected &&
                                  (option === 'Available'
                                    ? styles.statusChipTextAvailableActive
                                    : option === 'Pending'
                                    ? styles.statusChipTextPendingActive
                                    : styles.statusChipTextSoldActive),
                              ]}
                            >
                              {option}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>

                  {isCreateMode && (
                    <Text style={styles.photoHintText}>
                      Photos can be attached automatically later when this RFID tag is
                      scanned at the Raspberry Pi kiosk.
                    </Text>
                  )}
                </View>

                {formError && (
                  <View style={styles.formErrorBox}>
                    <Text style={styles.formErrorText}>{formError}</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[
                    styles.saveListingBtn,
                    (!formHasChanges || isSavingForm) &&
                      styles.saveListingBtnDisabled,
                  ]}
                  onPress={handleSaveFormPress}
                  disabled={!formHasChanges || isSavingForm}
                  activeOpacity={0.8}
                >
                  {isSavingForm ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.saveListingBtnText}>
                      {isCreateMode ? 'Create Goat Record' : 'Save Changes'}
                    </Text>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              goat && (
                <>
                  {profileSavedNote && (
                    <View style={styles.savedNoticeBox}>
                      <Text style={styles.savedNoticeText}>
                        {profileSavedNote}
                      </Text>
                    </View>
                  )}

                  {/* Card 1: Captured Photos */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderRow}>
                      <Text style={styles.cardSectionLabel}>Captured Photos</Text>
                      {activeSlide && (
                        <Text style={styles.activeAngleBadge}>
                          {activeSlide.label}
                        </Text>
                      )}
                    </View>

                    <View style={styles.imageBox}>
                      {imageUri ? (
                        <Image
                          source={{ uri: imageUri }}
                          style={styles.image}
                          resizeMode="cover"
                        />
                      ) : (
                        <Text style={styles.noImageText}>No Photo Available</Text>
                      )}
                    </View>

                    {/* Multi-Angle Camera Selector */}
                    {photoSlides.length > 1 && (
                      <View style={styles.angleRow}>
                        {photoSlides.map((slide) => {
                          const selected = slide.key === activeSlide?.key;
                          return (
                            <TouchableOpacity
                              key={slide.key}
                              style={[
                                styles.angleChip,
                                selected && styles.angleChipActive,
                              ]}
                              onPress={() => setActiveKey(slide.key)}
                              activeOpacity={0.75}
                            >
                              <Text
                                style={[
                                  styles.angleChipText,
                                  selected && styles.angleChipTextActive,
                                ]}
                              >
                                {slide.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </View>

                  {/* Card 2: Marketplace Listing (Quick Price & Availability Edit) */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderRow}>
                      <Text style={styles.cardSectionLabel}>
                        Marketplace Listing
                      </Text>
                      <View style={[styles.syncPill, listingStatusPillStyle]}>
                        <Text
                          style={[styles.syncPillText, listingStatusTextStyle]}
                        >
                          {savedStatus}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.priceSummaryBox}>
                      <View>
                        <Text style={styles.priceSummaryLabel}>
                          CURRENT LISTING PRICE
                        </Text>
                        <Text style={styles.priceSummaryValue}>
                          {formatCurrencyDisplay(savedPrice)}
                        </Text>
                      </View>
                      {goat.listingSyncPending ? (
                        <View style={[styles.syncPill, styles.syncPillPending]}>
                          <Text
                            style={[
                              styles.syncPillText,
                              styles.syncPillTextPending,
                            ]}
                          >
                            Not Synced
                          </Text>
                        </View>
                      ) : goat.listingMissingInCloud ? (
                        <View style={[styles.syncPill, styles.syncPillPending]}>
                          <Text
                            style={[
                              styles.syncPillText,
                              styles.syncPillTextPending,
                            ]}
                          >
                            Not in DB
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    {canInlineSaveListing && (
                      <View style={styles.listingEditor}>
                        <Text style={styles.inputLabel}>Asking Price (PHP)</Text>
                        <View style={styles.priceInputWrap}>
                          <Text style={styles.currencyPrefix}>₱</Text>
                          <TextInput
                            value={priceInput}
                            onChangeText={handleInlinePriceChange}
                            placeholder="0.00"
                            placeholderTextColor={COLORS.textMuted}
                            keyboardType="decimal-pad"
                            returnKeyType="done"
                            editable={!isSavingListing}
                            style={styles.priceInput}
                          />
                        </View>

                        <Text style={styles.inputLabel}>Listing Status</Text>
                        <View style={styles.statusChipRow}>
                          {MARKETPLACE_STATUS_OPTIONS.map((option) => {
                            const selected = statusDraft === option;
                            return (
                              <TouchableOpacity
                                key={option}
                                style={[
                                  styles.statusChip,
                                  selected &&
                                    (option === 'Available'
                                      ? styles.statusChipAvailableActive
                                      : option === 'Pending'
                                      ? styles.statusChipPendingActive
                                      : styles.statusChipSoldActive),
                                ]}
                                onPress={() => handleInlineStatusSelect(option)}
                                disabled={isSavingListing}
                                activeOpacity={0.75}
                              >
                                <Text
                                  style={[
                                    styles.statusChipText,
                                    selected &&
                                      (option === 'Available'
                                        ? styles.statusChipTextAvailableActive
                                        : option === 'Pending'
                                        ? styles.statusChipTextPendingActive
                                        : styles.statusChipTextSoldActive),
                                  ]}
                                >
                                  {option}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        {listingError && (
                          <Text style={styles.listingErrorText}>
                            {listingError}
                          </Text>
                        )}

                        {listingSavedNote && (
                          <Text style={styles.listingSavedText}>
                            {listingSavedNote}
                          </Text>
                        )}

                        <TouchableOpacity
                          style={[
                            styles.saveListingBtn,
                            (!hasListingChanges || isSavingListing) &&
                              styles.saveListingBtnDisabled,
                          ]}
                          onPress={handleSaveListingPress}
                          disabled={!hasListingChanges || isSavingListing}
                          activeOpacity={0.8}
                        >
                          {isSavingListing ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.saveListingBtnText}>
                              Save Marketplace Listing
                            </Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    )}

                    <View style={styles.listingMetaBlock}>
                      {goat.listingId && (
                        <View style={styles.metaRow}>
                          <Text style={styles.metaKey}>Listing ID</Text>
                          <Text
                            style={[styles.metaVal, styles.metaValMono]}
                            numberOfLines={1}
                          >
                            {goat.listingId}
                          </Text>
                        </View>
                      )}
                      {goat.listedDate && (
                        <View style={[styles.metaRow, styles.metaRowLast]}>
                          <Text style={styles.metaKey}>Listed On</Text>
                          <Text style={styles.metaVal} numberOfLines={1}>
                            {formatDateTime(goat.listedDate)}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Card 3: Weight Summary & LivestockProfile Details */}
                  <View style={styles.card}>
                    <View style={styles.cardHeaderRow}>
                      <Text style={styles.cardSectionLabel}>
                        Livestock Profile
                      </Text>
                      {onSaveRecord && (
                        <TouchableOpacity
                          onPress={handleOpenEditMode}
                          activeOpacity={0.75}
                        >
                          <Text style={styles.activeAngleBadge}>
                            Edit Profile
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <View style={styles.weightBox}>
                      <Text style={styles.weightTitle}>RECORDED WEIGHT</Text>
                      <Text style={styles.weightValue}>
                        {formatWeightKg(goat.Weight)}
                      </Text>
                    </View>

                    <View style={styles.detailsList}>
                      {/* Dedicated Monospace RFID Row */}
                      <View style={styles.metaRow}>
                        <Text style={styles.metaKey}>RFID</Text>
                        <View style={styles.rfidPill}>
                          <Text style={styles.rfidPillText} numberOfLines={1}>
                            {rfidText}
                          </Text>
                        </View>
                      </View>

                      {/* Dedicated Database-Verified Sync Status Row */}
                      <View style={styles.metaRow}>
                        <Text style={styles.metaKey}>Sync Status</Text>
                        <View style={[styles.syncPill, syncBadge.pillStyle]}>
                          <Text style={[styles.syncPillText, syncBadge.textStyle]}>
                            {syncBadge.label}
                          </Text>
                        </View>
                      </View>

                      {/* Explicit LivestockProfile Rows */}
                      {detailRows.map((row, idx) => (
                        <View
                          key={row.key}
                          style={[
                            styles.metaRow,
                            idx === detailRows.length - 1 && styles.metaRowLast,
                          ]}
                        >
                          <Text style={styles.metaKey}>{row.label}</Text>
                          <Text
                            style={[styles.metaVal, row.mono && styles.metaValMono]}
                            numberOfLines={2}
                          >
                            {row.value}
                          </Text>
                        </View>
                      ))}
                    </View>

                    {mismatchReasons.length > 0 && (
                      <View style={styles.syncMismatchBox}>
                        <Text style={styles.syncMismatchLabel}>
                          DATABASE VERIFICATION
                        </Text>
                        <Text style={styles.syncMismatchBody}>
                          {mismatchReasons.join(' • ')}
                        </Text>
                      </View>
                    )}

                    {Boolean(healthNotes) && (
                      <View style={styles.healthBox}>
                        <Text style={styles.healthLabel}>HEALTH NOTES</Text>
                        <Text style={styles.healthBody}>{healthNotes}</Text>
                      </View>
                    )}
                  </View>
                </>
              )
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.canvasBg,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '92%',
    overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.headerBg,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.headerBorder,
  },
  titleBlock: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    marginRight: 10,
  },
  accentBar: {
    width: 4,
    borderRadius: 2,
    backgroundColor: COLORS.brandTeal,
    marginRight: 12,
    marginVertical: 2,
  },
  titleCol: {
    flex: 1,
    justifyContent: 'center',
  },
  sheetTitle: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '700',
  },
  sheetSubtitle: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontFamily: MONO_FONT,
    marginTop: 2,
  },
  sheetSubtitlePlain: {
    fontFamily: undefined,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editHeaderBtn: {
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 1,
    borderColor: COLORS.brandTeal,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
  },
  editHeaderBtnText: {
    color: COLORS.brandTealHover,
    fontWeight: '700',
    fontSize: 13,
  },
  closeBtn: {
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  closeBtnText: {
    color: COLORS.textPrimary,
    fontWeight: '700',
    fontSize: 13,
  },
  sheetContent: {
    padding: 16,
    paddingBottom: 28,
    gap: 14,
  },
  card: {
    backgroundColor: COLORS.surfaceBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    padding: 14,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardSectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  activeAngleBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.brandTeal,
  },
  requiredHint: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },

  // --- Unified Create / Edit Form ---
  formFields: {
    gap: 10,
  },
  fieldGroup: {
    gap: 5,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 10,
  },
  fieldHalf: {
    flex: 1,
    gap: 5,
  },
  textInput: {
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14.5,
    fontWeight: '500',
    color: COLORS.textPrimary,
  },
  textInputMono: {
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    fontWeight: '600',
  },
  multilineInput: {
    height: 86,
    paddingTop: 10,
    paddingBottom: 10,
  },
  lockedInputBox: {
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    justifyContent: 'center',
  },
  lockedInputText: {
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  unitInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
  },
  unitInput: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
    paddingVertical: 0,
  },
  unitSuffix: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textMuted,
    marginLeft: 6,
  },
  sexChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  sexChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  sexChipActive: {
    backgroundColor: COLORS.brandTealSoft,
    borderColor: COLORS.brandTeal,
    borderWidth: 1.5,
  },
  sexChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  sexChipTextActive: {
    color: COLORS.brandTealHover,
  },
  photoHintText: {
    marginTop: 8,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.textMuted,
  },
  formErrorBox: {
    backgroundColor: COLORS.errorBg,
    borderWidth: 1,
    borderColor: COLORS.errorBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  formErrorText: {
    color: COLORS.errorText,
    fontSize: 12.5,
    fontWeight: '600',
  },
  savedNoticeBox: {
    backgroundColor: COLORS.weightBg,
    borderWidth: 1,
    borderColor: COLORS.weightBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  savedNoticeText: {
    color: COLORS.weightValue,
    fontSize: 12.5,
    fontWeight: '700',
  },

  // --- Captured Photos Card ---
  imageBox: {
    height: 210,
    borderRadius: 10,
    backgroundColor: COLORS.imagePlaceholderBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  noImageText: {
    color: COLORS.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  angleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  angleChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  angleChipActive: {
    backgroundColor: COLORS.brandTealSoft,
    borderColor: COLORS.brandTeal,
    borderWidth: 1.5,
  },
  angleChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  angleChipTextActive: {
    color: COLORS.brandTealHover,
  },

  // --- Marketplace Listing Card ---
  priceSummaryBox: {
    borderRadius: 12,
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 1,
    borderColor: COLORS.brandTealBorder,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  priceSummaryLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: COLORS.brandTealHover,
    marginBottom: 2,
  },
  priceSummaryValue: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  listingEditor: {
    gap: 8,
    marginBottom: 6,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  priceInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
  },
  currencyPrefix: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.textSecondary,
    marginRight: 6,
  },
  priceInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textPrimary,
    paddingVertical: 0,
  },
  statusChipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  statusChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusChipAvailableActive: {
    backgroundColor: COLORS.weightBg,
    borderColor: COLORS.weightLabel,
    borderWidth: 1.5,
  },
  statusChipPendingActive: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
    borderWidth: 1.5,
  },
  statusChipSoldActive: {
    backgroundColor: COLORS.soldBg,
    borderColor: COLORS.soldBorder,
    borderWidth: 1.5,
  },
  statusChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  statusChipTextAvailableActive: {
    color: COLORS.weightValue,
  },
  statusChipTextPendingActive: {
    color: COLORS.noticeLabel,
  },
  statusChipTextSoldActive: {
    color: COLORS.soldText,
  },
  listingErrorText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.errorText,
  },
  listingSavedText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.weightValue,
  },
  saveListingBtn: {
    marginTop: 4,
    height: 44,
    borderRadius: 10,
    backgroundColor: COLORS.brandTeal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveListingBtnDisabled: {
    opacity: 0.45,
  },
  saveListingBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  listingMetaBlock: {
    marginTop: 6,
    paddingHorizontal: 2,
  },
  statusPillAvailable: {
    backgroundColor: COLORS.weightBg,
    borderColor: COLORS.weightBorder,
  },
  statusPillTextAvailable: {
    color: COLORS.weightValue,
  },
  statusPillPending: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  statusPillTextPending: {
    color: COLORS.noticeLabel,
  },
  statusPillSold: {
    backgroundColor: COLORS.soldBg,
    borderColor: COLORS.soldBorder,
  },
  statusPillTextSold: {
    color: COLORS.soldText,
  },

  // --- Weight & Profile Details Card ---
  weightBox: {
    minHeight: 60,
    borderRadius: 12,
    backgroundColor: COLORS.weightBg,
    borderWidth: 1,
    borderColor: COLORS.weightBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  weightTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: COLORS.weightLabel,
  },
  weightValue: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.weightValue,
  },
  detailsList: {
    paddingHorizontal: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
    gap: 12,
  },
  metaRowLast: {
    borderBottomWidth: 0,
    paddingBottom: 2,
  },
  metaKey: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  metaVal: {
    fontSize: 14,
    color: COLORS.textPrimary,
    fontWeight: '500',
    maxWidth: '62%',
    textAlign: 'right',
  },
  metaValMono: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  rfidPill: {
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: '66%',
  },
  rfidPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    color: COLORS.textPrimary,
  },
  syncPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  syncPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  syncPillSynced: {
    backgroundColor: COLORS.weightBg,
    borderColor: COLORS.weightBorder,
  },
  syncPillTextSynced: {
    color: COLORS.weightValue,
  },
  syncPillPending: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  syncPillTextPending: {
    color: COLORS.noticeLabel,
  },
  syncMismatchBox: {
    marginTop: 12,
    backgroundColor: COLORS.noticeBg,
    borderWidth: 1,
    borderColor: COLORS.noticeBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  syncMismatchLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: COLORS.noticeLabel,
    marginBottom: 4,
  },
  syncMismatchBody: {
    fontSize: 12.5,
    color: COLORS.noticeText,
    fontWeight: '600',
    lineHeight: 18,
  },
  healthBox: {
    marginTop: 12,
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  healthLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: COLORS.textMuted,
    marginBottom: 4,
  },
  healthBody: {
    fontSize: 13.5,
    color: COLORS.textSecondary,
    lineHeight: 19,
  },
});