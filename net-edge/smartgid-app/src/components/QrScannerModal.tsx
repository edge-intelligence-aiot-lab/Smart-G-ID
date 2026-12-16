import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions, BarcodeScanningResult } from 'expo-camera';
import { EdgeQrPayload } from '../constants/ble';

interface Props {
  visible: boolean;
  onClose: () => void;
  onScanValid: (payload: EdgeQrPayload) => void;
}

// Shared High-Contrast Agri-Tech Palette (matches End-Edge kiosk screens)
const COLORS = {
  canvasBg: '#F1F5F9',
  headerBg: '#FFFFFF',
  headerBorder: '#CBD5E1',
  surfaceBg: '#FFFFFF',
  subtleBg: '#F8FAFC',
  cardBorder: '#E2E8F0',
  buttonBorder: '#94A3B8',

  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',

  brandTeal: '#0D9488',
  brandTealBright: '#14B8A6',
  brandTealHover: '#0F766E',
  brandTealSoft: '#F0FDFA',
  brandTealBorder: '#99F6E4',

  successBg: '#ECFDF5',
  successBorder: '#A7F3D0',
  successLabel: '#059669',
  successText: '#065F46',

  errorBg: '#FEE2E2',
  errorBorder: '#EF4444',
  errorLabel: '#DC2626',
  errorText: '#B91C1C',

  amberBg: '#FEF3C7',
  amberBorder: '#F59E0B',
  amberText: '#92400E',
} as const;

const FRAME_SIZE = 260;
const MASK_COLOR = 'rgba(15, 23, 42, 0.74)';
const TOP_INSET = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 28) + 8 : 52;

const DEFAULT_FEEDBACK = 'Align the Smart G-ID kiosk QR code inside the frame';

