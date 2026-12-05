# screens/detail_screen.py
import customtkinter as ctk
import os
import shutil
from PIL import Image
from config import BG_LIGHT

class DetailScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        self.goat_data = {}
        self.angles = ["Face", "LeftSide", "RightSide", "Rear"]
        self.image_slots = {}
        self.image_cache = []
        
        self.setup_ui()

    def setup_ui(self):
        # Header
        self.header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        self.header.pack(fill="x", side="top")
        self.header.pack_propagate(False)
        
        ctk.CTkButton(self.header, text="← Back", width=100, fg_color="#34495e", hover_color="#2c3e50", 
                      command=lambda: self.controller.show_frame("LandingScreen")).pack(side="left", padx=15, pady=15)
        
        self.header_title = ctk.CTkLabel(self.header, text="Goat Profile", font=("Arial", 24, "bold"), text_color="white")
        self.header_title.pack(side="left", padx=20, pady=15)
        
        ctk.CTkButton(self.header, text="Delete Record", width=120, fg_color="#c0392b", hover_color="#e74c3c", 
                      command=self.delete_record).pack(side="right", padx=15, pady=15)

        # Content Area
        self.content_frame = ctk.CTkFrame(self, fg_color="white", corner_radius=15)
        self.content_frame.pack(expand=True, fill="both", padx=25, pady=20)
        
        # Left Side: 2x2 Image Grid
        self.grid_frame = ctk.CTkFrame(self.content_frame, fg_color="transparent")
        self.grid_frame.pack(side="left", padx=20, pady=15)
        
        for i, angle in enumerate(self.angles):
            r = i // 2
            c = i % 2
            
            cell = ctk.CTkFrame(self.grid_frame, fg_color="#f8f9fa", corner_radius=8, border_width=1, border_color="#dee2e6")
            cell.grid(row=r, column=c, padx=8, pady=8)
            
            # Container for the image (230x145 fits nicely in 1024x600)
            img_container = ctk.CTkFrame(cell, width=230, height=145, fg_color="#e9ecef", corner_radius=6)
            img_container.pack(padx=6, pady=(6, 2))
            img_container.pack_propagate(False)
            
            ctk.CTkLabel(cell, text=angle, font=("Arial", 13, "bold"), text_color="#495057").pack(pady=(0, 4))
            self.image_slots[angle] = img_container
        
        # Right Side: Details
        self.details_frame = ctk.CTkFrame(self.content_frame, fg_color="transparent")
        self.details_frame.pack(side="left", expand=True, fill="both", padx=(10, 20), pady=25)
        
        self.info_labels = {}
        fields = ["Name", "RFID", "Weight", "Gender", "Breed", "Health", "Date Saved"]
        
        for field in fields:
            row = ctk.CTkFrame(self.details_frame, fg_color="transparent")
            row.pack(fill="x", pady=8)
            ctk.CTkLabel(row, text=f"{field}:", font=("Arial", 16, "bold"), width=110, anchor="e", text_color="#6c757d").pack(side="left", padx=(0, 12))
            val_lbl = ctk.CTkLabel(row, text="-", font=("Arial", 18), text_color="#212529")
            val_lbl.pack(side="left")
            self.info_labels[field] = val_lbl

    def load_goat_data(self, goat_data):
        self.goat_data = goat_data
        self.image_cache.clear()
        
        # Update text labels
        rfid = goat_data.get('id', 'N/A')
        self.header_title.configure(text=f"Profile: {goat_data.get('name', 'Unknown')}")
        self.info_labels["Name"].configure(text=goat_data.get('name', 'N/A'))
        self.info_labels["RFID"].configure(text=rfid)
        self.info_labels["Weight"].configure(text=goat_data.get('weight', 'N/A'))
        self.info_labels["Gender"].configure(text=goat_data.get('gender', 'N/A'))
        self.info_labels["Breed"].configure(text=goat_data.get('breed', 'N/A'))
        self.info_labels["Health"].configure(text=goat_data.get('health', 'N/A'))
        self.info_labels["Date Saved"].configure(text=goat_data.get('date_saved', 'N/A'))
        
        # Load all 4 angle images
        folder_path = goat_data.get("folder_path", "")
        
        for angle in self.angles:
            container = self.image_slots[angle]
            # Destroy old widget safely to avoid TclError
            for widget in container.winfo_children():
                widget.destroy()
                
            expected_path = os.path.join(folder_path, f"{rfid}_{angle}.jpg")
            
            if os.path.exists(expected_path):
                try:
                    pil_img = Image.open(expected_path)
                    ctk_img = ctk.CTkImage(light_image=pil_img, size=(230, 145))
                    self.image_cache.append(ctk_img)
                    ctk.CTkLabel(container, image=ctk_img, text="").pack(expand=True, fill="both")
                except Exception as e:
                    print(f"Failed to load {expected_path}: {e}")
                    ctk.CTkLabel(container, text="[ Load Error ]", font=("Arial", 12), text_color="gray").pack(expand=True)
            else:
                ctk.CTkLabel(container, text="[ No Image ]", font=("Arial", 12), text_color="gray").pack(expand=True)

    def delete_record(self):
        folder = self.goat_data.get("folder_path")
        if folder and os.path.exists(folder):
            try:
                shutil.rmtree(folder)
                print(f"Deleted profile: {folder}")
            except Exception as e:
                print(f"Error deleting folder {folder}: {e}")
        
        self.controller.show_frame("LandingScreen")