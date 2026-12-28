// smartgid-app/src/components/GcashPayoutModal.tsx
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
  formatGcashNumberE164,
  isValidGcashNumber,
  maskGcashNumber,
  saveGcashPayoutSettings,
} from '../services/farmerPayout';
import { updateCachedSessionPayoutConfigured } from '../services/authSession';
import { FarmerPayoutSettings } from '../types/goat';

interface GcashPayoutModalProps {
  visible: boolean;
  farmerId: string;
  initialPayout: FarmerPayoutSettings | null;
  isOnline?: boolean;
  reasonMessage?: string | null;
  onClose: () => void;
  onSaved: (payout: FarmerPayoutSettings) => void;
}

function formatUpdatedAt(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const GcashPayoutModal: React.FC<GcashPayoutModalProps> = ({
  visible,
  farmerId,
  initialPayout,
  isOnline = true,
  reasonMessage,
  onClose,
  onSaved,
}) => {
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setAccountName(initialPayout?.AccountName ?? '');
    setAccountNumber(initialPayout?.AccountNumber ?? '');
    setError(null);
    setSaving(false);
  }, [visible, initialPayout]);

  const trimmedName = accountName.trim();
  const numberValid = useMemo(
    () => isValidGcashNumber(accountNumber),
    [accountNumber]
  );
  const normalizedPreview = useMemo(
    () => (numberValid ? formatGcashNumberE164(accountNumber) : ''),
    [accountNumber, numberValid]
  );

  const canSubmit =
    !saving &&
    isOnline &&
    trimmedName.length > 0 &&
    trimmedName.length <= 120 &&
    numberValid;

  const handleSave = async () => {
    setError(null);

    if (!isOnline) {
      setError('Connect to the internet to save your GCash payout details.');
      return;
    }
    if (!trimmedName || trimmedName.length > 120) {
      setError('Enter the full registered GCash account name (1–120 characters).');
      return;
    }
    if (!numberValid) {
      setError('Enter a valid Philippine GCash mobile number (e.g. 0917 555 0192).');
      return;
    }

    setSaving(true);
    try {
      const saved = await saveGcashPayoutSettings(farmerId, {
        accountName: trimmedName,
        accountNumber,
      });
      await updateCachedSessionPayoutConfigured(true);
      onSaved(saved);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to save GCash payout settings.';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={saving ? undefined : onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerTextWrap}>
              <Text style={styles.title}>GCash Payout Receiver</Text>
              <Text style={styles.subtitle}>
                Online marketplace payments settle directly to this GCash account.
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              disabled={saving}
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
            {reasonMessage ? (
              <View style={styles.reasonBanner}>
                <Text style={styles.reasonBannerTitle}>Action Required</Text>
                <Text style={styles.reasonBannerText}>{reasonMessage}</Text>
              </View>
            ) : null}

            {!isOnline ? (
              <View style={styles.offlineBanner}>
                <Text style={styles.offlineBannerText}>
                  You are currently offline. Connect to the internet to save or
                  update your GCash payout receiver.
                </Text>
              </View>
            ) : null}

            <View style={styles.methodCard}>
              <View style={styles.methodBadge}>
                <Text style={styles.methodBadgeText}>GCash</Text>
              </View>
              <View style={styles.methodInfo}>
                <Text style={styles.methodTitle}>GCash Mobile Wallet (PH)</Text>
                <Text style={styles.methodSub}>
                  {initialPayout
                    ? `Current: ${maskGcashNumber(initialPayout.AccountNumber)}`
                    : 'Only verified Philippine GCash accounts are supported.'}
                </Text>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>GCash Account Name</Text>
              <TextInput
                style={styles.input}
                value={accountName}
                onChangeText={(text) => {
                  setAccountName(text);
                  if (error) setError(null);
                }}
                placeholder="e.g. Juan Dela Cruz"
                placeholderTextColor="#94A3B8"
                autoCapitalize="words"
                autoCorrect={false}
                maxLength={120}
                editable={!saving}
              />
              <Text style={styles.helperText}>
                Must match the name registered on your GCash account.
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>GCash Mobile Number</Text>
              <TextInput
                style={styles.input}
                value={accountNumber}
                onChangeText={(text) => {
                  setAccountNumber(text);
                  if (error) setError(null);
                }}
                placeholder="0917 555 0192"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                autoCorrect={false}
                maxLength={20}
                editable={!saving}
              />
              {normalizedPreview ? (
                <Text style={styles.validHelperText}>
                  Will be saved as {normalizedPreview}
                </Text>
              ) : (
                <Text style={styles.helperText}>
                  Enter an 11-digit PH mobile number (09XXXXXXXXX or +639XXXXXXXXX).
                </Text>
              )}
            </View>

            {initialPayout?.UpdatedAt ? (
              <Text style={styles.metaText}>
                Last updated: {formatUpdatedAt(initialPayout.UpdatedAt)}
              </Text>
            ) : null}

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              disabled={saving}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.saveBtn, !canSubmit && styles.saveBtnDisabled]}
              onPress={handleSave}
              disabled={!canSubmit}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>
                  {initialPayout ? 'Update GCash' : 'Save GCash'}
                </Text>
              )}
            </TouchableOpacity>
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
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '88%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 3,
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
    maxHeight: 420,
  },
  bodyContent: {
    padding: 20,
    gap: 16,
  },
  reasonBanner: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 12,
  },
  reasonBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  reasonBannerText: {
    fontSize: 13,
    color: '#78350F',
    lineHeight: 18,
  },
  offlineBanner: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
  },
  offlineBannerText: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 18,
  },
  methodCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  methodBadge: {
    backgroundColor: '#007DFE',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  methodBadgeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  methodInfo: {
    flex: 1,
  },
  methodTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E3A8A',
  },
  methodSub: {
    fontSize: 12,
    color: '#1D4ED8',
    marginTop: 2,
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  helperText: {
    fontSize: 12,
    color: '#64748B',
  },
  validHelperText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#059669',
  },
  metaText: {
    fontSize: 12,
    color: '#64748B',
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
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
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
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#007DFE',
  },
  saveBtnDisabled: {
    backgroundColor: '#93C5FD',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});

export default GcashPayoutModal;