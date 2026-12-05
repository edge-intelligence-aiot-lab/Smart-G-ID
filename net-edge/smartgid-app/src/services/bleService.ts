import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, Device, Subscription } from 'react-native-ble-plx';
import {
  ACK_CHAR_UUID,
  ACK_PAYLOAD,
  AUTH_CHAR_UUID,
  DATA_CHAR_UUID,
  EDGE_LOCAL_NAME,
  EDGE_SERVICE_UUID,
  EdgeQrPayload,
  EOF_MARKER,
  LOGIN_CHAR_UUID,
} from '../constants/ble';

const bleManager = new BleManager();

const CONNECT_TIMEOUT_MS = 10000;
const SCAN_FALLBACK_TIMEOUT_MS = 8000;
const FIRST_CHUNK_TIMEOUT_MS = 20000; // Covers Pi PIL thumbnail encoding time
const CHUNK_STALL_TIMEOUT_MS = 10000; // Resets on every incoming chunk
const LOGIN_AUTH_OK_TIMEOUT_MS = 10000;
const LOGIN_CONFIRM_TIMEOUT_MS = 25000; // Covers Pi image decoding & atomic swap
const MAX_LOGIN_PAYLOAD_BYTES = 15 * 1024 * 1024; // Matches Pi 15 MB safety cap

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const EOF_BYTES = Array.from(EOF_MARKER, (ch) => ch.charCodeAt(0));

export interface EdgeLoginAccount {
  id: string;
  name: string;
  email?: string;
  contactNumber?: string;
}

export interface EdgeLoginGoat {
  id: string;
  name: string;
  breed: string;
  weight: string;
  sex: string;
  age: string;
  health: string;
  dateSaved: string;
  images?: Record<string, string>;
  imageBase64?: string;
}

export interface EdgeLoginPayload {
  account: EdgeLoginAccount;
  goats: EdgeLoginGoat[];
}

function utf8ToBase64(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }

    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }

  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

function base64ToBytes(b64: string): number[] {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0) continue;

    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) {
      bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
      if (c3 >= 0) {
        bytes.push(((c2 & 0x03) << 6) | c3);
      }
    }
  }
  return bytes;
}

function utf8BytesToString(bytes: Uint8Array | number[]): string {
  let out = '';
  let i = 0;
  const len = bytes.length;

  while (i < len) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < len) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) |
          ((b1 & 0x3f) << 12) |
          ((b2 & 0x3f) << 6) |
          (b3 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += '\ufffd';
    }
  }
  return out;
}

function base64ToUtf8(b64: string): string {
  return utf8BytesToString(base64ToBytes(b64));
}

function chunksEndWithBytes(
  chunks: number[][],
  totalLength: number,
  suffix: number[]
): boolean {
  if (totalLength < suffix.length) return false;
  let sIdx = suffix.length - 1;
  let cIdx = chunks.length - 1;

  while (sIdx >= 0 && cIdx >= 0) {
    const chunk = chunks[cIdx];
    for (let i = chunk.length - 1; i >= 0 && sIdx >= 0; i--) {
      if (chunk[i] !== suffix[sIdx]) return false;
      sIdx--;
    }
    cIdx--;
  }
  return sIdx < 0;
}

function decodeChunksWithoutSuffix(
  chunks: number[][],
  totalLength: number,
  suffixLength: number
): string {
  const payloadLength = Math.max(0, totalLength - suffixLength);
  const combined = new Uint8Array(payloadLength);
  let offset = 0;

  for (const chunk of chunks) {
    if (offset >= payloadLength) break;
    const take = Math.min(chunk.length, payloadLength - offset);
    for (let i = 0; i < take; i++) {
      combined[offset++] = chunk[i];
    }
  }

  return utf8BytesToString(combined);
}

// Escapes non-ASCII characters so BLE chunk slicing cannot split multi-byte UTF-8
function stringifyAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) => {
    return '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureBlePermissions(): Promise<void> {
  if (Platform.OS !== 'android') return;

  const apiLevel =
    typeof Platform.Version === 'number'
      ? Platform.Version
      : parseInt(String(Platform.Version), 10);

  if (apiLevel >= 31) {
    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
    const denied = Object.values(results).some(
      (status) => status !== PermissionsAndroid.RESULTS.GRANTED
    );
    if (denied) {
      throw new Error('Bluetooth Scan and Connect permissions are required to sync.');
    }
  } else {
    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
    );
    if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error(
        'Location permission is required for Bluetooth scanning on this Android version.'
      );
    }
  }
}

