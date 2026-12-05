// smartgid-app/src/screens/LoginScreen.tsx
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native';
import { useNetInfo } from '@react-native-community/netinfo';
import { useAuth } from '../contexts/AuthContext';
import { formatAuthError } from '../services/authSession';
import { isValidPhMobile, isValidPin } from '../lib/phoneAuth';

export function LoginScreen() {
  const { signIn } = useAuth();
  const netInfo = useNetInfo();

  const [contactNumber, setContactNumber] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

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
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            <View style={styles.header}>
              <Text style={styles.badge}>SMART G-ID</Text>
              <Text style={styles.title}>Farmer Sign In</Text>
              <Text style={styles.subtitle}>
                Use the mobile number and 6-digit PIN you registered on the
                Smart G-ID portal.
              </Text>
            </View>

            {isOffline && (
              <View style={styles.offlineBanner}>
                <Text style={styles.offlineTitle}>No Internet Connection</Text>
                <Text style={styles.offlineBody}>
                  An active connection is needed to sign in. Once signed in,
                  your session stays active offline for Bluetooth scale
                  sessions.
                </Text>
              </View>
            )}

            {error && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>MOBILE NUMBER</Text>
              <TextInput
                style={styles.input}
                value={contactNumber}
                onChangeText={handlePhoneChange}
                placeholder="0917 555 0192"
                placeholderTextColor="#9CA3AF"
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                editable={!isSubmitting}
                returnKeyType="next"
              />
              <Text style={styles.helperText}>
                Accepts 09XX, +639XX, or 639XX format.
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>6-DIGIT PIN</Text>
                <Pressable
                  onPress={() => setShowPin((prev) => !prev)}
                  hitSlop={8}
                >
                  <Text style={styles.togglePinText}>
                    {showPin ? 'Hide PIN' : 'Show PIN'}
                  </Text>
                </Pressable>
              </View>

              <TextInput
                style={[styles.input, styles.pinInput]}
                value={pin}
                onChangeText={handlePinChange}
                placeholder="••••••"
                placeholderTextColor="#9CA3AF"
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

            <Text style={styles.footerNote}>
              New farmer? Register first on the Smart G-ID web portal to create
              your mobile number and 6-digit PIN.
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
    backgroundColor: '#F9FAFB',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000000',
    shadowOpacity: 0.04,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  badge: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: '#0F766E',
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
    marginBottom: 10,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 19,
  },
  offlineBanner: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
  },
  offlineTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
  },
  offlineBody: {
    fontSize: 12,
    color: '#B45309',
    lineHeight: 17,
  },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 13,
    color: '#B91C1C',
    lineHeight: 18,
  },
  fieldGroup: {
    marginBottom: 18,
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
    letterSpacing: 0.8,
    color: '#374151',
    marginBottom: 6,
  },
  togglePinText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F766E',
    textDecorationLine: 'underline',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: '#111827',
  },
  pinInput: {
    textAlign: 'center',
    letterSpacing: 10,
    fontSize: 20,
    fontWeight: '700',
  },
  helperText: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 5,
  },
  button: {
    backgroundColor: '#0D9488',
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  buttonPressed: {
    backgroundColor: '#0F766E',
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
  footerNote: {
    marginTop: 18,
    fontSize: 12,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
  },
});