# screens/prep_screen.py
import customtkinter as ctk


class PreparationScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches Landing, Detail, Calibration, Capture & EditPrompt)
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

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.step_num_font = ctk.CTkFont(family="Arial", size=20, weight="bold")
        self.step_title_font = ctk.CTkFont(family="Arial", size=17, weight="bold")
        self.step_desc_font = ctk.CTkFont(family="Arial", size=13)
        self.arrow_font = ctk.CTkFont(family="Arial", size=28, weight="bold")
        self.status_hdr_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.status_val_font = ctk.CTkFont(family="Arial", size=18, weight="bold")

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

        # Left: Cancel button (aborts UART sequence and returns home)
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
            text="Preparation Setup",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        ctk.CTkLabel(
            text_col,
            text="Position goat on platform and scan RFID tag",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        ).pack(anchor="w", pady=(2, 0))

        # --- Main Card ---
        card = ctk.CTkFrame(
            self,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        card.pack(expand=True, fill="both", padx=20, pady=16)

        center = ctk.CTkFrame(card, fg_color="transparent")
        center.pack(expand=True, fill="x", padx=32)

        # Two-Step Visual Checklist
        step_frame = ctk.CTkFrame(center, fg_color="transparent")
        step_frame.pack(pady=(0, 26))

        self._create_step_card(
            step_frame,
            step_num="1",
            title="Place the Goat",
            subtitle="Guide the goat onto the\nweighing platform",
            card_bg=self.SUBTLE_BG,
            card_border=self.CARD_BORDER,
            badge_bg=self.BRAND_TEAL,
        )

        ctk.CTkLabel(
            step_frame,
            text="→",
            font=self.arrow_font,
            text_color="#CBD5E1",
        ).pack(side="left", padx=18)

        self._create_step_card(
            step_frame,
            step_num="2",
            title="Lock Headgate",
            subtitle="Secure the headgate before\nthe scale captures weight",
            card_bg=self.WEIGHT_BG,
            card_border=self.WEIGHT_BORDER,
            badge_bg="#059669",
        )

        # Live Sequence Status Banner
        status_box = ctk.CTkFrame(
            center,
            width=620,
            height=96,
            corner_radius=12,
            fg_color=self.BRAND_TEAL_SOFT,
            border_width=2,
            border_color=self.BRAND_TEAL_BORDER,
        )
        status_box.pack()
        status_box.pack_propagate(False)

        ctk.CTkLabel(
            status_box,
            text="SYSTEM STATUS",
            font=self.status_hdr_font,
            text_color=self.BRAND_TEAL,
        ).pack(pady=(14, 0))

        self.status_label = ctk.CTkLabel(
            status_box,
            text="Waiting for RFID sequence...",
            font=self.status_val_font,
            text_color=self.TEXT_PRIMARY,
            justify="center",
            wraplength=580,
        )
        self.status_label.pack(expand=True, padx=16, pady=(0, 10))

    def _create_step_card(
        self,
        parent,
        step_num,
        title,
        subtitle,
        card_bg,
        card_border,
        badge_bg,
    ):
        box = ctk.CTkFrame(
            parent,
            width=280,
            height=172,
            corner_radius=12,
            fg_color=card_bg,
            border_width=2,
            border_color=card_border,
        )
        box.pack(side="left")
        box.pack_propagate(False)

        inner = ctk.CTkFrame(box, fg_color="transparent")
        inner.pack(expand=True, fill="x", padx=16)

        badge = ctk.CTkFrame(
            inner,
            width=46,
            height=46,
            corner_radius=23,
            fg_color=badge_bg,
        )
        badge.pack(pady=(0, 12))
        badge.pack_propagate(False)

        ctk.CTkLabel(
            badge,
            text=step_num,
            font=self.step_num_font,
            text_color="#FFFFFF",
        ).pack(expand=True)

        ctk.CTkLabel(
            inner,
            text=title,
            font=self.step_title_font,
            text_color=self.TEXT_PRIMARY,
        ).pack()

        ctk.CTkLabel(
            inner,
            text=subtitle,
            font=self.step_desc_font,
            text_color=self.TEXT_SECONDARY,
            justify="center",
        ).pack(pady=(4, 0))

    def cancel_action(self):
        self.controller.send_uart_command("CMD:CANCEL")
        self.controller.reset_current_data()
        self.controller.show_frame("LandingScreen")

    def update_status(self, text):
        self.status_label.configure(text=text)

    def on_show(self):
        self.update_status("Waiting for RFID sequence...")