async function scanForEdgeDevice(targetMac: string): Promise<Device> {
  const normalizedMac = targetMac.toUpperCase();

  return new Promise<Device>((resolve, reject) => {
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        bleManager.stopDeviceScan();
        reject(new Error(`Could not find ${EDGE_LOCAL_NAME} (${normalizedMac}) nearby.`));
      }
    }, SCAN_FALLBACK_TIMEOUT_MS);

    bleManager.startDeviceScan([EDGE_SERVICE_UUID], { allowDuplicates: false }, (error, device) => {
      if (finished) return;

      if (error) {
        finished = true;
        clearTimeout(timer);
        bleManager.stopDeviceScan();
        reject(new Error(error.message || 'BLE scan failed.'));
        return;
      }

      if (!device) return;

      const idMatch = device.id?.toUpperCase() === normalizedMac;
      const nameMatch = device.name === EDGE_LOCAL_NAME || device.localName === EDGE_LOCAL_NAME;

      if (idMatch || nameMatch) {
        finished = true;
        clearTimeout(timer);
        bleManager.stopDeviceScan();
        resolve(device);
      }
    });
  });
}

async function connectToPi(mac: string, onStatus?: (msg: string) => void): Promise<Device> {
  const normalizedMac = mac.toUpperCase();

  try {
    onStatus?.(`Connecting directly to ${normalizedMac}...`);
    return await bleManager.connectToDevice(normalizedMac, {
      timeout: CONNECT_TIMEOUT_MS,
      autoConnect: false,
    });
  } catch {
    onStatus?.(`Scanning for ${EDGE_LOCAL_NAME}...`);
    const found = await scanForEdgeDevice(normalizedMac);
    onStatus?.(`Connecting to ${found.name || normalizedMac}...`);
    return await bleManager.connectToDevice(found.id, {
      timeout: CONNECT_TIMEOUT_MS,
      autoConnect: false,
    });
  }
}

