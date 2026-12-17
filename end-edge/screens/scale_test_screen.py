# screens/scale_test_screen.py
# TEMPORARY DEV/TESTING SCREEN — Safe to disable or delete for production.
import os
import csv
import math
from collections import deque
from datetime import datetime
import customtkinter as ctk


class ScaleTestScreen(ctk.CTkFrame):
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

    STABLE_BG = "#ECFDF5"
    STABLE_BORDER = "#10B981"
    STABLE_TEXT = "#065F46"

    SETTLING_BG = "#FFFBEB"
    SETTLING_BORDER = "#F59E0B"
    SETTLING_TEXT = "#92400E"

    # Mirrors ESP32 stability thresholds (10 samples @ 250ms = ~2.5s window)
    WINDOW_SAMPLES = 10
    STABILITY_STDDEV_KG = 0.06
    STABILITY_SPREAD_KG = 0.20

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller

        self._is_active = False
        self._is_taring = False
        self._is_held = False
        self._tare_fallback_job = None

        self._samples = deque(maxlen=self.WINDOW_SAMPLES)
        self._last_live = 0.0
        self._last_settled = 0.0
        self._last_stable = False
        self._records = []

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=20, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=12)
        self.btn_font = ctk.CTkFont(family="Arial", size=13, weight="bold")
        self.pill_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.big_weight_font = ctk.CTkFont(family="Arial", size=68, weight="bold")
        self.unit_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.metric_font = ctk.CTkFont(family="Courier", size=14, weight="bold")
        self.log_header_font = ctk.CTkFont(family="Arial", size=15, weight="bold")
        self.log_row_font = ctk.CTkFont(family="Courier", size=13, weight="bold")

        self.setup_ui()

    def setup_ui(self):
        # --- Header ---
        header = ctk.CTkFrame(
            self,
            height=74,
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

        ctk.CTkButton(
            header,
            text="← Back",
            width=96,
            height=40,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#F1F5F9",
            hover_color="#E2E8F0",
            text_color=self.TEXT_PRIMARY,
            border_width=1,
            border_color="#94A3B8",
            command=self.exit_test,
        ).pack(side="left", padx=(18, 14), pady=17)

        title_col = ctk.CTkFrame(header, fg_color="transparent")
        title_col.pack(side="left", fill="y", pady=14)

        title_row = ctk.CTkFrame(title_col, fg_color="transparent")
        title_row.pack(anchor="w")

        ctk.CTkLabel(
            title_row,
            text="Load Cell Accuracy Test",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
        ).pack(side="left")

        dev_badge = ctk.CTkFrame(
            title_row,
            fg_color="#FEF3C7",
            corner_radius=6,
            border_width=1,
            border_color="#F59E0B",
        )
        dev_badge.pack(side="left", padx=(10, 0))
        ctk.CTkLabel(
            dev_badge,
            text="TEST MODE",
            font=ctk.CTkFont(family="Arial", size=10, weight="bold"),
            text_color="#92400E",
        ).pack(padx=7, pady=2)

        self.factor_label = ctk.CTkLabel(
            title_col,
            text="Cal Factor: --",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        )
        self.factor_label.pack(anchor="w")

        ctk.CTkButton(
            header,
            text="Calibrate Scale",
            width=136,
            height=40,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#FEF3C7",
            hover_color="#FDE68A",
            text_color="#92400E",
            border_width=1,
            border_color="#F59E0B",
            command=self.open_calibration,
        ).pack(side="right", padx=(0, 18), pady=17)

        # --- Main 2-Column Body ---
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=18, pady=14)
        body.grid_columnconfigure(0, weight=3)
        body.grid_columnconfigure(1, weight=2)
        body.grid_rowconfigure(0, weight=1)

        # --- LEFT COLUMN: Live Readout & Controls ---
        left_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        left_card.grid(row=0, column=0, sticky="nsew", padx=(0, 10))

        # Status Pill Row
        status_row = ctk.CTkFrame(left_card, fg_color="transparent")
        status_row.pack(fill="x", padx=20, pady=(18, 8))

        self.status_pill = ctk.CTkFrame(
            status_row,
            height=30,
            corner_radius=8,
            fg_color=self.SETTLING_BG,
            border_width=1,
            border_color=self.SETTLING_BORDER,
        )
        self.status_pill.pack(side="left")
        self.status_pill.pack_propagate(False)

        self.status_pill_label = ctk.CTkLabel(
            self.status_pill,
            text="Waiting for ESP32 stream...",
            font=self.pill_font,
            text_color=self.SETTLING_TEXT,
        )
        self.status_pill_label.pack(expand=True, padx=12)

        self.hint_label = ctk.CTkLabel(
            status_row,
            text="Keep empty & tap Tare if freshly booted",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
        )
        self.hint_label.pack(side="right")

        # Huge Weight Readout Panel
        self.readout_box = ctk.CTkFrame(
            left_card,
            corner_radius=14,
            fg_color=self.SUBTLE_BG,
            border_width=2,
            border_color=self.CARD_BORDER,
        )
        self.readout_box.pack(fill="both", expand=True, padx=20, pady=(6, 12))

        val_row = ctk.CTkFrame(self.readout_box, fg_color="transparent")
        val_row.pack(expand=True)

        self.weight_label = ctk.CTkLabel(
            val_row,
            text="--.--",
            font=self.big_weight_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.weight_label.pack(side="left")

        ctk.CTkLabel(
            val_row,
            text=" kg",
            font=self.unit_font,
            text_color=self.TEXT_MUTED,
        ).pack(side="left", pady=(26, 0))

        # Secondary Stability Metrics Strip
        metrics_bar = ctk.CTkFrame(
            left_card,
            height=54,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        metrics_bar.pack(fill="x", padx=20, pady=(0, 14))
        metrics_bar.pack_propagate(False)

        self.settled_label = ctk.CTkLabel(
            metrics_bar,
            text="Settled Avg (2.5s): --.-- kg",
            font=self.metric_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.settled_label.pack(side="left", padx=14)

        self.spread_label = ctk.CTkLabel(
            metrics_bar,
            text="Spread: -- kg",
            font=self.metric_font,
            text_color=self.TEXT_MUTED,
        )
        self.spread_label.pack(side="right", padx=14)

        # Control Buttons
        btn_row = ctk.CTkFrame(left_card, fg_color="transparent")
        btn_row.pack(fill="x", padx=20, pady=(0, 18))
        btn_row.grid_columnconfigure((0, 1, 2), weight=1)

        self.tare_btn = ctk.CTkButton(
            btn_row,
            text="Zero / Tare",
            height=48,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#0F172A",
            hover_color="#1E293B",
            text_color="#FFFFFF",
            command=self.on_tare,
        )
        self.tare_btn.grid(row=0, column=0, sticky="ew", padx=(0, 6))

        self.hold_btn = ctk.CTkButton(
            btn_row,
            text="Hold Display",
            height=48,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#E2E8F0",
            hover_color="#CBD5E1",
            text_color=self.TEXT_PRIMARY,
            command=self.toggle_hold,
        )
        self.hold_btn.grid(row=0, column=1, sticky="ew", padx=6)

        self.record_btn = ctk.CTkButton(
            btn_row,
            text="+ Record Trial",
            height=48,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.record_trial,
        )
        self.record_btn.grid(row=0, column=2, sticky="ew", padx=(6, 0))

        # --- RIGHT COLUMN: Trial Comparison Log ---
        right_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        right_card.grid(row=0, column=1, sticky="nsew", padx=(10, 0))

        log_top = ctk.CTkFrame(right_card, fg_color="transparent")
        log_top.pack(fill="x", padx=16, pady=(16, 8))

        self.log_title = ctk.CTkLabel(
            log_top,
            text="Recorded Trials (0)",
            font=self.log_header_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.log_title.pack(side="left")

        ctk.CTkButton(
            log_top,
            text="Clear",
            width=64,
            height=28,
            corner_radius=7,
            font=ctk.CTkFont(family="Arial", size=12, weight="bold"),
            fg_color="#F1F5F9",
            hover_color="#E2E8F0",
            text_color=self.TEXT_SECONDARY,
            command=self.clear_log,
        ).pack(side="right")

        self.log_scroll = ctk.CTkScrollableFrame(
            right_card,
            fg_color=self.SUBTLE_BG,
            corner_radius=10,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        self.log_scroll.pack(fill="both", expand=True, padx=16, pady=(0, 10))

        self.empty_log_label = ctk.CTkLabel(
            self.log_scroll,
            text="Place an object on the scale,\nwait for STABLE, then tap\n'+ Record Trial' to log it.",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            justify="center",
        )
        self.empty_log_label.pack(pady=40)

        self.export_status = ctk.CTkLabel(
            right_card,
            text="",
            font=self.sub_font,
            text_color=self.BRAND_TEAL_HOVER,
        )
        self.export_status.pack(padx=16)

        ctk.CTkButton(
            right_card,
            text="Export Log to CSV",
            height=42,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#F1F5F9",
            hover_color="#E2E8F0",
            text_color=self.TEXT_PRIMARY,
            border_width=1,
            border_color="#CBD5E1",
            command=self.export_csv,
        ).pack(fill="x", padx=16, pady=(4, 16))

    # --- LIFECYCLE ---
    def on_show(self):
        self._cancel_tare_fallback()
        self._is_active = True
        self._is_taring = False
        self._is_held = False
        self._samples.clear()
        self.hold_btn.configure(
            text="Hold Display", fg_color="#E2E8F0", text_color=self.TEXT_PRIMARY
        )
        self.export_status.configure(text="")

        factor = getattr(self.controller, "calibration_factor", 0.0)
        self.factor_label.configure(text=f"Active Cal Factor: {factor:.4f}")
        self.weight_label.configure(text="--.--")
        self.settled_label.configure(text="Settled Avg (2.5s): --.-- kg")
        self.spread_label.configure(text="Spread: -- kg")
        self._set_pill("Starting live stream...", stable=False)

        self.controller.send_uart_command("CMD:LIVE_START")

    def on_hide(self):
        self._stop_stream()

    def _stop_stream(self):
        self._cancel_tare_fallback()
        if self._is_active:
            self._is_active = False
            self._is_taring = False
            self.controller.send_uart_command("CMD:LIVE_STOP")

    def exit_test(self):
        self._stop_stream()
        self.controller.show_frame("LandingScreen")

    def open_calibration(self):
        self._stop_stream()
        self.controller.show_frame("CalibrationScreen")

    # --- TARE & HOLD CONTROLS ---
    def _cancel_tare_fallback(self):
        if self._tare_fallback_job is not None:
            try:
                self.after_cancel(self._tare_fallback_job)
            except Exception:
                pass
            self._tare_fallback_job = None

    def on_tare(self):
        if not self._is_active or self._is_taring:
            return
        self._is_taring = True
        self._is_held = False
        self._samples.clear()
        self.hold_btn.configure(
            text="Hold Display", fg_color="#E2E8F0", text_color=self.TEXT_PRIMARY
        )
        self.weight_label.configure(text="Taring...")
        self.settled_label.configure(text="Settled Avg (2.5s): --.-- kg")
        self.spread_label.configure(text="Spread: -- kg")
        self._set_pill("Zeroing empty platform...", stable=False)

        self.controller.send_uart_command("CMD:CAL_TARE")
        # Fallback in case STATUS:CAL_TARE_DONE arrives late (20 samples @ 10 SPS ≈ 2.0s)
        self._cancel_tare_fallback()
        self._tare_fallback_job = self.after(2800, self.on_tare_done)

    def on_tare_done(self):
        if not self._is_active or not self._is_taring:
            return
        self._cancel_tare_fallback()
        self._is_taring = False
        self._samples.clear()
        self.weight_label.configure(text="0.00")
        self._set_pill("Zeroed — Place test weight", stable=False)
        # Resume live stream after CMD:CAL_TARE paused in CALIBRATING state
        self.controller.send_uart_command("CMD:LIVE_START")

    def toggle_hold(self):
        if not self._is_active or self._is_taring:
            return
        self._is_held = not self._is_held
        if self._is_held:
            self.hold_btn.configure(
                text="Resume Live",
                fg_color="#FEF3C7",
                text_color="#92400E",
            )
            self._set_pill("DISPLAY HELD", stable=self._last_stable)
        else:
            self.hold_btn.configure(
                text="Hold Display",
                fg_color="#E2E8F0",
                text_color=self.TEXT_PRIMARY,
            )
            self._samples.clear()
            self._set_pill("Resuming live stream...", stable=False)

    # --- LIVE UART HANDLER ---
    def update_live_weight(self, weight_str):
        if not self._is_active or self._is_taring or self._is_held:
            return

        try:
            val = float(weight_str)
        except (TypeError, ValueError):
            return

        self._last_live = val
        self._samples.append(val)

        self.weight_label.configure(text=f"{val:.2f}")

        n = len(self._samples)
        sorted_vals = sorted(self._samples)
        min_v = sorted_vals[0]
        max_v = sorted_vals[-1]
        spread = max_v - min_v

        mean_all = sum(sorted_vals) / n
        variance = sum((x - mean_all) ** 2 for x in sorted_vals) / n
        std_dev = math.sqrt(variance)

        # 20% trimmed mean once window is full (mirrors ESP32 logic)
        if n >= self.WINDOW_SAMPLES:
            trim = max(1, n // 5)
            mid = sorted_vals[trim : n - trim]
            settled = sum(mid) / len(mid)
            is_stable = (
                std_dev <= self.STABILITY_STDDEV_KG
                and spread <= self.STABILITY_SPREAD_KG
            )
        else:
            settled = mean_all
            is_stable = False

        self._last_settled = settled
        self._last_stable = is_stable

        self.settled_label.configure(text=f"Settled Avg (2.5s): {settled:.2f} kg")
        self.spread_label.configure(text=f"Spread: {spread:.2f} kg")

        if is_stable:
            self._set_pill("STABLE — Ready to record", stable=True)
        else:
            self._set_pill(f"Stabilizing ({n}/{self.WINDOW_SAMPLES})...", stable=False)

    def _set_pill(self, text, stable):
        if stable:
            self.status_pill.configure(
                fg_color=self.STABLE_BG,
                border_color=self.STABLE_BORDER,
            )
            self.status_pill_label.configure(text=text, text_color=self.STABLE_TEXT)
            self.readout_box.configure(
                fg_color=self.STABLE_BG,
                border_color=self.STABLE_BORDER,
            )
            self.weight_label.configure(text_color=self.STABLE_TEXT)
        else:
            self.status_pill.configure(
                fg_color=self.SETTLING_BG,
                border_color=self.SETTLING_BORDER,
            )
            self.status_pill_label.configure(text=text, text_color=self.SETTLING_TEXT)
            self.readout_box.configure(
                fg_color=self.SUBTLE_BG,
                border_color=self.CARD_BORDER,
            )
            self.weight_label.configure(text_color=self.TEXT_PRIMARY)

    # --- TRIAL LOGGER & CSV EXPORT ---
    def record_trial(self):
        if not self._samples:
            return

        if self.empty_log_label.winfo_exists():
            self.empty_log_label.pack_forget()

        trial_num = len(self._records) + 1
        recorded_val = self._last_settled if self._last_stable else self._last_live
        entry = {
            "trial": trial_num,
            "timestamp": datetime.now().strftime("%H:%M:%S"),
            "live_kg": round(self._last_live, 3),
            "settled_kg": round(self._last_settled, 3),
            "stable": "Yes" if self._last_stable else "No",
            "cal_factor": round(getattr(self.controller, "calibration_factor", 0.0), 4),
        }
        self._records.append(entry)
        self.log_title.configure(text=f"Recorded Trials ({len(self._records)})")

        row_frame = ctk.CTkFrame(
            self.log_scroll,
            fg_color=self.SURFACE_BG,
            corner_radius=8,
            border_width=1,
            border_color=self.STABLE_BORDER if self._last_stable else self.CARD_BORDER,
        )
        row_frame.pack(fill="x", padx=6, pady=4)

        tag = "STABLE" if self._last_stable else "LIVE"
        ctk.CTkLabel(
            row_frame,
            text=f"#{trial_num:02d}   {recorded_val:6.2f} kg",
            font=self.log_row_font,
            text_color=self.TEXT_PRIMARY,
        ).pack(side="left", padx=10, pady=8)

        ctk.CTkLabel(
            row_frame,
            text=f"{tag}  {entry['timestamp']}",
            font=self.sub_font,
            text_color=self.STABLE_TEXT if self._last_stable else self.TEXT_MUTED,
        ).pack(side="right", padx=10, pady=8)

    def clear_log(self):
        self._records.clear()
        self.log_title.configure(text="Recorded Trials (0)")
        self.export_status.configure(text="")
        for child in self.log_scroll.winfo_children():
            if child is not self.empty_log_label:
                child.destroy()
        self.empty_log_label.pack(pady=40)

    def export_csv(self):
        if not self._records:
            self.export_status.configure(text="No trials recorded yet.")
            return

        filename = f"load_cell_test_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
        out_path = os.path.join(os.getcwd(), filename)
        try:
            with open(out_path, "w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(
                    f,
                    fieldnames=[
                        "trial",
                        "timestamp",
                        "live_kg",
                        "settled_kg",
                        "stable",
                        "cal_factor",
                    ],
                )
                writer.writeheader()
                writer.writerows(self._records)
            self.export_status.configure(text=f"Saved: {filename}")
        except Exception as e:
            self.export_status.configure(text=f"Export failed: {e}")