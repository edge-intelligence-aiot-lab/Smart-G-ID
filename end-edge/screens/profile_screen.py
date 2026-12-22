# screens/profile_screen.py
import random
import customtkinter as ctk
from components.virtual_keyboard import VirtualKeyboard


class ProfileScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches Landing, Detail, Calibration, Capture, EditPrompt & Prep)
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
    WEIGHT_LABEL = "#059669"
    WEIGHT_VALUE = "#065F46"

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.section_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.weight_val_font = ctk.CTkFont(family="Arial", size=64, weight="bold")
        self.weight_unit_font = ctk.CTkFont(family="Arial", size=16, weight="bold")
        self.rfid_font = ctk.CTkFont(family="Courier", size=15, weight="bold")
        self.entry_font = ctk.CTkFont(family="Arial", size=15)
        self.opt_btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.cta_font = ctk.CTkFont(family="Arial", size=16, weight="bold")

        self.gender_vars = []
        self.breed_vars = []
        self.health_vars = []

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

        # Left: Cancel button
        ctk.CTkButton(
            header,
            text="Cancel",
            width=102,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color="#FEE2E2",
            hover_color="#FECACA",
            text_color="#B91C1C",
            border_width=1,
            border_color="#EF4444",
            command=self.cancel_action,
        ).pack(side="left", padx=(20, 16), pady=20)

        # Left: Accent bar + Title & RFID subtitle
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
            text="Create Goat Profile",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        self.header_sub = ctk.CTkLabel(
            text_col,
            text="Enter goat details before capturing photos",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        )
        self.header_sub.pack(anchor="w", pady=(2, 0))

        # --- Main Two-Column Body ---
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=20, pady=16)

        # Left Card: Automated Weight & RFID Readout
        left_panel = ctk.CTkFrame(
            body,
            width=310,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        left_panel.pack(side="left", fill="y", padx=(0, 16))
        left_panel.pack_propagate(False)

        # Emerald Weight Readout Box
        weight_box = ctk.CTkFrame(
            left_panel,
            height=220,
            corner_radius=12,
            fg_color=self.WEIGHT_BG,
            border_width=2,
            border_color=self.WEIGHT_BORDER,
        )
        weight_box.pack(fill="x", padx=16, pady=(16, 14))
        weight_box.pack_propagate(False)

        ctk.CTkLabel(
            weight_box,
            text="AUTOMATED WEIGHT",
            font=self.section_font,
            text_color=self.WEIGHT_LABEL,
        ).pack(pady=(18, 0))

        weight_inner = ctk.CTkFrame(weight_box, fg_color="transparent")
        weight_inner.pack(expand=True)

        self.weight_lbl = ctk.CTkLabel(
            weight_inner,
            text="0.00",
            font=self.weight_val_font,
            text_color=self.WEIGHT_VALUE,
        )
        self.weight_lbl.pack()

        ctk.CTkLabel(
            weight_inner,
            text="KILOGRAMS (KG)",
            font=self.weight_unit_font,
            text_color=self.WEIGHT_LABEL,
        ).pack(pady=(2, 0))

        # Scanned RFID Box
        rfid_box = ctk.CTkFrame(
            left_panel,
            height=74,
            corner_radius=10,
            fg_color=self.SUBTLE_BG,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        rfid_box.pack(fill="x", padx=16, pady=(0, 14))
        rfid_box.pack_propagate(False)

        ctk.CTkLabel(
            rfid_box,
            text="SCANNED RFID TAG",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(pady=(12, 2))

        self.rfid_lbl = ctk.CTkLabel(
            rfid_box,
            text="—",
            font=self.rfid_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.rfid_lbl.pack()

        # Subtle Workflow Note
        ctk.CTkLabel(
            left_panel,
            text="Weight is locked from the scale.\nComplete the profile fields on the right to continue to 4-angle photo capture.",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            justify="center",
            wraplength=260,
        ).pack(expand=True, padx=18, pady=(0, 14))

        # Right Card: Profile Form & Continue Action
        right_panel = ctk.CTkFrame(
            body,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        right_panel.pack(side="left", fill="both", expand=True)

        form_body = ctk.CTkFrame(right_panel, fg_color="transparent")
        form_body.pack(fill="both", expand=True, padx=18, pady=(16, 10))

        # Goat Name Field
        name_frame = ctk.CTkFrame(form_body, fg_color="transparent")
        name_frame.pack(fill="x", pady=(0, 12))

        ctk.CTkLabel(
            name_frame,
            text="GOAT NAME",
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(anchor="w")

        input_row = ctk.CTkFrame(name_frame, fg_color="transparent")
        input_row.pack(fill="x", pady=(5, 0))

        self.name_entry = ctk.CTkEntry(
            input_row,
            height=44,
            corner_radius=10,
            font=self.entry_font,
            fg_color=self.SUBTLE_BG,
            border_color=self.CARD_BORDER,
            border_width=1,
            text_color=self.TEXT_PRIMARY,
            placeholder_text="Tap to enter name...",
            placeholder_text_color=self.TEXT_MUTED,
        )
        self.name_entry.pack(side="left", fill="x", expand=True, padx=(0, 10))
        self.name_entry.bind("<Button-1>", self.show_keyboard)

        ctk.CTkButton(
            input_row,
            text="Randomize",
            width=124,
            height=44,
            corner_radius=10,
            font=self.btn_font,
            fg_color=self.BRAND_TEAL_SOFT,
            hover_color="#CCFBF1",
            text_color=self.BRAND_TEAL_HOVER,
            border_width=1,
            border_color=self.BRAND_TEAL_BORDER,
            command=self.generate_random_name,
        ).pack(side="right")

        # Selection Groups
        self.create_selection_group(
            form_body, "GENDER", ["Buck", "Doe"], 2, "gender", self.gender_vars
        )
        self.create_selection_group(
            form_body,
            "BREED",
            ["Native", "Boer", "Anglo-Nubian"],
            3,
            "breed",
            self.breed_vars,
        )
        self.create_selection_group(
            form_body,
            "VISUAL HEALTH",
            ["Healthy", "Sick", "Injured"],
            3,
            "health",
            self.health_vars,
        )

        # Primary CTA Footer inside Right Card
        ctk.CTkButton(
            right_panel,
            text="Save & Capture Photos →",
            height=50,
            corner_radius=10,
            font=self.cta_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.proceed_to_capture,
        ).pack(side="bottom", fill="x", padx=18, pady=(4, 16))

        # On-Screen Keyboard Overlay
        self.keyboard = VirtualKeyboard(self, self.name_entry, self.hide_keyboard)

    def cancel_action(self):
        self.hide_keyboard()
        self.controller.send_uart_command("CMD:CANCEL")
        self.controller.reset_current_data()
        self.controller.show_frame("LandingScreen")

    def show_keyboard(self, event=None):
        self.keyboard.place(relx=0.5, rely=0.98, anchor="s")
        self.keyboard.lift()

    def hide_keyboard(self):
        self.keyboard.place_forget()

    def generate_random_name(self):
        adjectives = [
            "Happy", "Lucky", "Brave", "Swift", "Noble", "Golden", "Silver",
            "Rustic", "Majestic", "Wild", "Gentle", "Mighty", "Little", "Big",
            "Chief", "Flying", "Dancing", "Sleepy", "Sneaky", "Cheeky", "Fuzzy",
            "Woolly", "Spotted", "Patchy", "Sunny", "Stormy", "Midnight",
            "Crimson", "Shadow", "Snowy", "Dusty", "Rusty", "Copper", "Velvet",
            "Marble", "Diamond", "Pearl", "Cosmic", "Lunar", "Solar",
        ]
        base_names = [
            "Billy", "Daisy", "Buster", "Luna", "Apollo", "Bella", "Barnaby",
            "Clover", "Gatsby", "Hazel", "Oreo", "Bandit", "Cinnamon", "Duke",
            "Ginger", "Jasper", "Mocha", "Zeus", "Thor", "Loki", "Freya",
            "Stella", "Coco", "Peanut", "Buttercup", "Snowdrop", "Olive",
            "Penny", "Rosie", "Ruby",
        ]

        if random.random() > 0.5:
            chosen_name = f"{random.choice(adjectives)} {random.choice(base_names)}"
        else:
            chosen_name = random.choice(base_names)

        self.name_entry.delete(0, "end")
        self.name_entry.insert(0, chosen_name)

    def proceed_to_capture(self):
        self.hide_keyboard()
        name_val = self.name_entry.get().strip()
        self.controller.current_name = name_val if name_val else "Unnamed"
        self.controller.show_frame("CaptureScreen")

    def set_weight(self, weight_str):
        self.weight_lbl.configure(text=weight_str)

    def create_selection_group(
        self, parent, title, options, columns, category, btn_list
    ):
        frame = ctk.CTkFrame(parent, fg_color="transparent")
        frame.pack(fill="x", pady=(0, 12))

        ctk.CTkLabel(
            frame,
            text=title,
            font=self.section_font,
            text_color=self.TEXT_MUTED,
        ).pack(anchor="w")

        grid = ctk.CTkFrame(frame, fg_color="transparent")
        grid.pack(fill="x", pady=(5, 0))

        for c in range(columns):
            grid.grid_columnconfigure(c, weight=1, uniform=category)

        for i, opt in enumerate(options):
            col = i % columns
            pad_left = 0 if col == 0 else 5
            pad_right = 0 if col == columns - 1 else 5

            btn = ctk.CTkButton(
                grid,
                text=opt,
                height=44,
                corner_radius=10,
                font=self.opt_btn_font,
                fg_color=self.SUBTLE_BG,
                hover_color="#E2E8F0",
                text_color=self.TEXT_PRIMARY,
                border_width=1,
                border_color=self.CARD_BORDER,
                command=lambda o=opt, c=category, bl=btn_list: self.select_option(
                    o, c, bl
                ),
            )
            btn.grid(row=i // columns, column=col, padx=(pad_left, pad_right), sticky="ew")
            btn_list.append((opt, btn))

    def select_option(self, selected_opt, category, btn_list):
        self.hide_keyboard()
        for opt, btn in btn_list:
            if opt == selected_opt:
                btn.configure(
                    fg_color=self.BRAND_TEAL_SOFT,
                    hover_color="#CCFBF1",
                    text_color=self.BRAND_TEAL_HOVER,
                    border_width=2,
                    border_color=self.BRAND_TEAL,
                )
            else:
                btn.configure(
                    fg_color=self.SUBTLE_BG,
                    hover_color="#E2E8F0",
                    text_color=self.TEXT_PRIMARY,
                    border_width=1,
                    border_color=self.CARD_BORDER,
                )

        if category == "gender":
            self.controller.current_gender = selected_opt
        elif category == "breed":
            self.controller.current_breed = selected_opt
        elif category == "health":
            self.controller.current_health = selected_opt

    def on_show(self):
        self.hide_keyboard()
        self.name_entry.delete(0, "end")

        rfid = str(getattr(self.controller, "current_rfid", "") or "").strip()
        if rfid:
            self.rfid_lbl.configure(text=rfid)
            self.header_sub.configure(text=f"RFID  {rfid}  |  Complete details before photo capture")
        else:
            self.rfid_lbl.configure(text="—")
            self.header_sub.configure(text="Enter goat details before capturing photos")

        for _, btn in self.gender_vars + self.breed_vars + self.health_vars:
            btn.configure(
                fg_color=self.SUBTLE_BG,
                hover_color="#E2E8F0",
                text_color=self.TEXT_PRIMARY,
                border_width=1,
                border_color=self.CARD_BORDER,
            )