export async function fetchPayloadFromEdgeDevice(
  qr: EdgeQrPayload,
  onStatus?: (status: string) => void
): Promise<Record<string, unknown>> {
  await ensureBlePermissions();

  const btState = await bleManager.state();
  if (btState !== 'PoweredOn') {
    throw new Error('Bluetooth is turned off. Please enable Bluetooth and try again.');
  }

  let device: Device | null = null;
  let dataSubscription: Subscription | null = null;

  try {
    device = await connectToPi(qr.mac, onStatus);

    if (Platform.OS === 'android') {
      onStatus?.('Negotiating BLE MTU (512B)...');
      try {
        device = await device.requestMTU(512);
      } catch {
        // Continue even if phone negotiates a smaller MTU (e.g., 185-247B)
      }
    }

    onStatus?.('Discovering Goat Sync service...');
    device = await device.discoverAllServicesAndCharacteristics();

    const byteChunks: number[][] = [];
    let totalBytes = 0;
    let settled = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let resolveStream!: (fullPayload: string) => void;
    let rejectStream!: (err: Error) => void;

    const rawJsonPromise = new Promise<string>((resolve, reject) => {
      resolveStream = resolve;
      rejectStream = reject;
    });
    rawJsonPromise.catch(() => {});

    const cleanupTimer = () => {
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      rejectStream(err);
    };

    const succeed = (fullPayload: string) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      resolveStream(fullPayload);
    };

    const resetWatchdog = (ms: number, reason: string) => {
      cleanupTimer();
      watchdog = setTimeout(() => fail(new Error(reason)), ms);
    };

    // 1. Subscribe to DATA_CHAR_UUID BEFORE writing AUTH_CHAR_UUID
    dataSubscription = device.monitorCharacteristicForService(
      EDGE_SERVICE_UUID,
      DATA_CHAR_UUID,
      (error, characteristic) => {
        if (settled) return;

        if (error) {
          fail(new Error(`BLE stream interrupted: ${error.message}`));
          return;
        }

        if (!characteristic?.value) return;

        const pieceBytes = base64ToBytes(characteristic.value);
        if (pieceBytes.length === 0) return;

        resetWatchdog(
          CHUNK_STALL_TIMEOUT_MS,
          'BLE stream stalled before receiving __EOF__.'
        );

        // Fail fast if the Pi sends an error status instead of JSON
        if (byteChunks.length === 0) {
          const firstMsg = utf8BytesToString(pieceBytes).trim();
          if (firstMsg.startsWith('AUTH_ERR:') || firstMsg.startsWith('SYNC_ERR:')) {
            const reason = firstMsg.slice(firstMsg.indexOf(':') + 1) || 'UNKNOWN';
            fail(new Error(`Raspberry Pi rejected sync request (${reason}).`));
            return;
          }
        }

        byteChunks.push(pieceBytes);
        totalBytes += pieceBytes.length;

        if (chunksEndWithBytes(byteChunks, totalBytes, EOF_BYTES)) {
          succeed(decodeChunksWithoutSuffix(byteChunks, totalBytes, EOF_BYTES.length));
          return;
        }

        if (byteChunks.length === 1 || byteChunks.length % 15 === 0) {
          const kb = (totalBytes / 1024).toFixed(1);
          onStatus?.(`Receiving goat records (${kb} KB)...`);
        }
      }
    );

    let rawJsonString: string;
    try {
      // 2. Brief settle delay so BlueZ processes StartNotify, then send one-time token
      await sleep(180);

      onStatus?.('Authenticating session token...');
      resetWatchdog(
        FIRST_CHUNK_TIMEOUT_MS,
        'Timed out waiting for Raspberry Pi to verify token and start streaming.'
      );

      await device.writeCharacteristicWithResponseForService(
        EDGE_SERVICE_UUID,
        AUTH_CHAR_UUID,
        utf8ToBase64(qr.token)
      );

      rawJsonString = await rawJsonPromise;
    } finally {
      cleanupTimer();
    }

    onStatus?.('Parsing goat inventory...');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJsonString) as Record<string, unknown>;
    } catch {
      throw new Error('Received corrupted JSON payload from Raspberry Pi.');
    }

    // 3. Send ACK with response so the Pi expires the token and closes BLE
    onStatus?.('Confirming transfer (ACK)...');
    try {
      await device.writeCharacteristicWithResponseForService(
        EDGE_SERVICE_UUID,
        ACK_CHAR_UUID,
        utf8ToBase64(ACK_PAYLOAD)
      );
    } catch {
      // Ignore if Pi already closed BLE immediately after receiving ACK
    }

    return parsed;
  } finally {
    dataSubscription?.remove();
    if (device) {
      await device.cancelConnection().catch(() => {});
    }
  }
}

