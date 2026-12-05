import customtkinter as ctk

# Thematic Settings
ctk.set_appearance_mode("Light")
THEME_GREEN = "#4A6B48"
BG_LIGHT = "#F4F6F9"

class SmartScaleApp(ctk.CTk):
    def __init__(self):
        super().__init__()
        self.geometry("1024x600")
        self.title("")
        self.configure(fg_color=BG_LIGHT)
        self.attributes('-fullscreen', True) # 7-inch touch screen mode
        
        # Container to hold all screens
        self.container = ctk.CTkFrame(self, fg_color="transparent")
        self.container.pack(fill="both", expand=True)
        self.container.grid_rowconfigure(0, weight=1)
        self.container.grid_columnconfigure(0, weight=1)
        
        # Dictionary to store all our screens
        self.frames = {}
        for F in (LandingScreen, PreparationScreen, ProfileScreen, CaptureScreen):
            frame = F(parent=self.container, controller=self)
            self.frames[F] = frame
            frame.grid(row=0, column=0, sticky="nsew")
            
        # Start on the landing page
        self.show_frame(LandingScreen)

    def show_frame(self, cont):
        frame = self.frames[cont]
        frame.tkraise()
        # Trigger any reset logic if the screen has an on_show method
        if hasattr(frame, 'on_show'):
            frame.on_show()

    def exit_kiosk(self):
        self.destroy()


