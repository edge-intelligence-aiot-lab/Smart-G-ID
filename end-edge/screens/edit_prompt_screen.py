# screens/edit_prompt_screen.py
import customtkinter as ctk
from config import BG_LIGHT

class EditPromptScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        self.setup_ui()

    def setup_ui(self):
        # Header
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkLabel(header, text="Existing Record Detected", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        # Content
        center_frame = ctk.CTkFrame(self, fg_color="white", corner_radius=15)
        center_frame.pack(expand=True, padx=40, pady=40, fill="both")
        
        self.msg_label = ctk.CTkLabel(center_frame, text="This Goat ID already exists in the database.\nWould you like to edit its profile and take new weight/photos?", 
                                      font=("Arial", 20), text_color="#212529")
        self.msg_label.pack(expand=True, pady=(40, 10))
        
        # Buttons
        btn_frame = ctk.CTkFrame(center_frame, fg_color="transparent")
        btn_frame.pack(expand=True, pady=(0, 40))
        
        ctk.CTkButton(btn_frame, text="Yes, Edit Profile", width=160, height=50, font=("Arial", 18, "bold"), 
                      fg_color="#27ae60", hover_color="#2ecc71", command=self.on_yes).pack(side="left", padx=20)
                      
        ctk.CTkButton(btn_frame, text="No, Cancel", width=160, height=50, font=("Arial", 18, "bold"), 
                      fg_color="#c0392b", hover_color="#e74c3c", command=self.on_no).pack(side="left", padx=20)

    def on_show(self):
        # Update the label to show the detected RFID
        self.msg_label.configure(text=f"Goat ID {self.controller.current_rfid} already exists.\nWould you like to edit its profile and take new weight/photos?")

    def on_yes(self):
        # Proceed to preparation screen to re-weigh, then it will flow to ProfileScreen automatically
        self.controller.show_frame("PreparationScreen")
        self.controller.send_uart_command("CMD:TARE")
        self.controller.frames["PreparationScreen"].update_status(f"RFID: {self.controller.current_rfid} detected. Sending Tare...")

    def on_no(self):
        # Cancel and go back to home
        self.controller.show_frame("LandingScreen")