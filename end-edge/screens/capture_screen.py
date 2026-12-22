# screens/capture_screen.py
import csv
import os
import re
import shutil
import time
import threading
from datetime import datetime

import cv2
import numpy as np
import customtkinter as ctk
from PIL import Image, ImageOps


class CaptureScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches Landing, Detail & Calibration)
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

    WEIGHT_BG = "#ECFDF5"
    WEIGHT_BORDER = "#A7F3D0"
    WEIGHT_VALUE = "#065F46"

    WARN_BG = "#FFFBEB"
    WARN_BORDER = "#F59E0B"
    WARN_TEXT = "#92400E"

    ERROR_BG = "#FEE2E2"
    ERROR_BORDER = "#EF4444"
    ERROR_TEXT = "#B91C1C"

    # 16:9 Preview Dimensions (fits cleanly inside 1024x600 with telemetry strip)
    PREVIEW_WIDTH = 560
    PREVIEW_HEIGHT = 315

    # Test 3A Exit Thresholds & Parameters
    CSV_FILENAME = "camera_test_3a_log.csv"
    LATENCY_THRESHOLD_S = 2.00
    TARGET_TRIALS_PER_CAM = 5
    TARGET_TOTAL_TRIALS = 20
    LIVE_PREVIEW_FPS = 12
    CAMERA_INIT_TIMEOUT_S = 10.0
    USB_RESET_DELAY_S = 0.5
    MAX_CONSECUTIVE_READ_FAILS = 10

    ANGLE_DISPLAY_NAMES = {
        "Face": "Face",
        "LeftSide": "Left Side",
        "RightSide": "Right Side",
        "Rear": "Rear",
    }

    # Maps canonical kiosk angle keys to Test 3A camera slot labels
    TEST_3A_LABELS = {
        "Face": "Cam 1: Front",
        "Rear": "Cam 2: Back",
        "LeftSide": "Cam 3: Left",
        "RightSide": "Cam 4: Right",
    }

    CSV_FIELDNAMES = [
        "session_id",
        "session_timestamp",
        "rfid",
        "trial_overall",
        "session_trial",
        "timestamp",
        "camera_slot",
        "camera_idx",
        "angle",
        "angle_trial",
        "action_type",
        "switch_to_live_s",
        "frame_wait_s",
        "jpeg_write_s",
        "verify_s",
        "preview_render_s",
        "capture_to_save_s",
        "latency_pass_2s",
        "overall_pass",
        "usb_dropout",
        "stream_dropped_frames",
        "file_size_bytes",
        "width",
        "height",
        "mean_luma",
        "std_luma",
        "focus_laplacian_var",
        "is_corrupted",
        "is_blank",
        "error_detail",
        "image_path",
        "operator_note",
    ]

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller
        self.testing = bool(getattr(self.controller, "testing", False))

        # Camera indices mapped to canonical kiosk angles (preserved for ble_sync_server.py)
        self.camera_indices = [0, 2, 4, 6]
        self.camera_angles = ["Face", "LeftSide", "RightSide", "Rear"]

        self.current_cam_index = 0
        self.save_dir = ""
        self.timestamp = ""
        self._session_rfid = "Unknown_RFID"
        self.current_img_path = ""
        self._active_ctk_img = None
        self.img_display = None
        self._display_mode = None  # "text" or "image"
        self.cam_boxes = []
        self._cam_rows = []

        # Threading & USB bus serialization for Test 3A live feed
        self._cam_lock = threading.Lock()
        self._capture_lock = threading.Lock()
        self._stream_gen = 0
        self._stop_stream_event = threading.Event()
        self._ui_busy_gen = None
        self._capture_request = None
        self._capture_in_progress = False
        self._live_ready = False
        self._last_switch_s = 0.0
        self._stream_dropped_frames = 0

        # Test 3A single-CSV & per-session telemetry state
        self._csv_lock = threading.Lock()
        self._session_id = ""
        self._session_timestamp = ""
        self._test_log_dir = ""
        self._test_images_dir = ""
        self._csv_path = ""
        self._csv_total_rows = 0
        self._session_records = []
        self._angle_trial_counts = {a: 0 for a in self.camera_angles}
        self._angle_last_badge = {a: "" for a in self.camera_angles}
        self._summary_printed = False

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.counter_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.section_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.status_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.preview_msg_font = ctk.CTkFont(family="Arial", size=15, weight="bold")
        self.row_title_font = ctk.CTkFont(family="Arial", size=13, weight="bold")
        self.row_state_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.tel_badge_font = ctk.CTkFont(family="Arial", size=10, weight="bold")
        self.tel_val_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.tel_mono_font = ctk.CTkFont(family="Courier", size=10)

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

        # Left: Accent bar + Title & active RFID subtitle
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
            text="Photo Capture" + ("  [TEST 3A]" if self.testing else ""),
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        self.header_sub = ctk.CTkLabel(
            text_col,
            text="4-Angle Goat Imaging",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        )
        self.header_sub.pack(anchor="w", pady=(2, 0))

        # Right: Step counter badge
        counter_box = ctk.CTkFrame(
            header,
            height=40,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        counter_box.pack(side="right", padx=(0, 20), pady=22)
        counter_box.pack_propagate(False)

        self.step_counter_lbl = ctk.CTkLabel(
            counter_box,
            text="Angle 1 of 4",
            font=self.counter_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.step_counter_lbl.pack(expand=True, padx=16)

        # --- Main Two-Column Workspace ---
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(expand=True, fill="both", padx=16, pady=10)

        # Left Card: Camera Preview, Status Banner & Test 3A Telemetry Strip
        preview_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        preview_card.pack(side="left", fill="y", padx=(0, 14))

        preview_top = ctk.CTkFrame(preview_card, fg_color="transparent")
        preview_top.pack(fill="x", padx=12, pady=(8, 4))

        ctk.CTkLabel(
            preview_top,
            text="Live Camera Feed" if self.testing else "Camera Preview",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(side="left")

        self.active_angle_lbl = ctk.CTkLabel(
            preview_top,
            text="Face",
            font=self.section_font,
            text_color=self.BRAND_TEAL,
        )
        self.active_angle_lbl.pack(side="right")

        # Image Display Container
        self.img_container = ctk.CTkFrame(
            preview_card,
            width=self.PREVIEW_WIDTH,
            height=self.PREVIEW_HEIGHT,
            fg_color="#E2E8F0",
            corner_radius=10,
        )
        self.img_container.pack(padx=12)
        self.img_container.pack_propagate(False)
        self.set_display_text("Loading Camera...")

        # Status Banner below Preview
        self.status_box = ctk.CTkFrame(
            preview_card,
            height=42,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        self.status_box.pack(fill="x", padx=12, pady=(8, 6))
        self.status_box.pack_propagate(False)

        self.status_lbl = ctk.CTkLabel(
            self.status_box,
            text="Initializing...",
            font=self.status_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.status_lbl.pack(expand=True, padx=10)

        # Visible Per-Trial Telemetry Strip (shown only when TESTING = True)
        if self.testing:
            self.telemetry_box = ctk.CTkFrame(
                preview_card,
                height=74,
                corner_radius=10,
                fg_color=self.SUBTLE_BG,
                border_width=1,
                border_color=self.CARD_BORDER,
            )
            self.telemetry_box.pack(fill="x", padx=12, pady=(0, 8))
            self.telemetry_box.pack_propagate(False)

            tel_row1 = ctk.CTkFrame(self.telemetry_box, fg_color="transparent")
            tel_row1.pack(fill="x", padx=10, pady=(7, 2))

            self.tel_badge = ctk.CTkLabel(
                tel_row1,
                text="IDLE",
                width=52,
                height=19,
                corner_radius=5,
                font=self.tel_badge_font,
                fg_color="#E2E8F0",
                text_color=self.TEXT_PRIMARY,
            )
            self.tel_badge.pack(side="left", padx=(0, 8))

            self.tel_primary_lbl = ctk.CTkLabel(
                tel_row1,
                text="Switch→Live: —  |  Capture→Save: —  (target ≤ 2.00 s)",
                font=self.tel_val_font,
                text_color=self.TEXT_PRIMARY,
                anchor="w",
            )
            self.tel_primary_lbl.pack(side="left", fill="x", expand=True)

            self.tel_breakdown_lbl = ctk.CTkLabel(
                self.telemetry_box,
                text="Grab: —  •  Write: —  •  Verify: —  •  Preview: —",
                font=self.tel_mono_font,
                text_color=self.TEXT_SECONDARY,
                anchor="w",
            )
            self.tel_breakdown_lbl.pack(fill="x", padx=10, pady=(1, 1))

            self.tel_quality_lbl = ctk.CTkLabel(
                self.telemetry_box,
                text="Size: —  •  Res: —  •  Luma: —  •  Focus Var: —  •  Drops: 0",
                font=self.tel_mono_font,
                text_color=self.TEXT_MUTED,
                anchor="w",
            )
            self.tel_quality_lbl.pack(fill="x", padx=10, pady=(0, 5))

        # Right Card: Progress Checklist, Session Summary & Action Buttons
        control_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        control_card.pack(side="left", expand=True, fill="both")

        # Progress header & bar
        prog_header = ctk.CTkFrame(control_card, fg_color="transparent")
        prog_header.pack(fill="x", padx=14, pady=(10, 4))

        ctk.CTkLabel(
            prog_header,
            text="Camera Angles (5 trials each)" if self.testing else "Capture Progress",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(side="left")

        self.pct_label = ctk.CTkLabel(
            prog_header,
            text=f"0 / {self.TARGET_TOTAL_TRIALS}" if self.testing else "0 / 4",
            font=self.section_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.pct_label.pack(side="right")

        self.progress = ctk.CTkProgressBar(
            control_card,
            height=8,
            corner_radius=4,
            fg_color="#E2E8F0",
            progress_color=self.BRAND_TEAL,
        )
        self.progress.pack(fill="x", padx=14, pady=(0, 8))
        self.progress.set(0)

        # 4-Angle Checklist (clickable in TESTING mode to switch live feed directly)
        checklist_frame = ctk.CTkFrame(control_card, fg_color="transparent")
        checklist_frame.pack(fill="x", padx=14)

        for i, angle in enumerate(self.camera_angles):
            display_name = self.ANGLE_DISPLAY_NAMES.get(angle, angle)
            slot_text = (
                f"{i + 1}. {display_name} ({self.TEST_3A_LABELS[angle].split(': ')[1]})"
                if self.testing
                else f"{i + 1}. {display_name}"
            )
            row = ctk.CTkFrame(
                checklist_frame,
                height=44,
                corner_radius=10,
                fg_color=self.SUBTLE_BG,
                border_width=1,
                border_color=self.CARD_BORDER,
                cursor="hand2" if self.testing else "",
            )
            row.pack(fill="x", pady=3)
            row.pack_propagate(False)

            name_lbl = ctk.CTkLabel(
                row,
                text=slot_text,
                font=self.row_title_font,
                text_color=self.TEXT_SECONDARY,
                cursor="hand2" if self.testing else "",
            )
            name_lbl.pack(side="left", padx=10)

            state_lbl = ctk.CTkLabel(
                row,
                text=f"0/{self.TARGET_TRIALS_PER_CAM}" if self.testing else "Pending",
                font=self.row_state_font,
                text_color=self.TEXT_MUTED,
                cursor="hand2" if self.testing else "",
            )
            state_lbl.pack(side="right", padx=10)

            if self.testing:
                for widget in (row, name_lbl, state_lbl):
                    widget.bind(
                        "<Button-1>",
                        lambda _event, idx=i: self._on_select_camera(idx),
                    )

            self.cam_boxes.append(row)
            self._cam_rows.append((row, name_lbl, state_lbl))

        # Session Telemetry Summary & Master CSV Indicator (shown only when TESTING = True)
        if self.testing:
            self.session_box = ctk.CTkFrame(
                control_card,
                height=72,
                corner_radius=10,
                fg_color=self.BRAND_TEAL_SOFT,
                border_width=1,
                border_color=self.BRAND_TEAL_BORDER,
            )
            self.session_box.pack(fill="x", padx=14, pady=(8, 4))
            self.session_box.pack_propagate(False)

            self.session_count_lbl = ctk.CTkLabel(
                self.session_box,
                text="SESSION n = 0/20   |   PASS: 0   FAIL: 0",
                font=self.tel_val_font,
                text_color=self.BRAND_TEAL_HOVER,
                anchor="w",
            )
            self.session_count_lbl.pack(fill="x", padx=10, pady=(7, 1))

            self.session_stats_lbl = ctk.CTkLabel(
                self.session_box,
                text="Mean: —  Max: —  Drop: 0  Bad: 0",
                font=self.tel_mono_font,
                text_color=self.TEXT_PRIMARY,
                anchor="w",
            )
            self.session_stats_lbl.pack(fill="x", padx=10, pady=(0, 1))

            self.session_csv_lbl = ctk.CTkLabel(
                self.session_box,
                text=f"CSV: {self.CSV_FILENAME}",
                font=self.tel_mono_font,
                text_color=self.TEXT_MUTED,
                anchor="w",
            )
            self.session_csv_lbl.pack(fill="x", padx=10, pady=(0, 5))

        # Fixed-Height Action Button Area at Bottom
        self.btn_frame = ctk.CTkFrame(
            control_card,
            height=104,
            fg_color="transparent",
        )
        self.btn_frame.pack(side="bottom", fill="x", padx=14, pady=10)
        self.btn_frame.pack_propagate(False)

        self.capture_btn = ctk.CTkButton(
            self.btn_frame,
            text="● Capture Photo",
            height=48,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.on_capture_click,
        )

        self.next_cam_btn = ctk.CTkButton(
            self.btn_frame,
            text="Next Camera →",
            height=42,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.SUBTLE_BG,
            hover_color="#E2E8F0",
            text_color=self.TEXT_PRIMARY,
            border_width=1,
            border_color="#94A3B8",
            command=self.on_continue,
        )

        self.continue_btn = ctk.CTkButton(
            self.btn_frame,
            text="Continue →",
            height=48,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.on_continue,
        )

        self.redo_btn = ctk.CTkButton(
            self.btn_frame,
            text="↻ Next Trial (Live Feed)" if self.testing else "↻ Redo Capture",
            height=42,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#FEF3C7",
            hover_color="#FDE68A",
            text_color="#92400E",
            border_width=1,
            border_color="#F59E0B",
            command=self.on_redo,
        )

        self.wait_hint_lbl = ctk.CTkLabel(
            self.btn_frame,
            text="Hold goat steady while camera captures...",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            justify="center",
            wraplength=320,
        )

    # --- UI STATE HELPERS ---
    def _angle_label(self, angle_key):
        return self.ANGLE_DISPLAY_NAMES.get(angle_key, angle_key)

    def _safe_filename_part(self, value):
        cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", str(value or "").strip())
        return cleaned.strip("._") or "Unknown_RFID"

    def _next_incomplete_cam_index(self):
        total = len(self.camera_angles)
        for offset in range(1, total + 1):
            idx = (self.current_cam_index + offset) % total
            if self._angle_trial_counts.get(self.camera_angles[idx], 0) < self.TARGET_TRIALS_PER_CAM:
                return idx
        return None

    def _all_cameras_complete(self):
        return all(
            self._angle_trial_counts.get(a, 0) >= self.TARGET_TRIALS_PER_CAM
            for a in self.camera_angles
        )

    def _set_status(self, message, tone="neutral"):
        if tone == "error":
            self.status_box.configure(
                fg_color=self.ERROR_BG, border_color=self.ERROR_BORDER
            )
            self.status_lbl.configure(text=message, text_color=self.ERROR_TEXT)
        elif tone == "success":
            self.status_box.configure(
                fg_color=self.WEIGHT_BG, border_color=self.WEIGHT_BORDER
            )
            self.status_lbl.configure(text=message, text_color=self.WEIGHT_VALUE)
        elif tone == "active":
            self.status_box.configure(
                fg_color=self.BRAND_TEAL_SOFT, border_color=self.BRAND_TEAL_BORDER
            )
            self.status_lbl.configure(text=message, text_color=self.BRAND_TEAL_HOVER)
        elif tone == "warn":
            self.status_box.configure(
                fg_color=self.WARN_BG, border_color=self.WARN_BORDER
            )
            self.status_lbl.configure(text=message, text_color=self.WARN_TEXT)
        else:
            self.status_box.configure(
                fg_color=self.SUBTLE_BG, border_color=self.CARD_BORDER
            )
            self.status_lbl.configure(text=message, text_color=self.TEXT_PRIMARY)

    def _set_row_state(self, index, state, custom_label=None):
        row, name_lbl, state_lbl = self._cam_rows[index]
        angle = self.camera_angles[index]

        if self.testing and custom_label is None:
            count = self._angle_trial_counts.get(angle, 0)
            last = self._angle_last_badge.get(angle, "")
            if state == "active":
                custom_label = f"LIVE · {count}/{self.TARGET_TRIALS_PER_CAM}"
            elif count > 0:
                custom_label = (
                    f"{count}/{self.TARGET_TRIALS_PER_CAM} · {last}"
                    if last
                    else f"{count}/{self.TARGET_TRIALS_PER_CAM}"
                )
            else:
                custom_label = f"0/{self.TARGET_TRIALS_PER_CAM}"

        if state == "done":
            row.configure(fg_color=self.WEIGHT_BG, border_color=self.WEIGHT_BORDER)
            name_lbl.configure(text_color=self.WEIGHT_VALUE)
            state_lbl.configure(text=custom_label or "Saved", text_color=self.WEIGHT_VALUE)
        elif state == "active":
            row.configure(fg_color=self.BRAND_TEAL_SOFT, border_color=self.BRAND_TEAL)
            name_lbl.configure(text_color=self.TEXT_PRIMARY)
            state_lbl.configure(text=custom_label or "Active", text_color=self.BRAND_TEAL)
        elif state == "error":
            row.configure(fg_color=self.ERROR_BG, border_color=self.ERROR_BORDER)
            name_lbl.configure(text_color=self.ERROR_TEXT)
            state_lbl.configure(text=custom_label or "Retry", text_color=self.ERROR_TEXT)
        else:
            row.configure(fg_color=self.SUBTLE_BG, border_color=self.CARD_BORDER)
            name_lbl.configure(text_color=self.TEXT_SECONDARY)
            state_lbl.configure(text=custom_label or "Pending", text_color=self.TEXT_MUTED)

    def _refresh_all_row_states(self, active_idx=None):
        for i, angle in enumerate(self.camera_angles):
            if i == active_idx:
                self._set_row_state(i, "active")
            elif self._angle_last_badge.get(angle) in ("FAIL", "DROP"):
                self._set_row_state(i, "error")
            elif self._angle_trial_counts.get(angle, 0) >= self.TARGET_TRIALS_PER_CAM:
                self._set_row_state(i, "done")
            else:
                self._set_row_state(i, "pending")

    def _clear_action_buttons(self):
        self.capture_btn.pack_forget()
        self.next_cam_btn.pack_forget()
        self.continue_btn.pack_forget()
        self.redo_btn.pack_forget()
        self.wait_hint_lbl.pack_forget()

    def _show_live_buttons(self, capture_enabled=False):
        self._clear_action_buttons()
        angle = self.camera_angles[self.current_cam_index]
        next_trial = self._angle_trial_counts.get(angle, 0) + 1
        self.capture_btn.configure(
            text=f"● Capture Photo (Trial {next_trial}/{self.TARGET_TRIALS_PER_CAM})",
            state="normal" if capture_enabled else "disabled",
        )
        if self._all_cameras_complete() or self.current_cam_index == len(self.camera_indices) - 1:
            next_txt = "Finish & Save"
        else:
            next_txt = "Next Camera →"
        self.next_cam_btn.configure(text=next_txt, state="normal")
        self.capture_btn.pack(fill="x", pady=(0, 8))
        self.next_cam_btn.pack(fill="x")

    def _show_review_buttons(self):
        self._clear_action_buttons()
        if not self.testing:
            is_last = self.current_cam_index == len(self.camera_indices) - 1
            self.continue_btn.configure(
                text="Finish & Save" if is_last else "Continue →",
                command=self.on_continue,
            )
            self.redo_btn.configure(text="↻ Redo Capture", command=self.on_redo)
            self.continue_btn.pack(fill="x", pady=(0, 8))
            self.redo_btn.pack(fill="x")
            return

        angle = self.camera_angles[self.current_cam_index]
        count = self._angle_trial_counts.get(angle, 0)

        if count < self.TARGET_TRIALS_PER_CAM:
            # Primary: next trial on this camera (to hit 5/5); Secondary: switch or finish
            self.continue_btn.configure(
                text=f"Next Trial ({count + 1}/{self.TARGET_TRIALS_PER_CAM}) → Live",
                command=self.on_redo,
            )
            is_last = self.current_cam_index == len(self.camera_indices) - 1
            self.next_cam_btn.configure(
                text="Finish & Save" if is_last else "Next Camera →",
                state="normal",
                command=self.on_continue,
            )
            self.continue_btn.pack(fill="x", pady=(0, 8))
            self.next_cam_btn.pack(fill="x")
        else:
            # Camera reached 5/5: Primary advances to next incomplete camera or Finish & Save
            if self._all_cameras_complete():
                self.continue_btn.configure(
                    text="Finish & Save (20/20)",
                    command=self.on_finish_session,
                )
            else:
                self.continue_btn.configure(
                    text="Next Camera →",
                    command=self.on_continue,
                )
            self.redo_btn.configure(
                text="↻ Extra Trial (Live Feed)",
                command=self.on_redo,
            )
            self.continue_btn.pack(fill="x", pady=(0, 8))
            self.redo_btn.pack(fill="x")

    def _hide_review_buttons(self, hint_text=None):
        self._clear_action_buttons()
        if hint_text:
            self.wait_hint_lbl.configure(text=hint_text)
            self.wait_hint_lbl.pack(expand=True)

    # --- BULLETPROOF IMAGE/TEXT HANDLERS ---
    def set_display_text(self, text_str, is_error=False):
        """Rebuilds the label when entering text mode to avoid Tkinter TclErrors."""
        if self.img_display is not None:
            self.img_display.destroy()
        self._active_ctk_img = None
        self._display_mode = "text"
        self.img_display = ctk.CTkLabel(
            self.img_container,
            text=text_str,
            font=self.preview_msg_font,
            text_color=self.ERROR_TEXT if is_error else self.TEXT_SECONDARY,
            justify="center",
            wraplength=self.PREVIEW_WIDTH - 48,
        )
        self.img_display.pack(expand=True, fill="both")

    def set_display_image(self, ctk_img):
        """Reuses the image label during live updates to stay flicker-free."""
        self._active_ctk_img = ctk_img
        if self._display_mode == "image" and self.img_display is not None:
            self.img_display.configure(image=ctk_img)
            return

        if self.img_display is not None:
            self.img_display.destroy()
        self._display_mode = "image"
        self.img_display = ctk.CTkLabel(self.img_container, text="", image=ctk_img)
        self.img_display.pack(expand=True, fill="both")

    # --- TEST 3A SINGLE MASTER CSV & TELEMETRY ---
    def _ensure_master_csv(self):
        self._csv_total_rows = 0
        with self._csv_lock:
            if os.path.exists(self._csv_path) and os.path.getsize(self._csv_path) > 0:
                try:
                    with open(self._csv_path, "r", newline="", encoding="utf-8") as f:
                        reader = csv.reader(f)
                        existing_header = next(reader, [])
                        if existing_header == self.CSV_FIELDNAMES:
                            self._csv_total_rows = sum(1 for _ in reader)
                            return
                except Exception as e:
                    print(f"[TEST 3A] Error inspecting existing CSV: {e}")

                # Back up incompatible schema so columns never misalign
                backup_path = f"{self._csv_path}.bak_{self.timestamp}"
                try:
                    os.replace(self._csv_path, backup_path)
                    print(f"[TEST 3A] Rotated older CSV schema to {backup_path}")
                except Exception as e:
                    print(f"[TEST 3A] Could not rotate older CSV: {e}")

            with open(self._csv_path, "w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=self.CSV_FIELDNAMES)
                writer.writeheader()
                f.flush()

    def _init_test_session(self):
        base_dir = os.path.dirname(os.path.abspath(self.controller.db_path)) or os.getcwd()
        self._test_log_dir = os.path.join(base_dir, "camera_test_logs")
        os.makedirs(self._test_log_dir, exist_ok=True)

        safe_rfid = self._safe_filename_part(self._session_rfid)
        self._session_id = f"{self.timestamp}_{safe_rfid}"
        self._session_timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        self._test_images_dir = os.path.join(
            self._test_log_dir, "images", self._session_id
        )
        os.makedirs(self._test_images_dir, exist_ok=True)

        # Single master CSV file across all timestamped sessions
        self._csv_path = os.path.join(self._test_log_dir, self.CSV_FILENAME)
        self._ensure_master_csv()

        self._session_records.clear()
        self._angle_trial_counts = {a: 0 for a in self.camera_angles}
        self._angle_last_badge = {a: "" for a in self.camera_angles}
        self._summary_printed = False

        print(f"\n[TEST 3A] Session {self._session_id} started ({self._session_timestamp})")
        print(f"[TEST 3A] Master CSV: {self._csv_path} (prior rows: {self._csv_total_rows})")
        print(f"[TEST 3A] Session image archive: {self._test_images_dir}")

        self.session_csv_lbl.configure(
            text=f"CSV: {self.CSV_FILENAME} ({self._session_timestamp})"
        )
        self._update_session_summary_ui()
        self._update_telemetry_strip(
            badge="LOAD",
            badge_bg="#E2E8F0",
            badge_fg=self.TEXT_PRIMARY,
            primary="Switch→Live: —  |  Capture→Save: —  (target ≤ 2.00 s)",
            breakdown="Grab: —  •  Write: —  •  Verify: —  •  Preview: —",
            quality="Size: —  •  Res: —  •  Luma: —  •  Focus Var: —  •  Drops: 0",
        )

    def _log_test_record(self, row):
        if not self.testing or not self._csv_path:
            return
        self._session_records.append(row)
        self._csv_total_rows += 1

        try:
            with self._csv_lock:
                with open(self._csv_path, "a", newline="", encoding="utf-8") as f:
                    writer = csv.DictWriter(
                        f, fieldnames=self.CSV_FIELDNAMES, extrasaction="ignore"
                    )
                    writer.writerow(row)
                    f.flush()
        except Exception as e:
            print(f"[TEST 3A] Failed to append CSV row: {e}")

        cs = f"{row['capture_to_save_s']}s" if row["capture_to_save_s"] != "" else "—"
        print(
            f"[TEST 3A] row#{row['trial_overall']} [sess#{row['session_trial']}] "
            f"{row['camera_slot']} (idx={row['camera_idx']}, t={row['angle_trial']}/{self.TARGET_TRIALS_PER_CAM}) | "
            f"switch={row['switch_to_live_s']}s | cap->save={cs} "
            f"[grab={row['frame_wait_s']}s, write={row['jpeg_write_s']}s, "
            f"verify={row['verify_s']}s, prev={row['preview_render_s']}s] | "
            f"size={row['file_size_bytes']}B | {row['width']}x{row['height']} | "
            f"focus={row['focus_laplacian_var']} | drop={row['usb_dropout']} | "
            f"blank={row['is_blank']} | corr={row['is_corrupted']} | "
            f"RESULT={row['overall_pass']}"
            + (f" ({row['error_detail']})" if row.get("error_detail") else "")
        )
        self._update_session_summary_ui()

    def _update_telemetry_strip(self, badge, badge_bg, badge_fg, primary, breakdown, quality):
        if not self.testing:
            return
        self.tel_badge.configure(text=badge, fg_color=badge_bg, text_color=badge_fg)
        self.tel_primary_lbl.configure(text=primary)
        self.tel_breakdown_lbl.configure(text=breakdown)
        self.tel_quality_lbl.configure(text=quality)

    def _update_session_summary_ui(self):
        if not self.testing:
            return
        recs = self._session_records
        cap_recs = [r for r in recs if r["action_type"] == "capture"]
        total_n = len(cap_recs)
        passes = sum(1 for r in cap_recs if r["overall_pass"] == "PASS")
        fails = total_n - passes
        dropouts = sum(int(r["usb_dropout"]) for r in recs)
        bad_frames = sum(
            1 for r in cap_recs if int(r["is_corrupted"]) or int(r["is_blank"])
        )

        latencies = [
            float(r["capture_to_save_s"])
            for r in cap_recs
            if r["capture_to_save_s"] != "" and not int(r["usb_dropout"])
        ]
        mean_str = f"{(sum(latencies) / len(latencies)):.2f}s" if latencies else "—"
        max_str = f"{max(latencies):.2f}s" if latencies else "—"

        self.session_count_lbl.configure(
            text=f"SESSION n = {total_n}/{self.TARGET_TOTAL_TRIALS}   |   PASS: {passes}   FAIL: {fails}"
        )
        self.session_stats_lbl.configure(
            text=f"Mean: {mean_str}  Max: {max_str}  Drop: {dropouts}  Bad: {bad_frames}"
        )

        self.progress.set(min(1.0, total_n / float(self.TARGET_TOTAL_TRIALS)))
        self.pct_label.configure(text=f"{total_n} / {self.TARGET_TOTAL_TRIALS}")

    def _print_session_summary(self):
        if not self.testing or self._summary_printed or not self._session_records:
            return
        self._summary_printed = True

        recs = self._session_records
        cap_recs = [r for r in recs if r["action_type"] == "capture"]
        valid_recs = [
            r for r in cap_recs if r["capture_to_save_s"] != "" and not int(r["usb_dropout"])
        ]
        total_n = len(cap_recs)
        passes = sum(1 for r in cap_recs if r["overall_pass"] == "PASS")
        dropouts = sum(int(r["usb_dropout"]) for r in recs)
        corrupted = sum(int(r["is_corrupted"]) for r in cap_recs)
        blank = sum(int(r["is_blank"]) for r in cap_recs)

        def avg_col(key):
            vals = [float(r[key]) for r in valid_recs if r[key] != ""]
            return (sum(vals) / len(vals)) if vals else 0.0

        lats = [float(r["capture_to_save_s"]) for r in valid_recs]
        mean_lat = (sum(lats) / len(lats)) if lats else 0.0
        max_lat = max(lats) if lats else 0.0
        exit_ok = (
            total_n >= self.TARGET_TOTAL_TRIALS
            and passes == total_n
            and dropouts == 0
            and corrupted == 0
            and blank == 0
        )

        print("\n================ TEST 3A SESSION SUMMARY ================")
        print(f"Session ID      : {self._session_id} ({self._session_timestamp})")
        print(f"Master CSV      : {self._csv_path} (total rows now: {self._csv_total_rows})")
        print(f"Image Archive   : {self._test_images_dir}")
        print(f"Capture Trials  : {total_n} (target n = {self.TARGET_TOTAL_TRIALS})")
        print(f"Mean / Max C→S  : {mean_lat:.3f} s / {max_lat:.3f} s (limit ≤ {self.LATENCY_THRESHOLD_S:.2f} s)")
        print(
            f"Mean Breakdown  : grab={avg_col('frame_wait_s'):.3f}s + "
            f"write={avg_col('jpeg_write_s'):.3f}s + "
            f"verify={avg_col('verify_s'):.3f}s + "
            f"preview={avg_col('preview_render_s'):.3f}s"
        )
        print(f"USB Dropouts    : {dropouts}")
        print(f"Corrupted/Blank : {corrupted} / {blank}")
        print(f"Overall Verdict : {'PASS' if exit_ok else 'FAIL / INCOMPLETE'}")
        for angle in self.camera_angles:
            a_recs = [r for r in cap_recs if r["angle"] == angle]
            a_lats = [
                float(r["capture_to_save_s"])
                for r in a_recs
                if r["capture_to_save_s"] != "" and not int(r["usb_dropout"])
            ]
            a_pass = sum(1 for r in a_recs if r["overall_pass"] == "PASS")
            a_mean = f"{sum(a_lats)/len(a_lats):.3f}s" if a_lats else "—"
            a_max = f"{max(a_lats):.3f}s" if a_lats else "—"
            print(
                f"  - {self.TEST_3A_LABELS[angle]:<13} ({angle:<9}): "
                f"n={len(a_recs)}/{self.TARGET_TRIALS_PER_CAM}, pass={a_pass}, mean={a_mean}, max={a_max}"
            )
        print("=========================================================\n")

    # --- IMAGE INTEGRITY & QUALITY INSPECTION ---
    def _inspect_saved_jpeg(self, img_path):
        file_exists = os.path.exists(img_path)
        file_size = os.path.getsize(img_path) if file_exists else 0
        decode_ok = False
        width = 0
        height = 0
        mean_luma = 0.0
        std_luma = 0.0
        focus_var = 0.0
        preview_pil = None
        errors = []
        resample = getattr(Image, "Resampling", Image).LANCZOS

        if file_exists and file_size > 0:
            try:
                with Image.open(img_path) as img:
                    img.load()  # Forces full JPEG decode to catch truncated/corrupt files
                    rgb_img = img.convert("RGB")
                    width, height = rgb_img.size
                    decode_ok = width > 0 and height > 0
                    if decode_ok:
                        preview_pil = ImageOps.fit(
                            rgb_img,
                            (self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT),
                            method=resample,
                        )
                        gray = np.asarray(rgb_img.convert("L"), dtype=np.uint8)
                        mean_luma = float(np.mean(gray))
                        std_luma = float(np.std(gray))
                        focus_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                    else:
                        errors.append("Invalid zero dimensions")
            except Exception as e:
                errors.append(f"JPEG decode error: {e}")
        else:
            errors.append("Saved JPEG missing or 0 bytes")

        is_corrupted = (not file_exists) or (file_size <= 0) or (not decode_ok)
        is_blank = (not is_corrupted) and (
            std_luma < 3.0 or mean_luma < 5.0 or mean_luma > 250.0
        )
        if is_blank:
            errors.append(f"Blank/flat frame (mean={mean_luma:.1f}, std={std_luma:.1f})")

        return {
            "file_size_bytes": file_size,
            "width": width,
            "height": height,
            "mean_luma": round(mean_luma, 1),
            "std_luma": round(std_luma, 1),
            "focus_laplacian_var": round(focus_var, 1),
            "is_corrupted": 1 if is_corrupted else 0,
            "is_blank": 1 if is_blank else 0,
            "preview_pil": preview_pil,
            "errors": errors,
        }

    # --- LIFECYCLE ---
    def on_show(self):
        self._stop_active_stream()
        self.current_cam_index = 0
        self.progress.set(0)
        self.set_display_text("Loading Camera...")

        self._session_rfid = str(
            getattr(self.controller, "current_rfid", "") or "Unknown_RFID"
        ).strip()
        self.header_sub.configure(text=f"RFID  {self._session_rfid}  |  4-Angle Capture")

        self.timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        safe_rfid = self._safe_filename_part(self._session_rfid)
        folder_name = f"{safe_rfid}_{self.timestamp}"
        self.save_dir = os.path.join(self.controller.db_path, folder_name)
        os.makedirs(self.save_dir, exist_ok=True)

        if self.testing:
            self.pct_label.configure(text=f"0 / {self.TARGET_TOTAL_TRIALS}")
            self._init_test_session()
            self._refresh_all_row_states(active_idx=0)
            self._start_live_stream(0)
        else:
            self.pct_label.configure(text=f"0 / {len(self.camera_indices)}")
            for i in range(len(self._cam_rows)):
                self._set_row_state(i, "pending")
            self.start_capture_for_current_index()

    def on_hide(self):
        self._stop_active_stream()
        if self.testing:
            self._print_session_summary()

    # --- TEST 3A LIVE STREAM & CAPTURE ENGINE ---
    def _stop_active_stream(self):
        self._stream_gen += 1
        self._stop_stream_event.set()
        self._stop_stream_event = threading.Event()
        with self._capture_lock:
            self._capture_request = None
        self._capture_in_progress = False
        self._live_ready = False
        self._ui_busy_gen = None

    def _on_select_camera(self, index):
        if not self.testing or self._capture_in_progress:
            return
        if index < 0 or index >= len(self.camera_indices):
            return
        self.current_cam_index = index
        self._start_live_stream(index)

    def _start_live_stream(self, cam_list_index):
        self._stop_active_stream()
        gen = self._stream_gen
        stop_event = self._stop_stream_event

        cam_idx = self.camera_indices[cam_list_index]
        angle = self.camera_angles[cam_list_index]
        display_name = self._angle_label(angle)
        slot_label = self.TEST_3A_LABELS[angle]
        total = len(self.camera_indices)

        self._last_switch_s = 0.0
        self._stream_dropped_frames = 0
        self._refresh_all_row_states(active_idx=cam_list_index)
        self.step_counter_lbl.configure(text=f"{slot_label} ({cam_list_index + 1}/{total})")
        self.active_angle_lbl.configure(text=f"{display_name}  •  /dev/video{cam_idx}")
        self.set_display_text(f"Opening {slot_label} ({display_name})...\nWaiting for live feed.")
        self._set_status(f"Switching to {slot_label}...", tone="active")
        self._show_live_buttons(capture_enabled=False)

        self._update_telemetry_strip(
            badge="LOAD",
            badge_bg="#E2E8F0",
            badge_fg=self.TEXT_PRIMARY,
            primary=f"{slot_label}  |  Opening /dev/video{cam_idx}...",
            breakdown="Grab: —  •  Write: —  •  Verify: —  •  Preview: —",
            quality="Size: —  •  Res: —  •  Luma: —  •  Focus Var: —  •  Drops: 0",
        )

        t_switch_start = time.perf_counter()
        threading.Thread(
            target=self._live_stream_worker,
            args=(gen, cam_idx, angle, stop_event, t_switch_start),
            daemon=True,
        ).start()

    def _safe_after(self, callback, *args):
        try:
            self.after(0, callback, *args)
        except Exception:
            pass

    def _live_stream_worker(self, gen, cam_idx, angle, stop_event, t_switch_start):
        with self._cam_lock:
            if stop_event.is_set() or gen != self._stream_gen:
                return

            cap = cv2.VideoCapture(cam_idx, cv2.CAP_V4L2)
            if not cap.isOpened():
                err_msg = f"Failed to open /dev/video{cam_idx} ({angle})"
                self._safe_after(
                    self._on_stream_dropout,
                    gen,
                    angle,
                    cam_idx,
                    time.perf_counter() - t_switch_start,
                    0,
                    err_msg,
                    "switch_error",
                )
                return

            dropped_frames = 0
            consecutive_fails = 0
            first_frame_sent = False
            last_push_ts = 0.0
            min_frame_interval = 1.0 / float(self.LIVE_PREVIEW_FPS)

            try:
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
                try:
                    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                except Exception:
                    pass

                # Wait dynamically until first valid live frame arrives
                init_deadline = time.perf_counter() + self.CAMERA_INIT_TIMEOUT_S
                first_frame = None
                while not stop_event.is_set() and gen == self._stream_gen:
                    ret, frame = cap.read()
                    if ret and frame is not None:
                        first_frame = frame
                        break
                    if time.perf_counter() >= init_deadline:
                        break
                    time.sleep(0.1)

                if stop_event.is_set() or gen != self._stream_gen:
                    return

                if first_frame is None:
                    err_msg = f"Timeout waiting for first frame on /dev/video{cam_idx}"
                    self._safe_after(
                        self._on_stream_dropout,
                        gen,
                        angle,
                        cam_idx,
                        time.perf_counter() - t_switch_start,
                        dropped_frames,
                        err_msg,
                        "switch_error",
                    )
                    return

                # Push first live frame immediately & record switch-to-live latency
                switch_s = time.perf_counter() - t_switch_start
                first_rgb = cv2.cvtColor(
                    cv2.resize(
                        first_frame,
                        (self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT),
                        interpolation=cv2.INTER_LINEAR,
                    ),
                    cv2.COLOR_BGR2RGB,
                )
                first_pil = Image.fromarray(first_rgb)
                self._ui_busy_gen = gen
                self._safe_after(self._on_live_ready, gen, first_pil, switch_s, dropped_frames)
                first_frame_sent = True
                last_push_ts = time.perf_counter()

                # Continuous live feed loop
                while not stop_event.is_set() and gen == self._stream_gen:
                    ret, frame = cap.read()
                    if stop_event.is_set() or gen != self._stream_gen:
                        break

                    if not ret or frame is None:
                        dropped_frames += 1
                        consecutive_fails += 1
                        if consecutive_fails >= self.MAX_CONSECUTIVE_READ_FAILS:
                            err_msg = f"USB stream frozen/dropped ({consecutive_fails} consecutive failures)"
                            with self._capture_lock:
                                req = self._capture_request
                                self._capture_request = None
                            if req and req["gen"] == gen:
                                now_ts = time.perf_counter()
                                self._safe_after(
                                    self._on_test_capture_ready,
                                    gen,
                                    {
                                        "req": req,
                                        "t_frame": now_ts,
                                        "t_written": now_ts,
                                        "t_verified": now_ts,
                                        "usb_dropout": 1,
                                        "dropped_frames": dropped_frames,
                                        "switch_s": switch_s,
                                        "inspection": {
                                            "file_size_bytes": 0,
                                            "width": 0,
                                            "height": 0,
                                            "mean_luma": 0.0,
                                            "std_luma": 0.0,
                                            "focus_laplacian_var": 0.0,
                                            "is_corrupted": 1,
                                            "is_blank": 0,
                                            "preview_pil": None,
                                            "errors": [err_msg],
                                        },
                                    },
                                )
                            else:
                                self._safe_after(
                                    self._on_stream_dropout,
                                    gen,
                                    angle,
                                    cam_idx,
                                    switch_s,
                                    dropped_frames,
                                    err_msg,
                                    "stream_dropout",
                                )
                            break
                        time.sleep(0.03)
                        continue

                    consecutive_fails = 0

                    # Check if operator clicked Capture Photo
                    with self._capture_lock:
                        req = self._capture_request
                        if req and req["gen"] == gen:
                            self._capture_request = None
                        else:
                            req = None

                    if req is not None:
                        t_frame = time.perf_counter()
                        captured_frame = frame.copy()
                        trial_path = req["trial_path"]
                        write_ok = False
                        write_err = ""
                        try:
                            write_ok = bool(cv2.imwrite(trial_path, captured_frame))
                            if not write_ok:
                                write_err = "cv2.imwrite returned False"
                        except Exception as e:
                            write_err = f"cv2.imwrite exception: {e}"
                        t_written = time.perf_counter()

                        inspection = self._inspect_saved_jpeg(trial_path)
                        if not write_ok and write_err:
                            inspection["is_corrupted"] = 1
                            inspection["errors"].insert(0, write_err)
                        t_verified = time.perf_counter()

                        self._safe_after(
                            self._on_test_capture_ready,
                            gen,
                            {
                                "req": req,
                                "t_frame": t_frame,
                                "t_written": t_written,
                                "t_verified": t_verified,
                                "usb_dropout": 0,
                                "dropped_frames": dropped_frames,
                                "switch_s": switch_s,
                                "inspection": inspection,
                            },
                        )
                        # Stop live stream cleanly after capture (USB settles after dispatch)
                        break

                    # Throttled live preview update with UI backpressure guard
                    now = time.perf_counter()
                    if (
                        first_frame_sent
                        and (now - last_push_ts) >= min_frame_interval
                        and self._ui_busy_gen != gen
                    ):
                        rgb = cv2.cvtColor(
                            cv2.resize(
                                frame,
                                (self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT),
                                interpolation=cv2.INTER_LINEAR,
                            ),
                            cv2.COLOR_BGR2RGB,
                        )
                        pil_img = Image.fromarray(rgb)
                        self._ui_busy_gen = gen
                        last_push_ts = now
                        self._safe_after(self._push_live_frame, gen, pil_img, dropped_frames)

            finally:
                cap.release()
                time.sleep(self.USB_RESET_DELAY_S)

    def _on_live_ready(self, gen, pil_img, switch_s, dropped_frames):
        if self._ui_busy_gen == gen:
            self._ui_busy_gen = None
        if gen != self._stream_gen or not self.winfo_exists():
            return

        self._live_ready = True
        self._last_switch_s = switch_s
        self._stream_dropped_frames = dropped_frames

        ctk_img = ctk.CTkImage(
            light_image=pil_img, size=(self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT)
        )
        self.set_display_image(ctk_img)

        angle = self.camera_angles[self.current_cam_index]
        slot_label = self.TEST_3A_LABELS[angle]
        self._set_status(
            f"Live: {slot_label} — Ready to Capture", tone="active"
        )
        self._show_live_buttons(capture_enabled=True)
        self._update_telemetry_strip(
            badge="LIVE",
            badge_bg=self.BRAND_TEAL_BORDER,
            badge_fg=self.BRAND_TEAL_HOVER,
            primary=f"Switch→Live: {switch_s:.3f}s  |  Press Capture Photo to time save",
            breakdown="Grab: —  •  Write: —  •  Verify: —  •  Preview: —",
            quality=f"Res: 1280×720 live  •  Drops: {dropped_frames}  •  Press Capture when framed",
        )

    def _push_live_frame(self, gen, pil_img, dropped_frames):
        if self._ui_busy_gen == gen:
            self._ui_busy_gen = None
        if gen != self._stream_gen or not self.winfo_exists():
            return

        self._stream_dropped_frames = dropped_frames
        ctk_img = ctk.CTkImage(
            light_image=pil_img, size=(self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT)
        )
        self.set_display_image(ctk_img)

    def _on_stream_dropout(
        self, gen, angle, cam_idx, switch_s, dropped_frames, err_msg, action_type
    ):
        if gen != self._stream_gen or not self.winfo_exists():
            return

        self._live_ready = False
        self._capture_in_progress = False
        self._angle_last_badge[angle] = "DROP"
        self._set_row_state(self.current_cam_index, "error", custom_label="DROP")
        self.set_display_text(
            f"USB Stream Error ({self.TEST_3A_LABELS[angle]})\n{err_msg}\nRetry or switch camera.",
            is_error=True,
        )
        self._set_status("USB Stream Dropout Detected", tone="error")
        self._show_review_buttons()

        row = {
            "session_id": self._session_id,
            "session_timestamp": self._session_timestamp,
            "rfid": self._session_rfid,
            "trial_overall": self._csv_total_rows + 1,
            "session_trial": len(self._session_records) + 1,
            "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "camera_slot": self.TEST_3A_LABELS[angle],
            "camera_idx": cam_idx,
            "angle": angle,
            "angle_trial": self._angle_trial_counts.get(angle, 0),
            "action_type": action_type,
            "switch_to_live_s": f"{switch_s:.3f}",
            "frame_wait_s": "",
            "jpeg_write_s": "",
            "verify_s": "",
            "preview_render_s": "",
            "capture_to_save_s": "",
            "latency_pass_2s": "FAIL",
            "overall_pass": "FAIL",
            "usb_dropout": 1,
            "stream_dropped_frames": dropped_frames,
            "file_size_bytes": 0,
            "width": 0,
            "height": 0,
            "mean_luma": 0.0,
            "std_luma": 0.0,
            "focus_laplacian_var": 0.0,
            "is_corrupted": 0,
            "is_blank": 0,
            "error_detail": err_msg,
            "image_path": "",
            "operator_note": "",
        }
        self._log_test_record(row)
        self._update_telemetry_strip(
            badge="DROP",
            badge_bg=self.ERROR_BORDER,
            badge_fg="#FFFFFF",
            primary=f"{self.TEST_3A_LABELS[angle]}  |  {err_msg}",
            breakdown="Switch→Live failed / stream interrupted",
            quality=f"USB Dropout: 1  •  Dropped frames: {dropped_frames}",
        )

    def on_capture_click(self):
        if not self.testing or not self._live_ready or self._capture_in_progress:
            return

        self._live_ready = False
        self._capture_in_progress = True
        self.capture_btn.configure(state="disabled")
        self.next_cam_btn.configure(state="disabled")

        angle = self.camera_angles[self.current_cam_index]
        cam_idx = self.camera_indices[self.current_cam_index]
        next_trial = self._angle_trial_counts.get(angle, 0) + 1
        trial_path = os.path.join(
            self._test_images_dir, f"{angle}_cam{cam_idx}_t{next_trial:02d}.jpg"
        )

        self._set_status(
            f"Capturing {self.TEST_3A_LABELS[angle]} (trial {next_trial}/{self.TARGET_TRIALS_PER_CAM})...",
            tone="active",
        )

        with self._capture_lock:
            self._capture_request = {
                "gen": self._stream_gen,
                "t_click": time.perf_counter(),
                "angle": angle,
                "cam_idx": cam_idx,
                "angle_trial": next_trial,
                "trial_path": trial_path,
                "action_type": "capture",
            }

    def _on_test_capture_ready(self, gen, payload):
        if gen != self._stream_gen or not self.winfo_exists():
            return

        self._capture_in_progress = False
        req = payload["req"]
        insp = payload["inspection"]
        angle = req["angle"]
        cam_idx = req["cam_idx"]
        t_click = req["t_click"]
        t_frame = payload["t_frame"]
        t_written = payload["t_written"]
        t_verified = payload["t_verified"]
        usb_dropout = int(payload["usb_dropout"])
        dropped_frames = int(payload["dropped_frames"])
        switch_s = float(payload["switch_s"])

        # Render the verified JPEG from disk into the preview BEFORE stopping the timer
        if insp["preview_pil"] is not None:
            ctk_img = ctk.CTkImage(
                light_image=insp["preview_pil"],
                size=(self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT),
            )
            self.set_display_image(ctk_img)
        else:
            err_preview = "; ".join(insp["errors"]) or "Corrupted/missing JPEG"
            self.set_display_text(
                f"Capture Failed ({self.TEST_3A_LABELS[angle]})\n{err_preview}",
                is_error=True,
            )

        self.update_idletasks()
        t_preview_done = time.perf_counter()

        # Component latencies rounded to ms, then totaled so CSV columns sum exactly
        if usb_dropout:
            frame_wait_s = jpeg_write_s = verify_s = preview_render_s = total_s = None
            frame_wait_str = jpeg_write_str = verify_str = preview_render_str = total_str = ""
        else:
            frame_wait_s = round(max(0.0, t_frame - t_click), 3)
            jpeg_write_s = round(max(0.0, t_written - t_frame), 3)
            verify_s = round(max(0.0, t_verified - t_written), 3)
            preview_render_s = round(max(0.0, t_preview_done - t_verified), 3)
            total_s = round(frame_wait_s + jpeg_write_s + verify_s + preview_render_s, 3)

            frame_wait_str = f"{frame_wait_s:.3f}"
            jpeg_write_str = f"{jpeg_write_s:.3f}"
            verify_str = f"{verify_s:.3f}"
            preview_render_str = f"{preview_render_s:.3f}"
            total_str = f"{total_s:.3f}"

        latency_pass = (
            (not usb_dropout)
            and (not insp["is_corrupted"])
            and (total_s is not None)
            and (total_s <= self.LATENCY_THRESHOLD_S)
        )
        overall_pass = latency_pass and (not insp["is_blank"])

        # Update per-angle trial counters (target: 5 per camera)
        self._angle_trial_counts[angle] = req["angle_trial"]
        if usb_dropout:
            self._angle_last_badge[angle] = "DROP"
        elif overall_pass:
            self._angle_last_badge[angle] = f"{total_s:.2f}s"
        else:
            self._angle_last_badge[angle] = "FAIL"

        # Outside the timed critical path: copy verified JPEG to canonical profile folder
        canonical_path = os.path.join(self.save_dir, f"{self._session_rfid}_{angle}.jpg")
        if not usb_dropout and not insp["is_corrupted"] and os.path.exists(req["trial_path"]):
            try:
                shutil.copy2(req["trial_path"], canonical_path)
                self.current_img_path = canonical_path
            except Exception as e:
                print(f"[TEST 3A] Could not copy canonical JPEG: {e}")
                self.current_img_path = req["trial_path"]
        else:
            self.current_img_path = req["trial_path"]

        err_detail = "; ".join(insp["errors"])
        if (
            (not usb_dropout)
            and (not insp["is_corrupted"])
            and total_s is not None
            and total_s > self.LATENCY_THRESHOLD_S
        ):
            extra = f"Capture-to-save {total_s:.3f}s > {self.LATENCY_THRESHOLD_S:.2f}s"
            err_detail = f"{err_detail}; {extra}" if err_detail else extra

        row = {
            "session_id": self._session_id,
            "session_timestamp": self._session_timestamp,
            "rfid": self._session_rfid,
            "trial_overall": self._csv_total_rows + 1,
            "session_trial": len(self._session_records) + 1,
            "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "camera_slot": self.TEST_3A_LABELS[angle],
            "camera_idx": cam_idx,
            "angle": angle,
            "angle_trial": req["angle_trial"],
            "action_type": req["action_type"],
            "switch_to_live_s": f"{switch_s:.3f}",
            "frame_wait_s": frame_wait_str,
            "jpeg_write_s": jpeg_write_str,
            "verify_s": verify_str,
            "preview_render_s": preview_render_str,
            "capture_to_save_s": total_str,
            "latency_pass_2s": "PASS" if latency_pass else "FAIL",
            "overall_pass": "PASS" if overall_pass else "FAIL",
            "usb_dropout": usb_dropout,
            "stream_dropped_frames": dropped_frames,
            "file_size_bytes": insp["file_size_bytes"],
            "width": insp["width"],
            "height": insp["height"],
            "mean_luma": insp["mean_luma"],
            "std_luma": insp["std_luma"],
            "focus_laplacian_var": insp["focus_laplacian_var"],
            "is_corrupted": insp["is_corrupted"],
            "is_blank": insp["is_blank"],
            "error_detail": err_detail,
            "image_path": req["trial_path"] if not usb_dropout else "",
            "operator_note": "",
        }
        self._log_test_record(row)

        kb = insp["file_size_bytes"] / 1024.0
        if usb_dropout:
            self._update_telemetry_strip(
                badge="DROP",
                badge_bg=self.ERROR_BORDER,
                badge_fg="#FFFFFF",
                primary=f"{self.TEST_3A_LABELS[angle]}  |  USB dropout during capture",
                breakdown="Grab: —  •  Write: —  •  Verify: —  •  Preview: —",
                quality=f"USB Dropout: 1  •  Dropped frames: {dropped_frames}",
            )
        else:
            self._update_telemetry_strip(
                badge="PASS" if overall_pass else "FAIL",
                badge_bg="#059669" if overall_pass else self.ERROR_BORDER,
                badge_fg="#FFFFFF",
                primary=(
                    f"Switch: {switch_s:.3f}s  |  Cap→Save: {total_s:.3f}s "
                    f"(≤ {self.LATENCY_THRESHOLD_S:.2f}s)  •  Trial {req['angle_trial']}/{self.TARGET_TRIALS_PER_CAM}"
                ),
                breakdown=(
                    f"Grab:{frame_wait_s:.3f}s  •  Write:{jpeg_write_s:.3f}s  •  "
                    f"Verify:{verify_s:.3f}s  •  Prev:{preview_render_s:.3f}s"
                ),
                quality=(
                    f"Size: {kb:.1f}KB  •  {insp['width']}×{insp['height']}  •  "
                    f"Luma: {insp['mean_luma']:.0f}/{insp['std_luma']:.0f}  •  "
                    f"Focus: {insp['focus_laplacian_var']:.1f}  •  Drops: {dropped_frames}"
                ),
            )

        if overall_pass:
            state = "done" if req["angle_trial"] >= self.TARGET_TRIALS_PER_CAM else "active"
            self._set_row_state(self.current_cam_index, state)
            self._set_status(
                f"PASS — {total_s:.3f}s ({req['angle_trial']}/{self.TARGET_TRIALS_PER_CAM}) | Inspect focus & angle",
                tone="success",
            )
        elif insp["is_blank"]:
            self._set_row_state(self.current_cam_index, "error")
            self._set_status("FAIL — Blank/flat frame detected", tone="error")
        elif insp["is_corrupted"] or usb_dropout:
            self._set_row_state(self.current_cam_index, "error")
            self._set_status("FAIL — Corrupt JPEG or USB dropout", tone="error")
        else:
            self._set_row_state(self.current_cam_index, "error")
            self._set_status(
                f"FAIL — {total_s:.3f}s exceeded 2.00s target", tone="warn"
            )

        self._show_review_buttons()

    # --- PRODUCTION AUTO-CAPTURE ENGINE (TESTING = False) ---
    def start_capture_for_current_index(self):
        self._hide_review_buttons("Hold goat steady while camera captures...")

        angle = self.camera_angles[self.current_cam_index]
        display_name = self._angle_label(angle)
        total = len(self.camera_indices)

        self._set_row_state(self.current_cam_index, "active")
        self.step_counter_lbl.configure(
            text=f"Angle {self.current_cam_index + 1} of {total}"
        )
        self.active_angle_lbl.configure(text=display_name)
        self.set_display_text(f"Capturing {display_name}...\nPlease wait.")
        self._set_status(
            f"Capturing {display_name} ({self.current_cam_index + 1} of {total})...",
            tone="active",
        )

        threading.Thread(target=self.hardware_capture_task, daemon=True).start()

    def hardware_capture_task(self):
        idx = self.camera_indices[self.current_cam_index]
        angle = self.camera_angles[self.current_cam_index]

        self.current_img_path = os.path.join(
            self.save_dir, f"{self._session_rfid}_{angle}.jpg"
        )

        cap = cv2.VideoCapture(idx, cv2.CAP_V4L2)
        success = False

        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

            timeout = self.CAMERA_INIT_TIMEOUT_S
            start_time = time.time()
            final_frame = None

            while (time.time() - start_time) < timeout:
                ret, frame = cap.read()
                if ret and frame is not None:
                    for _ in range(5):
                        cap.read()
                    ret, final_frame = cap.read()
                    success = True
                    break
                time.sleep(0.2)

            if success and final_frame is not None:
                cv2.imwrite(self.current_img_path, final_frame)
            else:
                print(
                    f"Timeout: Camera {idx} ({angle}) never returned a valid frame."
                )

            cap.release()
        else:
            print(f"Failed to open camera {idx} ({angle}).")

        time.sleep(self.USB_RESET_DELAY_S)
        self._safe_after(self.display_review_screen, success)

    def display_review_screen(self, success):
        angle = self.camera_angles[self.current_cam_index]
        display_name = self._angle_label(angle)

        if success and os.path.exists(self.current_img_path):
            try:
                resample = getattr(Image, "Resampling", Image).LANCZOS
                with Image.open(self.current_img_path) as img:
                    fitted = ImageOps.fit(
                        img.convert("RGB"),
                        (self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT),
                        method=resample,
                    )
                new_img = ctk.CTkImage(
                    light_image=fitted,
                    size=(self.PREVIEW_WIDTH, self.PREVIEW_HEIGHT),
                )
                self.set_display_image(new_img)
                self._set_status(
                    f"Review {display_name} — Continue or Redo", tone="neutral"
                )
            except Exception as e:
                print(f"Failed to render preview {self.current_img_path}: {e}")
                self.set_display_text(
                    f"Preview Error ({display_name})\nPress Redo Capture to try again.",
                    is_error=True,
                )
                self._set_row_state(self.current_cam_index, "error")
                self._set_status("Preview Error", tone="error")
        else:
            self.set_display_text(
                f"Capture Failed ({display_name})\nCheck camera connection and tap Redo Capture.",
                is_error=True,
            )
            self._set_row_state(self.current_cam_index, "error")
            self._set_status("Capture Error — Check Camera", tone="error")

        self._show_review_buttons()

    # --- NAVIGATION ACTIONS ---
    def on_redo(self):
        if self.testing:
            self._start_live_stream(self.current_cam_index)
        else:
            self.start_capture_for_current_index()

    def on_finish_session(self):
        self._stop_active_stream()
        self._hide_review_buttons("Returning to home screen...")
        self.step_counter_lbl.configure(text="Complete")
        self.active_angle_lbl.configure(text="All Saved")
        self.set_display_text("All 4 Angles Captured Successfully")
        self._set_status("Profile Saved Successfully", tone="success")

        if self.testing:
            self._print_session_summary()

        self.controller.save_current_profile(self.save_dir, self.timestamp)
        self.after(2000, lambda: self.controller.show_frame("LandingScreen"))

    def on_continue(self):
        if self.testing:
            self._stop_active_stream()
            self._refresh_all_row_states(active_idx=None)

            # If current camera finished 5/5, jump to the next camera still < 5
            cur_angle = self.camera_angles[self.current_cam_index]
            if self._angle_trial_counts.get(cur_angle, 0) >= self.TARGET_TRIALS_PER_CAM:
                next_idx = self._next_incomplete_cam_index()
                if next_idx is not None:
                    self.current_cam_index = next_idx
                    self._start_live_stream(self.current_cam_index)
                    return
                self.on_finish_session()
                return

            # Otherwise advance sequentially; finish on last camera
            self.current_cam_index += 1
            if self.current_cam_index < len(self.camera_indices):
                self._start_live_stream(self.current_cam_index)
            else:
                self.on_finish_session()
            return

        # Production flow (TESTING = False)
        self._set_row_state(self.current_cam_index, "done")
        self.current_cam_index += 1
        total = len(self.camera_indices)
        self.progress.set(self.current_cam_index / total)
        self.pct_label.configure(text=f"{self.current_cam_index} / {total}")

        if self.current_cam_index < total:
            self.start_capture_for_current_index()
        else:
            self.on_finish_session()