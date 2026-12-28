# screens/landing_screen.py
import os
import json
import customtkinter as ctk
from PIL import Image, ImageOps
import config

ENABLE_SCALE_TEST_SCREEN = getattr(config, "ENABLE_SCALE_TEST_SCREEN", False)


class LandingScreen(ctk.CTkFrame):
    # Modern High-Contrast Agri-Tech Palette
    CANVAS_BG = "#F1F5F9"
    HEADER_BG = "#FFFFFF"
    HEADER_BORDER = "#CBD5E1"
    SURFACE_BG = "#FFFFFF"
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
    WEIGHT_LABEL = "#059669"
    WEIGHT_VALUE = "#065F46"

    # 4-Column Grid Sizing (4 * (228 + 12) = 960px)
    GRID_COLUMNS = 4
    CARD_WIDTH = 228
    CARD_HEIGHT = 276
    IMG_WIDTH = CARD_WIDTH - 20
    IMG_HEIGHT = 118

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.status_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.account_font = ctk.CTkFont(family="Arial", size=13)
        self.btn_font = ctk.CTkFont(family="Arial", size=13, weight="bold")

        self.card_title_font = ctk.CTkFont(family="Arial", size=15, weight="bold")
        self.card_sub_font = ctk.CTkFont(family="Arial", size=11)
        self.rfid_font = ctk.CTkFont(family="Courier", size=10, weight="bold")
        self.weight_lbl_font = ctk.CTkFont(family="Arial", size=10, weight="bold")
        self.weight_val_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.add_icon_font = ctk.CTkFont(family="Arial", size=26, weight="bold")

        self.start_y = 0
        self.is_dragging = False
        self._all_goats = []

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

        # Crisp bottom divider line under header
        ctk.CTkFrame(
            self,
            height=2,
            corner_radius=0,
            fg_color=self.HEADER_BORDER,
        ).pack(fill="x", side="top")

        # Right-side action controls (ordered right-to-left)
        ctk.CTkButton(
            header,
            text="Exit",
            width=70,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#FEE2E2",
            hover_color="#FECACA",
            text_color="#B91C1C",
            border_width=1,
            border_color="#EF4444",
            command=self.controller.exit_kiosk,
        ).pack(side="right", padx=(0, 16), pady=20)

        ctk.CTkButton(
            header,
            text="Logout",
            width=86,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#F1F5F9",
            hover_color="#E2E8F0",
            text_color=self.TEXT_PRIMARY,
            border_width=1,
            border_color="#94A3B8",
            command=self.controller.logout,
        ).pack(side="right", padx=(0, 8), pady=20)

        ctk.CTkButton(
            header,
            text="Calibrate",
            width=98,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#FEF3C7",
            hover_color="#FDE68A",
            text_color="#92400E",
            border_width=1,
            border_color="#F59E0B",
            command=lambda: self.controller.show_frame("CalibrationScreen"),
        ).pack(side="right", padx=(0, 8), pady=20)

        if ENABLE_SCALE_TEST_SCREEN:
            ctk.CTkButton(
                header,
                text="Test Scale",
                width=104,
                height=44,
                corner_radius=10,
                font=self.btn_font,
                fg_color="#EEF2FF",
                hover_color="#E0E7FF",
                text_color="#3730A3",
                border_width=1,
                border_color="#6366F1",
                command=lambda: self.controller.show_frame("ScaleTestScreen"),
            ).pack(side="right", padx=(0, 8), pady=20)

        ctk.CTkButton(
            header,
            text="Sync Mobile",
            width=122,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=lambda: self.controller.show_frame("SyncQrScreen"),
        ).pack(side="right", padx=(0, 8), pady=20)

        if bool(getattr(self.controller, "testing", False)):
            ctk.CTkButton(
                header,
                text="+ Clone Goat",
                width=116,
                height=44,
                corner_radius=10,
                font=self.btn_font,
                fg_color="#F5F3FF",
                hover_color="#EDE9FE",
                text_color="#5B21B6",
                border_width=1,
                border_color="#8B5CF6",
                command=self.on_clone_goat_clicked,
            ).pack(side="right", padx=(0, 8), pady=20)

        # Left-side title & status
        title_box = ctk.CTkFrame(header, fg_color="transparent")
        title_box.pack(side="left", fill="y", padx=(20, 10), pady=16)

        accent_bar = ctk.CTkFrame(
            title_box,
            width=4,
            corner_radius=2,
            fg_color=self.BRAND_TEAL,
        )
        accent_bar.pack(side="left", fill="y", padx=(0, 12), pady=2)

        text_col = ctk.CTkFrame(title_box, fg_color="transparent")
        text_col.pack(side="left", fill="y")

        ctk.CTkLabel(
            text_col,
            text="Smart G-ID",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        status_row = ctk.CTkFrame(text_col, fg_color="transparent")
        status_row.pack(anchor="w", pady=(2, 0))

        self.rfid_dot = ctk.CTkLabel(
            status_row,
            text="RFID Ready",
            font=self.status_font,
            text_color="#15803D",
        )
        self.rfid_dot.pack(side="left")

        ctk.CTkLabel(
            status_row,
            text="  |  ",
            font=self.account_font,
            text_color="#CBD5E1",
        ).pack(side="left")

        self.account_label = ctk.CTkLabel(
            status_row,
            text="Tap tag to weigh or register",
            font=self.account_font,
            text_color=self.TEXT_MUTED,
        )
        self.account_label.pack(side="left")

        # --- Scrollable 4-Column Goat Card Grid ---
        self.scroll_frame = ctk.CTkScrollableFrame(self, fg_color="transparent")
        self.scroll_frame.pack(fill="both", expand=True, padx=20, pady=(14, 16))
        self.scroll_frame._scrollbar.grid_forget()

        self.enable_touch_scroll(self.scroll_frame)
        self.enable_touch_scroll(self.scroll_frame._parent_canvas)
        self.enable_touch_scroll(self.scroll_frame._parent_frame)

    def on_show(self):
        self.update_account_badge()
        self._all_goats = self._load_goats_from_disk()
        self._render_grid()
        self.scroll_frame._parent_canvas.yview_moveto(0)

    def on_clone_goat_clicked(self):
        if not getattr(self.controller, "testing", False):
            return
        try:
            profile, img_count = self.controller.clone_test_goat_profile()
            self._all_goats = self._load_goats_from_disk()
            self._render_grid()
            self.account_label.configure(
                text=f"Cloned {profile['name']} ({profile['id']}, {img_count} imgs)"
            )
            self.after(3000, self.update_account_badge)
        except Exception as e:
            print(f"Failed to clone test goat: {e}")
            self.account_label.configure(text=f"Clone failed: {e}")
            self.after(3000, self.update_account_badge)

    def update_account_badge(self):
        account = getattr(self.controller, "active_account", None)
        display_name = ""
        if isinstance(account, dict):
            display_name = (
                account.get("name")
                or account.get("email")
                or account.get("id")
                or ""
            )
        elif isinstance(account, str):
            display_name = account

        display_name = str(display_name).strip()
        if len(display_name) > 22:
            display_name = display_name[:19] + "..."

        if display_name:
            self.account_label.configure(text=f"{display_name}  |  Tap tag")
        else:
            self.account_label.configure(text="Tap tag to weigh or register")

    def _load_goats_from_disk(self):
        goats = []
        if os.path.exists(self.controller.db_path):
            for folder in sorted(os.listdir(self.controller.db_path), reverse=True):
                if folder.startswith("."):
                    continue
                folder_path = os.path.join(self.controller.db_path, folder)
                if not os.path.isdir(folder_path):
                    continue
                profile_path = os.path.join(folder_path, "profile.json")
                if os.path.exists(profile_path):
                    try:
                        with open(profile_path, "r", encoding="utf-8") as f:
                            goat_data = json.load(f)
                        goat_data["folder_path"] = folder_path
                        goats.append(goat_data)
                    except Exception as e:
                        print(f"Skipping unreadable profile {profile_path}: {e}")
        return goats

    def _render_grid(self):
        for widget in self.scroll_frame.winfo_children():
            widget.destroy()

        columns = self.GRID_COLUMNS
        self.scroll_frame.grid_columnconfigure(
            tuple(range(columns)), weight=1, uniform="grid_col"
        )
        self.create_add_card(self.scroll_frame, 0, 0)

        for i, goat in enumerate(self._all_goats, start=1):
            row = i // columns
            col = i % columns
            self.create_goat_card(self.scroll_frame, goat, row, col)

    def _format_weight(self, raw_weight):
        text = str(raw_weight or "0.0").strip()
        if not text:
            return "0.0 kg"
        return text if text.lower().endswith("kg") else f"{text} kg"

    def _find_card_image_path(self, folder_path, rfid):
        if not folder_path or not os.path.exists(folder_path):
            return None

        # Prefer the front-facing photo when available
        preferred = os.path.join(folder_path, f"{rfid}_Face.jpg")
        if os.path.exists(preferred):
            return preferred

        for file in sorted(os.listdir(folder_path)):
            if file.lower().endswith((".png", ".jpg", ".jpeg")):
                return os.path.join(folder_path, file)
        return None

    def create_goat_card(self, parent, goat, row, col):
        card = ctk.CTkFrame(
            parent,
            width=self.CARD_WIDTH,
            height=self.CARD_HEIGHT,
            corner_radius=14,
            fg_color=self.SURFACE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        card.grid(row=row, column=col, padx=6, pady=8)
        card.pack_propagate(False)

        # Photo container
        img_box = ctk.CTkFrame(
            card,
            height=self.IMG_HEIGHT,
            corner_radius=10,
            fg_color="#E2E8F0",
        )
        img_box.pack(fill="x", padx=10, pady=(10, 8))
        img_box.pack_propagate(False)

        rfid = str(goat.get("id", "Unknown")).strip()
        img_path = self._find_card_image_path(goat.get("folder_path", ""), rfid)
        image_loaded = False

        if img_path:
            try:
                resample = getattr(Image, "Resampling", Image).LANCZOS
                with Image.open(img_path) as img:
                    fitted = ImageOps.fit(
                        img.convert("RGB"),
                        (self.IMG_WIDTH, self.IMG_HEIGHT),
                        method=resample,
                    )
                ctk_img = ctk.CTkImage(
                    light_image=fitted,
                    size=(self.IMG_WIDTH, self.IMG_HEIGHT),
                )

                img_lbl = ctk.CTkLabel(img_box, image=ctk_img, text="")
                img_lbl.image = ctk_img
                img_lbl.pack(expand=True, fill="both")
                image_loaded = True
            except Exception as e:
                print(f"Failed to load image: {e}")

        if not image_loaded:
            ctk.CTkLabel(
                img_box,
                text="No Photo Available",
                font=self.card_sub_font,
                text_color=self.TEXT_MUTED,
            ).pack(expand=True)

        # Name + Breed / Sex subtitle
        display_title = goat.get("name") or goat.get("breed") or "Unnamed Goat"
        ctk.CTkLabel(
            card,
            text=display_title,
            font=self.card_title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(fill="x", padx=12)

        breed = str(goat.get("breed") or "Unknown Breed").strip()
        sex = str(goat.get("gender") or goat.get("sex") or "").strip()
        meta_line = f"{breed}  •  {sex}" if sex and sex.lower() != "unknown" else breed

        ctk.CTkLabel(
            card,
            text=meta_line,
            font=self.card_sub_font,
            text_color=self.TEXT_SECONDARY,
            anchor="w",
        ).pack(fill="x", padx=12, pady=(1, 5))

        # Compact RFID chip row
        rfid_pill = ctk.CTkFrame(
            card,
            height=22,
            corner_radius=6,
            fg_color="#F8FAFC",
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        rfid_pill.pack(fill="x", padx=12, pady=(0, 8))
        rfid_pill.pack_propagate(False)

        ctk.CTkLabel(
            rfid_pill,
            text=f"RFID  {rfid}",
            font=self.rfid_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        ).pack(side="left", padx=8)

        # Weight footer badge
        weight_box = ctk.CTkFrame(
            card,
            height=38,
            corner_radius=10,
            fg_color=self.WEIGHT_BG,
            border_width=1,
            border_color=self.WEIGHT_BORDER,
        )
        weight_box.pack(fill="x", padx=10, pady=(0, 10))
        weight_box.pack_propagate(False)

        ctk.CTkLabel(
            weight_box,
            text="WEIGHT",
            font=self.weight_lbl_font,
            text_color=self.WEIGHT_LABEL,
        ).pack(side="left", padx=10)

        ctk.CTkLabel(
            weight_box,
            text=self._format_weight(goat.get("weight")),
            font=self.weight_val_font,
            text_color=self.WEIGHT_VALUE,
        ).pack(side="right", padx=10)

        # Bind touch-scroll first, then tap-to-open so dragging on a card works smoothly
        self.enable_touch_scroll(card)
        self.make_card_clickable(card, goat)

    def create_add_card(self, parent, row, col):
        card = ctk.CTkFrame(
            parent,
            width=self.CARD_WIDTH,
            height=self.CARD_HEIGHT,
            corner_radius=14,
            fg_color=self.BRAND_TEAL_SOFT,
            border_width=2,
            border_color=self.BRAND_TEAL_BORDER,
        )
        card.grid(row=row, column=col, padx=6, pady=8)
        card.pack_propagate(False)

        inner = ctk.CTkFrame(card, fg_color="transparent")
        inner.pack(expand=True, fill="x", padx=14)

        icon_circle = ctk.CTkButton(
            inner,
            text="+",
            width=58,
            height=58,
            corner_radius=29,
            font=self.add_icon_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=lambda: self.controller.show_frame("PreparationScreen"),
        )
        icon_circle.pack(pady=(0, 14))

        ctk.CTkLabel(
            inner,
            text="Register New Goat",
            font=self.card_title_font,
            text_color=self.TEXT_PRIMARY,
        ).pack()

        ctk.CTkLabel(
            inner,
            text="Tap an unregistered RFID tag\nor press here to begin",
            font=self.card_sub_font,
            text_color=self.TEXT_SECONDARY,
            justify="center",
            wraplength=self.CARD_WIDTH - 28,
        ).pack(pady=(6, 0))

        self.enable_touch_scroll(card)
        self._bind_add_card_tap(card)

    def _bind_add_card_tap(self, widget):
        widget.bind(
            "<ButtonRelease-1>",
            lambda event: (
                self.controller.show_frame("PreparationScreen")
                if not self.is_dragging
                else None
            ),
            add="+",
        )
        for child in widget.winfo_children():
            if not isinstance(child, ctk.CTkButton):
                self._bind_add_card_tap(child)

    def make_card_clickable(self, widget, goat_data):
        # Use add="+" so touch-scroll release handlers are preserved
        widget.bind(
            "<ButtonRelease-1>",
            lambda event, g=goat_data: self.on_card_clicked(g),
            add="+",
        )
        for child in widget.winfo_children():
            self.make_card_clickable(child, goat_data)

    def on_card_clicked(self, goat_data):
        if not self.is_dragging:
            self.controller.frames["DetailScreen"].load_goat_data(goat_data)
            self.controller.show_frame("DetailScreen")

    def enable_touch_scroll(self, widget):
        widget.bind("<ButtonPress-1>", self.on_touch_start, add="+")
        widget.bind("<B1-Motion>", self.on_touch_drag, add="+")
        widget.bind("<ButtonRelease-1>", self.on_touch_release, add="+")
        for child in widget.winfo_children():
            self.enable_touch_scroll(child)

    def on_touch_start(self, event):
        self.start_y = event.y_root
        self.is_dragging = False

    def on_touch_drag(self, event):
        delta_y = self.start_y - event.y_root
        if abs(delta_y) > 10:
            canvas = self.scroll_frame._parent_canvas
            top, bottom = canvas.yview()

            # If all cards already fit on screen, disable scrolling completely
            if top <= 0.0 and bottom >= 1.0:
                return

            if delta_y < 0 and top <= 0.0:
                return
            if delta_y > 0 and bottom >= 1.0:
                return

            self.is_dragging = True
            canvas.yview_scroll(int(delta_y / 5), "units")
            self.start_y = event.y_root

    def on_touch_release(self, event):
        self.after(100, lambda: setattr(self, "is_dragging", False))