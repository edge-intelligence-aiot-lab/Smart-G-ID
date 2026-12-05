# screens/capture_screen.py
import customtkinter as ctk
import cv2
import os
import time
import threading
from datetime import datetime
from PIL import Image
from config import BG_LIGHT, THEME_GREEN

class CaptureScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        # Camera indices mapped to their respective angles
        self.camera_indices = [0, 2, 4, 6]
        self.camera_angles = ["Face", "LeftSide", "RightSide", "Rear"]
        
        self.current_cam_index = 0
        self.save_dir = ""
        self.timestamp = ""
        self.current_img_path = ""
        self.image_cache = []  
        self.img_display = None
        
        # --- UI SETUP ---
        header = ctk.CTkFrame(self, height=60, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkLabel(header, text="Capturing Goat Images", font=("Arial", 22, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        self.center = ctk.CTkFrame(self, fg_color="white", corner_radius=10)
        self.center.pack(expand=True, fill="both", padx=15, pady=10)
        
        # Status and Progress
        top_bar = ctk.CTkFrame(self.center, fg_color="transparent")
        top_bar.pack(fill="x", pady=(5, 0))
        
        self.status_lbl = ctk.CTkLabel(top_bar, text="Initializing...", font=("Arial", 20, "bold"), text_color=THEME_GREEN)
        self.status_lbl.pack(pady=(5, 0))
        
        self.progress = ctk.CTkProgressBar(top_bar, width=500, height=12, fg_color="#E0E0E0", progress_color=THEME_GREEN)
        self.progress.pack(pady=(5, 5))
        
        # Image Display Container (Bulletproof wrapper)
        self.img_container = ctk.CTkFrame(self.center, width=512, height=288, fg_color="#F8F9FA", corner_radius=8)
        self.img_container.pack(pady=5)
        self.img_container.pack_propagate(False)
        self.set_display_text("Loading Camera...")
        
        # Buttons Container 
        self.btn_frame = ctk.CTkFrame(self.center, fg_color="transparent")
        self.btn_frame.pack(pady=5)
        
        # The actual buttons
        self.redo_btn = ctk.CTkButton(self.btn_frame, text="↻ Redo", width=140, height=40, font=("Arial", 16, "bold"), fg_color="#c0392b", hover_color="#e74c3c", command=self.on_redo)
        self.continue_btn = ctk.CTkButton(self.btn_frame, text="Continue →", width=140, height=40, font=("Arial", 16, "bold"), fg_color=THEME_GREEN, hover_color="#3b5639", command=self.on_continue)
        
        # Camera Grid Indicators
        self.cam_grid = ctk.CTkFrame(self.center, fg_color="transparent")
        self.cam_grid.pack(side="bottom", pady=5)
        self.cam_boxes = []
        
        for i, angle in enumerate(self.camera_angles):
            box = ctk.CTkFrame(self.cam_grid, width=110, height=35, fg_color="#e9ecef", corner_radius=5)
            box.grid(row=0, column=i, padx=5)
            box.grid_propagate(False)
            ctk.CTkLabel(box, text=angle, font=("Arial", 14, "bold"), text_color="gray").pack(expand=True)
            self.cam_boxes.append(box)

    # --- BULLETPROOF IMAGE/TEXT HANDLERS ---
    def set_display_text(self, text_str):
        """Destroys the old label and replaces it with text to prevent Tkinter TclErrors"""
        if self.img_display is not None:
            self.img_display.destroy()
        self.img_display = ctk.CTkLabel(self.img_container, text=text_str, font=("Arial", 16))
        self.img_display.pack(expand=True, fill="both")

    def set_display_image(self, ctk_img):
        """Destroys the old label and replaces it with an image to prevent Tkinter TclErrors"""
        if self.img_display is not None:
            self.img_display.destroy()
        self.img_display = ctk.CTkLabel(self.img_container, text="", image=ctk_img)
        self.img_display.pack(expand=True, fill="both")

    # --- APP LOGIC ---
    def on_show(self):
        self.current_cam_index = 0
        self.progress.set(0)
        self.image_cache.clear() 
        self.set_display_text("Loading Camera...")
        
        for box in self.cam_boxes:
            box.configure(fg_color="#e9ecef")
            box.winfo_children()[0].configure(text_color="gray")
            
        self.timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        folder_name = f"{self.controller.current_rfid}_{self.timestamp}"
        self.save_dir = os.path.join(self.controller.db_path, folder_name)
        os.makedirs(self.save_dir, exist_ok=True)
        
        self.start_capture_for_current_index()

    def start_capture_for_current_index(self):
        self.redo_btn.pack_forget()
        self.continue_btn.pack_forget()
        
        angle = self.camera_angles[self.current_cam_index]
        self.set_display_text(f"Capturing {angle}...\nPlease wait.")
        self.status_lbl.configure(text=f"Capturing {angle} ({self.current_cam_index + 1} of {len(self.camera_indices)})...")
        
        threading.Thread(target=self.hardware_capture_task, daemon=True).start()

    def hardware_capture_task(self):
        idx = self.camera_indices[self.current_cam_index]
        angle = self.camera_angles[self.current_cam_index]
        
        # Save as [RFID]_[Angle].jpg
        self.current_img_path = os.path.join(self.save_dir, f"{self.controller.current_rfid}_{angle}.jpg")
        
        cap = cv2.VideoCapture(idx, cv2.CAP_V4L2)
        success = False
        
        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            
            timeout = 10.0
            start_time = time.time()
            final_frame = None
            
            while (time.time() - start_time) < timeout:
                ret, frame = cap.read()
                if ret and frame is not None:
                    for _ in range(5):
                        cap.read()
                    ret, final_frame = cap.read()
                    success = True
                    break
                time.sleep(0.2)
                
            if success and final_frame is not None:
                cv2.imwrite(self.current_img_path, final_frame)
            else:
                print(f"Timeout: Camera {idx} ({angle}) never returned a valid frame.")
                
            cap.release()
        else:
            print(f"Failed to open camera {idx} ({angle}).")
            
        time.sleep(0.5)
        
        self.after(0, self.display_review_screen, success)

    def display_review_screen(self, success):
        angle = self.camera_angles[self.current_cam_index]
        if success and os.path.exists(self.current_img_path):
            pil_img = Image.open(self.current_img_path)
            new_img = ctk.CTkImage(light_image=pil_img, size=(512, 288))
            self.image_cache.append(new_img) 
            
            self.set_display_image(new_img)
            self.status_lbl.configure(text=f"Review {angle}")
        else:
            self.set_display_text(f"⚠️ CAPTURE FAILED ({angle})\nPlease check camera connection and press Redo.")
            self.status_lbl.configure(text="Capture Error", text_color="#c0392b")
            
        self.redo_btn.pack(side="left", padx=15)
        self.continue_btn.pack(side="left", padx=15)

    def on_redo(self):
        self.status_lbl.configure(text_color=THEME_GREEN)
        self.start_capture_for_current_index()

    def on_continue(self):
        self.cam_boxes[self.current_cam_index].configure(fg_color=THEME_GREEN)
        self.cam_boxes[self.current_cam_index].winfo_children()[0].configure(text_color="white")
        
        self.current_cam_index += 1
        self.progress.set(self.current_cam_index / len(self.camera_indices))
        
        if self.current_cam_index < len(self.camera_indices):
            self.start_capture_for_current_index()
        else:
            self.redo_btn.pack_forget()
            self.continue_btn.pack_forget()
            self.set_display_text("All Images Captured!")
            self.status_lbl.configure(text="Profile Saved Successfully!")
            
            self.controller.save_current_profile(self.save_dir, self.timestamp)
            
            self.after(2000, lambda: self.controller.show_frame("LandingScreen"))