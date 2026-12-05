# screens/prep_screen.py
import customtkinter as ctk
from config import BG_LIGHT

class PreparationScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        
        ctk.CTkButton(header, text="Cancel", width=80, fg_color="#c0392b", hover_color="#e74c3c", font=("Arial", 16, "bold"), command=self.cancel_action).pack(side="left", padx=15, pady=15)
        ctk.CTkLabel(header, text="Preparation Setup", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        center = ctk.CTkFrame(self, fg_color="transparent")
        center.pack(expand=True)
        
        step_frame = ctk.CTkFrame(center, fg_color="transparent")
        step_frame.pack(pady=20)
        
        box1 = ctk.CTkFrame(step_frame, width=250, height=150, fg_color="white", border_width=2, border_color="#E0E0E0")
        box1.pack(side="left", padx=20)
        box1.pack_propagate(False)
        ctk.CTkLabel(box1, text="↓", font=("Arial", 40), text_color="#4285F4").pack(pady=(20,0))
        ctk.CTkLabel(box1, text="Place the Goat", font=("Arial", 18, "bold")).pack()
        
        ctk.CTkLabel(step_frame, text="→", font=("Arial", 40), text_color="#E0E0E0").pack(side="left", padx=10)
        
        box2 = ctk.CTkFrame(step_frame, width=250, height=150, fg_color="#F0FDF4", border_width=2, border_color="#C6F6D5")
        box2.pack(side="left", padx=20)
        box2.pack_propagate(False)
        ctk.CTkLabel(box2, text="🔒", font=("Arial", 40), text_color="#48BB78").pack(pady=(20,0))
        ctk.CTkLabel(box2, text="Lock Headgate", font=("Arial", 18, "bold")).pack()
        
        self.status_label = ctk.CTkLabel(center, text="Waiting for RFID sequence...", font=("Arial", 22, "bold"), text_color="#1f538d")
        self.status_label.pack(pady=40)

    def cancel_action(self):
        self.controller.send_uart_command("CMD:CANCEL")
        self.controller.show_frame("LandingScreen")

    def update_status(self, text):
        self.status_label.configure(text=text)

    def on_show(self):
        self.update_status("Waiting for RFID sequence...")