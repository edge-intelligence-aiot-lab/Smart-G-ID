# screens/calibration_screen.py
import customtkinter as ctk


class CalibrationScreen(ctk.CTkFrame):
    # Shared High-Contrast Agri-Tech Palette (matches LandingScreen & DetailScreen)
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
        self.known_weight = 1.72
        self._step_pills = []

        # Typography
        self.title_font = ctk.CTkFont(family="Arial", size=22, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=13)
        self.btn_font = ctk.CTkFont(family="Arial", size=14, weight="bold")
        self.pill_font = ctk.CTkFont(family="Arial", size=12, weight="bold")
        self.step_font = ctk.CTkFont(family="Arial", size=21, weight="bold")
        self.inst_font = ctk.CTkFont(family="Arial", size=15)
        self.readout_lbl_font = ctk.CTkFont(family="Arial", size=11, weight="bold")
        self.readout_val_font = ctk.CTkFont(family="Arial", size=36, weight="bold")
        self.factor_font = ctk.CTkFont(family="Courier", size=13, weight="bold")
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

        # Left: Back button (stops live stream before returning)
        ctk.CTkButton(
            header,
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
            command=self.exit_calibration,
        ).pack(side="left", padx=(20, 16), pady=20)

        # Left: Accent bar + Title & Reference subtitle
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
            text="Scale Calibration",
            font=self.title_font,
            text_color=self.TEXT_PRIMARY,
            anchor="w",
        ).pack(anchor="w")

        ctk.CTkLabel(
            text_col,
            text="1.725 kg Reference Standard",
            font=self.sub_font,
            text_color=self.TEXT_MUTED,
            anchor="w",
        ).pack(anchor="w", pady=(2, 0))

        # --- Main Card ---
        self.card = ctk.CTkFrame(
            self,
            fg_color=self.SURFACE_BG,
            corner_radius=14,
            border_width=1,
            border_color=self.CARD_BORDER,
        )
        self.card.pack(expand=True, fill="both", padx=20, pady=16)

        # Centered content stack inside card
        center_box = ctk.CTkFrame(self.card, fg_color="transparent")
        center_box.pack(expand=True, fill="x", padx=24)

        # 3-Step Indicator Strip
        stepper_row = ctk.CTkFrame(center_box, fg_color="transparent")
        stepper_row.pack(pady=(0, 18))

        step_names = ["1. Zero Scale", "2. 1.72 kg Load", "3. Live Check"]
        for idx, name in enumerate(step_names):
            pill = ctk.CTkFrame(
                stepper_row,
                height=32,
                corner_radius=8,
                fg_color=self.SUBTLE_BG,
                border_width=1,
                border_color=self.CARD_BORDER,
            )
            pill.pack(side="left", padx=6)
            pill.pack_propagate(False)

            lbl = ctk.CTkLabel(
                pill,
                text=name,
                font=self.pill_font,
                text_color=self.TEXT_MUTED,
            )
            lbl.pack(expand=True, padx=14)
            self._step_pills.append((pill, lbl))

            if idx < len(step_names) - 1:
                ctk.CTkLabel(
                    stepper_row,
                    text="→",
                    font=self.pill_font,
                    text_color="#CBD5E1",
                ).pack(side="left", padx=2)

        # Step Heading & Instructions
        self.step_label = ctk.CTkLabel(
            center_box,
            text="Step 1 of 3: Zero the Scale",
            font=self.step_font,
            text_color=self.TEXT_PRIMARY,
        )
        self.step_label.pack(pady=(0, 6))

        self.instruction_label = ctk.CTkLabel(
            center_box,
            text="Remove everything from the weighing platform.\nWhen it is completely empty, tap '1. Tare Scale'.",
            font=self.inst_font,
            text_color=self.TEXT_SECONDARY,
            justify="center",
        )
        self.instruction_label.pack(pady=(0, 16))

        # Live Weight / Status Readout Box
        self.readout_box = ctk.CTkFrame(
            center_box,
            width=420,
            height=116,
            corner_radius=12,
            fg_color=self.WEIGHT_BG,
            border_width=2,
            border_color=self.WEIGHT_BORDER,
        )
        self.readout_box.pack(pady=(0, 10))
        self.readout_box.pack_propagate(False)

        ctk.CTkLabel(
            self.readout_box,
            text="SCALE READING",
            font=self.readout_lbl_font,
            text_color=self.WEIGHT_LABEL,
        ).pack(pady=(12, 0))

        self.readout_label = ctk.CTkLabel(
            self.readout_box,
            text="Ready",
            font=self.readout_val_font,
            text_color=self.WEIGHT_VALUE,
        )
        self.readout_label.pack(expand=True, pady=(0, 8))

        # Calibration Factor Line
        self.factor_label = ctk.CTkLabel(
            center_box,
            text="",
            font=self.factor_font,
            text_color=self.TEXT_MUTED,
        )
        self.factor_label.pack(pady=(0, 16))

        # Action Buttons
        self.btn_frame = ctk.CTkFrame(center_box, fg_color="transparent")
        self.btn_frame.pack()

        self.tare_btn = ctk.CTkButton(
            self.btn_frame,
            text="1. Tare Scale",
            width=210,
            height=48,
            corner_radius=10,
            font=self.action_btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.on_tare,
        )
        self.cal_btn = ctk.CTkButton(
            self.btn_frame,
            text="2. Calibrate (1.72 kg)",
            width=230,
            height=48,
            corner_radius=10,
            font=self.action_btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.on_calibrate,
        )
        self.done_btn = ctk.CTkButton(
            self.btn_frame,
            text="Done & Save",
            width=200,
            height=48,
            corner_radius=10,
            font=self.action_btn_font,
            fg_color=self.BRAND_TEAL,
            hover_color=self.BRAND_TEAL_HOVER,
            text_color="#FFFFFF",
            command=self.exit_calibration,
        )
        self.recal_btn = ctk.CTkButton(
            self.btn_frame,
            text="Recalibrate",
            width=170,
            height=48,
            corner_radius=10,
            font=self.action_btn_font,
            fg_color="#FEF3C7",
            hover_color="#FDE68A",
            text_color="#92400E",
            border_width=1,
            border_color="#F59E0B",
            command=self.reset_steps,
        )

    def _set_active_step(self, active_idx):
        for idx, (pill, lbl) in enumerate(self._step_pills):
            if idx == active_idx:
                pill.configure(
                    fg_color=self.BRAND_TEAL,
                    border_color=self.BRAND_TEAL,
                )
                lbl.configure(text_color="#FFFFFF")
            elif idx < active_idx:
                pill.configure(
                    fg_color=self.BRAND_TEAL_SOFT,
                    border_color=self.BRAND_TEAL_BORDER,
                )
                lbl.configure(text_color=self.BRAND_TEAL_HOVER)
            else:
                pill.configure(
                    fg_color=self.SUBTLE_BG,
                    border_color=self.CARD_BORDER,
                )
                lbl.configure(text_color=self.TEXT_MUTED)

    def on_show(self):
        self.reset_steps()

    def reset_steps(self):
        self.controller.send_uart_command("CMD:LIVE_STOP")
        self._set_active_step(0)
        self.step_label.configure(text="Step 1 of 3: Zero the Scale")
        self.instruction_label.configure(
            text="Remove everything from the weighing platform.\nWhen it is completely empty, tap '1. Tare Scale'."
        )
        self.readout_label.configure(text="Empty Scale")
        self.factor_label.configure(
            text=f"Current saved factor: {self.controller.calibration_factor:.4f}"
        )
        self.show_buttons([self.tare_btn])

    def show_buttons(self, buttons):
        for btn in (self.tare_btn, self.cal_btn, self.done_btn, self.recal_btn):
            btn.pack_forget()
        for btn in buttons:
            btn.pack(side="left", padx=10)

    def on_tare(self):
        self.readout_label.configure(text="Taring...")
        self.controller.send_uart_command("CMD:CAL_TARE")

    def on_tare_done(self):
        self._set_active_step(1)
        self.step_label.configure(text="Step 2 of 3: Place 1.72 kg Weight")
        self.instruction_label.configure(
            text="Place your 1.72 kg reference weight on the center of the platform.\nWait for it to settle, then tap '2. Calibrate (1.72 kg)'."
        )
        self.readout_label.configure(text="0.00 kg")
        self.show_buttons([self.cal_btn])

    def on_calibrate(self):
        self.readout_label.configure(text="Calibrating...")
        self.controller.send_uart_command(f"CMD:CAL:{self.known_weight}")

    def on_calibration_saved(self, new_factor):
        self._set_active_step(2)
        self.step_label.configure(text="Step 3 of 3: Live Accuracy Check")
        self.instruction_label.configure(
            text="Calibration saved! Leave the 1.72 kg weight on or remove/re-place it\nto verify accuracy. Tap 'Done & Save' when satisfied."
        )
        self.factor_label.configure(text=f"New saved factor: {new_factor:.4f}")
        self.show_buttons([self.recal_btn, self.done_btn])
        # Start live weight stream from ESP32
        self.controller.send_uart_command("CMD:LIVE_START")

    def update_live_weight(self, weight_str):
        self.readout_label.configure(text=f"{weight_str} kg")

    def exit_calibration(self):
        self.controller.send_uart_command("CMD:LIVE_STOP")
        self.controller.show_frame("LandingScreen")