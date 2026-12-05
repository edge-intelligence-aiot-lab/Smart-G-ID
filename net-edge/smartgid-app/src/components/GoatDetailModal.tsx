import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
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

const ANGLE_LABELS: Record<CameraAngle, string> = {
  Face: 'Face',
  LeftSide: 'Left Side',
  RightSide: 'Right Side',
  Rear: 'Rear',
};

const FIELD_LABELS: Record<string, string> = {
  breed: 'Breed',
  sex: 'Sex',
  age: 'Age',
  health: 'Health',
  dateSaved: 'Date Saved',
  sourceDeviceId: 'Terminal',
};

function toDataUri(raw: string): string {
  return raw.startsWith('data:image') ? raw : `data:image/jpeg;base64,${raw}`;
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
  const displayTitle = goat.name || goat.breed || 'Unknown';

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

  const extraEntries = Object.entries(goat).filter(
    ([key, val]) =>
      !reservedKeys.has(key) &&
      val !== undefined &&
      val !== null &&
      val !== '' &&
      typeof val !== 'object'
  );

  return (
    <Modal visible={Boolean(goat)} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{displayTitle}</Text>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.sheetContent}>
            <View style={styles.imageBox}>
              {imageUri ? (
                <Image source={{ uri: imageUri }} style={styles.image} resizeMode="cover" />
              ) : (
                <Text style={styles.noImageText}>[ No Image Found ]</Text>
              )}
            </View>

            {/* 4-Angle Camera Tabs (Face / LeftSide / RightSide / Rear) */}
            {availableAngles.length > 1 && (
              <View style={styles.angleRow}>
                {availableAngles.map((angle) => {
                  const selected = angle === activeAngle;
                  return (
                    <TouchableOpacity
                      key={angle}
                      style={[styles.angleChip, selected && styles.angleChipActive]}
                      onPress={() => setActiveAngle(angle)}
                    >
                      <Text style={[styles.angleChipText, selected && styles.angleChipTextActive]}>
                        {ANGLE_LABELS[angle]}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            <Text style={styles.rfidLabel}>RFID: {goat.id || 'Unknown'}</Text>

            <View style={styles.weightBox}>
              <Text style={styles.weightTitle}>WEIGHT:</Text>
              <Text style={styles.weightValue}>{goat.weight || '0.00 kg'}</Text>
            </View>

            <View style={styles.metaCard}>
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
                    <Text style={styles.metaKey}>
                      {(FIELD_LABELS[key] || key).toUpperCase()}
                    </Text>
                    <Text style={styles.metaVal}>{String(value)}</Text>
                  </View>
                ))
              )}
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
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '88%',
    paddingBottom: 24,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1f538d',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  sheetTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '700',
  },
  closeBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  closeBtnText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 13,
  },
  sheetContent: {
    padding: 20,
  },
  imageBox: {
    height: 200,
    borderRadius: 12,
    backgroundColor: '#e9ecef',
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  noImageText: {
    color: '#6c757d',
    fontSize: 14,
  },
  angleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  angleChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  angleChipActive: {
    backgroundColor: '#1f538d',
    borderColor: '#1f538d',
  },
  angleChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#334155',
  },
  angleChipTextActive: {
    color: '#ffffff',
  },
  rfidLabel: {
    fontSize: 15,
    color: '#6c757d',
    fontWeight: '600',
    marginBottom: 14,
  },
  weightBox: {
    height: 54,
    borderRadius: 10,
    backgroundColor: '#F0FDF4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    marginBottom: 18,
  },
  weightTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#48BB78',
  },
  weightValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#2F855A',
  },
  metaCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dce4ee',
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  emptyMeta: {
    color: '#6c757d',
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 12,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  metaRowLast: {
    borderBottomWidth: 0,
  },
  metaKey: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  metaVal: {
    fontSize: 14,
    color: '#212529',
    fontWeight: '500',
    maxWidth: '62%',
    textAlign: 'right',
  },
});