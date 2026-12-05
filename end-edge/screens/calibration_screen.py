# screens/calibration_screen.py
import customtkinter as ctk
from config import BG_LIGHT, THEME_GREEN

class CalibrationScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        self.known_weight = 1.725
        self.setup_ui()

    def setup_ui(self):
        # Header
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        
        ctk.CTkLabel(header, text="Scale Calibration (5.0 kg Reference)", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        ctk.CTkButton(header, text="Back to Home", width=130, fg_color="#c0392b", hover_color="#e74c3c", command=self.exit_calibration).pack(side="right", padx=15, pady=15)

        # Main Card
        self.card = ctk.CTkFrame(self, fg_color="white", corner_radius=15)
        self.card.pack(expand=True, fill="both", padx=40, pady=30)

        self.step_label = ctk.CTkLabel(self.card, text="Step 1 of 3: Zero the Scale", font=("Arial", 22, "bold"), text_color="#1f538d")
        self.step_label.pack(pady=(30, 10))

        self.instruction_label = ctk.CTkLabel(
            self.card,
            text="Remove everything from the weighing platform.\nWhen it is completely empty, tap 'Tare Scale'.",
            font=("Arial", 18),
            text_color="#212529"
        )
        self.instruction_label.pack(pady=10)

        # Live weight / Factor display box
        self.readout_box = ctk.CTkFrame(self.card, width=400, height=110, corner_radius=12, fg_color="#F0FDF4", border_width=2, border_color="#48BB78")
        self.readout_box.pack(pady=20)
        self.readout_box.pack_propagate(False)

        self.readout_label = ctk.CTkLabel(self.readout_box, text="Ready", font=("Arial", 36, "bold"), text_color="#2F855A")
        self.readout_label.pack(expand=True)

        self.factor_label = ctk.CTkLabel(self.card, text="", font=("Arial", 14), text_color="#6c757d")
        self.factor_label.pack(pady=(0, 15))

        # Action Buttons
        self.btn_frame = ctk.CTkFrame(self.card, fg_color="transparent")
        self.btn_frame.pack(pady=10)

        self.tare_btn = ctk.CTkButton(self.btn_frame, text="1. Tare Scale", width=200, height=50, font=("Arial", 18, "bold"), fg_color="#1f538d", command=self.on_tare)
        self.cal_btn = ctk.CTkButton(self.btn_frame, text="2. Calibrate (5.0 kg)", width=220, height=50, font=("Arial", 18, "bold"), fg_color=THEME_GREEN, command=self.on_calibrate)
        self.done_btn = ctk.CTkButton(self.btn_frame, text="Done & Save", width=200, height=50, font=("Arial", 18, "bold"), fg_color=THEME_GREEN, command=self.exit_calibration)
        self.recal_btn = ctk.CTkButton(self.btn_frame, text="Recalibrate", width=160, height=50, font=("Arial", 18, "bold"), fg_color="#d97706", hover_color="#f59e0b", command=self.reset_steps)

    def on_show(self):
        self.reset_steps()

    def reset_steps(self):
        self.controller.send_uart_command("CMD:LIVE_STOP")
        self.step_label.configure(text="Step 1 of 3: Zero the Scale")
        self.instruction_label.configure(text="Remove everything from the weighing platform.\nWhen it is completely empty, tap '1. Tare Scale'.")
        self.readout_label.configure(text="Empty Scale")
        self.factor_label.configure(text=f"Current saved factor: {self.controller.calibration_factor:.4f}")
        self.show_buttons([self.tare_btn])

    def show_buttons(self, buttons):
        for btn in (self.tare_btn, self.cal_btn, self.done_btn, self.recal_btn):
            btn.pack_forget()
        for btn in buttons:
            btn.pack(side="left", padx=15)

    def on_tare(self):
        self.readout_label.configure(text="Taring...")
        self.controller.send_uart_command("CMD:CAL_TARE")

    def on_tare_done(self):
        self.step_label.configure(text="Step 2 of 3: Place 5.0 kg Weight")
        self.instruction_label.configure(text="Place your 5.0 kg reference weight on the center of the platform.\nWait for it to settle, then tap '2. Calibrate (5.0 kg)'.")
        self.readout_label.configure(text="0.00 kg")
        self.show_buttons([self.cal_btn])

    def on_calibrate(self):
        self.readout_label.configure(text="Calibrating...")
        self.controller.send_uart_command(f"CMD:CAL:{self.known_weight}")

    def on_calibration_saved(self, new_factor):
        self.step_label.configure(text="Step 3 of 3: Live Accuracy Check")
        self.instruction_label.configure(text="Calibration saved! Leave the 5.0 kg weight on or remove/re-place it\nto verify accuracy. Tap 'Done & Save' when satisfied.")
        self.factor_label.configure(text=f"New saved factor: {new_factor:.4f}")
        self.show_buttons([self.recal_btn, self.done_btn])
        # Start live weight stream from ESP32
        self.controller.send_uart_command("CMD:LIVE_START")

    def update_live_weight(self, weight_str):
        self.readout_label.configure(text=f"{weight_str} kg")

    def exit_calibration(self):
        self.controller.send_uart_command("CMD:LIVE_STOP")
        self.controller.show_frame("LandingScreen")