# --- SCREEN 1: LANDING GRID ---
class LandingScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        # Fonts
        self.title_font = ctk.CTkFont(family="Arial", size=24, weight="bold")
        self.card_font = ctk.CTkFont(family="Arial", size=18, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=14)
        self.add_font = ctk.CTkFont(family="Arial", size=56, weight="bold")
        
        self.mock_goats = [
            {"id": "GT-001", "name": "Apollo", "weight": "42.5 kg"},
            {"id": "GT-002", "name": "Bella", "weight": "38.0 kg"},
            {"id": "GT-003", "name": "Caesar", "weight": "55.2 kg"},
            {"id": "GT-004", "name": "Daisy", "weight": "35.1 kg"},
            {"id": "GT-005", "name": "Eclipse", "weight": "40.8 kg"},
            {"id": "GT-006", "name": "Ferdinand", "weight": "45.0 kg"},
            {"id": "GT-007", "name": "Gatsby", "weight": "39.4 kg"}
        ]
        
        # To track finger scrolling
        self.start_y = 0
        
        self.setup_ui()
        
    def setup_ui(self):
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        
        ctk.CTkButton(header, text="Exit Terminal", width=100, fg_color="#c0392b", hover_color="#e74c3c", command=self.controller.exit_kiosk).pack(side="right", padx=15, pady=15)
        ctk.CTkLabel(header, text="Goat Profiling System", font=self.title_font, text_color="white").pack(side="left", padx=20, pady=15)
        
        self.scroll_frame = ctk.CTkScrollableFrame(self, fg_color="transparent")
        # Added larger side margins (padx=40) to center the grid better
        self.scroll_frame.pack(fill="both", expand=True, padx=40, pady=20)
        
        # Hide the default scrollbar entirely
        self.scroll_frame._scrollbar.grid_forget()
        
        self.populate_grid()
        self.create_floating_qr_button()
        
        # Bind the finger-drag scrolling events to everything on this screen
        self.enable_touch_scroll(self.scroll_frame)
        self.enable_touch_scroll(self.scroll_frame._parent_canvas)
        self.enable_touch_scroll(self.scroll_frame._parent_frame)
        
    def populate_grid(self):
        columns = 3
        
        # Distribute the 3 columns evenly across the available space
        self.scroll_frame.grid_columnconfigure((0, 1, 2), weight=1)
        
        # 1. Add "Add New Goat" Card FIRST at position 0
        self.create_add_card(self.scroll_frame, 0, 0)
        
        # 2. Populate existing goats starting from index 1
        for i, goat in enumerate(self.mock_goats, start=1):
            row = i // columns
            col = i % columns
            self.create_goat_card(self.scroll_frame, goat, row, col)
        
    def create_goat_card(self, parent, goat, row, col):
        # Increased card width and height to 290x290
        card = ctk.CTkFrame(parent, width=290, height=290, corner_radius=15, fg_color="white", border_width=1, border_color="#dce4ee")
        card.grid(row=row, column=col, padx=10, pady=15)
        card.grid_propagate(False)
        
        # Taller Image placeholder
        img_box = ctk.CTkFrame(card, height=130, corner_radius=10, fg_color="#e9ecef")
        img_box.pack(fill="x", padx=20, pady=(20, 10))
        img_box.pack_propagate(False)
        ctk.CTkLabel(img_box, text="[ Photo ]", font=self.sub_font, text_color="gray").pack(expand=True)
        
        # ID and Name (adjusted vertical padding)
        ctk.CTkLabel(card, text=goat["name"], font=self.card_font, text_color="#212529").pack(pady=(5, 0))
        ctk.CTkLabel(card, text=f"ID: {goat['id']}", font=self.sub_font, text_color="#6c757d").pack(pady=(0, 10))
        
        # Upgraded and slightly taller Weight Box
        weight_box = ctk.CTkFrame(card, height=50, corner_radius=8, fg_color="#F0FDF4")
        weight_box.pack(fill="x", padx=20, pady=(0, 15))
        weight_box.pack_propagate(False)
        
        ctk.CTkLabel(weight_box, text="WEIGHT:", font=ctk.CTkFont(family="Arial", size=11, weight="bold"), text_color="#48BB78").pack(side="left", padx=15)
        ctk.CTkLabel(weight_box, text=goat["weight"], font=ctk.CTkFont(family="Arial", size=18, weight="bold"), text_color="#2F855A").pack(side="right", padx=15)

    def create_add_card(self, parent, row, col):
        # Increased card width and height to 290x290
        card = ctk.CTkFrame(parent, width=290, height=290, corner_radius=15, fg_color="#e3f2fd", border_width=2, border_color="#90caf9")
        card.grid(row=row, column=col, padx=10, pady=15)
        card.grid_propagate(False)
        
        btn = ctk.CTkButton(card, text="+", font=self.add_font, fg_color="transparent", text_color="#1976d2", hover_color="#bbdefb", command=lambda: self.controller.show_frame(PreparationScreen))
        btn.pack(expand=True, fill="both", padx=15, pady=(15, 0))
        ctk.CTkLabel(card, text="Add New Goat", font=self.card_font, text_color="#1976d2").pack(pady=(0, 25))

    def create_floating_qr_button(self):
        # A pill-shaped floating action button (FAB) for scanning QR codes
        qr_btn = ctk.CTkButton(
            self, 
            text="⛶ Scan QR Code", 
            font=self.card_font, 
            fg_color="#ef233c", 
            hover_color="#d90429", 
            height=60, 
            width=200,
            corner_radius=30,
            command=lambda: print("QR Scanner Triggered")
        )
        # Centered at the bottom
        qr_btn.place(relx=0.5, rely=0.98, anchor="s")

    # --- TOUCH SCROLLING LOGIC ---
    def enable_touch_scroll(self, widget):
        """Recursively binds touch-drag events to all widgets in the scrollable frame."""
        widget.bind("<ButtonPress-1>", self.on_touch_start, add="+")
        widget.bind("<B1-Motion>", self.on_touch_drag, add="+")
        
        for child in widget.winfo_children():
            self.enable_touch_scroll(child)

    def on_touch_start(self, event):
        self.start_y = event.y_root

    def on_touch_drag(self, event):
        delta_y = self.start_y - event.y_root
        if abs(delta_y) > 5: # Threshold to prevent jittering when tapping buttons
            # Move the underlying CustomTkinter canvas up or down based on drag direction
            self.scroll_frame._parent_canvas.yview_scroll(int(delta_y / 5), "units")
            self.start_y = event.y_root


