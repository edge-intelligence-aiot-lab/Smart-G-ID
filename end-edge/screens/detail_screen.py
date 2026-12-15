# screens/detail_screen.py
import os
import shutil
import customtkinter as ctk
from PIL import Image, ImageOps


class DetailScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches LandingScreen)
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

    WEIGHT_BG = "#ECFDF5"
    WEIGHT_BORDER = "#A7F3D0"
    WEIGHT_LABEL = "#059669"
    WEIGHT_VALUE = "#065F46"

    # 2x2 Photo Grid Sizing (fits cleanly on 1024x600)
    IMG_WIDTH = 236
    IMG_HEIGHT = 148

    ANGLE_SPECS = [
        ("Face", "Face"),
        ("LeftSide", "Left Side"),
        ("RightSide", "Right Side"),
        ("Rear", "Rear"),
    ]

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller
        self.goat_data = {}
        self.angles = [key for key, _ in self.ANGLE_SPECS]
        self.image_slots = {}
        self.image_cache = []
        self.info_labels = {}

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.section_font = ctk.CTkFont(family="Arial", size=13, weight="bold")
        self.angle_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.field_lbl_font = ctk.CTkFont(family="Arial", size=13, weight="bold")
        self.field_val_font = ctk.CTkFont(family="Arial", size=14)
        self.rfid_font = ctk.CTkFont(family="Courier", size=13, weight="bold")
        self.weight_lbl_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.weight_val_font = ctk.CTkFont(family="Arial", size=22, weight="bold")

        self.setup_ui()

    def setup_ui(self):
        # --- High-Contrast Top Navigation Bar ---
        self.header = ctk.CTkFrame(
            self,
            height=84,
            corner_radius=0,
            fg_color=self.HEADER_BG,
        )
        self.header.pack(fill="x", side="top")
        self.header.pack_propagate(False)

        ctk.CTkFrame(
            self,
            height=2,
            corner_radius=0,
            fg_color=self.HEADER_BORDER,
        ).pack(fill="x", side="top")

        # Left: Back button
        ctk.CTkButton(
            self.header,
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
            command=lambda: self.controller.show_frame("LandingScreen"),
        ).pack(side="left", padx=(20, 16), pady=20)

        # Left: Accent bar + Goat title & RFID subtitle
        title_box = ctk.CTkFrame(self.header, fg_color="transparent")
        title_box.pack(side="left", fill="y", pady=16)

        ctk.CTkFrame(
            title_box,
            width=4,
            corner_radius=2,
            fg_color=self.BRAND_TEAL,
        ).pack(side="left", fill="y", padx=(0, 12), pady=2)

        text_col = ctk.CTkFrame(title_box, fg_color="transparent")
        text_col.pack(side="left", fill="y")

        self.header_title = ctk.CTkLabel(
            text_col,
            text="Goat Profile",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        )
        self.header_title.pack(anchor="w")

        self.header_sub = ctk.CTkLabel(
            text_col,
            text="RFID  —",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        )
        self.header_sub.pack(anchor="w", pady=(2, 0))

        # Right: Delete action button
        ctk.CTkButton(
            self.header,
            text="Delete Record",
            width=138,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#FEE2E2",
            hover_color="#FECACA",
            text_color="#B91C1C",
            border_width=1,
            border_color="#EF4444",
            command=self.delete_record,
        ).pack(side="right", padx=(0, 20), pady=20)

        # --- Main Two-Column Content Area ---
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(expand=True, fill="both", padx=20, pady=16)

        # Left Card: 2x2 Captured Angles Grid
        photos_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        photos_card.pack(side="left", fill="y", padx=(0, 16))

        ctk.CTkLabel(
            photos_card,
            text="Captured Photos",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        ).pack(fill="x", padx=16, pady=(14, 6))

        self.grid_frame = ctk.CTkFrame(photos_card, fg_color="transparent")
        self.grid_frame.pack(expand=True, padx=10, pady=(0, 10))

        for i, (angle_key, angle_label) in enumerate(self.ANGLE_SPECS):
            r = i // 2
            c = i % 2

            cell = ctk.CTkFrame(
                self.grid_frame,
                fg_color=self.SUBTLE_BG,
                corner_radius=10,
                border_width=1,
                border_color=self.CARD_BORDER,
            )
            cell.grid(row=r, column=c, padx=6, pady=6)

            img_container = ctk.CTkFrame(
                cell,
                width=self.IMG_WIDTH,
                height=self.IMG_HEIGHT,
                fg_color="#E2E8F0",
                corner_radius=8,
            )
            img_container.pack(padx=6, pady=(6, 4))
            img_container.pack_propagate(False)

            ctk.CTkLabel(
                cell,
                text=angle_label,
                font=self.angle_font,
                text_color=self.TEXT_SECONDARY,
            ).pack(pady=(0, 6))

            self.image_slots[angle_key] = img_container

        # Right Card: Weight Summary & Profile Details
        details_card = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        details_card.pack(side="left", expand=True, fill="both")

        # Highlighted Weight Banner (matches LandingScreen card footer)
        weight_box = ctk.CTkFrame(
            details_card,
            height=62,
            corner_radius=12,
            fg_color=self.WEIGHT_BG,
            border_width=1,
            border_color=self.WEIGHT_BORDER,
        )
        weight_box.pack(fill="x", padx=18, pady=(18, 14))
        weight_box.pack_propagate(False)

        ctk.CTkLabel(
            weight_box,
            text="RECORDED WEIGHT",
            font=self.weight_lbl_font,
            text_color=self.WEIGHT_LABEL,
        ).pack(side="left", padx=16)

        weight_val_lbl = ctk.CTkLabel(
            weight_box,
            text="0.0 kg",
            font=self.weight_val_font,
            text_color=self.WEIGHT_VALUE,
        )
        weight_val_lbl.pack(side="right", padx=16)
        self.info_labels["Weight"] = weight_val_lbl

        # Key-Value Profile Rows
        self.details_frame = ctk.CTkFrame(details_card, fg_color="transparent")
        self.details_frame.pack(expand=True, fill="both", padx=18, pady=(0, 14))

        fields = ["Name", "RFID", "Breed", "Gender", "Health", "Date Saved"]
        for idx, field in enumerate(fields):
            row = ctk.CTkFrame(self.details_frame, fg_color="transparent")
            row.pack(fill="x", pady=8)

            ctk.CTkLabel(
                row,
                text=field,
                font=self.field_lbl_font,
                width=105,
                anchor="w",
                text_color=self.TEXT_MUTED,
            ).pack(side="left")

            val_font = self.rfid_font if field == "RFID" else self.field_val_font
            val_lbl = ctk.CTkLabel(
                row,
                text="—",
                font=val_font,
                text_color=self.TEXT_PRIMARY,
                anchor="w",
                justify="left",
                wraplength=230,
            )
            val_lbl.pack(side="left", fill="x", expand=True)
            self.info_labels[field] = val_lbl

            if idx < len(fields) - 1:
                ctk.CTkFrame(
                    self.details_frame,
                    height=1,
                    fg_color=self.CARD_BORDER,
                ).pack(fill="x")

    def _format_weight(self, raw_weight):
        text = str(raw_weight or "").strip()
        if not text:
            return "N/A"
        return text if text.lower().endswith("kg") else f"{text} kg"

    def load_goat_data(self, goat_data):
        self.goat_data = goat_data
        self.image_cache.clear()

        name = str(goat_data.get("name") or "Unnamed Goat").strip()
        rfid = str(goat_data.get("id") or "N/A").strip()
        gender = str(goat_data.get("gender") or goat_data.get("sex") or "N/A").strip()
        breed = str(goat_data.get("breed") or "N/A").strip()
        health = str(goat_data.get("health") or "N/A").strip()
        date_saved = str(goat_data.get("date_saved") or "N/A").strip()

        self.header_title.configure(text=name)
        self.header_sub.configure(text=f"RFID  {rfid}")

        self.info_labels["Name"].configure(text=name)
        self.info_labels["RFID"].configure(text=rfid)
        self.info_labels["Weight"].configure(
            text=self._format_weight(goat_data.get("weight"))
        )
        self.info_labels["Gender"].configure(text=gender)
        self.info_labels["Breed"].configure(text=breed)
        self.info_labels["Health"].configure(text=health)
        self.info_labels["Date Saved"].configure(text=date_saved)

        # Load all 4 angle images with aspect-safe cropping
        folder_path = goat_data.get("folder_path", "")
        resample = getattr(Image, "Resampling", Image).LANCZOS

        for angle in self.angles:
            container = self.image_slots[angle]
            for widget in container.winfo_children():
                widget.destroy()

            expected_path = os.path.join(folder_path, f"{rfid}_{angle}.jpg")

            if os.path.exists(expected_path):
                try:
                    with Image.open(expected_path) as img:
                        fitted = ImageOps.fit(
                            img.convert("RGB"),
                            (self.IMG_WIDTH, self.IMG_HEIGHT),
                            method=resample,
                        )
                    ctk_img = ctk.CTkImage(
                        light_image=fitted,
                        size=(self.IMG_WIDTH, self.IMG_HEIGHT),
                    )
                    self.image_cache.append(ctk_img)
                    ctk.CTkLabel(container, image=ctk_img, text="").pack(
                        expand=True, fill="both"
                    )
                except Exception as e:
                    print(f"Failed to load {expected_path}: {e}")
                    ctk.CTkLabel(
                        container,
                        text="Load Error",
                        font=self.angle_font,
                        text_color=self.TEXT_MUTED,
                    ).pack(expand=True)
            else:
                ctk.CTkLabel(
                    container,
                    text="No Photo",
                    font=self.angle_font,
                    text_color=self.TEXT_MUTED,
                ).pack(expand=True)

    def delete_record(self):
        folder = self.goat_data.get("folder_path")
        if folder and os.path.exists(folder):
            try:
                shutil.rmtree(folder)
                print(f"Deleted profile: {folder}")
            except Exception as e:
                print(f"Error deleting folder {folder}: {e}")

        self.controller.show_frame("LandingScreen")