export async function sendLoginPayloadToEdgeDevice(
  qr: EdgeQrPayload,
  payload: EdgeLoginPayload,
  onStatus?: (status: string) => void
): Promise<void> {
  await ensureBlePermissions();

  const btState = await bleManager.state();
  if (btState !== 'PoweredOn') {
    throw new Error('Bluetooth is turned off. Please enable Bluetooth and try again.');
  }

  const serialized = `${stringifyAsciiJson(payload)}${EOF_MARKER}`;
  if (serialized.length > MAX_LOGIN_PAYLOAD_BYTES) {
    throw new Error(
      'Inventory payload with images exceeds the 15 MB Bluetooth transfer limit.'
    );
  }

  let device: Device | null = null;
  let dataSubscription: Subscription | null = null;

  try {
    device = await connectToPi(qr.mac, onStatus);

    if (Platform.OS === 'android') {
      onStatus?.('Negotiating BLE MTU (512B)...');
      try {
        device = await device.requestMTU(512);
      } catch {
        // Fall back to negotiated/default MTU
      }
    }

    onStatus?.('Discovering Goat Kiosk service...');
    device = await device.discoverAllServicesAndCharacteristics();

    const negotiatedMtu =
      typeof device.mtu === 'number' && device.mtu >= 23 ? device.mtu : 185;
    const writeChunkSize = Math.max(20, Math.min(240, negotiatedMtu - 3));

    let authSettled = false;
    let doneSettled = false;
    let remoteError: Error | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    let resolveAuth!: () => void;
    let rejectAuth!: (err: Error) => void;
    let resolveDone!: () => void;
    let rejectDone!: (err: Error) => void;

    const authOkPromise = new Promise<void>((resolve, reject) => {
      resolveAuth = resolve;
      rejectAuth = reject;
    });
    const loginDonePromise = new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });
    authOkPromise.catch(() => {});
    loginDonePromise.catch(() => {});

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const failAll = (err: Error) => {
      remoteError = remoteError ?? err;
      clearTimer();
      if (!authSettled) {
        authSettled = true;
        rejectAuth(err);
      }
      if (!doneSettled) {
        doneSettled = true;
        rejectDone(err);
      }
    };

    const setWatchdog = (ms: number, message: string) => {
      clearTimer();
      timer = setTimeout(() => failAll(new Error(message)), ms);
    };

    // 1. Subscribe to DATA_CHAR_UUID for AUTH_OK / LOGIN_OK / LOGIN_ERR / AUTH_ERR notifications
    dataSubscription = device.monitorCharacteristicForService(
      EDGE_SERVICE_UUID,
      DATA_CHAR_UUID,
      (error, characteristic) => {
        if (doneSettled) return;

        if (error) {
          failAll(new Error(`BLE login interrupted: ${error.message}`));
          return;
        }

        if (!characteristic?.value) return;

        const msg = base64ToUtf8(characteristic.value).trim();

        if (msg === 'AUTH_OK') {
          if (!authSettled) {
            authSettled = true;
            clearTimer();
            resolveAuth();
          }
          return;
        }

        if (msg === 'LOGIN_OK') {
          doneSettled = true;
          clearTimer();
          resolveDone();
          return;
        }

        if (msg.startsWith('LOGIN_ERR:') || msg.startsWith('AUTH_ERR:')) {
          const reason = msg.slice(msg.indexOf(':') + 1) || 'UNKNOWN';
          failAll(new Error(`Raspberry Pi rejected login data (${reason}).`));
        }
      }
    );

    try {
      // 2. Authenticate login QR session token
      await sleep(180);
      onStatus?.('Authenticating kiosk login...');
      setWatchdog(
        LOGIN_AUTH_OK_TIMEOUT_MS,
        'Timed out waiting for Raspberry Pi to accept the login token.'
      );

      await device.writeCharacteristicWithResponseForService(
        EDGE_SERVICE_UUID,
        AUTH_CHAR_UUID,
        utf8ToBase64(qr.token)
      );

      await authOkPromise;

      // 3. Stream account + goats JSON (with Base64 images) + __EOF__ to LOGIN_CHAR_UUID
      const totalBytes = serialized.length;
      const totalKb = Math.max(1, Math.round(totalBytes / 1024));
      let sentBytes = 0;
      let lastReportedPct = -1;

      onStatus?.(`Sending account & inventory (${totalKb} KB)...`);

      for (let offset = 0; offset < totalBytes; offset += writeChunkSize) {
        if (remoteError) throw remoteError;

        const slice = serialized.slice(offset, offset + writeChunkSize);
        await device.writeCharacteristicWithResponseForService(
          EDGE_SERVICE_UUID,
          LOGIN_CHAR_UUID,
          utf8ToBase64(slice)
        );

        sentBytes = Math.min(totalBytes, offset + slice.length);
        const pct = Math.floor((sentBytes * 100) / totalBytes);
        const bucket = Math.floor(pct / 10) * 10;
        if (bucket > lastReportedPct && bucket < 100) {
          lastReportedPct = bucket;
          onStatus?.(`Sending inventory to kiosk (${bucket}%)...`);
        }
      }

      if (remoteError) throw remoteError;

      // 4. Wait for Pi to finish writing folders/images and notify LOGIN_OK
      onStatus?.('Waiting for Raspberry Pi to save inventory...');
      setWatchdog(
        LOGIN_CONFIRM_TIMEOUT_MS,
        'Timed out waiting for Raspberry Pi to confirm login.'
      );

      await loginDonePromise;
    } finally {
      clearTimer();
    }
  } finally {
    dataSubscription?.remove();
    if (device) {
      await device.cancelConnection().catch(() => {});
    }
  }
}