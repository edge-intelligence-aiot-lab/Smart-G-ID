# screens/sync_qr_screen.py
import json
import queue
import tkinter as tk
import customtkinter as ctk
from qr_helper import make_qr_pil_image


class SyncQrScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches all updated screens)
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

    SUCCESS_BG = "#ECFDF5"
    SUCCESS_BORDER = "#A7F3D0"
    SUCCESS_LABEL = "#059669"
    SUCCESS_TEXT = "#065F46"

    ERROR_BG = "#FEE2E2"
    ERROR_BORDER = "#EF4444"
    ERROR_TEXT = "#B91C1C"

    TIMER_IDLE_BG = "#EEF2FF"
    TIMER_IDLE_BORDER = "#6366F1"
    TIMER_IDLE_HDR = "#4338CA"
    TIMER_IDLE_FG = "#1E1B4B"

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller
        self.is_testing = bool(getattr(self.controller, "testing", False))

        self.qr_label = None
        self.qr_ctk_img = None
        self._auto_return_job = None
        self._ui_poll_job = None
        self._ui_queue = queue.Queue()
        self._is_visible = False
        self._sync_completed = False
        self._poll_tick = 0

        # Test-mode UI widgets (created only when TESTING = True)
        self.timer_box = None
        self.timer_hdr_label = None
        self.timer_val_label = None

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.section_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.card_heading_font = ctk.CTkFont(family="Arial", size=20, weight="bold")
        self.step_num_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.step_text_font = ctk.CTkFont(family="Arial", size=14)
        self.status_val_font = ctk.CTkFont(family="Arial", size=18, weight="bold")
        self.meta_font = ctk.CTkFont(family="Courier", size=12, weight="bold")
        self.timer_hdr_font = ctk.CTkFont(family="Arial", size=10, weight="bold")
        self.timer_val_font = ctk.CTkFont(family="Courier", size=12, weight="bold")
        self.qr_err_font = ctk.CTkFont(family="Arial", size=14, weight="bold")

        self.setup_ui()

    def setup_ui(self):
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

        # Left: Back button (stops BLE session before returning home)
        ctk.CTkButton(
            header,
            text="← Back",
            width=102,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#F1F5F9",
            hover_color="#E2E8F0",
            text_color=self.TEXT_PRIMARY,
            border_width=1,
            border_color="#94A3B8",
            command=self.on_cancel,
        ).pack(side="left", padx=(20, 16), pady=20)

        # Left: Accent bar + Title & subtitle
        title_box = ctk.CTkFrame(header, fg_color="transparent")
        title_box.pack(side="left", fill="y", pady=16)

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
            text="Sync to Mobile App",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        ctk.CTkLabel(
            text_col,
            text="Bluetooth inventory transfer via QR pairing",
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
            timer_inner.pack(expand=True, fill="both", padx=12, pady=6)

            self.timer_hdr_label = ctk.CTkLabel(
                timer_inner,
                text="TEST MODE  •  SYNC HANDOFF TIMER",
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

        # Left Card: QR Pairing Code
        qr_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        qr_card.pack(side="left", fill="y", padx=(0, 16))

        qr_inner = ctk.CTkFrame(qr_card, fg_color="transparent")
        qr_inner.pack(expand=True, padx=22, pady=18)

        ctk.CTkLabel(
            qr_inner,
            text="PAIRING QR CODE",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(pady=(0, 10))

        # Keep pure white surface and fixed 336x336 size for sharp quiet-zone scanning
        self.qr_container = ctk.CTkFrame(
            qr_inner,
            width=336,
            height=336,
            fg_color="#FFFFFF",
            corner_radius=12,
            border_width=2,
            border_color=self.CARD_BORDER,
        )
        self.qr_container.pack()
        self.qr_container.pack_propagate(False)

        ctk.CTkLabel(
            qr_inner,
            text="Point phone camera at code to pair",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
        ).pack(pady=(10, 0))

        # Right Card: Instructions, Connection Status & Adapter Details
        info_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        info_card.pack(side="left", expand=True, fill="both")

        info_inner = ctk.CTkFrame(info_card, fg_color="transparent")
        info_inner.pack(expand=True, fill="both", padx=24, pady=20)

        ctk.CTkLabel(
            info_inner,
            text="Scan with Goat Companion App",
            font=self.card_heading_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(fill="x", pady=(0, 14))

        # Numbered Steps
        steps = [
            "Open the Goat Companion app on your phone.",
            "Tap 'Sync from Terminal' and scan this QR code.",
            "Keep your phone near the kiosk until transfer completes.",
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
            badge.pack(side="left", padx=(0, 12))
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
                wraplength=460,
            ).pack(side="left", fill="x", expand=True)

        # Connection Status Readout Banner
        self.status_box = ctk.CTkFrame(
            info_inner,
            height=100,
            corner_radius=12,
            fg_color=self.BRAND_TEAL_SOFT,
            border_width=2,
            border_color=self.BRAND_TEAL_BORDER,
        )
        self.status_box.pack(fill="x", pady=(20, 16))
        self.status_box.pack_propagate(False)

        self.status_hdr_lbl = ctk.CTkLabel(
            self.status_box,
            text="CONNECTION STATUS",
            font=self.section_font,
            text_color=self.BRAND_TEAL,
        )
        self.status_hdr_lbl.pack(pady=(14, 0))

        self.status_label = ctk.CTkLabel(
            self.status_box,
            text="Starting Bluetooth...",
            font=self.status_val_font,
            text_color=self.BRAND_TEAL_HOVER,
            justify="center",
            wraplength=480,
        )
        self.status_label.pack(expand=True, padx=16, pady=(0, 10))

        # Device / Adapter Metadata Footer Box
        meta_box = ctk.CTkFrame(
            info_inner,
            height=64,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        meta_box.pack(side="bottom", fill="x")
        meta_box.pack_propagate(False)

        ctk.CTkLabel(
            meta_box,
            text="BLUETOOTH ADAPTER",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        ).pack(fill="x", padx=14, pady=(10, 2))

        self.meta_label = ctk.CTkLabel(
            meta_box,
            text="Initializing adapter...",
            font=self.meta_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
            wraplength=490,
        )
        self.meta_label.pack(fill="x", padx=14)

    def _set_qr_widget(self, ctk_img=None, fallback_text=""):
        if self.qr_label is not None:
            self.qr_label.destroy()
            self.qr_label = None

        self.qr_ctk_img = ctk_img
        if ctk_img is not None:
            self.qr_label = ctk.CTkLabel(self.qr_container, text="", image=ctk_img)
        else:
            self.qr_label = ctk.CTkLabel(
                self.qr_container,
                text=fallback_text,
                font=self.qr_err_font,
                text_color=self.ERROR_TEXT,
                justify="center",
                wraplength=280,
            )
        self.qr_label.pack(expand=True, fill="both", padx=8, pady=8)

    # --- TESTING-ONLY LIVE TIMER DISPLAY ---
    def _set_timer_display(self, header_text, value_text, bg, border, hdr_fg, val_fg):
        if not self.is_testing or self.timer_box is None:
            return
        self.timer_box.configure(fg_color=bg, border_color=border)
        self.timer_hdr_label.configure(text=header_text, text_color=hdr_fg)
        self.timer_val_label.configure(text=value_text, text_color=val_fg)

    def _update_live_timer(self):
        if not self.is_testing or self._sync_completed:
            return

        ble = self.controller.ble_server
        if not ble or not hasattr(ble, "get_timing_snapshot"):
            return

        snap = ble.get_timing_snapshot()
        if not snap.get("active") or snap.get("mode") != "sync":
            return

        phase = snap.get("phase", "waiting_scan")
        sess_s = snap.get("session_elapsed_s", 0.0)
        ble_s = snap.get("handoff_elapsed_s", 0.0)
        kb = snap.get("payload_bytes", 0) / 1024.0
        sent = snap.get("goats", 0)
        skipped = snap.get("skipped_goats", 0)

        if phase in ("authenticated", "streaming", "waiting_ack"):
            stage = phase.replace("_", " ").upper()
            if phase in ("streaming", "waiting_ack"):
                delta_tag = f" ({sent} SENT, {skipped} SKIP)"
            else:
                delta_tag = ""
            self._set_timer_display(
                f"TEST MODE  •  SYNC {stage}{delta_tag}",
                f"BLE: {ble_s:5.2f}s  |  {kb:5.1f} KB  |  Total: {sess_s:5.1f}s",
                self.BRAND_TEAL_SOFT,
                self.BRAND_TEAL_BORDER,
                self.BRAND_TEAL,
                self.BRAND_TEAL_HOVER,
            )
        else:
            self._set_timer_display(
                "TEST MODE  •  SYNC HANDOFF TIMER",
                f"QR Wait: {sess_s:5.1f}s  |  BLE: 0.00s",
                self.TIMER_IDLE_BG,
                self.TIMER_IDLE_BORDER,
                self.TIMER_IDLE_HDR,
                self.TIMER_IDLE_FG,
            )

    def _show_completed_timing(self, timing):
        if not self.is_testing:
            return
        if not timing:
            timing = getattr(self.controller.ble_server, "last_timing", None)
        if not timing:
            return

        trial = timing.get("trial", 0)
        sent = timing.get("goats", 0)
        skipped = timing.get("skipped_goats", 0)
        pure_s = timing.get("pure_ble_handoff_s", 0.0)
        tx_s = timing.get("ble_transfer_s", 0.0)
        prep_s = timing.get("prep_or_apply_s", 0.0)
        qr_s = timing.get("qr_to_auth_s", 0.0)

        delta_tag = f"{sent} SENT, {skipped} SKIP" if skipped > 0 else f"{sent} SENT"
        self._set_timer_display(
            f"SYNC DONE #{trial} ({delta_tag})  •  CSV LOGGED",
            f"BLE: {pure_s:.2f}s | TX: {tx_s:.2f}s | Prep: {prep_s:.2f}s | QR: {qr_s:.2f}s",
            self.SUCCESS_BG,
            self.SUCCESS_BORDER,
            self.SUCCESS_LABEL,
            self.SUCCESS_TEXT,
        )

    def _drain_queue(self):
        while True:
            try:
                self._ui_queue.get_nowait()
            except queue.Empty:
                break

    def _start_ui_poll(self):
        self._stop_ui_poll()
        self._poll_tick = 0

        def _poll():
            if not self._is_visible:
                self._ui_poll_job = None
                return

            while True:
                try:
                    event, payload = self._ui_queue.get_nowait()
                except queue.Empty:
                    break
                if event == "status":
                    message, state = payload
                    self._set_status_style(message, state=state)
                elif event == "complete":
                    self._sync_completed = True
                    self._show_completed_timing(payload)
                    self._schedule_auto_return()

            if self.is_testing and not self._sync_completed:
                self._poll_tick += 1
                if self._poll_tick % 2 == 0:  # Refresh live timer every ~100ms
                    self._update_live_timer()

            self._ui_poll_job = self.after(50, _poll)

        self._ui_poll_job = self.after(50, _poll)

    def _stop_ui_poll(self):
        if self._ui_poll_job is not None:
            try:
                self.after_cancel(self._ui_poll_job)
            except tk.TclError:
                pass
            self._ui_poll_job = None

    def on_show(self):
        self._is_visible = True
        self._sync_completed = False
        self._cancel_auto_return()
        self._drain_queue()
        self._start_ui_poll()
        self._set_status_style("Starting Bluetooth service...", state="waiting")
        self.meta_label.configure(text="Initializing adapter...")

        if self.is_testing:
            self._set_timer_display(
                "TEST MODE  •  SYNC HANDOFF TIMER",
                "Starting BLE...",
                self.TIMER_IDLE_BG,
                self.TIMER_IDLE_BORDER,
                self.TIMER_IDLE_HDR,
                self.TIMER_IDLE_FG,
            )

        qr_payload = self.controller.ble_server.start_sync_session(
            status_callback=self._on_ble_status,
            complete_callback=self._on_ble_complete,
        )

        if not qr_payload:
            err = (
                self.controller.ble_server.last_error
                or "Bluetooth adapter unavailable."
            )
            self._sync_completed = True
            self._set_qr_widget(fallback_text=f"BLE Unavailable\n\n{err}")
            self._set_status_style("Bluetooth Error", state="error")
            self.meta_label.configure(text="Check BlueZ service and permissions.")
            if self.is_testing:
                self._set_timer_display(
                    "TEST MODE  •  SYNC HANDOFF TIMER",
                    "BLE Unavailable",
                    self.ERROR_BG,
                    self.ERROR_BORDER,
                    self.ERROR_TEXT,
                    self.ERROR_TEXT,
                )
            return

        qr_json = json.dumps(qr_payload, separators=(",", ":"))
        # 4-module quiet zone + integer pixel scaling (294px for V6, 318px for V7)
        pil_img = make_qr_pil_image(qr_json, box_size=6, border=4)
        ctk_img = ctk.CTkImage(light_image=pil_img, size=pil_img.size)
        self._set_qr_widget(ctk_img=ctk_img)
        self.meta_label.configure(
            text=f"MAC: {qr_payload['mac']}   |   Device: {qr_payload['deviceId']}"
        )

    def on_hide(self):
        self._is_visible = False
        self._sync_completed = False
        self._cancel_auto_return()
        self._stop_ui_poll()
        self._drain_queue()
        self.controller.ble_server.stop_sync_session()

    def _on_ble_status(self, message):
        # Thread-safe handoff from GLib thread to Tkinter main thread
        state = "success" if "Complete" in message else "waiting"
        if any(k in message for k in ("Error", "Invalid", "disconnected", "timed out")):
            state = "error"
        self._ui_queue.put(("status", (message, state)))

    def _on_ble_complete(self):
        timing = getattr(self.controller.ble_server, "last_timing", None)
        timing_copy = dict(timing) if isinstance(timing, dict) else None
        self._ui_queue.put(("complete", timing_copy))

    def _schedule_auto_return(self):
        self._cancel_auto_return()
        delay_ms = 3500 if self.is_testing else 2000
        self._auto_return_job = self.after(
            delay_ms, lambda: self.controller.show_frame("LandingScreen")
        )

    def _cancel_auto_return(self):
        if self._auto_return_job is not None:
            try:
                self.after_cancel(self._auto_return_job)
            except tk.TclError:
                pass
            self._auto_return_job = None

    def _set_status_style(self, text, state="waiting"):
        self.status_label.configure(text=text)
        if state == "success":
            self.status_box.configure(
                fg_color=self.SUCCESS_BG, border_color=self.SUCCESS_BORDER
            )
            self.status_hdr_lbl.configure(text_color=self.SUCCESS_LABEL)
            self.status_label.configure(text_color=self.SUCCESS_TEXT)
        elif state == "error":
            self.status_box.configure(
                fg_color=self.ERROR_BG, border_color=self.ERROR_BORDER
            )
            self.status_hdr_lbl.configure(text_color=self.ERROR_TEXT)
            self.status_label.configure(text_color=self.ERROR_TEXT)
        else:
            self.status_box.configure(
                fg_color=self.BRAND_TEAL_SOFT, border_color=self.BRAND_TEAL_BORDER
            )
            self.status_hdr_lbl.configure(text_color=self.BRAND_TEAL)
            self.status_label.configure(text_color=self.BRAND_TEAL_HOVER)

    def on_cancel(self):
        self.on_hide()
        self.controller.show_frame("LandingScreen")