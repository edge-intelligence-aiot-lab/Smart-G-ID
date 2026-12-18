# screens/login_screen.py
import json
import tkinter as tk
import customtkinter as ctk
from PIL import Image
from qr_helper import make_qr_pil_image


class LoginScreen(ctk.CTkFrame):
    """Full-screen CustomTkinter login screen powered by BLE QR handshake."""

    # Shared High-Contrast Agri-Tech Palette (matches all updated kiosk screens)
    CANVAS_BG = "#F1F5F9"
    HEADER_BG = "#FFFFFF"
    HEADER_BORDER = "#CBD5E1"
    SURFACE_BG = "#FFFFFF"
    SUBTLE_BG = "#F8FAFC"
    CARD_BORDER = "#E2E8F0"
    TEXT_PRIMARY = "#0F172A"
    TEXT_SECONDARY = "#334155"
    TEXT_MUTED = "#64748B"

    BRAND_TEAL = "#0D9488"
    BRAND_TEAL_HOVER = "#0F766E"
    BRAND_TEAL_SOFT = "#F0FDFA"
    BRAND_TEAL_BORDER = "#99F6E4"

    STATUS_IDLE_BG = "#F8FAFC"
    STATUS_IDLE_BORDER = "#E2E8F0"
    STATUS_IDLE_HDR = "#64748B"
    STATUS_IDLE_FG = "#0F172A"

    STATUS_BUSY_BG = "#F0FDFA"
    STATUS_BUSY_BORDER = "#99F6E4"
    STATUS_BUSY_HDR = "#0D9488"
    STATUS_BUSY_FG = "#0F766E"

    STATUS_OK_BG = "#ECFDF5"
    STATUS_OK_BORDER = "#A7F3D0"
    STATUS_OK_HDR = "#059669"
    STATUS_OK_FG = "#065F46"

    STATUS_ERR_BG = "#FEE2E2"
    STATUS_ERR_BORDER = "#EF4444"
    STATUS_ERR_HDR = "#DC2626"
    STATUS_ERR_FG = "#B91C1C"

    TIMER_IDLE_BG = "#EEF2FF"
    TIMER_IDLE_BORDER = "#6366F1"
    TIMER_IDLE_HDR = "#4338CA"
    TIMER_IDLE_FG = "#1E1B4B"

    def __init__(self, parent, controller, qr_size=260, allow_dev_bypass=False):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller
        self.qr_size = qr_size
        self.allow_dev_bypass = allow_dev_bypass
        self.is_testing = bool(getattr(self.controller, "testing", False))

        self.qr_label = None
        self._qr_ctk_image = None
        self._retry_job = None
        self._transition_job = None
        self._timer_job = None
        self._retry_count = 0
        self._is_active = False

        # Test-mode UI widgets (created only when TESTING = True)
        self.timer_box = None
        self.timer_hdr_label = None
        self.timer_val_label = None

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.section_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.card_heading_font = ctk.CTkFont(family="Arial", size=20, weight="bold")
        self.step_num_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.step_text_font = ctk.CTkFont(family="Arial", size=14)
        self.status_val_font = ctk.CTkFont(family="Arial", size=16, weight="bold")
        self.meta_font = ctk.CTkFont(family="Courier", size=12, weight="bold")
        self.timer_hdr_font = ctk.CTkFont(family="Arial", size=10, weight="bold")
        self.timer_val_font = ctk.CTkFont(family="Courier", size=13, weight="bold")
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.qr_msg_font = ctk.CTkFont(family="Arial", size=15, weight="bold")

        self._build_ui()

    def _build_ui(self):
        # --- High-Contrast Top Navigation Bar ---
        header = ctk.CTkFrame(
            self,
            height=84,
            corner_radius=0,
            fg_color=self.HEADER_BG,
        )
        header.pack(fill="x", side="top")
        header.pack_propagate(False)

        ctk.CTkFrame(
            self,
            height=2,
            corner_radius=0,
            fg_color=self.HEADER_BORDER,
        ).pack(fill="x", side="top")

        # Left: Accent bar + Terminal Title & Subtitle
        title_box = ctk.CTkFrame(header, fg_color="transparent")
        title_box.pack(side="left", fill="y", padx=(20, 10), pady=16)

        ctk.CTkFrame(
            title_box,
            width=4,
            corner_radius=2,
            fg_color=self.BRAND_TEAL,
        ).pack(side="left", fill="y", padx=(0, 12), pady=2)

        text_col = ctk.CTkFrame(title_box, fg_color="transparent")
        text_col.pack(side="left", fill="y")

        ctk.CTkLabel(
            text_col,
            text="Smart G-ID",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        ctk.CTkLabel(
            text_col,
            text="Kiosk Login  |  Bluetooth QR Authentication",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        ).pack(anchor="w", pady=(2, 0))

        # Right: Testing-Only Live BLE/QR Handoff Timer Badge
        if self.is_testing:
            self.timer_box = ctk.CTkFrame(
                header,
                height=56,
                corner_radius=10,
                fg_color=self.TIMER_IDLE_BG,
                border_width=1,
                border_color=self.TIMER_IDLE_BORDER,
            )
            self.timer_box.pack(side="right", padx=(10, 20), pady=14)
            self.timer_box.pack_propagate(False)

            timer_inner = ctk.CTkFrame(self.timer_box, fg_color="transparent")
            timer_inner.pack(expand=True, fill="both", padx=14, pady=6)

            self.timer_hdr_label = ctk.CTkLabel(
                timer_inner,
                text="TEST MODE  •  LOGIN HANDOFF TIMER",
                font=self.timer_hdr_font,
                text_color=self.TIMER_IDLE_HDR,
                anchor="w",
            )
            self.timer_hdr_label.pack(anchor="w")

            self.timer_val_label = ctk.CTkLabel(
                timer_inner,
                text="QR Wait: 00.0s  |  BLE: 0.00s",
                font=self.timer_val_font,
                text_color=self.TIMER_IDLE_FG,
                anchor="w",
            )
            self.timer_val_label.pack(anchor="w", pady=(2, 0))

        # --- Main Two-Column Body ---
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(expand=True, fill="both", padx=20, pady=16)

        # Left Card: QR Code & Bluetooth Adapter Info
        qr_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        qr_card.pack(side="left", fill="y", padx=(0, 16))

        qr_inner = ctk.CTkFrame(qr_card, fg_color="transparent")
        qr_inner.pack(expand=True, padx=26, pady=18)

        ctk.CTkLabel(
            qr_inner,
            text="LOGIN QR CODE",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(pady=(0, 10))

        box_dim = self.qr_size + 24
        self.qr_box = ctk.CTkFrame(
            qr_inner,
            width=box_dim,
            height=box_dim,
            fg_color="#FFFFFF",
            corner_radius=12,
            border_width=2,
            border_color=self.CARD_BORDER,
        )
        self.qr_box.pack(pady=(0, 14))
        self.qr_box.pack_propagate(False)

        self._set_qr_display(text="Starting\nBluetooth...")

        device_box = ctk.CTkFrame(
            qr_inner,
            width=box_dim,
            height=46,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        device_box.pack()
        device_box.pack_propagate(False)

        self.device_label = ctk.CTkLabel(
            device_box,
            text="Bluetooth: Initializing...",
            font=self.meta_font,
            text_color=self.TEXT_SECONDARY,
        )
        self.device_label.pack(expand=True, padx=10)

        # Right Card: Instructions, Authentication Status & Actions
        info_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        info_card.pack(side="left", expand=True, fill="both")

        info_inner = ctk.CTkFrame(info_card, fg_color="transparent")
        info_inner.pack(expand=True, fill="both", padx=26, pady=22)

        ctk.CTkLabel(
            info_inner,
            text="Scan with Goat Manager App",
            font=self.card_heading_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(fill="x", pady=(0, 14))

        steps = [
            "Open the Goat Manager app on your phone.",
            "Tap 'Login to Kiosk' and scan this QR code.",
            "Keep your phone close while your account and goat list sync to this terminal.",
        ]
        for idx, text in enumerate(steps, start=1):
            row = ctk.CTkFrame(info_inner, fg_color="transparent")
            row.pack(fill="x", pady=6)

            badge = ctk.CTkFrame(
                row,
                width=28,
                height=28,
                corner_radius=14,
                fg_color=self.BRAND_TEAL_SOFT,
                border_width=1,
                border_color=self.BRAND_TEAL_BORDER,
            )
            badge.pack(side="left", padx=(0, 12), anchor="n")
            badge.pack_propagate(False)

            ctk.CTkLabel(
                badge,
                text=str(idx),
                font=self.step_num_font,
                text_color=self.BRAND_TEAL_HOVER,
            ).pack(expand=True)

            ctk.CTkLabel(
                row,
                text=text,
                font=self.step_text_font,
                text_color=self.TEXT_SECONDARY,
                anchor="w",
                justify="left",
                wraplength=500,
            ).pack(side="left", fill="x", expand=True)

        # Status Readout Box
        self.status_box = ctk.CTkFrame(
            info_inner,
            height=96,
            corner_radius=12,
            fg_color=self.STATUS_IDLE_BG,
            border_width=2,
            border_color=self.STATUS_IDLE_BORDER,
        )
        self.status_box.pack(fill="x", pady=(20, 18))
        self.status_box.pack_propagate(False)

        self.status_hdr_lbl = ctk.CTkLabel(
            self.status_box,
            text="AUTHENTICATION STATUS",
            font=self.section_font,
            text_color=self.STATUS_IDLE_HDR,
        )
        self.status_hdr_lbl.pack(pady=(14, 0))

        self.status_label = ctk.CTkLabel(
            self.status_box,
            text="Initializing Bluetooth...",
            font=self.status_val_font,
            text_color=self.STATUS_IDLE_FG,
            wraplength=520,
            justify="center",
        )
        self.status_label.pack(expand=True, padx=16, pady=(0, 10))

        # Action Buttons
        btn_row = ctk.CTkFrame(info_inner, fg_color="transparent")
        btn_row.pack(side="bottom", fill="x")

        self.refresh_btn = ctk.CTkButton(
            btn_row,
            text="Refresh QR Code",
            width=190,
            height=48,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.refresh_qr,
        )
        self.refresh_btn.pack(side="left")

        if self.allow_dev_bypass:
            ctk.CTkButton(
                btn_row,
                text="Offline Dev Login",
                width=170,
                height=48,
                corner_radius=10,
                font=self.btn_font,
                fg_color="#F1F5F9",
                hover_color="#E2E8F0",
                text_color=self.TEXT_PRIMARY,
                border_width=1,
                border_color="#94A3B8",
                command=self._dev_bypass,
            ).pack(side="right", padx=(12, 0))

    def _set_qr_display(self, ctk_img=None, text="", is_error=False):
        if self.qr_label is not None:
            self.qr_label.destroy()
            self.qr_label = None

        self._qr_ctk_image = ctk_img
        if ctk_img is not None:
            self.qr_label = ctk.CTkLabel(self.qr_box, text="", image=ctk_img)
        else:
            self.qr_label = ctk.CTkLabel(
                self.qr_box,
                text=text,
                font=self.qr_msg_font,
                text_color=self.STATUS_ERR_FG if is_error else self.TEXT_MUTED,
                justify="center",
                wraplength=self.qr_size - 20,
            )
        self.qr_label.pack(expand=True, fill="both", padx=12, pady=12)

    # --- SCREEN LIFECYCLE HOOKS (Called by SmartScaleApp.show_frame) ---
    def on_show(self):
        self._cancel_jobs()
        self._is_active = True
        self._retry_count = 0
        self.refresh_btn.configure(state="normal")
        if self.is_testing:
            self._set_timer_display(
                "TEST MODE  •  LOGIN HANDOFF TIMER",
                "Starting BLE...",
                self.TIMER_IDLE_BG,
                self.TIMER_IDLE_BORDER,
                self.TIMER_IDLE_HDR,
                self.TIMER_IDLE_FG,
            )
        self._begin_ble_login()

    def on_hide(self):
        self._is_active = False
        self._cancel_jobs()
        if self.controller.ble_server:
            self.controller.ble_server.stop_session()

    def refresh_qr(self):
        self._set_status(
            "Generating new QR code...",
            self.STATUS_IDLE_BG,
            self.STATUS_IDLE_FG,
            self.STATUS_IDLE_BORDER,
            self.STATUS_IDLE_HDR,
        )
        self.on_show()

    def _cancel_jobs(self):
        for attr in ("_retry_job", "_transition_job", "_timer_job"):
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
                    self.STATUS_IDLE_BORDER,
                    self.STATUS_IDLE_HDR,
                )
                self._retry_job = self.after(500, self._begin_ble_login)
                return

            err = ble.last_error or "Bluetooth adapter unavailable."
            self._set_status(
                f"BLE Error: {err}",
                self.STATUS_ERR_BG,
                self.STATUS_ERR_FG,
                self.STATUS_ERR_BORDER,
                self.STATUS_ERR_HDR,
            )
            self.device_label.configure(text="Bluetooth: Offline")
            self._set_qr_display(text="Bluetooth\nUnavailable", is_error=True)
            return

        self._render_qr(payload)
        self.device_label.configure(
            text=f"{payload.get('deviceId', 'GoatPi')}  |  {payload.get('mac', '')}"
        )
        self._set_status(
            "Waiting for phone scan...",
            self.STATUS_IDLE_BG,
            self.STATUS_IDLE_FG,
            self.STATUS_IDLE_BORDER,
            self.STATUS_IDLE_HDR,
        )
        if self.is_testing:
            self._poll_timing()

    def _render_qr(self, payload):
        qr_text = json.dumps(payload, separators=(",", ":"))
        img = make_qr_pil_image(qr_text, box_size=8, border=2)

        resample = getattr(Image, "Resampling", Image).NEAREST
        img = img.resize((self.qr_size, self.qr_size), resample)

        ctk_img = ctk.CTkImage(
            light_image=img, dark_image=img, size=(self.qr_size, self.qr_size)
        )
        self._set_qr_display(ctk_img=ctk_img)

    # --- TESTING-ONLY LIVE TIMER POLLING ---
    def _set_timer_display(self, header_text, value_text, bg, border, hdr_fg, val_fg):
        if not self.is_testing or self.timer_box is None:
            return
        self.timer_box.configure(fg_color=bg, border_color=border)
        self.timer_hdr_label.configure(text=header_text, text_color=hdr_fg)
        self.timer_val_label.configure(text=value_text, text_color=val_fg)

    def _poll_timing(self):
        if not self.is_testing or not self._is_active:
            self._timer_job = None
            return

        ble = self.controller.ble_server
        if ble and hasattr(ble, "get_timing_snapshot"):
            snap = ble.get_timing_snapshot()
            if snap.get("active") and snap.get("mode") == "login":
                phase = snap.get("phase", "waiting_scan")
                sess_s = snap.get("session_elapsed_s", 0.0)
                ble_s = snap.get("handoff_elapsed_s", 0.0)
                kb = snap.get("payload_bytes", 0) / 1024.0

                if phase in ("authenticated", "receiving", "applying"):
                    stage = phase.upper()
                    self._set_timer_display(
                        f"TEST MODE  •  LOGIN {stage}",
                        f"BLE: {ble_s:5.2f}s  |  {kb:5.1f} KB  |  Total: {sess_s:5.1f}s",
                        self.STATUS_BUSY_BG,
                        self.STATUS_BUSY_BORDER,
                        self.STATUS_BUSY_HDR,
                        self.STATUS_BUSY_FG,
                    )
                else:
                    self._set_timer_display(
                        "TEST MODE  •  LOGIN HANDOFF TIMER",
                        f"QR Wait: {sess_s:5.1f}s  |  BLE: 0.00s",
                        self.TIMER_IDLE_BG,
                        self.TIMER_IDLE_BORDER,
                        self.TIMER_IDLE_HDR,
                        self.TIMER_IDLE_FG,
                    )

        self._timer_job = self._safe_after(100, self._poll_timing)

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
            self._set_status(
                message,
                self.STATUS_OK_BG,
                self.STATUS_OK_FG,
                self.STATUS_OK_BORDER,
                self.STATUS_OK_HDR,
            )
        elif any(w in lower for w in ("error", "invalid", "too large", "disconnected")):
            self._set_status(
                message,
                self.STATUS_ERR_BG,
                self.STATUS_ERR_FG,
                self.STATUS_ERR_BORDER,
                self.STATUS_ERR_HDR,
            )
        elif any(
            w in lower
            for w in ("authenticating", "connected", "receiving", "updating", "replacing")
        ):
            self._set_status(
                message,
                self.STATUS_BUSY_BG,
                self.STATUS_BUSY_FG,
                self.STATUS_BUSY_BORDER,
                self.STATUS_BUSY_HDR,
            )
        else:
            self._set_status(
                message,
                self.STATUS_IDLE_BG,
                self.STATUS_IDLE_FG,
                self.STATUS_IDLE_BORDER,
                self.STATUS_IDLE_HDR,
            )

    def _handle_login_complete(self, result):
        if not self._is_active:
            return

        self._is_active = False
        self._cancel_jobs()
        self.refresh_btn.configure(state="disabled")

        account = result.get("account", {})
        name = (
            account.get("name")
            or account.get("email")
            or account.get("id")
            or "User"
        )
        count = result.get("syncedCount", 0)
        self._set_status(
            f"Logged in as {name} ({count} goat{'s' if count != 1 else ''} loaded)",
            self.STATUS_OK_BG,
            self.STATUS_OK_FG,
            self.STATUS_OK_BORDER,
            self.STATUS_OK_HDR,
        )

        if self.is_testing:
            timing = result.get("timing") or getattr(
                self.controller.ble_server, "last_timing", None
            )
            if timing:
                trial = timing.get("trial", 0)
                pure_s = timing.get("pure_ble_handoff_s", 0.0)
                rx_s = timing.get("ble_transfer_s", 0.0)
                db_s = timing.get("prep_or_apply_s", 0.0)
                qr_s = timing.get("qr_to_auth_s", 0.0)
                self._set_timer_display(
                    f"LOGIN DONE (TRIAL #{trial})  •  LOGGED TO CSV",
                    f"BLE: {pure_s:.2f}s  |  RX: {rx_s:.2f}s  |  DB: {db_s:.2f}s  |  QR: {qr_s:.2f}s",
                    self.STATUS_OK_BG,
                    self.STATUS_OK_BORDER,
                    self.STATUS_OK_HDR,
                    self.STATUS_OK_FG,
                )

        delay_ms = 2500 if self.is_testing else 800
        self._transition_job = self._safe_after(delay_ms, self._finish_login, result)

    def _finish_login(self, result):
        self._transition_job = None
        self.controller.on_login_success(result)

    def _set_status(
        self,
        text,
        bg_color,
        fg_color,
        border_color=None,
        hdr_color=None,
    ):
        self.status_box.configure(
            fg_color=bg_color,
            border_color=border_color or self.CARD_BORDER,
        )
        self.status_hdr_lbl.configure(text_color=hdr_color or fg_color)
        self.status_label.configure(text=text, text_color=fg_color)

    def _dev_bypass(self):
        self.on_hide()
        self.controller.on_login_success(
            {
                "account": {
                    "id": "dev_local",
                    "name": "Dev Account",
                    "email": "dev@local",
                },
                "goats": [],
                "accountChanged": False,
                "syncedCount": 0,
            }
        )