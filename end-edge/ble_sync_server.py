# ble_sync_server.py
import os
import io
import re
import csv
import json
import time
import shutil
import base64
import secrets
import tempfile
import threading
from datetime import datetime
from PIL import Image, features

import dbus
import dbus.exceptions
import dbus.mainloop.glib
import dbus.service
from gi.repository import GLib

BLUEZ_SERVICE_NAME = "org.bluez"
DBUS_OM_IFACE = "org.freedesktop.DBus.ObjectManager"
DBUS_PROP_IFACE = "org.freedesktop.DBus.Properties"
ADAPTER_IFACE = "org.bluez.Adapter1"
DEVICE_IFACE = "org.bluez.Device1"
GATT_MANAGER_IFACE = "org.bluez.GattManager1"
LE_ADVERTISING_MANAGER_IFACE = "org.bluez.LEAdvertisingManager1"
GATT_SERVICE_IFACE = "org.bluez.GattService1"
GATT_CHRC_IFACE = "org.bluez.GattCharacteristic1"
LE_ADVERTISEMENT_IFACE = "org.bluez.LEAdvertisement1"

# Exact UUIDs matching the React Native / Expo mobile app
EDGE_SERVICE_UUID = "12345678-1234-5678-1234-56789abcdef0"
AUTH_CHAR_UUID    = "12345678-1234-5678-1234-56789abcdef1"
DATA_CHAR_UUID    = "12345678-1234-5678-1234-56789abcdef2"
ACK_CHAR_UUID     = "12345678-1234-5678-1234-56789abcdef3"
LOGIN_CHAR_UUID   = "12345678-1234-5678-1234-56789abcdef4"

DEVICE_ID = "RPi5-Goat-Terminal"
DEFAULT_CHUNK_SIZE = 180       # Fallback if BlueZ does not report a negotiated MTU
MIN_CHUNK_SIZE = 20            # Minimum BLE ATT notification payload (MTU 23 - 3)
MAX_CHUNK_SIZE = 495           # Safe cap for 512-517B MTU (fits cleanly in 2 BLE DLE packets)
CHUNK_DELAY_MS = 10            # Pacing delay so BlueZ does not drop notifications
INCLUDE_THUMBNAILS = True
DUPLICATE_FACE_AS_PRIMARY = False  # Mobile app reads Face directly from images["Face"]
USE_WEBP = True                # Encode thumbnails as WebP when libwebp is available in Pillow
WEBP_METHOD = 4                # Balanced speed/compression on RPi 5 (0=fastest, 6=slowest)
WEBP_AVAILABLE = bool(features.check("webp"))
CAMERA_ANGLES = ("Face", "LeftSide", "RightSide", "Rear")
IMAGE_SIZE_LADDER = ((800, 600), (640, 480))
IMAGE_QUALITY_LADDER = (75, 65, 55, 45)
MAX_THUMBNAIL_BYTES = 18000    # Keep each angle under ~18 KB WebP (~24 KB Base64) for fast BLE handoffs
MAX_LOGIN_PAYLOAD_BYTES = 15 * 1024 * 1024  # 15 MB safety cap for inbound login + images
POST_COMPLETE_TEARDOWN_MS = 800  # Grace window so phone receives LOGIN_OK before disconnect
OWNER_META_FILE = ".inventory_owner.json"
EOF_MARKER = b"__EOF__"
TIMING_CSV_FILENAME = "ble_handoff_timing.csv"


class InvalidArgsException(dbus.exceptions.DBusException):
    _dbus_error_name = "org.freedesktop.DBus.Error.InvalidArgs"


class NotSupportedException(dbus.exceptions.DBusException):
    _dbus_error_name = "org.bluez.Error.NotSupported"


class Application(dbus.service.Object):
    def __init__(self, bus):
        self.path = "/org/goat_kiosk/app"
        self.services = []
        super().__init__(bus, self.path)

    def get_path(self):
        return dbus.ObjectPath(self.path)

    def add_service(self, service):
        self.services.append(service)

    @dbus.service.method(DBUS_OM_IFACE, out_signature="a{oa{sa{sv}}}")
    def GetManagedObjects(self):
        response = {}
        for service in self.services:
            response[service.get_path()] = service.get_properties()
            for chrc in service.characteristics:
                response[chrc.get_path()] = chrc.get_properties()
        return response