# --- SCREEN 2: PREPARATION SETUP ---
class PreparationScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkButton(header, text="X", width=40, fg_color="transparent", font=("Arial", 20, "bold"), command=lambda: controller.show_frame(LandingScreen)).pack(side="left", padx=15, pady=15)
        ctk.CTkLabel(header, text="Preparation Setup", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        center = ctk.CTkFrame(self, fg_color="transparent")
        center.pack(expand=True)
        
        step_frame = ctk.CTkFrame(center, fg_color="transparent")
        step_frame.pack(pady=40)
        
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
        
        ctk.CTkButton(center, text="[  ] Begin Scanning", font=("Arial", 20, "bold"), fg_color=THEME_GREEN, width=400, height=60, corner_radius=15, command=lambda: controller.show_frame(ProfileScreen)).pack(pady=20)


# --- SCREEN 3: PROFILE & HARDWARE DATA ---
class ProfileScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkButton(header, text="X", width=40, fg_color="transparent", font=("Arial", 20, "bold"), command=lambda: controller.show_frame(LandingScreen)).pack(side="left", padx=15, pady=15)
        ctk.CTkLabel(header, text="Create Goat Profile", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=10, pady=10)
        
        left_panel = ctk.CTkFrame(body, width=350, fg_color="white")
        left_panel.pack(side="left", fill="y", padx=(0, 10))
        left_panel.pack_propagate(False)
        
        ctk.CTkLabel(left_panel, text="AUTOMATED WEIGHT", font=("Arial", 12, "bold"), text_color="gray").pack(pady=20)
        ctk.CTkLabel(left_panel, text="24.50", font=("Arial", 80, "bold"), text_color=THEME_GREEN).pack(pady=(40,0))
        ctk.CTkLabel(left_panel, text="KG", font=("Arial", 20, "bold"), text_color="gray").pack()
        
        right_panel = ctk.CTkFrame(body, fg_color="transparent")
        right_panel.pack(side="right", fill="both", expand=True)
        
        self.create_selection_group(right_panel, "1. SELECT GENDER", ["Buck", "Doe"], 2)
        self.create_selection_group(right_panel, "2. SELECT BREED", ["Native", "Boer", "Anglo-Nubian"], 3)
        self.create_selection_group(right_panel, "3. VISUAL HEALTH", ["Healthy", "Sick", "Injured"], 3)
        
        ctk.CTkButton(self, text="SAVE & CAPTURE IMAGES →", font=("Arial", 20, "bold"), fg_color=THEME_GREEN, height=60, command=lambda: controller.show_frame(CaptureScreen)).pack(fill="x", padx=10, pady=10)

    def create_selection_group(self, parent, title, options, columns):
        frame = ctk.CTkFrame(parent, fg_color="transparent")
        frame.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(frame, text=title, font=("Arial", 12, "bold")).pack(anchor="w")
        grid = ctk.CTkFrame(frame, fg_color="transparent")
        grid.pack(fill="x")
        for i, opt in enumerate(options):
            btn = ctk.CTkButton(grid, text=opt, fg_color="white", text_color="black", border_width=1, hover_color="#F0F0F0", height=45)
            btn.grid(row=i//columns, column=i%columns, padx=5, pady=5, sticky="ew")
            grid.grid_columnconfigure(i%columns, weight=1)


# --- SCREEN 4: CAPTURE SEQUENCE ---
class CaptureScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkLabel(header, text="Capturing Goat Images", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        self.center = ctk.CTkFrame(self, fg_color="white", corner_radius=15)
        self.center.pack(expand=True, fill="both", padx=40, pady=40)
        
        self.status_lbl = ctk.CTkLabel(self.center, text="Initializing Camera Connection...", font=("Arial", 22, "bold"), text_color=THEME_GREEN)
        self.status_lbl.pack(pady=(30, 5))
        
        self.progress = ctk.CTkProgressBar(self.center, width=600, height=15, fg_color="#E0E0E0", progress_color=THEME_GREEN)
        self.progress.pack(pady=20)
        
        self.cam_grid = ctk.CTkFrame(self.center, fg_color="transparent")
        self.cam_grid.pack(pady=10)
        self.cam_boxes = []
        for i in range(4):
            box = ctk.CTkFrame(self.cam_grid, width=150, height=150, fg_color="#F8F9FA", border_width=1)
            box.grid(row=0, column=i, padx=10)
            box.grid_propagate(False)
            ctk.CTkLabel(box, text=str(i+1), font=("Arial", 24, "bold"), text_color="gray").pack(expand=True)
            self.cam_boxes.append(box)

    def on_show(self):
        self.progress.set(0)
        self.status_lbl.configure(text="Initializing Camera Connection...")
        for box in self.cam_boxes:
            box.configure(fg_color="#F8F9FA")
        self.after(1000, self.simulate_capture, 0)
        
    def simulate_capture(self, cam_index):
        if cam_index < 4:
            self.status_lbl.configure(text=f"Capturing Camera {cam_index + 1}...")
            self.progress.set((cam_index + 1) / 4.0)
            self.cam_boxes[cam_index].configure(fg_color=THEME_GREEN) 
            self.after(1000, self.simulate_capture, cam_index + 1)
        else:
            self.status_lbl.configure(text="Profile Saved Successfully!")
            # Automatically return to the landing grid after 2 seconds
            self.after(2000, lambda: self.controller.show_frame(LandingScreen))

if __name__ == "__main__":
    app = SmartScaleApp()
    app.mainloop()