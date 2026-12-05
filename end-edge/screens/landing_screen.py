# screens/landing_screen.py
import os
import json
import customtkinter as ctk
from PIL import Image
from config import BG_LIGHT


class LandingScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller

        self.title_font = ctk.CTkFont(family="Arial", size=20, weight="bold")
        self.account_font = ctk.CTkFont(family="Arial", size=12)
        self.card_font = ctk.CTkFont(family="Arial", size=18, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=14)
        self.add_font = ctk.CTkFont(family="Arial", size=56, weight="bold")
        self.btn_font = ctk.CTkFont(family="Arial", size=13, weight="bold")

        self.start_y = 0
        self.is_dragging = False  # Track if user is scrolling or tapping

        self.setup_ui()

    def setup_ui(self):
        header = ctk.CTkFrame(self, height=74, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)

        # --- Right-side action buttons (sized cleanly for 1024px width) ---
        ctk.CTkButton(
            header,
            text="Exit",
            width=74,
            height=40,
            font=self.btn_font,
            fg_color="#c0392b",
            hover_color="#e74c3c",
            command=self.controller.exit_kiosk,
        ).pack(side="right", padx=(0, 14), pady=17)

        ctk.CTkButton(
            header,
            text="Logout",
            width=86,
            height=40,
            font=self.btn_font,
            fg_color="#475569",
            hover_color="#64748b",
            command=self.controller.logout,
        ).pack(side="right", padx=(0, 8), pady=17)

        ctk.CTkButton(
            header,
            text="Calibrate",
            width=100,
            height=40,
            font=self.btn_font,
            fg_color="#d97706",
            hover_color="#f59e0b",
            command=lambda: self.controller.show_frame("CalibrationScreen"),
        ).pack(side="right", padx=(0, 8), pady=17)

        ctk.CTkButton(
            header,
            text="Sync Mobile",
            width=114,
            height=40,
            font=self.btn_font,
            fg_color="#16a34a",
            hover_color="#22c55e",
            command=lambda: self.controller.show_frame("SyncQrScreen"),
        ).pack(side="right", padx=(0, 8), pady=17)

        # --- Left-side title + active account status ---
        title_box = ctk.CTkFrame(header, fg_color="transparent")
        title_box.pack(side="left", fill="y", padx=(18, 10), pady=10)

        ctk.CTkLabel(
            title_box,
            text="Goat Profiling System",
            font=self.title_font,
            text_color="white",
            anchor="w",
        ).pack(anchor="w")

        self.account_label = ctk.CTkLabel(
            title_box,
            text="Waiting for RFID...",
            font=self.account_font,
            text_color="#dbeafe",
            anchor="w",
        )
        self.account_label.pack(anchor="w")

        # --- Scrollable goat card grid ---
        self.scroll_frame = ctk.CTkScrollableFrame(self, fg_color="transparent")
        self.scroll_frame.pack(fill="both", expand=True, padx=40, pady=20)
        self.scroll_frame._scrollbar.grid_forget()

        self.enable_touch_scroll(self.scroll_frame)
        self.enable_touch_scroll(self.scroll_frame._parent_canvas)
        self.enable_touch_scroll(self.scroll_frame._parent_frame)

    def on_show(self):
        self.update_account_badge()
        for widget in self.scroll_frame.winfo_children():
            widget.destroy()
        self.populate_grid()
        self.scroll_frame._parent_canvas.yview_moveto(0)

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
        if len(display_name) > 28:
            display_name = display_name[:25] + "..."

        if display_name:
            self.account_label.configure(
                text=f"Account: {display_name}  •  Waiting for RFID..."
            )
        else:
            self.account_label.configure(text="Waiting for RFID...")

    def populate_grid(self):
        columns = 3
        self.scroll_frame.grid_columnconfigure((0, 1, 2), weight=1)
        self.create_add_card(self.scroll_frame, 0, 0)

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

        for i, goat in enumerate(goats, start=1):
            row = i // columns
            col = i % columns
            self.create_goat_card(self.scroll_frame, goat, row, col)

    def _format_weight(self, raw_weight):
        text = str(raw_weight or "0.0").strip()
        if not text:
            return "0.0 kg"
        return text if text.lower().endswith("kg") else f"{text} kg"

    def create_goat_card(self, parent, goat, row, col):
        card = ctk.CTkFrame(
            parent,
            width=290,
            height=290,
            corner_radius=15,
            fg_color="white",
            border_width=1,
            border_color="#dce4ee",
        )
        card.grid(row=row, column=col, padx=10, pady=15)
        card.grid_propagate(False)

        img_box = ctk.CTkFrame(card, height=130, corner_radius=10, fg_color="#e9ecef")
        img_box.pack(fill="x", padx=20, pady=(20, 10))
        img_box.pack_propagate(False)

        folder_path = goat.get("folder_path", "")
        image_loaded = False

        if os.path.exists(folder_path):
            for file in sorted(os.listdir(folder_path)):
                if file.lower().endswith((".png", ".jpg", ".jpeg")):
                    img_path = os.path.join(folder_path, file)
                    try:
                        with Image.open(img_path) as img:
                            pil_img = img.copy()
                        ctk_img = ctk.CTkImage(light_image=pil_img, size=(250, 130))

                        img_lbl = ctk.CTkLabel(img_box, image=ctk_img, text="")
                        img_lbl.image = ctk_img
                        img_lbl.pack(expand=True, fill="both")
                        image_loaded = True
                        break
                    except Exception as e:
                        print(f"Failed to load image: {e}")

        if not image_loaded:
            ctk.CTkLabel(
                img_box,
                text="[ No Image Found ]",
                font=self.sub_font,
                text_color="gray",
            ).pack(expand=True)

        display_title = goat.get("name") or goat.get("breed") or "Unknown"
        ctk.CTkLabel(
            card, text=display_title, font=self.card_font, text_color="#212529"
        ).pack(pady=(5, 0))
        ctk.CTkLabel(
            card,
            text=f"RFID: {goat.get('id', 'Unknown')}",
            font=self.sub_font,
            text_color="#6c757d",
        ).pack(pady=(0, 10))

        weight_box = ctk.CTkFrame(card, height=50, corner_radius=8, fg_color="#F0FDF4")
        weight_box.pack(fill="x", padx=20, pady=(0, 15))
        weight_box.pack_propagate(False)
        ctk.CTkLabel(
            weight_box,
            text="WEIGHT:",
            font=ctk.CTkFont(family="Arial", size=11, weight="bold"),
            text_color="#48BB78",
        ).pack(side="left", padx=15)
        ctk.CTkLabel(
            weight_box,
            text=self._format_weight(goat.get("weight")),
            font=ctk.CTkFont(family="Arial", size=18, weight="bold"),
            text_color="#2F855A",
        ).pack(side="right", padx=15)

        # Bind touch-scroll first, then tap-to-open so dragging on a card works smoothly
        self.enable_touch_scroll(card)
        self.make_card_clickable(card, goat)

    def create_add_card(self, parent, row, col):
        card = ctk.CTkFrame(
            parent,
            width=290,
            height=290,
            corner_radius=15,
            fg_color="#e3f2fd",
            border_width=2,
            border_color="#90caf9",
        )
        card.grid(row=row, column=col, padx=10, pady=15)
        card.grid_propagate(False)
        btn = ctk.CTkButton(
            card,
            text="+",
            font=self.add_font,
            fg_color="transparent",
            text_color="#1976d2",
            hover_color="#bbdefb",
            command=lambda: self.controller.show_frame("PreparationScreen"),
        )
        btn.pack(expand=True, fill="both", padx=15, pady=(15, 0))
        ctk.CTkLabel(
            card,
            text="Add New Goat\n(Or Tap RFID)",
            font=self.card_font,
            text_color="#1976d2",
        ).pack(pady=(0, 25))
        self.enable_touch_scroll(card)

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
        # Only open if the user tapped, not dragged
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
        if abs(delta_y) > 10:  # Threshold for considering it a drag vs a tap
            canvas = self.scroll_frame._parent_canvas
            top, bottom = canvas.yview()

            # If all cards already fit on screen, disable scrolling completely
            if top <= 0.0 and bottom >= 1.0:
                return

            # Prevent scrolling past the top or bottom bounds
            if delta_y < 0 and top <= 0.0:
                return
            if delta_y > 0 and bottom >= 1.0:
                return

            self.is_dragging = True
            canvas.yview_scroll(int(delta_y / 5), "units")
            self.start_y = event.y_root

    def on_touch_release(self, event):
        # Reset drag state shortly after release
        self.after(100, lambda: setattr(self, "is_dragging", False))