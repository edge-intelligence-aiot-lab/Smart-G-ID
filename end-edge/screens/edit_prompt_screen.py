# screens/edit_prompt_screen.py
import customtkinter as ctk


class EditPromptScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches Landing, Detail, Calibration & Capture)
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

    NOTICE_BG = "#FFFBEB"
    NOTICE_BORDER = "#F59E0B"
    NOTICE_LABEL = "#B45309"
    NOTICE_VALUE = "#78350F"

    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=self.CANVAS_BG)
        self.controller = controller

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.rfid_lbl_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.rfid_val_font = ctk.CTkFont(family="Courier", size=26, weight="bold")
        self.prompt_title_font = ctk.CTkFont(family="Arial", size=21, weight="bold")
        self.msg_font = ctk.CTkFont(family="Arial", size=15)
        self.action_btn_font = ctk.CTkFont(family="Arial", size=15, weight="bold")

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

        # Left: Accent bar + Title & subtitle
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
            text="Existing Record Detected",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        ctk.CTkLabel(
            text_col,
            text="Duplicate RFID tag confirmation",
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

        center_box = ctk.CTkFrame(card, fg_color="transparent")
        center_box.pack(expand=True, fill="x", padx=32)

        # Highlighted Detected RFID Box
        rfid_box = ctk.CTkFrame(
            center_box,
            width=420,
            height=96,
            corner_radius=12,
            fg_color=self.NOTICE_BG,
            border_width=2,
            border_color=self.NOTICE_BORDER,
        )
        rfid_box.pack(pady=(0, 22))
        rfid_box.pack_propagate(False)

        ctk.CTkLabel(
            rfid_box,
            text="REGISTERED RFID TAG",
            font=self.rfid_lbl_font,
            text_color=self.NOTICE_LABEL,
        ).pack(pady=(14, 0))

        self.rfid_value_lbl = ctk.CTkLabel(
            rfid_box,
            text="—",
            font=self.rfid_val_font,
            text_color=self.NOTICE_VALUE,
        )
        self.rfid_value_lbl.pack(expand=True, pady=(0, 10))

        # Confirmation Prompt
        ctk.CTkLabel(
            center_box,
            text="Update this goat's profile?",
            font=self.prompt_title_font,
            text_color=self.TEXT_PRIMARY,
        ).pack(pady=(0, 8))

        self.msg_label = ctk.CTkLabel(
            center_box,
            text="This Goat ID already exists in the database.\nProceeding will re-weigh the goat and capture new photos.",
            font=self.msg_font,
            text_color=self.TEXT_SECONDARY,
            justify="center",
        )
        self.msg_label.pack(pady=(0, 28))

        # Action Buttons
        btn_frame = ctk.CTkFrame(center_box, fg_color="transparent")
        btn_frame.pack()

        ctk.CTkButton(
            btn_frame,
            text="No, Cancel",
            width=190,
            height=50,
            corner_radius=10,
            font=self.action_btn_font,
            fg_color="#F1F5F9",
            hover_color="#E2E8F0",
            text_color=self.TEXT_PRIMARY,
            border_width=1,
            border_color="#94A3B8",
            command=self.on_no,
        ).pack(side="left", padx=10)

        ctk.CTkButton(
            btn_frame,
            text="Yes, Edit Profile",
            width=210,
            height=50,
            corner_radius=10,
            font=self.action_btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.on_yes,
        ).pack(side="left", padx=10)

    def on_show(self):
        rfid = str(getattr(self.controller, "current_rfid", "") or "Unknown").strip()
        self.rfid_value_lbl.configure(text=rfid)
        self.msg_label.configure(
            text=(
                f"Goat ID {rfid} already exists in the database.\n"
                "Proceeding will edit its profile and take new weight and photos."
            )
        )

    def on_yes(self):
        # Proceed to preparation screen to re-weigh, then it will flow to ProfileScreen automatically
        self.controller.show_frame("PreparationScreen")
        self.controller.send_uart_command("CMD:TARE")
        self.controller.frames["PreparationScreen"].update_status(
            f"RFID: {self.controller.current_rfid} detected. Sending Tare..."
        )

    def on_no(self):
        # Reset ESP32 back to WAIT_RFID, clear pre-loaded fields, and go home
        self.controller.send_uart_command("CMD:CANCEL")
        self.controller.reset_current_data()
        self.controller.show_frame("LandingScreen")