class GoatService(dbus.service.Object):
    def __init__(self, bus, index):
        self.path = f"/org/goat_kiosk/app/service{index}"
        self.bus = bus
        self.uuid = EDGE_SERVICE_UUID
        self.primary = True
        self.characteristics = []
        super().__init__(bus, self.path)

    def get_path(self):
        return dbus.ObjectPath(self.path)

    def add_characteristic(self, chrc):
        self.characteristics.append(chrc)

    def get_properties(self):
        return {
            GATT_SERVICE_IFACE: {
                "UUID": self.uuid,
                "Primary": self.primary,
                "Characteristics": dbus.Array(
                    [c.get_path() for c in self.characteristics], signature="o"
                ),
            }
        }

    @dbus.service.method(DBUS_PROP_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        if interface != GATT_SERVICE_IFACE:
            raise InvalidArgsException()
        return self.get_properties()[GATT_SERVICE_IFACE]


class BaseCharacteristic(dbus.service.Object):
    def __init__(self, bus, index, uuid, flags, service):
        self.path = f"{service.path}/char{index}"
        self.bus = bus
        self.uuid = uuid
        self.service = service
        self.flags = flags
        super().__init__(bus, self.path)

    def get_path(self):
        return dbus.ObjectPath(self.path)

    def get_properties(self):
        return {
            GATT_CHRC_IFACE: {
                "Service": self.service.get_path(),
                "UUID": self.uuid,
                "Flags": dbus.Array(self.flags, signature="s"),
                "Descriptors": dbus.Array([], signature="o"),
            }
        }

    @dbus.service.method(DBUS_PROP_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        if interface != GATT_CHRC_IFACE:
            raise InvalidArgsException()
        return self.get_properties()[GATT_CHRC_IFACE]

    @dbus.service.method(GATT_CHRC_IFACE, in_signature="a{sv}", out_signature="ay")
    def ReadValue(self, options):
        raise NotSupportedException()

    @dbus.service.method(GATT_CHRC_IFACE, in_signature="aya{sv}")
    def WriteValue(self, value, options):
        raise NotSupportedException()

    @dbus.service.method(GATT_CHRC_IFACE)
    def StartNotify(self):
        raise NotSupportedException()

    @dbus.service.method(GATT_CHRC_IFACE)
    def StopNotify(self):
        raise NotSupportedException()

    @dbus.service.signal(DBUS_PROP_IFACE, signature="sa{sv}as")
    def PropertiesChanged(self, interface, changed, invalidated):
        pass


class AuthCharacteristic(BaseCharacteristic):
    def __init__(self, bus, index, service, server):
        super().__init__(bus, index, AUTH_CHAR_UUID, ["write"], service)
        self.server = server

    def WriteValue(self, value, options):
        token = bytes(value).decode("utf-8", errors="ignore").strip()
        self.server._handle_auth_write(token, options)


class DataCharacteristic(BaseCharacteristic):
    def __init__(self, bus, index, service, server):
        super().__init__(bus, index, DATA_CHAR_UUID, ["notify"], service)
        self.server = server
        self.notifying = False

    def StartNotify(self):
        self.notifying = True
        print("[BLE] Client subscribed to DATA notifications.")

    def StopNotify(self):
        self.notifying = False
        print("[BLE] Client unsubscribed from DATA notifications.")
        self.server._handle_notify_stopped()

    def send_chunk(self, data_bytes):
        if not self.notifying:
            return False
        dbus_bytes = dbus.Array([dbus.Byte(b) for b in data_bytes], signature="y")
        self.PropertiesChanged(GATT_CHRC_IFACE, {"Value": dbus_bytes}, [])
        return True


class AckCharacteristic(BaseCharacteristic):
    def __init__(self, bus, index, service, server):
        super().__init__(bus, index, ACK_CHAR_UUID, ["write"], service)
        self.server = server

    def WriteValue(self, value, options):
        self.server._record_client_device(options)
        msg = bytes(value).decode("utf-8", errors="ignore").strip()
        self.server._handle_ack_write(msg)


class LoginCharacteristic(BaseCharacteristic):
    def __init__(self, bus, index, service, server):
        super().__init__(
            bus, index, LOGIN_CHAR_UUID, ["write", "write-without-response"], service
        )
        self.server = server

    def WriteValue(self, value, options):
        self.server._record_client_device(options)
        self.server._handle_login_write(bytes(value))


class SyncAdvertisement(dbus.service.Object):
    def __init__(self, bus, index):
        self.path = f"/org/goat_kiosk/advertisement{index}"
        super().__init__(bus, self.path)

    def get_path(self):
        return dbus.ObjectPath(self.path)

    def get_properties(self):
        # Keep LocalName compact so 128-bit ServiceUUID + name stay within BLE 31-byte packet budget
        return {
            LE_ADVERTISEMENT_IFACE: {
                "Type": dbus.String("peripheral"),
                "ServiceUUIDs": dbus.Array([EDGE_SERVICE_UUID], signature="s"),
                "LocalName": dbus.String("GoatPi"),
            }
        }

    @dbus.service.method(DBUS_PROP_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        if interface != LE_ADVERTISEMENT_IFACE:
            raise InvalidArgsException()
        return self.get_properties()[LE_ADVERTISEMENT_IFACE]

    @dbus.service.method(LE_ADVERTISEMENT_IFACE)
    def Release(self):
        print("[BLE] Advertisement released by BlueZ.")


class BleSyncServer:
    def __init__(self, db_path, testing=False, log_csv=True):
        self.db_path = db_path
        self.testing = bool(testing)
        self.log_csv = bool(log_csv)
        base_dir = os.path.dirname(os.path.abspath(db_path)) or os.getcwd()
        self.timing_csv_path = os.path.join(base_dir, TIMING_CSV_FILENAME)

        self.adapter_mac = None
        self.last_error = None
        self.active_account = None

        self._bus = None
        self._mainloop = None
        self._thread = None
        self._ready_event = threading.Event()

        self._adapter_path = None
        self._gatt_manager = None
        self._ad_manager = None
        self._app = None
        self._adv = None
        self._data_char = None

        self._is_gatt_registered = False
        self._gatt_registering = False
        self._is_advertising = False
        self._adv_registering = False
        self._teardown_timer_id = None

        self._session_mode = None      # "sync" (Pi -> Phone) or "login" (Phone -> Pi)
        self._active_token = None
        self._authenticated = False
        self._session_id = 0
        self._transfer_id = 0
        self._client_device_paths = set()
        self._negotiated_mtu = None
        self._status_callback = None
        self._complete_callback = None

        # Snapshot of (profile_path, date_saved) awaiting phone ACK before clearing sync_dirty
        self._pending_ack_profiles = []

        self._login_buffer = bytearray()
        self._login_last_kb = 0

        # Handoff timing telemetry (thread-safe for Tkinter polling)
        self._timing_lock = threading.Lock()
        self._timing = {}
        self.last_timing = None
        self._trial_counter = 0

    def start(self):
        """Starts the idle GLib D-Bus thread (no BLE server or advertising until a session starts)."""
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()
        self._ready_event.wait(timeout=4.0)

    def _run_loop(self):
        try:
            dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
            self._bus = dbus.SystemBus()
            self._mainloop = GLib.MainLoop()

            self._adapter_path = self._find_adapter()
            if not self._adapter_path:
                self.last_error = "No Bluetooth adapter found in BlueZ."
                self._ready_event.set()
                return

            # Ensure adapter is powered on and read its public MAC address
            adapter_props = dbus.Interface(
                self._bus.get_object(BLUEZ_SERVICE_NAME, self._adapter_path),
                DBUS_PROP_IFACE,
            )
            adapter_props.Set(ADAPTER_IFACE, "Powered", dbus.Boolean(True))
            raw_mac = str(adapter_props.Get(ADAPTER_IFACE, "Address"))
            self.adapter_mac = raw_mac.upper()

            adapter_obj = self._bus.get_object(BLUEZ_SERVICE_NAME, self._adapter_path)
            self._gatt_manager = dbus.Interface(adapter_obj, GATT_MANAGER_IFACE)
            self._ad_manager = dbus.Interface(adapter_obj, LE_ADVERTISING_MANAGER_IFACE)

            # Prepare D-Bus objects without registering them with BlueZ until a QR session starts
            self._app = Application(self._bus)
            service = GoatService(self._bus, 0)
            auth_char = AuthCharacteristic(self._bus, 0, service, self)
            self._data_char = DataCharacteristic(self._bus, 1, service, self)
            ack_char = AckCharacteristic(self._bus, 2, service, self)
            login_char = LoginCharacteristic(self._bus, 3, service, self)

            service.add_characteristic(auth_char)
            service.add_characteristic(self._data_char)
            service.add_characteristic(ack_char)
            service.add_characteristic(login_char)
            self._app.add_service(service)

            self._adv = SyncAdvertisement(self._bus, 0)

            img_fmt = "WEBP" if (USE_WEBP and WEBP_AVAILABLE) else "JPEG"
            if USE_WEBP and not WEBP_AVAILABLE:
                print("[BLE] Warning: Pillow WebP support not detected; falling back to JPEG.")
            print(
                f"[BLE] Adapter ready (idle) on {self._adapter_path} "
                f"({self.adapter_mac}, image_format={img_fmt})"
            )
            self._ready_event.set()
            self._mainloop.run()

        except Exception as e:
            self._set_error(f"BLE init error: {e}")
            self._ready_event.set()

    def _set_error(self, msg):
        print(f"[BLE Error] {msg}")
        self.last_error = msg

    def _find_adapter(self):
        om = dbus.Interface(
            self._bus.get_object(BLUEZ_SERVICE_NAME, "/"), DBUS_OM_IFACE
        )
        for path, interfaces in om.GetManagedObjects().items():
            if GATT_MANAGER_IFACE in interfaces and LE_ADVERTISING_MANAGER_IFACE in interfaces:
                return path
        return None

    def _get_active_chunk_size(self):
        """Derives a safe notification chunk size from the negotiated ATT MTU."""
        if self._negotiated_mtu is None:
            return DEFAULT_CHUNK_SIZE
        # Reserve 3 bytes for the ATT notification header (opcode + attribute handle)
        return max(MIN_CHUNK_SIZE, min(self._negotiated_mtu - 3, MAX_CHUNK_SIZE))

    # --- HANDOFF TIMING TELEMETRY (Thread-safe for UI & CSV) ---
    def _reset_timing(self, mode):
        now = time.perf_counter()
        with self._timing_lock:
            self._timing = {
                "active": True,
                "mode": mode,
                "phase": "starting_ble",
                "session_start": now,
                "adv_ready": None,
                "auth_start": None,
                "prep_done": None,
                "transfer_start": None,
                "transfer_end": None,
                "apply_done": None,
                "goats": 0,
                "skipped_goats": 0,
                "payload_bytes": 0,
                "chunks": 0,
                "mtu": None,
                "chunk_size": DEFAULT_CHUNK_SIZE,
            }

    def _reset_transfer_timing(self):
        """Resets transfer metrics after a mid-session disconnect so a retry is timed cleanly."""
        with self._timing_lock:
            if not self._timing:
                return
            self._timing["phase"] = "waiting_scan"
            self._timing["auth_start"] = None
            self._timing["prep_done"] = None
            self._timing["transfer_start"] = None
            self._timing["transfer_end"] = None
            self._timing["apply_done"] = None
            self._timing["goats"] = 0
            self._timing["skipped_goats"] = 0
            self._timing["payload_bytes"] = 0
            self._timing["chunks"] = 0
            self._timing["mtu"] = None
            self._timing["chunk_size"] = DEFAULT_CHUNK_SIZE

    def _clear_active_timing(self):
        with self._timing_lock:
            self._timing = {}

    def get_timing_snapshot(self):
        """Returns a live thread-safe timing snapshot for Tkinter testing UI."""
        now = time.perf_counter()
        with self._timing_lock:
            t = dict(self._timing)
            last = dict(self.last_timing) if self.last_timing else None

        if not t or not t.get("active"):
            return {
                "active": False,
                "mode": None,
                "phase": "idle",
                "session_elapsed_s": 0.0,
                "handoff_elapsed_s": 0.0,
                "last_timing": last,
            }

        session_start = t.get("session_start") or now
        auth_start = t.get("auth_start")
        return {
            "active": True,
            "mode": t.get("mode"),
            "phase": t.get("phase", "waiting_scan"),
            "session_elapsed_s": max(0.0, now - session_start),
            "handoff_elapsed_s": max(0.0, now - auth_start) if auth_start else 0.0,
            "goats": t.get("goats", 0),
            "skipped_goats": t.get("skipped_goats", 0),
            "chunks": t.get("chunks", 0),
            "payload_bytes": t.get("payload_bytes", 0),
            "mtu": t.get("mtu"),
            "chunk_size": t.get("chunk_size", DEFAULT_CHUNK_SIZE),
            "last_timing": last,
        }

    def _finalize_timing(
        self, mode, goats=None, skipped_goats=None, payload_bytes=None, chunks=None
    ):
        now = time.perf_counter()
        with self._timing_lock:
            t = dict(self._timing)
            self._timing = {}

        session_start = t.get("session_start") or now
        adv_ready = t.get("adv_ready") or session_start
        auth_start = t.get("auth_start") or now
        prep_done = t.get("prep_done")
        transfer_start = t.get("transfer_start") or auth_start
        transfer_end = t.get("transfer_end") or now
        apply_done = t.get("apply_done")

        final_goats = t.get("goats", 0) if goats is None else int(goats)
        final_skipped = (
            t.get("skipped_goats", 0) if skipped_goats is None else int(skipped_goats)
        )
        final_bytes = t.get("payload_bytes", 0) if payload_bytes is None else int(payload_bytes)
        final_chunks = t.get("chunks", 0) if chunks is None else int(chunks)
        final_mtu = t.get("mtu") or self._negotiated_mtu
        final_chunk_size = t.get("chunk_size", DEFAULT_CHUNK_SIZE)

        ble_setup_s = max(0.0, adv_ready - session_start)
        qr_to_auth_s = max(0.0, auth_start - adv_ready)
        ble_transfer_s = max(0.0, transfer_end - transfer_start)
        pure_ble_handoff_s = max(0.0, now - auth_start)
        total_system_s = ble_setup_s + pure_ble_handoff_s
        total_session_s = max(0.0, now - session_start)

        if mode == "sync":
            prep_or_apply_s = max(0.0, (prep_done - auth_start) if prep_done else 0.0)
            ack_wait_s = max(0.0, now - transfer_end)
        else:
            prep_or_apply_s = max(0.0, ((apply_done or now) - transfer_end))
            ack_wait_s = 0.0

        throughput_kbps = (
            (final_bytes / 1024.0) / ble_transfer_s
            if ble_transfer_s > 0.0001 and final_bytes > 0
            else 0.0
        )

        self._trial_counter += 1
        summary = {
            "trial": self._trial_counter,
            "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "mode": mode,
            "goats": final_goats,
            "skipped_goats": final_skipped,
            "payload_bytes": final_bytes,
            "chunks": final_chunks,
            "ble_setup_s": round(ble_setup_s, 3),
            "qr_to_auth_s": round(qr_to_auth_s, 3),           # Kept in memory only (UI compatibility)
            "prep_or_apply_s": round(prep_or_apply_s, 3),
            "ble_transfer_s": round(ble_transfer_s, 3),
            "ack_wait_s": round(ack_wait_s, 3),
            "pure_ble_handoff_s": round(pure_ble_handoff_s, 3),
            "total_system_s": round(total_system_s, 3),
            "total_session_s": round(total_session_s, 3),     # Kept in memory only (UI compatibility)
            "throughput_kbps": round(throughput_kbps, 2),
            "mtu": final_mtu,
            "chunk_size": final_chunk_size,
        }

        with self._timing_lock:
            self.last_timing = dict(summary)

        if self.testing:
            stage_label = "Payload Build" if mode == "sync" else "DB Apply"
            mtu_text = f"{final_mtu}B" if final_mtu else "unknown"
            goats_line = (
                f"Goats: {final_goats} (Skipped: {final_skipped})"
                if mode == "sync"
                else f"Goats: {final_goats}"
            )
            print(
                f"\n[BLE TIMING] Trial #{summary['trial']} ({mode.upper()}) — {summary['timestamp']}\n"
                f"  Link MTU / Chunk Size       : {mtu_text} / {final_chunk_size}B\n"
                f"  BLE Setup (GATT+Adv)        : {summary['ble_setup_s']:.3f} s\n"
                f"  {stage_label:<28}: {summary['prep_or_apply_s']:.3f} s\n"
                f"  BLE Transfer ({final_chunks} chunks, {final_bytes/1024:.1f} KB): "
                f"{summary['ble_transfer_s']:.3f} s ({summary['throughput_kbps']:.2f} KB/s)\n"
                f"  ACK Wait                    : {summary['ack_wait_s']:.3f} s\n"
                f"  Pure BLE Handoff (Auth->End): {summary['pure_ble_handoff_s']:.3f} s\n"
                f"  Total System Time (no wait) : {summary['total_system_s']:.3f} s "
                f"| {goats_line}\n"
            )
            if self.log_csv:
                self._append_timing_csv(summary)

        return summary

    def _append_timing_csv(self, summary):
        fieldnames = [
            "trial",
            "timestamp",
            "mode",
            "goats",
            "skipped_goats",
            "payload_bytes",
            "chunks",
            "ble_setup_s",
            "prep_or_apply_s",
            "ble_transfer_s",
            "ack_wait_s",
            "pure_ble_handoff_s",
            "total_system_s",
            "throughput_kbps",
        ]
        try:
            # Auto-rotate older CSV file if its header does not match this schema
            if (
                os.path.exists(self.timing_csv_path)
                and os.path.getsize(self.timing_csv_path) > 0
            ):
                with open(self.timing_csv_path, "r", newline="", encoding="utf-8") as f:
                    existing_header = next(csv.reader(f), None)
                if existing_header != fieldnames:
                    backup_path = f"{self.timing_csv_path}.bak"
                    if os.path.exists(backup_path):
                        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                        backup_path = f"{self.timing_csv_path}.{ts}.bak"
                    os.rename(self.timing_csv_path, backup_path)
                    print(f"[BLE TIMING] Rotated legacy CSV schema to {backup_path}")

            write_header = (
                not os.path.exists(self.timing_csv_path)
                or os.path.getsize(self.timing_csv_path) == 0
            )
            with open(self.timing_csv_path, "a", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
                if write_header:
                    writer.writeheader()
                writer.writerow(summary)
        except Exception as e:
            print(f"[BLE TIMING] Failed to write CSV log: {e}")

    # --- PUBLIC SESSION CONTROLS (Thread-safe from Tkinter) ---
    def start_sync_session(self, status_callback=None, complete_callback=None):
        """Starts an on-demand Pi-to-Phone sync QR session."""
        return self._start_session("sync", status_callback, complete_callback)

    def start_login_session(self, status_callback=None, complete_callback=None):
        """Starts an on-demand Phone-to-Pi login QR session."""
        return self._start_session("login", status_callback, complete_callback)

    def _start_session(self, mode, status_callback=None, complete_callback=None):
        if not self.adapter_mac or not self._mainloop:
            return None

        token = secrets.token_urlsafe(16)
        self._reset_timing(mode)

        def _begin():
            self._cancel_teardown_timer()
            self._session_id += 1
            self._transfer_id += 1
            session_id = self._session_id
            self._session_mode = mode
            self._active_token = token
            self._authenticated = False
            self._client_device_paths.clear()
            self._negotiated_mtu = None
            self._status_callback = status_callback
            self._complete_callback = complete_callback
            self._pending_ack_profiles = []
            self._login_buffer.clear()
            self._login_last_kb = 0
            self._ensure_ble_active(session_id)
            return False

        GLib.idle_add(_begin)
        return {
            "mac": self.adapter_mac,
            "token": token,
            "deviceId": DEVICE_ID,
            "type": mode,
        }

    def stop_sync_session(self):
        """Invalidates the active session and shuts down BLE server, advertising, and links."""
        self._clear_active_timing()
        if not self._mainloop:
            return

        def _stop():
            self._cancel_teardown_timer()
            self._session_id += 1
            self._transfer_id += 1
            self._session_mode = None
            self._active_token = None
            self._authenticated = False
            self._negotiated_mtu = None
            self._pending_ack_profiles = []
            self._login_buffer.clear()
            self._login_last_kb = 0
            self._status_callback = None
            self._complete_callback = None
            self._teardown_ble_now()
            return False

        GLib.idle_add(_stop)

    # Alias so login UI code reads cleanly while keeping stop_sync_session() compatible
    stop_session = stop_sync_session

    def logout(self):
        """Clears the active logged-in account from memory and ensures BLE is completely off."""
        self.active_account = None
        self.stop_sync_session()

    def shutdown(self):
        """Tears down BLE and exits the GLib MainLoop cleanly on app close."""
        self._clear_active_timing()
        if not self._mainloop:
            return

        def _quit():
            self._cancel_teardown_timer()
            self._session_id += 1
            self._transfer_id += 1
            self._active_token = None
            self._session_mode = None
            self._authenticated = False
            self._negotiated_mtu = None
            self._pending_ack_profiles = []
            self._status_callback = None
            self._complete_callback = None
            self._teardown_ble_now()
            self._mainloop.quit()
            return False

        GLib.idle_add(_quit)

    # --- ON-DEMAND BLUEZ LIFECYCLE (Run on GLib MainLoop thread) ---
    def _ensure_ble_active(self, session_id):
        if not self._gatt_manager or not self._ad_manager:
            return

        # Make sure the adapter is powered on before registering services
        try:
            adapter_props = dbus.Interface(
                self._bus.get_object(BLUEZ_SERVICE_NAME, self._adapter_path),
                DBUS_PROP_IFACE,
            )
            adapter_props.Set(ADAPTER_IFACE, "Powered", dbus.Boolean(True))
        except Exception as e:
            self._notify_status(f"BLE Adapter Error: {e}")
            return

        if self._is_gatt_registered:
            self._register_advertisement(session_id)
            return

        if self._gatt_registering:
            return

        self._gatt_registering = True
        self._gatt_manager.RegisterApplication(
            self._app.get_path(),
            {},
            reply_handler=lambda: self._on_gatt_registered(session_id),
            error_handler=lambda e: self._on_gatt_register_error(session_id, e),
        )

    def _on_gatt_registered(self, session_id):
        self._gatt_registering = False
        self._is_gatt_registered = True
        print("[BLE] GATT application registered on-demand.")
        if self._session_id == session_id and self._active_token:
            self._register_advertisement(session_id)
        else:
            self._teardown_ble_now()

    def _on_gatt_register_error(self, session_id, err):
        self._gatt_registering = False
        err_text = str(err)
        if "AlreadyExists" in err_text:
            self._is_gatt_registered = True
            if self._session_id == session_id and self._active_token:
                self._register_advertisement(session_id)
            else:
                self._teardown_ble_now()
            return
        self._set_error(f"GATT register failed: {err}")
        self._notify_status(f"BLE Error: {err}")

    def _mark_adv_ready(self):
        now = time.perf_counter()
        with self._timing_lock:
            if self._timing and self._timing.get("adv_ready") is None:
                self._timing["adv_ready"] = now
                self._timing["phase"] = "waiting_scan"

    def _register_advertisement(self, session_id):
        if not self._ad_manager:
            return
        if self._is_advertising:
            self._mark_adv_ready()
            self._notify_status("Waiting for phone scan...")
            return
        if self._adv_registering:
            return

        self._adv_registering = True
        self._ad_manager.RegisterAdvertisement(
            self._adv.get_path(),
            {},
            reply_handler=lambda: self._on_adv_registered(session_id),
            error_handler=lambda e: self._on_adv_register_error(session_id, e),
        )

    def _on_adv_registered(self, session_id):
        self._adv_registering = False
        self._is_advertising = True
        if self._session_id == session_id and self._active_token:
            print(f"[BLE] Advertising started (mode={self._session_mode}).")
            self._mark_adv_ready()
            self._notify_status("Waiting for phone scan...")
        else:
            self._teardown_ble_now()

    def _on_adv_register_error(self, session_id, err):
        self._adv_registering = False
        err_text = str(err)
        if "AlreadyExists" in err_text:
            self._is_advertising = True
            if self._session_id == session_id and self._active_token:
                self._mark_adv_ready()
                self._notify_status("Waiting for phone scan...")
            else:
                self._teardown_ble_now()
            return
        self._notify_status(f"BLE Advertise Error: {err}")

    def _schedule_teardown(self, delay_ms, expected_session_id):
        self._cancel_teardown_timer()

        def _delayed_cleanup():
            self._teardown_timer_id = None
            # Only tear down if no new QR session started during the grace window
            if self._session_id == expected_session_id and not self._active_token:
                self._teardown_ble_now()
            return False

        self._teardown_timer_id = GLib.timeout_add(delay_ms, _delayed_cleanup)

    def _cancel_teardown_timer(self):
        if self._teardown_timer_id is not None:
            GLib.source_remove(self._teardown_timer_id)
            self._teardown_timer_id = None

    def _teardown_ble_now(self):
        """Stops advertising, disconnects tracked phone client(s), and unregisters GATT server."""
        self._unregister_advertisement()
        self._disconnect_connected_devices()
        self._unregister_gatt_application()
        if self._data_char is not None:
            self._data_char.notifying = False

    def _unregister_advertisement(self):
        if not self._is_advertising or not self._ad_manager:
            return
        self._is_advertising = False
        try:
            self._ad_manager.UnregisterAdvertisement(self._adv.get_path())
            print("[BLE] Advertising stopped.")
        except Exception as e:
            print(f"[BLE] UnregisterAdvertisement note: {e}")

    def _unregister_gatt_application(self):
        if not self._is_gatt_registered or not self._gatt_manager:
            return
        self._is_gatt_registered = False
        try:
            self._gatt_manager.UnregisterApplication(self._app.get_path())
            print("[BLE] GATT application unregistered (BLE server offline).")
        except Exception as e:
            print(f"[BLE] UnregisterApplication note: {e}")

    def _record_client_device(self, options):
        """Records the BlueZ D-Bus device path and negotiated ATT MTU of the connected phone."""
        if not isinstance(options, dict):
            return
        device_path = options.get("device")
        if device_path:
            self._client_device_paths.add(str(device_path))

        mtu = options.get("mtu")
        if mtu is not None:
            try:
                mtu_val = int(mtu)
                if mtu_val >= 23:
                    self._negotiated_mtu = mtu_val
            except (TypeError, ValueError):
                pass

    def _handle_notify_stopped(self):
        """Resets in-flight transfer state if the phone disconnects mid-session so it can retry."""
        if self._active_token and self._authenticated:
            self._transfer_id += 1
            self._authenticated = False
            self._negotiated_mtu = None
            # Keep sync_dirty=True on disk since ACK was never received
            self._pending_ack_profiles = []
            self._login_buffer.clear()
            self._login_last_kb = 0
            self._reset_transfer_timing()
            print("[BLE] Client disconnected mid-session; waiting for phone retry.")
            self._notify_status("Phone disconnected — Waiting for scan...")

    def _disconnect_connected_devices(self):
        """Disconnects only BLE phone(s) that interacted with this server, leaving other peripherals intact."""
        tracked_paths = list(self._client_device_paths)
        self._client_device_paths.clear()

        if not self._bus or not self._adapter_path or not tracked_paths:
            return

        try:
            om = dbus.Interface(
                self._bus.get_object(BLUEZ_SERVICE_NAME, "/"), DBUS_OM_IFACE
            )
            objects = om.GetManagedObjects()
            for path in tracked_paths:
                interfaces = objects.get(path)
                if not interfaces:
                    continue
                dev_props = interfaces.get(DEVICE_IFACE)
                if not dev_props:
                    continue
                if (
                    str(dev_props.get("Adapter", "")) == self._adapter_path
                    and bool(dev_props.get("Connected", False))
                ):
                    try:
                        dev_iface = dbus.Interface(
                            self._bus.get_object(BLUEZ_SERVICE_NAME, path),
                            DEVICE_IFACE,
                        )
                        dev_iface.Disconnect()
                        print(f"[BLE] Disconnected client device {path}.")
                    except Exception as e:
                        print(f"[BLE] Disconnect note for {path}: {e}")
        except Exception as e:
            print(f"[BLE] Device disconnect scan note: {e}")

    def _notify_status(self, message):
        if self._status_callback:
            self._status_callback(message)

    # --- GATT HANDSHAKE HANDLERS (Run on GLib MainLoop thread) ---
    def _handle_auth_write(self, received_token, options=None):
        self._record_client_device(options)

        if not self._active_token or self._authenticated:
            print("[BLE] Ignored AUTH write (no active session or already authenticated).")
            return

        self._notify_status("Authenticating...")

        if not secrets.compare_digest(received_token, self._active_token):
            print("[BLE] Invalid session token received. Rejecting.")
            self._notify_status("Invalid token — Waiting for phone scan...")
            return

        auth_ts = time.perf_counter()
        self._authenticated = True
        self._transfer_id += 1
        current_session = self._session_id
        current_transfer = self._transfer_id
        chunk_size = self._get_active_chunk_size()

        with self._timing_lock:
            if self._timing:
                self._timing["auth_start"] = auth_ts
                self._timing["phase"] = "authenticated"
                self._timing["mtu"] = self._negotiated_mtu
                self._timing["chunk_size"] = chunk_size

        # --- LOGIN MODE (Phone -> Pi) ---
        if self._session_mode == "login":
            self._pending_ack_profiles = []
            self._login_buffer.clear()
            self._login_last_kb = 0
            print(
                f"[BLE] Login token verified (MTU={self._negotiated_mtu or 'unknown'})! "
                "Waiting for account payload on LOGIN_CHAR_UUID..."
            )
            self._send_control_when_ready(b"AUTH_OK", current_session, current_transfer)
            self._notify_status("Connected — Receiving account & inventory...")
            return

        # --- SYNC MODE (Pi -> Phone, Dirty-Flag Delta Sync) ---
        print("[BLE] Sync token verified! Preparing delta goat records...")
        payload, pending_ack_profiles = self._build_goats_payload()
        self._pending_ack_profiles = pending_ack_profiles
        goat_count = len(payload["goats"])
        skipped_count = payload.get("skippedCount", 0)

        if goat_count == 0:
            self._notify_status("No changes — Confirming up to date...")
        elif skipped_count > 0:
            self._notify_status(
                f"Sending {goat_count} updated record{'s' if goat_count != 1 else ''} "
                f"({skipped_count} skipped)..."
            )
        else:
            self._notify_status(
                f"Sending {goat_count} goat record{'s' if goat_count != 1 else ''}..."
            )

        # Pure ASCII JSON guarantees chunk slicing never splits multi-byte UTF-8 characters
        json_bytes = json.dumps(payload, ensure_ascii=True, separators=(",", ":")).encode("ascii")
        chunks = [json_bytes[i : i + chunk_size] for i in range(0, len(json_bytes), chunk_size)]
        chunks.append(EOF_MARKER)

        prep_ts = time.perf_counter()
        with self._timing_lock:
            if self._timing:
                self._timing["prep_done"] = prep_ts
                self._timing["goats"] = goat_count
                self._timing["skipped_goats"] = skipped_count
                self._timing["payload_bytes"] = len(json_bytes)
                self._timing["chunks"] = len(chunks) - 1
                self._timing["phase"] = "streaming"

        mtu_label = self._negotiated_mtu if self._negotiated_mtu is not None else "unknown"
        print(
            f"[BLE] Streaming delta ({goat_count} dirty, {skipped_count} skipped): "
            f"{len(json_bytes)} bytes in {len(chunks) - 1} chunks "
            f"(MTU={mtu_label}, chunk={chunk_size}B) + __EOF__..."
        )
        self._stream_chunks(chunks, current_session, current_transfer, goat_count)

    def _send_control_when_ready(self, message_bytes, session_id, transfer_id):
        """Sends a short control notification, retrying briefly if StartNotify arrives late."""
        if self._data_char.notifying:
            self._data_char.send_chunk(message_bytes)
            return

        retries = {"count": 0}

        def _try_send():
            if (
                session_id != self._session_id
                or transfer_id != self._transfer_id
                or not self._authenticated
            ):
                return False
            if self._data_char.notifying:
                self._data_char.send_chunk(message_bytes)
                return False
            retries["count"] += 1
            return retries["count"] <= 25  # Up to 500ms grace window

        GLib.timeout_add(20, _try_send)

    def _stream_chunks(self, chunks, session_id, transfer_id, goat_count):
        total_data_chunks = max(1, len(chunks) - 1)
        state = {"index": 0, "wait_retries": 0, "last_pct": -1}

        def _send_next():
            if session_id != self._session_id or transfer_id != self._transfer_id:
                return False  # Session was cancelled, reset, or superseded by a retry

            # Brief grace period in case Android subscribed right before AUTH write
            if not self._data_char.notifying:
                state["wait_retries"] += 1
                if state["wait_retries"] <= 25:  # Up to 500ms
                    return True
                print("[BLE] Client is not subscribed to DATA_CHAR_UUID. Aborting transfer.")
                self._authenticated = False
                self._pending_ack_profiles = []
                self._reset_transfer_timing()
                self._notify_status("Phone disconnected — Waiting for scan...")
                return False

            idx = state["index"]
            if idx < len(chunks):
                if idx == 0:
                    start_ts = time.perf_counter()
                    with self._timing_lock:
                        if self._timing:
                            self._timing["transfer_start"] = start_ts

                self._data_char.send_chunk(chunks[idx])
                state["index"] += 1

                if goat_count > 0 and idx < total_data_chunks:
                    pct = int(((idx + 1) * 100) / total_data_chunks)
                    bucket = (pct // 10) * 10
                    if bucket > state["last_pct"] and bucket < 100:
                        state["last_pct"] = bucket
                        self._notify_status(
                            f"Sending {goat_count} goat record{'s' if goat_count != 1 else ''} ({bucket}%)..."
                        )
                return True  # Continue sending next chunk after CHUNK_DELAY_MS

            end_ts = time.perf_counter()
            with self._timing_lock:
                if self._timing:
                    self._timing["transfer_end"] = end_ts
                    self._timing["phase"] = "waiting_ack"

            print("[BLE] Transfer complete (__EOF__ sent). Waiting for ACK...")
            self._notify_status("Waiting for mobile confirmation...")
            return False

        GLib.timeout_add(CHUNK_DELAY_MS, _send_next)

    def _handle_ack_write(self, msg):
        if self._session_mode != "sync" or not self._active_token or not self._authenticated:
            return

        if msg == "ACK":
            print("[BLE] ACK received! Marking synced records clean and shutting down BLE.")
            self._mark_synced_profiles_clean()
            summary = self._finalize_timing("sync")
            callback = self._complete_callback
            self._session_id += 1
            self._transfer_id += 1
            finished_session = self._session_id
            self._session_mode = None
            self._active_token = None
            self._authenticated = False
            self._unregister_advertisement()

            sent_count = summary.get("goats", 0)
            skipped_count = summary.get("skipped_goats", 0)
            if sent_count == 0:
                self._notify_status("Sync Complete! (Already up to date)")
            elif skipped_count > 0:
                self._notify_status(
                    f"Sync Complete! ({sent_count} updated, {skipped_count} skipped)"
                )
            else:
                self._notify_status("Sync Complete!")

            self._schedule_teardown(300, finished_session)
            if callback:
                callback()

    def _mark_synced_profiles_clean(self):
        """Marks transferred goat profiles clean (sync_dirty=False) only after phone ACK."""
        targets = list(self._pending_ack_profiles)
        self._pending_ack_profiles = []
        cleaned_count = 0

        for profile_path, expected_date_saved in targets:
            if not os.path.exists(profile_path):
                continue
            try:
                with open(profile_path, "r", encoding="utf-8") as f:
                    data = json.load(f)

                # Guard against clearing a newer edit saved while transfer was in flight
                if data.get("date_saved", "") != expected_date_saved:
                    print(
                        f"[BLE] Keeping sync_dirty=True for {profile_path} "
                        "(record changed during transfer)."
                    )
                    continue

                if data.get("sync_dirty") is False:
                    continue

                data["sync_dirty"] = False
                folder_dir = os.path.dirname(profile_path)
                fd, tmp_path = tempfile.mkstemp(
                    prefix=".profile_tmp_", suffix=".json", dir=folder_dir
                )
                try:
                    with os.fdopen(fd, "w", encoding="utf-8") as f:
                        json.dump(data, f, indent=4)
                    os.replace(tmp_path, profile_path)
                except Exception:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                    raise

                cleaned_count += 1
            except Exception as e:
                print(f"[BLE] Failed to clear sync_dirty for {profile_path}: {e}")

        if targets:
            print(f"[BLE] Marked {cleaned_count}/{len(targets)} synced profile(s) clean.")

    # --- INBOUND LOGIN HANDLER (Phone -> Pi) ---
    def _handle_login_write(self, chunk_bytes):
        if self._session_mode != "login" or not self._active_token or not self._authenticated:
            print("[BLE] Ignored LOGIN write (not in authenticated login session).")
            return

        now = time.perf_counter()
        with self._timing_lock:
            if self._timing:
                if self._timing.get("transfer_start") is None:
                    self._timing["transfer_start"] = now
                    self._timing["phase"] = "receiving"
                self._timing["chunks"] = self._timing.get("chunks", 0) + 1
                self._timing["payload_bytes"] = len(self._login_buffer) + len(chunk_bytes)

        if len(self._login_buffer) + len(chunk_bytes) > MAX_LOGIN_PAYLOAD_BYTES:
            print("[BLE] Login payload exceeded size limit. Resetting buffer.")
            self._login_buffer.clear()
            self._login_last_kb = 0
            if self._data_char.notifying:
                self._data_char.send_chunk(b"LOGIN_ERR:PAYLOAD_TOO_LARGE")
            self._notify_status("Transfer too large — Please try again.")
            return

        prev_len = len(self._login_buffer)
        self._login_buffer.extend(chunk_bytes)

        # Search only the newly appended tail (including boundary overlap) for __EOF__
        search_start = max(0, prev_len - len(EOF_MARKER))
        eof_index = self._login_buffer.find(EOF_MARKER, search_start)
        if eof_index != -1:
            eof_ts = time.perf_counter()
            raw_payload = bytes(self._login_buffer[:eof_index])
            self._login_buffer.clear()
            self._login_last_kb = 0
            with self._timing_lock:
                if self._timing:
                    self._timing["transfer_end"] = eof_ts
                    self._timing["payload_bytes"] = len(raw_payload)
                    self._timing["phase"] = "applying"
            self._finalize_login(raw_payload)
            return

        received_kb = len(self._login_buffer) // 1024
        if received_kb >= self._login_last_kb + 4:
            self._login_last_kb = received_kb
            self._notify_status(f"Receiving inventory ({received_kb} KB)...")

    def _finalize_login(self, raw_payload):
        try:
            data = json.loads(raw_payload.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("Payload must be a JSON object.")

            account = data.get("account")
            if not isinstance(account, dict) or not (
                account.get("id") or account.get("email") or account.get("name")
            ):
                raise ValueError("Missing valid 'account' object.")

            goats = data.get("goats", [])
            if not isinstance(goats, list):
                raise ValueError("'goats' must be a list.")

            self._notify_status("Replacing local inventory...")
            account_changed, synced_count = self._replace_local_inventory(account, goats)
            self.active_account = account

            apply_ts = time.perf_counter()
            with self._timing_lock:
                if self._timing:
                    self._timing["apply_done"] = apply_ts

            print(
                f"[BLE] Login complete for {account.get('name', account.get('id'))} "
                f"(accountChanged={account_changed}, goats={synced_count})."
            )

            # Notify phone before disconnecting and shutting down the GATT server
            if self._data_char.notifying:
                self._data_char.send_chunk(b"LOGIN_OK")

            timing_summary = self._finalize_timing(
                "login", goats=synced_count, skipped_goats=0, payload_bytes=len(raw_payload)
            )

            callback = self._complete_callback
            self._session_id += 1
            self._transfer_id += 1
            finished_session = self._session_id
            self._session_mode = None
            self._active_token = None
            self._authenticated = False
            self._unregister_advertisement()

            display_name = account.get("name") or account.get("email") or account.get("id")
            self._notify_status(
                f"Welcome, {display_name}! ({synced_count} goat{'s' if synced_count != 1 else ''})"
            )

            # Shut down BLE completely once LOGIN_OK has had time to reach the phone
            self._schedule_teardown(POST_COMPLETE_TEARDOWN_MS, finished_session)

            if callback:
                callback(
                    {
                        "account": account,
                        "goats": goats,
                        "accountChanged": account_changed,
                        "syncedCount": synced_count,
                        "timing": timing_summary,
                    }
                )

        except Exception as e:
            print(f"[BLE] Login payload error: {e}")
            self._login_buffer.clear()
            self._login_last_kb = 0
            if self._data_char.notifying:
                self._data_char.send_chunk(b"LOGIN_ERR:INVALID_PAYLOAD")
            self._notify_status("Invalid login data — Please scan again.")

    # --- FULL ATOMIC LOCAL INVENTORY REPLACEMENT (Phone -> Pi) ---
    def _account_key(self, account):
        if not isinstance(account, dict):
            return ""
        return str(
            account.get("id") or account.get("email") or account.get("name") or ""
        ).strip()

    def _load_inventory_owner(self):
        meta_path = os.path.join(self.db_path, OWNER_META_FILE)
        if not os.path.exists(meta_path):
            return None
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return None

    def _sanitize_folder_name(self, value):
        cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", str(value).strip())
        return cleaned.strip("._") or "unknown_goat"

    def _safe_file_prefix(self, rfid):
        cleaned = re.sub(r"[\\/]+", "_", str(rfid).strip())
        return cleaned or "unknown_goat"

    def _replace_local_inventory(self, account, goats):
        """
        Builds the complete incoming inventory (profiles + images) in a staging
        directory first, then atomically swaps it into self.db_path so old goat
        folders are completely replaced without risking partial writes.
        """
        abs_db_path = os.path.abspath(self.db_path)
        parent_dir = os.path.dirname(abs_db_path) or "."
        os.makedirs(parent_dir, exist_ok=True)

        prev_owner = self._load_inventory_owner()
        prev_key = self._account_key(prev_owner)
        new_key = self._account_key(account)
        account_changed = (not prev_key) or (prev_key != new_key)

        staging_dir = tempfile.mkdtemp(prefix=".goat_db_staging_", dir=parent_dir)
        backup_dir = None

        try:
            synced_count = 0
            used_folders = set()

            for index, raw_goat in enumerate(goats):
                if not isinstance(raw_goat, dict):
                    continue

                rfid = str(raw_goat.get("id", "")).strip() or f"Unknown_{index + 1}"
                safe_rfid = self._sanitize_folder_name(rfid)
                safe_name = self._sanitize_folder_name(raw_goat.get("name", "Synced"))
                base_name = f"{safe_rfid}_{safe_name}"

                candidate = os.path.join(staging_dir, base_name)
                suffix = 1
                while candidate in used_folders:
                    candidate = os.path.join(staging_dir, f"{base_name}_{suffix}")
                    suffix += 1
                used_folders.add(candidate)
                os.makedirs(candidate, exist_ok=True)

                profile_data = {
                    "id": rfid,
                    "name": raw_goat.get("name", "Unnamed"),
                    "breed": raw_goat.get("breed", "Unknown"),
                    "weight": raw_goat.get("weight", "0.00 kg"),
                    "gender": raw_goat.get("sex", raw_goat.get("gender", "Unknown")),
                    "age": raw_goat.get("age", "N/A"),
                    "health": raw_goat.get("health", "N/A"),
                    "date_saved": raw_goat.get("dateSaved", raw_goat.get("date_saved", "")),
                    "account_id": new_key,
                    "sync_dirty": False,
                }

                with open(os.path.join(candidate, "profile.json"), "w", encoding="utf-8") as f:
                    json.dump(profile_data, f, indent=2)

                file_prefix = self._safe_file_prefix(rfid)

                # Save all Base64 goat images sent by the phone (supports WebP, JPEG, PNG)
                images_map = raw_goat.get("images")
                saved_any_image = False
                if isinstance(images_map, dict) and images_map:
                    for angle, b64_data in images_map.items():
                        if b64_data:
                            safe_angle = self._sanitize_folder_name(angle)
                            dest = os.path.join(candidate, f"{file_prefix}_{safe_angle}.jpg")
                            if self._save_base64_image(b64_data, dest):
                                saved_any_image = True

                if not saved_any_image and raw_goat.get("imageBase64"):
                    dest = os.path.join(candidate, f"{file_prefix}_Face.jpg")
                    self._save_base64_image(raw_goat["imageBase64"], dest)

                synced_count += 1

            # Save owner metadata inside the staged directory
            with open(os.path.join(staging_dir, OWNER_META_FILE), "w", encoding="utf-8") as f:
                json.dump(account, f, indent=2)

            # Atomically replace live Goat_Database with staging directory
            if os.path.exists(abs_db_path):
                backup_dir = os.path.join(
                    parent_dir, f".goat_db_backup_{secrets.token_hex(4)}"
                )
                os.rename(abs_db_path, backup_dir)

            try:
                os.rename(staging_dir, abs_db_path)
                staging_dir = None  # Moved into place successfully
            except Exception:
                # Roll back if moving staging into place fails
                if backup_dir and os.path.exists(backup_dir) and not os.path.exists(abs_db_path):
                    os.rename(backup_dir, abs_db_path)
                    backup_dir = None
                raise

            if backup_dir and os.path.exists(backup_dir):
                shutil.rmtree(backup_dir, ignore_errors=True)

            return account_changed, synced_count

        finally:
            if staging_dir and os.path.exists(staging_dir):
                shutil.rmtree(staging_dir, ignore_errors=True)

    def _save_base64_image(self, b64_string, dest_path):
        try:
            cleaned = str(b64_string).strip()
            if "," in cleaned and cleaned.lower().startswith("data:"):
                cleaned = cleaned.split(",", 1)[1]
            raw_bytes = base64.b64decode(cleaned)
            with Image.open(io.BytesIO(raw_bytes)) as img:
                img.convert("RGB").save(dest_path, format="JPEG", quality=85)
            return True
        except Exception as e:
            print(f"[BLE] Could not decode incoming image for {dest_path}: {e}")
            return False

    # --- DATABASE DELTA PAYLOAD BUILDER (Pi -> Phone) ---
    def _build_goats_payload(self):
        goats = []
        pending_ack_profiles = []
        skipped_count = 0
        total_local_count = 0

        if not os.path.exists(self.db_path):
            return (
                {
                    "syncMode": "delta",
                    "goats": goats,
                    "skippedCount": skipped_count,
                    "totalLocalCount": total_local_count,
                },
                pending_ack_profiles,
            )

        for folder in sorted(os.listdir(self.db_path), reverse=True):
            if folder.startswith("."):
                continue
            folder_path = os.path.join(self.db_path, folder)
            if not os.path.isdir(folder_path):
                continue
            profile_path = os.path.join(folder_path, "profile.json")
            if not os.path.exists(profile_path):
                continue

            try:
                with open(profile_path, "r", encoding="utf-8") as f:
                    raw = json.load(f)

                total_local_count += 1

                # Skip untouched records; missing sync_dirty defaults to dirty for legacy folders
                if raw.get("sync_dirty") is False:
                    skipped_count += 1
                    continue

                rfid = raw.get("id", "Unknown")
                date_saved = raw.get("date_saved", "")
                entry = {
                    "id": rfid,
                    "name": raw.get("name", "Unnamed"),
                    "breed": raw.get("breed", "Unknown"),
                    "weight": raw.get("weight", "0.00 kg"),
                    "sex": raw.get("gender", raw.get("sex", "Unknown")),
                    "age": raw.get("age", "N/A"),
                    "health": raw.get("health", "N/A"),
                    "dateSaved": date_saved,
                }

                if INCLUDE_THUMBNAILS:
                    images_map = self._encode_all_angles(folder_path, rfid)
                    if images_map:
                        entry["images"] = images_map
                        if DUPLICATE_FACE_AS_PRIMARY:
                            # Keep Face (or first available image) as primary thumbnail for compatibility
                            entry["imageBase64"] = images_map.get(
                                "Face", next(iter(images_map.values()))
                            )

                goats.append(entry)
                pending_ack_profiles.append((profile_path, date_saved))
            except Exception as e:
                print(f"[BLE] Skipping unreadable profile {profile_path}: {e}")

        return (
            {
                "syncMode": "delta",
                "goats": goats,
                "skippedCount": skipped_count,
                "totalLocalCount": total_local_count,
            },
            pending_ack_profiles,
        )

    def _encode_all_angles(self, folder_path, rfid):
        """Encodes Face, LeftSide, RightSide, and Rear photos into Base64 strings."""
        encoded = {}
        file_prefix = self._safe_file_prefix(rfid)
        for angle in CAMERA_ANGLES:
            img_path = os.path.join(folder_path, f"{file_prefix}_{angle}.jpg")
            if os.path.exists(img_path):
                b64_str = self._file_to_base64(img_path)
                if b64_str:
                    encoded[angle] = b64_str

        # Fallback if a folder has images that do not match the [RFID]_[Angle].jpg naming
        if not encoded:
            for file in sorted(os.listdir(folder_path)):
                if file.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                    b64_str = self._file_to_base64(os.path.join(folder_path, file))
                    if b64_str:
                        encoded["Face"] = b64_str
                        break

        return encoded

    def _file_to_base64(self, img_path):
        resample = getattr(Image, "Resampling", Image).LANCZOS
        use_webp = USE_WEBP and WEBP_AVAILABLE
        try:
            with Image.open(img_path) as src:
                base_img = src.convert("RGB")
                raw_bytes = None

                for max_size in IMAGE_SIZE_LADDER:
                    img = base_img.copy()
                    img.thumbnail(max_size, resample)

                    for quality in IMAGE_QUALITY_LADDER:
                        buf = io.BytesIO()
                        if use_webp:
                            img.save(buf, format="WEBP", quality=quality, method=WEBP_METHOD)
                        else:
                            img.save(buf, format="JPEG", quality=quality, optimize=True)
                        raw_bytes = buf.getvalue()
                        if len(raw_bytes) <= MAX_THUMBNAIL_BYTES:
                            return base64.b64encode(raw_bytes).decode("ascii")

                # Last resort: send the smallest generated image rather than dropping the angle
                if raw_bytes:
                    return base64.b64encode(raw_bytes).decode("ascii")
        except Exception as e:
            print(f"[BLE] Thumbnail skipped for {img_path}: {e}")

        return None