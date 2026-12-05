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

const FRAME_SIZE = 260;

export function QrScannerModal({ visible, onClose, onScanValid }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [locked, setLocked] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanStatus, setScanStatus] = useState<'scanning' | 'success' | 'error'>('scanning');
  const [feedbackText, setFeedbackText] = useState<string>(
    'Align the Raspberry Pi 5 QR code inside the frame'
  );

  const scanLineAnim = useRef(new Animated.Value(0)).current;
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset state and handle Android hardware back button
  useEffect(() => {
    if (!visible) {
      setTorchOn(false);
      setLocked(false);
      setScanStatus('scanning');
      setFeedbackText('Align the Raspberry Pi 5 QR code inside the frame');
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
      setFeedbackText(`Detected ${parsed.deviceId} — connecting...`);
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
      setFeedbackText('Unrecognized QR code. Scan the Edge Device screen.');

      resetTimerRef.current = setTimeout(() => {
        setScanStatus('scanning');
        setFeedbackText('Align the Raspberry Pi 5 QR code inside the frame');
        setLocked(false);
      }, 1500);
    }
  };

  const cornerColor =
    scanStatus === 'success'
      ? '#22c55e'
      : scanStatus === 'error'
      ? '#ef4444'
      : '#38bdf8';

  const scanLineTranslateY = scanLineAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [14, FRAME_SIZE - 18],
  });

  return (
    <View style={styles.container}>
      {!permission?.granted ? (
        <View style={styles.permissionContainer}>
          <View style={styles.permissionCard}>
            <Text style={styles.permissionTitle}>Camera Access Needed</Text>
            <Text style={styles.permissionBody}>
              SmartGid uses your rear camera to scan the pairing QR code displayed on your
              Raspberry Pi 5 touchscreen.
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
              <Text style={styles.primaryBtnText}>Enable Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.textBtn} onPress={onClose}>
              <Text style={styles.textBtnText}>Not Now</Text>
            </TouchableOpacity>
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

          {/* Viewfinder Cutout Overlay */}
          <View style={styles.maskWrapper} pointerEvents="box-none">
            {/* Top Dark Mask + Header */}
            <View style={styles.maskTop}>
              <View style={styles.topBar}>
                <TouchableOpacity
                  style={styles.iconCircle}
                  onPress={onClose}
                  accessibilityLabel="Close scanner"
                >
                  <Text style={styles.iconText}>✕</Text>
                </TouchableOpacity>

                <Text style={styles.headerTitle}>Scan Edge QR</Text>

                <TouchableOpacity
                  style={[styles.iconCircle, torchOn && styles.iconCircleActive]}
                  onPress={() => setTorchOn((prev) => !prev)}
                  accessibilityLabel="Toggle flashlight"
                >
                  <Text style={[styles.torchText, torchOn && styles.torchTextActive]}>
                    {torchOn ? 'FLASH ON' : 'FLASH'}
                  </Text>
                </TouchableOpacity>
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

                {/* Animated Laser Line */}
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

            {/* Bottom Dark Mask + Status Pill */}
            <View style={styles.maskBottom}>
              <View
                style={[
                  styles.feedbackPill,
                  scanStatus === 'success' && styles.feedbackPillSuccess,
                  scanStatus === 'error' && styles.feedbackPillError,
                ]}
              >
                <Text style={styles.feedbackText}>{feedbackText}</Text>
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

const MASK_COLOR = 'rgba(2, 6, 23, 0.72)';
const TOP_INSET = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 28) + 12 : 52;

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#020617',
    zIndex: 999,
    elevation: 20,
  },
  maskWrapper: {
    flex: 1,
  },
  maskTop: {
    flex: 1,
    backgroundColor: MASK_COLOR,
    paddingTop: TOP_INSET,
    paddingHorizontal: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  iconCircle: {
    minWidth: 42,
    height: 42,
    paddingHorizontal: 10,
    borderRadius: 21,
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleActive: {
    backgroundColor: '#facc15',
    borderColor: '#fef08a',
  },
  iconText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  torchText: {
    color: '#e2e8f0',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  torchTextActive: {
    color: '#0f172a',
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
    borderTopLeftRadius: 18,
  },
  topRight: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: 18,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: 18,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: 18,
  },
  scanLine: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: '#38bdf8',
    shadowColor: '#38bdf8',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.95,
    shadowRadius: 8,
    elevation: 6,
  },
  maskBottom: {
    flex: 1.25,
    backgroundColor: MASK_COLOR,
    alignItems: 'center',
    paddingTop: 28,
    paddingHorizontal: 24,
  },
  feedbackPill: {
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.3)',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    marginBottom: 12,
  },
  feedbackPillSuccess: {
    backgroundColor: 'rgba(20, 83, 45, 0.92)',
    borderColor: '#22c55e',
  },
  feedbackPillError: {
    backgroundColor: 'rgba(127, 29, 29, 0.92)',
    borderColor: '#ef4444',
  },
  feedbackText: {
    color: '#f8fafc',
    fontSize: 13.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  hintSubtext: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
  },
  permissionContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#0f172a',
  },
  permissionCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 24,
    width: '100%',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  permissionTitle: {
    color: '#f8fafc',
    fontSize: 19,
    fontWeight: '700',
    marginBottom: 8,
  },
  permissionBody: {
    color: '#cbd5e1',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },
  textBtn: {
    paddingVertical: 8,
  },
  textBtnText: {
    color: '#94a3b8',
    fontSize: 14,
    fontWeight: '600',
  },
});