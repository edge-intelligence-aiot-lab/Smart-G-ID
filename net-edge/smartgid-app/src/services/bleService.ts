import { PermissionsAndroid, Platform } from 'react-native';
import {
  BleManager,
  ConnectionPriority,
  Device,
  Subscription,
} from 'react-native-ble-plx';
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

const REQUESTED_MTU = 512;
const MAX_WRITE_CHUNK_SIZE = 495; // Matches Pi MAX_CHUNK_SIZE (fits cleanly in 2 BLE DLE packets)
const LOGIN_WRITE_NO_RSP_MIN_INTERVAL_MS = 8; // Prevents flooding BlueZ D-Bus queue
const LOGIN_SYNC_CHECKPOINT_CHUNKS = 16; // Periodic Write-With-Response barrier to guarantee delivery
const CONNECT_TIMEOUT_MS = 10000;
const SCAN_FALLBACK_TIMEOUT_MS = 8000;
const FIRST_CHUNK_TIMEOUT_MS = 30000; // Covers Pi PIL 640x480+ encoding for larger herds
const CHUNK_STALL_TIMEOUT_MS = 10000; // Resets on every incoming chunk
const LOGIN_AUTH_OK_TIMEOUT_MS = 10000;
const LOGIN_CONFIRM_TIMEOUT_MS = 40000; // Covers Pi high-res image decoding & atomic swap
const MAX_LOGIN_PAYLOAD_BYTES = 15 * 1024 * 1024; // Matches Pi 15 MB safety cap

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}
const EOF_BYTES = Uint8Array.from(EOF_MARKER, (ch) => ch.charCodeAt(0));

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

function base64ToBytes(b64: string): Uint8Array {
  const out = new Uint8Array(((b64.length * 3) >> 2) + 3);
  let outIdx = 0;
  let buf = 0;
  let bits = 0;

  for (let i = 0; i < b64.length; i++) {
    const code = b64.charCodeAt(i);
    if (code === 61 /* '=' */) break;
    if (code >= 128) continue;
    const val = B64_LOOKUP[code];
    if (val === 255) continue;

    buf = (buf << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (buf >> bits) & 0xff;
      buf &= (1 << bits) - 1;
    }
  }

  return out.subarray(0, outIdx);
}

function utf8BytesToString(bytes: Uint8Array): string {
  const parts: string[] = [];
  const codeUnits: number[] = [];
  const flushLimit = 4096;
  let i = 0;
  const len = bytes.length;

  while (i < len) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      codeUnits.push(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < len) {
      const b1 = bytes[i++];
      codeUnits.push(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      codeUnits.push(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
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
      codeUnits.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      codeUnits.push(0xfffd);
    }

    if (codeUnits.length >= flushLimit) {
      parts.push(String.fromCharCode(...codeUnits));
      codeUnits.length = 0;
    }
  }

  if (codeUnits.length > 0) {
    parts.push(String.fromCharCode(...codeUnits));
  }
  return parts.join('');
}

function base64ToUtf8(b64: string): string {
  return utf8BytesToString(base64ToBytes(b64));
}

function chunksEndWithBytes(
  chunks: Uint8Array[],
  totalLength: number,
  suffix: Uint8Array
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
  chunks: Uint8Array[],
  totalLength: number,
  suffixLength: number
): string {
  const payloadLength = Math.max(0, totalLength - suffixLength);
  const combined = new Uint8Array(payloadLength);
  let offset = 0;

  for (const chunk of chunks) {
    if (offset >= payloadLength) break;
    const remaining = payloadLength - offset;
    if (chunk.length <= remaining) {
      combined.set(chunk, offset);
      offset += chunk.length;
    } else {
      combined.set(chunk.subarray(0, remaining), offset);
      offset += remaining;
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

async function negotiateHighSpeedLink(
  device: Device,
  onStatus?: (msg: string) => void
): Promise<Device> {
  if (Platform.OS !== 'android') {
    return device;
  }

  onStatus?.(`Negotiating high-speed BLE link (MTU ${REQUESTED_MTU}B)...`);
  try {
    device = await device.requestMTU(REQUESTED_MTU);
  } catch {
    // Continue even if phone negotiates a smaller MTU (e.g., 185-247B)
  }

  try {
    device = await device.requestConnectionPriority(ConnectionPriority.High);
  } catch {
    // Non-fatal on devices that ignore connection priority hints
  }

  return device;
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
    device = await negotiateHighSpeedLink(device, onStatus);

    const mtuLabel =
      typeof device.mtu === 'number' && device.mtu >= 23 ? ` (MTU ${device.mtu}B)` : '';
    onStatus?.(`Discovering Goat Sync service${mtuLabel}...`);
    device = await device.discoverAllServicesAndCharacteristics();

    const byteChunks: Uint8Array[] = [];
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
    device = await negotiateHighSpeedLink(device, onStatus);

    const negotiatedMtu =
      typeof device.mtu === 'number' && device.mtu >= 23 ? device.mtu : 185;
    const writeChunkSize = Math.max(
      20,
      Math.min(MAX_WRITE_CHUNK_SIZE, negotiatedMtu - 3)
    );

    onStatus?.(`Discovering Goat Kiosk service (MTU ${negotiatedMtu}B)...`);
    device = await device.discoverAllServicesAndCharacteristics();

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
      // Uses Write-Without-Response for bulk speed with periodic Write-With-Response checkpoints
      const totalBytes = serialized.length;
      const totalKb = Math.max(1, Math.round(totalBytes / 1024));
      let sentBytes = 0;
      let lastReportedPct = -1;
      let chunkIndex = 0;
      let useWriteWithoutResponse = true;

      onStatus?.(`Sending account & inventory (${totalKb} KB)...`);

      for (let offset = 0; offset < totalBytes; offset += writeChunkSize) {
        if (remoteError) throw remoteError;

        const slice = serialized.slice(offset, offset + writeChunkSize);
        const b64Slice = utf8ToBase64(slice);
        const isLastChunk = offset + writeChunkSize >= totalBytes;
        const isCheckpoint =
          !useWriteWithoutResponse ||
          isLastChunk ||
          (chunkIndex > 0 && chunkIndex % LOGIN_SYNC_CHECKPOINT_CHUNKS === 0);

        if (isCheckpoint) {
          await device.writeCharacteristicWithResponseForService(
            EDGE_SERVICE_UUID,
            LOGIN_CHAR_UUID,
            b64Slice
          );
        } else {
          const writeStart = Date.now();
          try {
            await device.writeCharacteristicWithoutResponseForService(
              EDGE_SERVICE_UUID,
              LOGIN_CHAR_UUID,
              b64Slice
            );
          } catch {
            // Fall back cleanly if the BLE stack rejects Write-Without-Response
            useWriteWithoutResponse = false;
            await device.writeCharacteristicWithResponseForService(
              EDGE_SERVICE_UUID,
              LOGIN_CHAR_UUID,
              b64Slice
            );
          }

          if (useWriteWithoutResponse) {
            const elapsed = Date.now() - writeStart;
            const remainingDelay = LOGIN_WRITE_NO_RSP_MIN_INTERVAL_MS - elapsed;
            if (remainingDelay > 0) {
              await sleep(remainingDelay);
            }
          }
        }

        chunkIndex++;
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