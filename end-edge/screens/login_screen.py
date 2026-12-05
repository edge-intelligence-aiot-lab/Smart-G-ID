# screens/login_screen.py
import json
import tkinter as tk
import customtkinter as ctk
from qr_helper import make_qr_pil_image
from PIL import Image
from config import BG_LIGHT


class LoginScreen(ctk.CTkFrame):
    """Full-screen CustomTkinter login screen powered by BLE QR handshake."""

    CARD_BG = "#FFFFFF"
    TEXT_PRIMARY = "#111827"
    TEXT_SECONDARY = "#4B5563"
    ACCENT_BG = "#2563EB"
    ACCENT_HOVER = "#1D4ED8"
    STATUS_IDLE_BG = "#E5E7EB"
    STATUS_IDLE_FG = "#1F2937"
    STATUS_BUSY_BG = "#DBEAFE"
    STATUS_BUSY_FG = "#1E40AF"
    STATUS_OK_BG = "#DCFCE7"
    STATUS_OK_FG = "#166534"
    STATUS_ERR_BG = "#FEE2E2"
    STATUS_ERR_FG = "#991B1B"

    def __init__(self, parent, controller, qr_size=260, allow_dev_bypass=False):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        self.qr_size = qr_size
        self.allow_dev_bypass = allow_dev_bypass

        self._qr_ctk_image = None
        self._retry_job = None
        self._transition_job = None
        self._retry_count = 0
        self._is_active = False

        self._build_ui()

    def _build_ui(self):
        card = ctk.CTkFrame(
            self,
            fg_color=self.CARD_BG,
            corner_radius=18,
            border_width=1,
            border_color="#E5E7EB",
        )
        card.place(relx=0.5, rely=0.5, anchor="center")

        # --- Left column: QR code ---
        left_col = ctk.CTkFrame(card, fg_color="transparent")
        left_col.grid(row=0, column=0, padx=(32, 24), pady=32, sticky="ns")

        qr_box = ctk.CTkFrame(
            left_col,
            fg_color="#FFFFFF",
            corner_radius=12,
            border_width=2,
            border_color="#E5E7EB",
        )
        qr_box.pack(pady=(0, 10))

        self.qr_label = ctk.CTkLabel(
            qr_box,
            text="Starting\nBluetooth...",
            font=ctk.CTkFont(size=16, weight="bold"),
            text_color=self.TEXT_SECONDARY,
            width=self.qr_size,
            height=self.qr_size,
        )
        self.qr_label.pack(padx=12, pady=12)

        self.device_label = ctk.CTkLabel(
            left_col,
            text="Bluetooth: Initializing...",
            font=ctk.CTkFont(size=12),
            text_color=self.TEXT_SECONDARY,
        )
        self.device_label.pack()

        # --- Right column: Instructions, status, actions ---
        right_col = ctk.CTkFrame(card, fg_color="transparent", width=380)
        right_col.grid(row=0, column=1, padx=(12, 36), pady=32, sticky="nsew")

        ctk.CTkLabel(
            right_col,
            text="Kiosk Login",
            font=ctk.CTkFont(size=28, weight="bold"),
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(fill="x", pady=(4, 10))

        ctk.CTkLabel(
            right_col,
            text=(
                "1. Open the Goat Manager app on your phone.\n"
                "2. Tap 'Login to Kiosk' and scan this QR code.\n"
                "3. Keep your phone close while your account\n"
                "    and goat list sync to this terminal."
            ),
            font=ctk.CTkFont(size=15),
            text_color=self.TEXT_SECONDARY,
            justify="left",
            anchor="w",
        ).pack(fill="x", pady=(0, 22))

        self.status_box = ctk.CTkFrame(
            right_col,
            fg_color=self.STATUS_IDLE_BG,
            corner_radius=10,
        )
        self.status_box.pack(fill="x", pady=(0, 22))

        self.status_label = ctk.CTkLabel(
            self.status_box,
            text="Initializing Bluetooth...",
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color=self.STATUS_IDLE_FG,
            wraplength=340,
            justify="left",
            anchor="w",
        )
        self.status_label.pack(fill="x", padx=16, pady=12)

        btn_row = ctk.CTkFrame(right_col, fg_color="transparent")
        btn_row.pack(fill="x")

        self.refresh_btn = ctk.CTkButton(
            btn_row,
            text="Refresh QR Code",
            font=ctk.CTkFont(size=15, weight="bold"),
            fg_color=self.ACCENT_BG,
            hover_color=self.ACCENT_HOVER,
            height=44,
            corner_radius=10,
            command=self.refresh_qr,
        )
        self.refresh_btn.pack(side="left")

        if self.allow_dev_bypass:
            ctk.CTkButton(
                btn_row,
                text="Offline Dev Login",
                font=ctk.CTkFont(size=13),
                fg_color="#E5E7EB",
                hover_color="#D1D5DB",
                text_color="#1F2937",
                height=44,
                corner_radius=10,
                command=self._dev_bypass,
            ).pack(side="right", padx=(12, 0))

    # --- SCREEN LIFECYCLE HOOKS (Called by SmartScaleApp.show_frame) ---
    def on_show(self):
        self._cancel_jobs()
        self._is_active = True
        self._retry_count = 0
        self.refresh_btn.configure(state="normal")
        self._begin_ble_login()

    def on_hide(self):
        self._is_active = False
        self._cancel_jobs()
        if self.controller.ble_server:
            self.controller.ble_server.stop_session()

    def refresh_qr(self):
        self._set_status(
            "Generating new QR code...", self.STATUS_IDLE_BG, self.STATUS_IDLE_FG
        )
        self.on_show()

    def _cancel_jobs(self):
        for attr in ("_retry_job", "_transition_job"):
            job = getattr(self, attr, None)
            if job is not None:
                try:
                    self.after_cancel(job)
                except tk.TclError:
                    pass
                setattr(self, attr, None)

    def _begin_ble_login(self):
        if not self._is_active:
            return

        ble = self.controller.ble_server
        payload = ble.start_login_session(
            status_callback=self._on_ble_status_threadsafe,
            complete_callback=self._on_ble_complete_threadsafe,
        )

        if not payload:
            if self._retry_count < 10 and not ble.last_error:
                self._retry_count += 1
                self._set_status(
                    "Starting Bluetooth adapter...",
                    self.STATUS_IDLE_BG,
                    self.STATUS_IDLE_FG,
                )
                self._retry_job = self.after(500, self._begin_ble_login)
                return

            err = ble.last_error or "Bluetooth adapter unavailable."
            self._set_status(f"BLE Error: {err}", self.STATUS_ERR_BG, self.STATUS_ERR_FG)
            self.device_label.configure(text="Bluetooth: Offline")
            self.qr_label.configure(image=None, text="Bluetooth\nUnavailable")
            return

        self._render_qr(payload)
        self.device_label.configure(
            text=f"{payload.get('deviceId', 'GoatPi')}  |  {payload.get('mac', '')}"
        )
        self._set_status(
            "Waiting for phone scan...", self.STATUS_IDLE_BG, self.STATUS_IDLE_FG
        )

    def _render_qr(self, payload):
        qr_text = json.dumps(payload, separators=(",", ":"))
        img = make_qr_pil_image(qr_text, box_size=8, border=2)

        resample = getattr(Image, "Resampling", Image).NEAREST
        img = img.resize((self.qr_size, self.qr_size), resample)

        self._qr_ctk_image = ctk.CTkImage(
            light_image=img, dark_image=img, size=(self.qr_size, self.qr_size)
        )
        self.qr_label.configure(image=self._qr_ctk_image, text="")

    # --- THREAD-SAFE BLE CALLBACKS ---
    def _safe_after(self, delay_ms, fn, *args):
        try:
            if self.winfo_exists():
                return self.after(delay_ms, lambda: fn(*args))
        except tk.TclError:
            pass
        return None

    def _on_ble_status_threadsafe(self, message):
        self._safe_after(0, self._handle_status, message)

    def _on_ble_complete_threadsafe(self, result):
        self._safe_after(0, self._handle_login_complete, result)

    def _handle_status(self, message):
        if not self._is_active:
            return

        lower = message.lower()
        if "welcome" in lower or "complete" in lower:
            self._set_status(message, self.STATUS_OK_BG, self.STATUS_OK_FG)
        elif any(w in lower for w in ("error", "invalid", "too large", "disconnected")):
            self._set_status(message, self.STATUS_ERR_BG, self.STATUS_ERR_FG)
        elif any(w in lower for w in ("authenticating", "connected", "receiving", "updating")):
            self._set_status(message, self.STATUS_BUSY_BG, self.STATUS_BUSY_FG)
        else:
            self._set_status(message, self.STATUS_IDLE_BG, self.STATUS_IDLE_FG)

    def _handle_login_complete(self, result):
        if not self._is_active:
            return

        self._is_active = False
        self.refresh_btn.configure(state="disabled")

        account = result.get("account", {})
        name = account.get("name") or account.get("email") or account.get("id") or "User"
        count = result.get("syncedCount", 0)
        self._set_status(
            f"Logged in as {name} ({count} goat{'s' if count != 1 else ''} loaded)",
            self.STATUS_OK_BG,
            self.STATUS_OK_FG,
        )

        self._transition_job = self._safe_after(800, self._finish_login, result)

    def _finish_login(self, result):
        self._transition_job = None
        self.controller.on_login_success(result)

    def _set_status(self, text, bg_color, fg_color):
        self.status_box.configure(fg_color=bg_color)
        self.status_label.configure(text=text, text_color=fg_color)

    def _dev_bypass(self):
        self.on_hide()
        self.controller.on_login_success(
            {
                "account": {"id": "dev_local", "name": "Dev Account", "email": "dev@local"},
                "goats": [],
                "accountChanged": False,
                "syncedCount": 0,
            }
        )