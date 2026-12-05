# screens/sync_qr_screen.py
import json
import queue
import customtkinter as ctk
from config import BG_LIGHT, THEME_GREEN
from qr_helper import make_qr_pil_image


class SyncQrScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        self.qr_label = None
        self.qr_ctk_img = None
        self._auto_return_job = None
        self._ui_poll_job = None
        self._ui_queue = queue.Queue()
        self._is_visible = False

        self.setup_ui()

    def setup_ui(self):
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)

        ctk.CTkLabel(
            header,
            text="Sync Inventory to Mobile App",
            font=("Arial", 24, "bold"),
            text_color="white",
        ).pack(side="left", padx=20, pady=15)

        ctk.CTkButton(
            header,
            text="Cancel / Back",
            width=140,
            fg_color="#c0392b",
            hover_color="#e74c3c",
            command=self.on_cancel,
        ).pack(side="right", padx=15, pady=15)

        card = ctk.CTkFrame(self, fg_color="white", corner_radius=15)
        card.pack(expand=True, fill="both", padx=40, pady=25)

        left_panel = ctk.CTkFrame(card, fg_color="transparent")
        left_panel.pack(side="left", padx=(45, 25), pady=25)

        self.qr_container = ctk.CTkFrame(
            left_panel,
            width=336,
            height=336,
            fg_color="white",
            corner_radius=12,
            border_width=2,
            border_color="#dce4ee",
        )
        self.qr_container.pack()
        self.qr_container.pack_propagate(False)

        right_panel = ctk.CTkFrame(card, fg_color="transparent")
        right_panel.pack(side="left", expand=True, fill="both", padx=(15, 40), pady=40)

        ctk.CTkLabel(
            right_panel,
            text="Scan with Goat Companion App",
            font=("Arial", 24, "bold"),
            text_color="#1f538d",
            anchor="w",
        ).pack(fill="x", pady=(10, 12))

        ctk.CTkLabel(
            right_panel,
            text=(
                "1. Open the Goat Companion app on your phone.\n"
                "2. Tap 'Sync from Terminal' and scan this QR code.\n"
                "3. Keep your phone near the kiosk until transfer completes."
            ),
            font=("Arial", 16),
            text_color="#495057",
            justify="left",
            anchor="w",
        ).pack(fill="x", pady=(0, 25))

        self.status_box = ctk.CTkFrame(
            right_panel,
            height=90,
            corner_radius=12,
            fg_color="#EFF6FF",
            border_width=2,
            border_color="#93C5FD",
        )
        self.status_box.pack(fill="x", pady=10)
        self.status_box.pack_propagate(False)

        self.status_label = ctk.CTkLabel(
            self.status_box,
            text="Starting Bluetooth...",
            font=("Arial", 20, "bold"),
            text_color="#1D4ED8",
        )
        self.status_label.pack(expand=True, padx=15)

        self.meta_label = ctk.CTkLabel(
            right_panel,
            text="",
            font=("Arial", 13),
            text_color="#6c757d",
            anchor="w",
        )
        self.meta_label.pack(fill="x", pady=(15, 0))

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
                font=("Arial", 15, "bold"),
                text_color="#c0392b",
                wraplength=280,
            )
        self.qr_label.pack(expand=True, fill="both", padx=8, pady=8)

    def _drain_queue(self):
        while True:
            try:
                self._ui_queue.get_nowait()
            except queue.Empty:
                break

    def _start_ui_poll(self):
        self._stop_ui_poll()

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
                    self._schedule_auto_return()
            self._ui_poll_job = self.after(50, _poll)

        self._ui_poll_job = self.after(50, _poll)

    def _stop_ui_poll(self):
        if self._ui_poll_job is not None:
            self.after_cancel(self._ui_poll_job)
            self._ui_poll_job = None

    def on_show(self):
        self._is_visible = True
        self._cancel_auto_return()
        self._drain_queue()
        self._start_ui_poll()
        self._set_status_style("Starting Bluetooth service...", state="waiting")

        qr_payload = self.controller.ble_server.start_sync_session(
            status_callback=self._on_ble_status,
            complete_callback=self._on_ble_complete,
        )

        if not qr_payload:
            err = self.controller.ble_server.last_error or "Bluetooth adapter unavailable."
            self._set_qr_widget(fallback_text=f"BLE Unavailable\n\n{err}")
            self._set_status_style("Bluetooth Error", state="error")
            self.meta_label.configure(text="Check BlueZ service and permissions.")
            return

        qr_json = json.dumps(qr_payload, separators=(",", ":"))
        # 4-module quiet zone + integer pixel scaling (294px for V6, 318px for V7)
        pil_img = make_qr_pil_image(qr_json, box_size=6, border=4)
        ctk_img = ctk.CTkImage(light_image=pil_img, size=pil_img.size)
        self._set_qr_widget(ctk_img=ctk_img)
        self.meta_label.configure(
            text=f"Adapter MAC: {qr_payload['mac']}   |   Device: {qr_payload['deviceId']}"
        )

    def on_hide(self):
        self._is_visible = False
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
        self._ui_queue.put(("complete", None))

    def _schedule_auto_return(self):
        self._cancel_auto_return()
        self._auto_return_job = self.after(
            2000, lambda: self.controller.show_frame("LandingScreen")
        )

    def _cancel_auto_return(self):
        if self._auto_return_job is not None:
            self.after_cancel(self._auto_return_job)
            self._auto_return_job = None

    def _set_status_style(self, text, state="waiting"):
        self.status_label.configure(text=text)
        if state == "success":
            self.status_box.configure(fg_color="#F0FDF4", border_color="#48BB78")
            self.status_label.configure(text_color=THEME_GREEN)
        elif state == "error":
            self.status_box.configure(fg_color="#FEF2F2", border_color="#F87171")
            self.status_label.configure(text_color="#C0392B")
        else:
            self.status_box.configure(fg_color="#EFF6FF", border_color="#93C5FD")
            self.status_label.configure(text_color="#1D4ED8")

    def on_cancel(self):
        self.on_hide()
        self.controller.show_frame("LandingScreen")