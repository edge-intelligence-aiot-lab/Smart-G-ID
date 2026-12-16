import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { CAMERA_ANGLE_ORDER, CameraAngle, GoatProfile } from '../types/goat';

interface Props {
  goat: GoatProfile | null;
  onClose: () => void;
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

const FIELD_LABELS: Record<string, string> = {
  breed: 'Breed',
  sex: 'Gender',
  gender: 'Gender',
  age: 'Age',
  health: 'Health',
  dateSaved: 'Date Saved',
  date_saved: 'Date Saved',
  sourceDeviceId: 'Terminal',
};

const FIELD_ORDER = [
  'breed',
  'sex',
  'gender',
  'age',
  'health',
  'dateSaved',
  'date_saved',
  'sourceDeviceId',
];

function toDataUri(raw: string): string {
  return raw.startsWith('data:image') ? raw : `data:image/jpeg;base64,${raw}`;
}

function formatWeight(rawWeight: unknown): string {
  const text = String(rawWeight ?? '').trim();
  if (!text) return '0.00 kg';
  return text.toLowerCase().endsWith('kg') ? text : `${text} kg`;
}

export function resolveGoatImageUri(goat: GoatProfile, angle?: CameraAngle): string | null {
  if (angle && goat.images?.[angle]) {
    return toDataUri(goat.images[angle]!);
  }
  if (goat.images?.Face) {
    return toDataUri(goat.images.Face);
  }
  if (goat.images) {
    const first = CAMERA_ANGLE_ORDER.map((a) => goat.images?.[a]).find(Boolean);
    if (first) return toDataUri(first);
  }
  if (goat.imageUrl && typeof goat.imageUrl === 'string') {
    return goat.imageUrl;
  }
  if (goat.imageBase64 && typeof goat.imageBase64 === 'string') {
    return toDataUri(goat.imageBase64);
  }
  return null;
}

export function GoatDetailModal({ goat, onClose }: Props) {
  const availableAngles = useMemo<CameraAngle[]>(() => {
    if (!goat?.images) return [];
    return CAMERA_ANGLE_ORDER.filter((angle) => Boolean(goat.images?.[angle]));
  }, [goat]);

  const [activeAngle, setActiveAngle] = useState<CameraAngle>('Face');

  useEffect(() => {
    if (availableAngles.length > 0) {
      setActiveAngle(availableAngles[0]);
    }
  }, [goat?.id, availableAngles]);

  if (!goat) return null;

  const imageUri = resolveGoatImageUri(goat, availableAngles.length > 0 ? activeAngle : undefined);
  const displayTitle = goat.name || goat.breed || 'Unnamed Goat';
  const rfidText = String(goat.id || 'N/A').trim();

  const reservedKeys = new Set([
    'id',
    'recordId',
    'userId',
    'FarmerID',
    'name',
    'weight',
    'imageUrl',
    'imageBase64',
    'images',
    'folder_path',
    'collectedAt',
    'syncStatus',
    'synced',
    'updatedAt',
  ]);

  const extraEntries = Object.entries(goat)
    .filter(
      ([key, val]) =>
        !reservedKeys.has(key) &&
        val !== undefined &&
        val !== null &&
        val !== '' &&
        typeof val !== 'object'
    )
    .sort(([a], [b]) => {
      const idxA = FIELD_ORDER.indexOf(a);
      const idxB = FIELD_ORDER.indexOf(b);
      if (idxA === -1 && idxB === -1) return a.localeCompare(b);
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });

  return (
    <Modal visible={Boolean(goat)} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {/* High-Contrast Top Header Bar (matches DetailScreen header) */}
          <View style={styles.sheetHeader}>
            <View style={styles.titleBlock}>
              <View style={styles.accentBar} />
              <View style={styles.titleCol}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {displayTitle}
                </Text>
                <Text style={styles.sheetSubtitle} numberOfLines={1}>
                  RFID  {rfidText}
                </Text>
              </View>
            </View>

            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.75}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Card 1: Captured Photos */}
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardSectionLabel}>Captured Photos</Text>
                {availableAngles.length > 0 && (
                  <Text style={styles.activeAngleBadge}>{ANGLE_LABELS[activeAngle]}</Text>
                )}
              </View>

              <View style={styles.imageBox}>
                {imageUri ? (
                  <Image source={{ uri: imageUri }} style={styles.image} resizeMode="cover" />
                ) : (
                  <Text style={styles.noImageText}>No Photo Available</Text>
                )}
              </View>

              {/* 4-Angle Camera Selector (Face / LeftSide / RightSide / Rear) */}
              {availableAngles.length > 1 && (
                <View style={styles.angleRow}>
                  {availableAngles.map((angle) => {
                    const selected = angle === activeAngle;
                    return (
                      <TouchableOpacity
                        key={angle}
                        style={[styles.angleChip, selected && styles.angleChipActive]}
                        onPress={() => setActiveAngle(angle)}
                        activeOpacity={0.75}
                      >
                        <Text
                          style={[styles.angleChipText, selected && styles.angleChipTextActive]}
                        >
                          {ANGLE_LABELS[angle]}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            {/* Card 2: Weight Summary & Profile Details (matches DetailScreen right card) */}
            <View style={styles.card}>
              <View style={styles.weightBox}>
                <Text style={styles.weightTitle}>RECORDED WEIGHT</Text>
                <Text style={styles.weightValue}>{formatWeight(goat.weight)}</Text>
              </View>

              <View style={styles.detailsList}>
                {/* Dedicated Monospace RFID Row */}
                <View
                  style={[
                    styles.metaRow,
                    extraEntries.length === 0 && styles.metaRowLast,
                  ]}
                >
                  <Text style={styles.metaKey}>RFID</Text>
                  <View style={styles.rfidPill}>
                    <Text style={styles.rfidPillText} numberOfLines={1}>
                      {rfidText}
                    </Text>
                  </View>
                </View>

                {extraEntries.length === 0 ? (
                  <Text style={styles.emptyMeta}>No additional profile fields recorded.</Text>
                ) : (
                  extraEntries.map(([key, value], idx) => (
                    <View
                      key={key}
                      style={[
                        styles.metaRow,
                        idx === extraEntries.length - 1 && styles.metaRowLast,
                      ]}
                    >
                      <Text style={styles.metaKey}>{FIELD_LABELS[key] || key}</Text>
                      <Text style={styles.metaVal}>{String(value)}</Text>
                    </View>
                  ))
                )}
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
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
    maxHeight: '90%',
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
    marginRight: 12,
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
  emptyMeta: {
    color: COLORS.textMuted,
    fontSize: 13,
    textAlign: 'center',
    paddingTop: 12,
    paddingBottom: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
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
});