# screens/capture_screen.py
import os
import time
import threading
from datetime import datetime
import cv2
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

    ERROR_BG = "#FEE2E2"
    ERROR_BORDER = "#EF4444"
    ERROR_TEXT = "#B91C1C"

    # 16:9 Preview Dimensions (fits comfortably inside 1024x600 two-column layout)
    PREVIEW_WIDTH = 576
    PREVIEW_HEIGHT = 324

    ANGLE_DISPLAY_NAMES = {
        "Face": "Face",
        "LeftSide": "Left Side",
        "RightSide": "Right Side",
        "Rear": "Rear",
    }

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller

        # Camera indices mapped to their respective angles
        self.camera_indices = [0, 2, 4, 6]
        self.camera_angles = ["Face", "LeftSide", "RightSide", "Rear"]

        self.current_cam_index = 0
        self.save_dir = ""
        self.timestamp = ""
        self.current_img_path = ""
        self.image_cache = []
        self.img_display = None
        self.cam_boxes = []
        self._cam_rows = []

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.counter_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.section_font = ctk.CTkFont(family="Arial", size=13, weight="bold")
        self.status_font = ctk.CTkFont(family="Arial", size=15, weight="bold")
        self.preview_msg_font = ctk.CTkFont(family="Arial", size=16, weight="bold")
        self.row_title_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.row_state_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.btn_font = ctk.CTkFont(family="Arial", size=15, weight="bold")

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
            text="Photo Capture",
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
        body.pack(expand=True, fill="both", padx=20, pady=16)

        # Left Card: Camera Preview & Status Banner
        preview_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        preview_card.pack(side="left", fill="y", padx=(0, 16))

        preview_top = ctk.CTkFrame(preview_card, fg_color="transparent")
        preview_top.pack(fill="x", padx=14, pady=(12, 8))

        ctk.CTkLabel(
            preview_top,
            text="Camera Preview",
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

        # Bulletproof Image Display Container
        self.img_container = ctk.CTkFrame(
            preview_card,
            width=self.PREVIEW_WIDTH,
            height=self.PREVIEW_HEIGHT,
            fg_color="#E2E8F0",
            corner_radius=10,
        )
        self.img_container.pack(padx=14)
        self.img_container.pack_propagate(False)
        self.set_display_text("Loading Camera...")

        # Status Banner below Preview
        self.status_box = ctk.CTkFrame(
            preview_card,
            height=52,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        self.status_box.pack(fill="x", padx=14, pady=(12, 14))
        self.status_box.pack_propagate(False)

        self.status_lbl = ctk.CTkLabel(
            self.status_box,
            text="Initializing...",
            font=self.status_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.status_lbl.pack(expand=True, padx=14)

        # Right Card: Progress Checklist & Review Actions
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
        prog_header.pack(fill="x", padx=16, pady=(14, 6))

        ctk.CTkLabel(
            prog_header,
            text="Capture Progress",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(side="left")

        self.pct_label = ctk.CTkLabel(
            prog_header,
            text="0 / 4",
            font=self.section_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.pct_label.pack(side="right")

        self.progress = ctk.CTkProgressBar(
            control_card,
            height=10,
            corner_radius=5,
            fg_color="#E2E8F0",
            progress_color=self.BRAND_TEAL,
        )
        self.progress.pack(fill="x", padx=16, pady=(0, 14))
        self.progress.set(0)

        # 4-Angle Checklist
        checklist_frame = ctk.CTkFrame(control_card, fg_color="transparent")
        checklist_frame.pack(fill="x", padx=16)

        for i, angle in enumerate(self.camera_angles):
            display_name = self.ANGLE_DISPLAY_NAMES.get(angle, angle)
            row = ctk.CTkFrame(
                checklist_frame,
                height=46,
                corner_radius=10,
                fg_color=self.SUBTLE_BG,
                border_width=1,
                border_color=self.CARD_BORDER,
            )
            row.pack(fill="x", pady=4)
            row.pack_propagate(False)

            name_lbl = ctk.CTkLabel(
                row,
                text=f"{i + 1}. {display_name}",
                font=self.row_title_font,
                text_color=self.TEXT_SECONDARY,
            )
            name_lbl.pack(side="left", padx=14)

            state_lbl = ctk.CTkLabel(
                row,
                text="Pending",
                font=self.row_state_font,
                text_color=self.TEXT_MUTED,
            )
            state_lbl.pack(side="right", padx=14)

            self.cam_boxes.append(row)
            self._cam_rows.append((row, name_lbl, state_lbl))

        # Fixed-Height Action Button Area at Bottom (prevents layout shift)
        self.btn_frame = ctk.CTkFrame(
            control_card,
            height=108,
            fg_color="transparent",
        )
        self.btn_frame.pack(side="bottom", fill="x", padx=16, pady=14)
        self.btn_frame.pack_propagate(False)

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
            text="↻ Redo Capture",
            height=44,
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
            wraplength=300,
        )

    # --- UI STATE HELPERS ---
    def _angle_label(self, angle_key):
        return self.ANGLE_DISPLAY_NAMES.get(angle_key, angle_key)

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
        else:
            self.status_box.configure(
                fg_color=self.SUBTLE_BG, border_color=self.CARD_BORDER
            )
            self.status_lbl.configure(text=message, text_color=self.TEXT_PRIMARY)

    def _set_row_state(self, index, state):
        row, name_lbl, state_lbl = self._cam_rows[index]
        if state == "done":
            row.configure(fg_color=self.WEIGHT_BG, border_color=self.WEIGHT_BORDER)
            name_lbl.configure(text_color=self.WEIGHT_VALUE)
            state_lbl.configure(text="Saved", text_color=self.WEIGHT_VALUE)
        elif state == "active":
            row.configure(
                fg_color=self.BRAND_TEAL_SOFT, border_color=self.BRAND_TEAL
            )
            name_lbl.configure(text_color=self.TEXT_PRIMARY)
            state_lbl.configure(text="Active", text_color=self.BRAND_TEAL)
        elif state == "error":
            row.configure(fg_color=self.ERROR_BG, border_color=self.ERROR_BORDER)
            name_lbl.configure(text_color=self.ERROR_TEXT)
            state_lbl.configure(text="Retry", text_color=self.ERROR_TEXT)
        else:
            row.configure(fg_color=self.SUBTLE_BG, border_color=self.CARD_BORDER)
            name_lbl.configure(text_color=self.TEXT_SECONDARY)
            state_lbl.configure(text="Pending", text_color=self.TEXT_MUTED)

    def _show_review_buttons(self):
        self.wait_hint_lbl.pack_forget()
        is_last = self.current_cam_index == len(self.camera_indices) - 1
        self.continue_btn.configure(
            text="Finish & Save" if is_last else "Continue →"
        )
        self.continue_btn.pack(fill="x", pady=(0, 10))
        self.redo_btn.pack(fill="x")

    def _hide_review_buttons(self, hint_text=None):
        self.continue_btn.pack_forget()
        self.redo_btn.pack_forget()
        if hint_text:
            self.wait_hint_lbl.configure(text=hint_text)
            self.wait_hint_lbl.pack(expand=True)
        else:
            self.wait_hint_lbl.pack_forget()

    # --- BULLETPROOF IMAGE/TEXT HANDLERS ---
    def set_display_text(self, text_str, is_error=False):
        """Destroys the old label and replaces it with text to prevent Tkinter TclErrors."""
        if self.img_display is not None:
            self.img_display.destroy()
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
        """Destroys the old label and replaces it with an image to prevent Tkinter TclErrors."""
        if self.img_display is not None:
            self.img_display.destroy()
        self.img_display = ctk.CTkLabel(self.img_container, text="", image=ctk_img)
        self.img_display.pack(expand=True, fill="both")

    # --- APP LOGIC ---
    def on_show(self):
        self.current_cam_index = 0
        self.progress.set(0)
        self.pct_label.configure(text=f"0 / {len(self.camera_indices)}")
        self.image_cache.clear()
        self.set_display_text("Loading Camera...")

        rfid = getattr(self.controller, "current_rfid", "")
        if rfid:
            self.header_sub.configure(text=f"RFID  {rfid}  |  4-Angle Capture")
        else:
            self.header_sub.configure(text="4-Angle Goat Imaging")

        for i in range(len(self._cam_rows)):
            self._set_row_state(i, "pending")

        self.timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        folder_name = f"{self.controller.current_rfid}_{self.timestamp}"
        self.save_dir = os.path.join(self.controller.db_path, folder_name)
        os.makedirs(self.save_dir, exist_ok=True)

        self.start_capture_for_current_index()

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

        # Save as [RFID]_[Angle].jpg
        self.current_img_path = os.path.join(
            self.save_dir, f"{self.controller.current_rfid}_{angle}.jpg"
        )

        cap = cv2.VideoCapture(idx, cv2.CAP_V4L2)
        success = False

        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

            timeout = 10.0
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

        time.sleep(0.5)
        self.after(0, self.display_review_screen, success)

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
                self.image_cache.append(new_img)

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

    def on_redo(self):
        self.start_capture_for_current_index()

    def on_continue(self):
        self._set_row_state(self.current_cam_index, "done")

        self.current_cam_index += 1
        total = len(self.camera_indices)
        self.progress.set(self.current_cam_index / total)
        self.pct_label.configure(text=f"{self.current_cam_index} / {total}")

        if self.current_cam_index < total:
            self.start_capture_for_current_index()
        else:
            self._hide_review_buttons("Returning to home screen...")
            self.step_counter_lbl.configure(text="Complete")
            self.active_angle_lbl.configure(text="All Saved")
            self.set_display_text("All 4 Angles Captured Successfully")
            self._set_status("Profile Saved Successfully", tone="success")

            self.controller.save_current_profile(self.save_dir, self.timestamp)
            self.after(2000, lambda: self.controller.show_frame("LandingScreen"))