export function QrScannerModal({ visible, onClose, onScanValid }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [locked, setLocked] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanStatus, setScanStatus] = useState<'scanning' | 'success' | 'error'>('scanning');
  const [feedbackText, setFeedbackText] = useState<string>(DEFAULT_FEEDBACK);

  const scanLineAnim = useRef(new Animated.Value(0)).current;
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset state and handle Android hardware back button
  useEffect(() => {
    if (!visible) {
      setTorchOn(false);
      setLocked(false);
      setScanStatus('scanning');
      setFeedbackText(DEFAULT_FEEDBACK);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      return;
    }

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });

    return () => {
      backSub.remove();
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, [visible, onClose]);

  // Continuous smooth laser scan-line animation
  useEffect(() => {
    if (!visible || !permission?.granted) return;

    scanLineAnim.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scanLineAnim, {
          toValue: 1,
          duration: 1800,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(scanLineAnim, {
          toValue: 0,
          duration: 1800,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );

    loop.start();
    return () => loop.stop();
  }, [visible, permission?.granted, scanLineAnim]);

  if (!visible) return null;

  const handleBarcode = ({ data }: BarcodeScanningResult) => {
    if (locked) return;
    setLocked(true);

    try {
      const parsed = JSON.parse(data) as Partial<EdgeQrPayload>;
      if (!parsed.mac || !parsed.token || !parsed.deviceId) {
        throw new Error('Missing mac, token, or deviceId');
      }

      Vibration.vibrate(60);
      setScanStatus('success');
      setFeedbackText(`Detected ${parsed.deviceId} — connecting via Bluetooth...`);
      setTorchOn(false);

      resetTimerRef.current = setTimeout(() => {
        onScanValid({
          mac: parsed.mac!.toUpperCase(),
          token: parsed.token!,
          deviceId: parsed.deviceId!,
          ...(parsed.type === 'sync' || parsed.type === 'login'
            ? { type: parsed.type }
            : {}),
        });
      }, 300);
    } catch {
      Vibration.vibrate([0, 40, 60, 40]);
      setScanStatus('error');
      setFeedbackText('Unrecognized QR code. Scan the kiosk pairing screen.');

      resetTimerRef.current = setTimeout(() => {
        setScanStatus('scanning');
        setFeedbackText(DEFAULT_FEEDBACK);
        setLocked(false);
      }, 1500);
    }
  };

  const cornerColor =
    scanStatus === 'success'
      ? COLORS.successLabel
      : scanStatus === 'error'
      ? COLORS.errorBorder
      : COLORS.brandTealBright;

  const statusHeader =
    scanStatus === 'success'
      ? 'QR CODE DETECTED'
      : scanStatus === 'error'
      ? 'SCAN ERROR'
      : 'SCANNER STATUS';

  const scanLineTranslateY = scanLineAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [14, FRAME_SIZE - 18],
  });

  return (
    <View style={styles.container}>
      {!permission?.granted ? (
        <View style={styles.permissionScreen}>
          {/* High-Contrast Top Header Bar (matches End-Edge kiosk screens) */}
          <View style={styles.header}>
            <TouchableOpacity
              style={styles.headerBackBtn}
              onPress={onClose}
              activeOpacity={0.75}
              accessibilityLabel="Close scanner"
            >
              <Text style={styles.headerBackText}>← Back</Text>
            </TouchableOpacity>

            <View style={styles.titleBlock}>
              <View style={styles.accentBar} />
              <View style={styles.titleCol}>
                <Text style={styles.headerTitle} numberOfLines={1}>
                  Scan Kiosk QR
                </Text>
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  Smart G-ID  |  Camera Access
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.permissionBodyWrap}>
            <View style={styles.permissionCard}>
              <View style={styles.permissionBadge}>
                <Text style={styles.permissionBadgeText}>QR</Text>
              </View>

              <Text style={styles.permissionOverline}>CAMERA PERMISSION</Text>
              <Text style={styles.permissionTitle}>Camera Access Needed</Text>
              <Text style={styles.permissionBody}>
                Smart G-ID uses your rear camera to scan the login or sync QR code displayed on
                your Raspberry Pi 5 kiosk touchscreen.
              </Text>

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={requestPermission}
                activeOpacity={0.8}
              >
                <Text style={styles.primaryBtnText}>Enable Camera</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={onClose}
                activeOpacity={0.75}
              >
                <Text style={styles.secondaryBtnText}>Not Now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : (
        <>
          <CameraView
            key="active-back-camera"
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torchOn}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={handleBarcode}
            onMountError={(event) => {
              setScanStatus('error');
              setFeedbackText(`Camera error: ${event.message}`);
            }}
          />

          {/* Header + Viewfinder Cutout Overlay */}
          <View style={styles.maskWrapper} pointerEvents="box-none">
            {/* High-Contrast White Header Bar (matches LoginScreen & SyncQrScreen) */}
            <View style={styles.header}>
              <TouchableOpacity
                style={styles.headerBackBtn}
                onPress={onClose}
                activeOpacity={0.75}
                accessibilityLabel="Close scanner"
              >
                <Text style={styles.headerBackText}>✕</Text>
              </TouchableOpacity>

              <View style={styles.titleBlock}>
                <View style={styles.accentBar} />
                <View style={styles.titleCol}>
                  <Text style={styles.headerTitle} numberOfLines={1}>
                    Scan Kiosk QR
                  </Text>
                  <Text style={styles.headerSubtitle} numberOfLines={1}>
                    Smart G-ID  |  Bluetooth Pairing
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                style={[styles.torchBtn, torchOn && styles.torchBtnActive]}
                onPress={() => setTorchOn((prev) => !prev)}
                activeOpacity={0.75}
                accessibilityLabel="Toggle flashlight"
              >
                <Text style={[styles.torchText, torchOn && styles.torchTextActive]}>
                  {torchOn ? 'Flash On' : 'Flash'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Top Scrim */}
            <View style={styles.maskTop} pointerEvents="none">
              <View style={styles.frameLabelPill}>
                <Text style={styles.frameLabelText}>PAIRING QR FRAME</Text>
              </View>
            </View>

            {/* Middle Row: Left Mask | Transparent Scan Window | Right Mask */}
            <View style={styles.maskCenterRow} pointerEvents="none">
              <View style={styles.maskSide} />

              <View style={styles.scanWindow}>
                {/* 4 Corner Brackets */}
                <View style={[styles.corner, styles.topLeft, { borderColor: cornerColor }]} />
                <View style={[styles.corner, styles.topRight, { borderColor: cornerColor }]} />
                <View style={[styles.corner, styles.bottomLeft, { borderColor: cornerColor }]} />
                <View style={[styles.corner, styles.bottomRight, { borderColor: cornerColor }]} />

                {/* Animated Teal Laser Line */}
                {scanStatus === 'scanning' && (
                  <Animated.View
                    style={[
                      styles.scanLine,
                      { transform: [{ translateY: scanLineTranslateY }] },
                    ]}
                  />
                )}
              </View>

              <View style={styles.maskSide} />
            </View>

            {/* Bottom Scrim + Structured Status Card (matches SyncQrScreen & LoginScreen) */}
            <View style={styles.maskBottom} pointerEvents="none">
              <View
                style={[
                  styles.statusCard,
                  scanStatus === 'success' && styles.statusCardSuccess,
                  scanStatus === 'error' && styles.statusCardError,
                ]}
              >
                <Text
                  style={[
                    styles.statusHeader,
                    scanStatus === 'success' && styles.statusHeaderSuccess,
                    scanStatus === 'error' && styles.statusHeaderError,
                  ]}
                >
                  {statusHeader}
                </Text>
                <Text
                  style={[
                    styles.feedbackText,
                    scanStatus === 'success' && styles.feedbackTextSuccess,
                    scanStatus === 'error' && styles.feedbackTextError,
                  ]}
                >
                  {feedbackText}
                </Text>
              </View>

              <Text style={styles.hintSubtext}>
                Automatic Bluetooth handoff starts immediately after scan
              </Text>
            </View>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.textPrimary,
    zIndex: 999,
    elevation: 20,
  },
  maskWrapper: {
    flex: 1,
  },

  // --- Shared High-Contrast Top Header Bar ---
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.headerBg,
    paddingTop: TOP_INSET,
    paddingBottom: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.headerBorder,
  },
  headerBackBtn: {
    minWidth: 40,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  headerBackText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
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
    marginRight: 10,
    marginVertical: 2,
  },
  titleCol: {
    flex: 1,
    justifyContent: 'center',
  },
  headerTitle: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
  headerSubtitle: {
    color: COLORS.textMuted,
    fontSize: 12,
    marginTop: 1,
  },
  torchBtn: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  torchBtnActive: {
    backgroundColor: COLORS.amberBg,
    borderColor: COLORS.amberBorder,
  },
  torchText: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  torchTextActive: {
    color: COLORS.amberText,
  },

  // --- Viewfinder Overlay ---
  maskTop: {
    flex: 0.85,
    backgroundColor: MASK_COLOR,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 16,
  },
  frameLabelPill: {
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(153, 246, 228, 0.45)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  frameLabelText: {
    color: COLORS.brandTealSoft,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  maskCenterRow: {
    flexDirection: 'row',
    height: FRAME_SIZE,
  },
  maskSide: {
    flex: 1,
    backgroundColor: MASK_COLOR,
  },
  scanWindow: {
    width: FRAME_SIZE,
    height: FRAME_SIZE,
    backgroundColor: 'transparent',
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderWidth: 4,
  },
  topLeft: {
    top: 0,
    left: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: 16,
  },
  topRight: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: 16,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: 16,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: 16,
  },
  scanLine: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: COLORS.brandTealBright,
    shadowColor: COLORS.brandTealBright,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.95,
    shadowRadius: 8,
    elevation: 6,
  },

  // --- Bottom Status Card ---
  maskBottom: {
    flex: 1.35,
    backgroundColor: MASK_COLOR,
    alignItems: 'center',
    paddingTop: 22,
    paddingHorizontal: 20,
  },
  statusCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 2,
    borderColor: COLORS.brandTealBorder,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 12,
  },
  statusCardSuccess: {
    backgroundColor: COLORS.successBg,
    borderColor: COLORS.successBorder,
  },
  statusCardError: {
    backgroundColor: COLORS.errorBg,
    borderColor: COLORS.errorBorder,
  },
  statusHeader: {
    color: COLORS.brandTeal,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 4,
  },
  statusHeaderSuccess: {
    color: COLORS.successLabel,
  },
  statusHeaderError: {
    color: COLORS.errorLabel,
  },
  feedbackText: {
    color: COLORS.brandTealHover,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 19,
  },
  feedbackTextSuccess: {
    color: COLORS.successText,
  },
  feedbackTextError: {
    color: COLORS.errorText,
  },
  hintSubtext: {
    color: '#CBD5E1',
    fontSize: 12,
    textAlign: 'center',
  },

  // --- Light Agri-Tech Permission State ---
  permissionScreen: {
    flex: 1,
    backgroundColor: COLORS.canvasBg,
  },
  permissionBodyWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  permissionCard: {
    backgroundColor: COLORS.surfaceBg,
    borderRadius: 14,
    padding: 24,
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  permissionBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.brandTealSoft,
    borderWidth: 2,
    borderColor: COLORS.brandTealBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  permissionBadgeText: {
    color: COLORS.brandTealHover,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  permissionOverline: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  permissionTitle: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  permissionBody: {
    color: COLORS.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 22,
  },
  primaryBtn: {
    backgroundColor: COLORS.brandTeal,
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryBtn: {
    backgroundColor: COLORS.canvasBg,
    borderWidth: 1,
    borderColor: COLORS.buttonBorder,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
});