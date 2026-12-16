// smartgid-app/src/screens/LoginScreen.tsx
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNetInfo } from '@react-native-community/netinfo';
import { useAuth } from '../contexts/AuthContext';
import { formatAuthError } from '../services/authSession';
import { isValidPhMobile, isValidPin } from '../lib/phoneAuth';

// Shared High-Contrast Agri-Tech Palette (matches End-Edge kiosk screens)
const COLORS = {
  canvasBg: '#F1F5F9',
  headerBg: '#FFFFFF',
  headerBorder: '#CBD5E1',
  surfaceBg: '#FFFFFF',
  subtleBg: '#F8FAFC',
  cardBorder: '#E2E8F0',

  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',

  brandTeal: '#0D9488',
  brandTealHover: '#0F766E',
  brandTealSoft: '#F0FDFA',
  brandTealBorder: '#99F6E4',

  successBg: '#ECFDF5',
  successBorder: '#A7F3D0',
  successLabel: '#059669',
  successText: '#065F46',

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

const ANDROID_TOP_INSET =
  Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0;

export function LoginScreen() {
  const { signIn } = useAuth();
  const netInfo = useNetInfo();

  const [contactNumber, setContactNumber] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [focusedField, setFocusedField] = useState<'phone' | 'pin' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const pinInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Treat explicit false as offline; null while NetInfo initializes stays permissive
  const isOffline =
    netInfo.isConnected === false || netInfo.isInternetReachable === false;

  const handlePinChange = (value: string) => {
    setPin(value.replace(/\D/g, '').slice(0, 6));
    if (error) setError(null);
  };

  const handlePhoneChange = (value: string) => {
    setContactNumber(value);
    if (error) setError(null);
  };

  const handleSubmit = async () => {
    if (isOffline) {
      setError(
        'You are currently offline. Connect to the internet to sign in for the first time.'
      );
      return;
    }

    if (!isValidPhMobile(contactNumber)) {
      setError(
        'Enter a valid Philippine mobile number (e.g. 0917 555 0192 or +63 917 555 0192).'
      );
      return;
    }

    if (!isValidPin(pin)) {
      setError('Enter your 6-digit numeric PIN.');
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      await signIn(contactNumber, pin);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit = !isSubmitting && !isOffline;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* High-Contrast Top Navigation Bar (matches End-Edge LoginScreen & LandingScreen) */}
      <View style={styles.topHeader}>
        <View style={styles.titleBlock}>
          <View style={styles.accentBar} />
          <View style={styles.titleCol}>
            <Text style={styles.brandTitle} numberOfLines={1}>
              Smart G-ID
            </Text>
            <Text style={styles.brandSubtitle} numberOfLines={1}>
              Farmer Login  |  Mobile App Access
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.networkPill,
            isOffline ? styles.networkPillOffline : styles.networkPillOnline,
          ]}
        >
          <View
            style={[
              styles.networkDot,
              isOffline ? styles.networkDotOffline : styles.networkDotOnline,
            ]}
          />
          <Text
            style={[
              styles.networkPillText,
              isOffline
                ? styles.networkPillTextOffline
                : styles.networkPillTextOnline,
            ]}
          >
            {isOffline ? 'Offline' : 'Online'}
          </Text>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Main Sign-In Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.sectionOverline}>ACCOUNT CREDENTIALS</Text>
              <Text style={styles.title}>Farmer Sign In</Text>
              <Text style={styles.subtitle}>
                Use the mobile number and 6-digit PIN you registered on the
                Smart G-ID portal.
              </Text>
            </View>

            <View style={styles.divider} />

            {isOffline && (
              <View style={styles.offlineBanner}>
                <Text style={styles.offlineOverline}>
                  NO INTERNET CONNECTION
                </Text>
                <Text style={styles.offlineBody}>
                  An active connection is needed to sign in. Once signed in,
                  your session stays active offline for Bluetooth scale
                  sessions.
                </Text>
              </View>
            )}

            {error && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorOverline}>SIGN-IN ERROR</Text>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>MOBILE NUMBER</Text>
              <TextInput
                style={[
                  styles.input,
                  focusedField === 'phone' && styles.inputFocused,
                ]}
                value={contactNumber}
                onChangeText={handlePhoneChange}
                onFocus={() => setFocusedField('phone')}
                onBlur={() => setFocusedField(null)}
                placeholder="0917 555 0192"
                placeholderTextColor={COLORS.textMuted}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                editable={!isSubmitting}
                returnKeyType="next"
                onSubmitEditing={() => pinInputRef.current?.focus()}
              />
              <Text style={styles.helperText}>
                Accepts 09XX, +639XX, or 639XX format.
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.labelInline}>6-DIGIT PIN</Text>
                <Pressable
                  style={({ pressed }) => [
                    styles.togglePinBtn,
                    pressed && styles.togglePinBtnPressed,
                  ]}
                  onPress={() => setShowPin((prev) => !prev)}
                  hitSlop={8}
                >
                  <Text style={styles.togglePinText}>
                    {showPin ? 'Hide PIN' : 'Show PIN'}
                  </Text>
                </Pressable>
              </View>

              <TextInput
                ref={pinInputRef}
                style={[
                  styles.input,
                  styles.pinInput,
                  focusedField === 'pin' && styles.inputFocused,
                ]}
                value={pin}
                onChangeText={handlePinChange}
                onFocus={() => setFocusedField('pin')}
                onBlur={() => setFocusedField(null)}
                placeholder="••••••"
                placeholderTextColor={COLORS.textMuted}
                keyboardType="number-pad"
                secureTextEntry={!showPin}
                maxLength={6}
                editable={!isSubmitting}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.button,
                !canSubmit && styles.buttonDisabled,
                pressed && canSubmit && styles.buttonPressed,
              ]}
              onPress={handleSubmit}
              disabled={!canSubmit}
            >
              {isSubmitting ? (
                <View style={styles.buttonContent}>
                  <ActivityIndicator color="#FFFFFF" size="small" />
                  <Text style={styles.buttonText}>Signing In...</Text>
                </View>
              ) : (
                <Text style={styles.buttonText}>Sign In</Text>
              )}
            </Pressable>
          </View>

          {/* Portal Registration Info Card (matches kiosk metadata footer boxes) */}
          <View style={styles.infoCard}>
            <Text style={styles.infoOverline}>NEW FARMER ACCOUNT</Text>
            <Text style={styles.footerNote}>
              Register first on the Smart G-ID web portal to create your mobile
              number and 6-digit PIN.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.canvasBg,
  },
  flex: {
    flex: 1,
  },

  // --- Top Navigation Bar ---
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.headerBg,
    paddingTop: ANDROID_TOP_INSET + 12,
    paddingBottom: 14,
    paddingHorizontal: 18,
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
  brandTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  brandSubtitle: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  networkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
  },
  networkPillOnline: {
    backgroundColor: COLORS.successBg,
    borderColor: COLORS.successBorder,
  },
  networkPillOffline: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
  },
  networkDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  networkDotOnline: {
    backgroundColor: COLORS.successLabel,
  },
  networkDotOffline: {
    backgroundColor: COLORS.noticeBorder,
  },
  networkPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  networkPillTextOnline: {
    color: COLORS.successText,
  },
  networkPillTextOffline: {
    color: COLORS.noticeLabel,
  },

  // --- Body & Cards ---
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 18,
    gap: 14,
  },
  card: {
    backgroundColor: COLORS.surfaceBg,
    borderRadius: 14,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  cardHeader: {
    marginBottom: 16,
  },
  sectionOverline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.brandTeal,
    marginBottom: 4,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.textPrimary,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13.5,
    color: COLORS.textSecondary,
    lineHeight: 19,
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.cardBorder,
    marginBottom: 18,
  },

  // --- Status Banners (matches EditPromptScreen & LoginScreen status boxes) ---
  offlineBanner: {
    backgroundColor: COLORS.noticeBg,
    borderColor: COLORS.noticeBorder,
    borderWidth: 2,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  offlineOverline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.noticeLabel,
    marginBottom: 4,
  },
  offlineBody: {
    fontSize: 12.5,
    color: COLORS.noticeText,
    lineHeight: 18,
  },
  errorBanner: {
    backgroundColor: COLORS.errorBg,
    borderColor: COLORS.errorBorder,
    borderWidth: 2,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  errorOverline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.errorLabel,
    marginBottom: 4,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.errorText,
    lineHeight: 18,
  },

  // --- Form Controls ---
  fieldGroup: {
    marginBottom: 16,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.textMuted,
    marginBottom: 6,
  },
  labelInline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.textMuted,
  },
  togglePinBtn: {
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 1,
    borderColor: COLORS.brandTealBorder,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  togglePinBtnPressed: {
    backgroundColor: '#CCFBF1',
  },
  togglePinText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.brandTealHover,
  },
  input: {
    height: 48,
    backgroundColor: COLORS.subtleBg,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 15,
    color: COLORS.textPrimary,
  },
  inputFocused: {
    borderWidth: 2,
    borderColor: COLORS.brandTeal,
    backgroundColor: COLORS.surfaceBg,
  },
  pinInput: {
    fontFamily: MONO_FONT,
    textAlign: 'center',
    letterSpacing: 10,
    fontSize: 20,
    fontWeight: '700',
  },
  helperText: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 6,
  },

  // --- Primary CTA ---
  button: {
    height: 50,
    backgroundColor: COLORS.brandTeal,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  buttonPressed: {
    backgroundColor: COLORS.brandTealHover,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },

  // --- Footer Info Card ---
  infoCard: {
    backgroundColor: COLORS.surfaceBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  infoOverline: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: COLORS.textMuted,
    marginBottom: 4,
  },
  footerNote: {
    fontSize: 12.5,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
});