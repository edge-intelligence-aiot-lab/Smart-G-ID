export const EDGE_SERVICE_UUID = '12345678-1234-5678-1234-56789abcdef0';
export const AUTH_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef1';
export const DATA_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef2';
export const ACK_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef3';

export const EDGE_LOCAL_NAME = 'GoatPi';
export const EOF_MARKER = '__EOF__';
export const ACK_PAYLOAD = 'ACK';

export const LOGIN_CHAR_UUID = '12345678-1234-5678-1234-56789abcdef4';

export interface EdgeQrPayload {
  mac: string;
  token: string;
  deviceId: string;
  type?: 'sync' | 'login';
}

export interface QueuedEdgeRecord {
  id: string;
  deviceId: string;
  mac: string;
  payload: Record<string, unknown>;
  receivedAt: string;
  synced: boolean;
  syncedAt?: string;
}