import customtkinter as ctk
import serial
import time
import os
import json
import random
from datetime import datetime

# Thematic Settings
ctk.set_appearance_mode("Light")
THEME_GREEN = "#4A6B48"
BG_LIGHT = "#F4F6F9"

# UART Setup
ESP32_PORT = '/dev/ttyAMA0'
BAUD_RATE = 115200

class SmartScaleApp(ctk.CTk):
    def __init__(self):
        super().__init__()
        self.geometry("1024x600")
        self.title("")
        self.configure(fg_color=BG_LIGHT)
        self.attributes('-fullscreen', True) # 7-inch touch screen mode
        
        # Database Setup
        self.db_path = os.path.join(os.getcwd(), "Goat_Database")
        os.makedirs(self.db_path, exist_ok=True)
        
        # Profile State Variables
        self.current_name = "Unnamed"
        self.current_rfid = "Unknown_RFID"
        self.current_weight = "0.00"
        self.current_gender = "Not Selected"
        self.current_breed = "Not Selected"
        self.current_health = "Not Selected"
        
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
            
        self.serial_port = None
        self.setup_serial()
        
        # Start on the landing page
        self.show_frame(LandingScreen)
        
        # Start the background serial polling loop
        self.after(100, self.poll_serial)

    def setup_serial(self):
        try:
            self.serial_port = serial.Serial(ESP32_PORT, BAUD_RATE, timeout=0)
            print(f"Successfully opened {ESP32_PORT}")
        except Exception as e:
            print(f"Serial Port Error: {e}")

    def poll_serial(self):
        if self.serial_port and self.serial_port.in_waiting > 0:
            try:
                lines = self.serial_port.readlines()
                for raw_line in lines:
                    line = raw_line.decode('utf-8').strip()
                    if line:
                        self.handle_uart_message(line)
            except Exception as e:
                print(f"Error reading serial: {e}")
                
        self.after(100, self.poll_serial)

    def handle_uart_message(self, line):
        print(f"ESP32 -> Pi: {line}")
        
        if line.startswith("RFID:"):
            self.current_rfid = line.split(":")[1]
            self.show_frame(PreparationScreen)
            self.send_uart_command("CMD:TARE")
            self.frames[PreparationScreen].update_status(f"RFID: {self.current_rfid} detected. Sending Tare...")
            
        elif line == "STATUS:TARING":
            self.frames[PreparationScreen].update_status("⏳ Zeroing the scale... Do not touch platform.")
            
        elif line == "STATUS:TARE_DONE":
            self.frames[PreparationScreen].update_status("🐐 *** TARE COMPLETE ***\n>>> YOU CAN NOW PLACE THE GOAT <<<")
            
        elif line == "STATUS:WEIGHING":
            self.frames[PreparationScreen].update_status("⚖️ Goat detected! Calculating precise weight...")
            
        elif line.startswith("WEIGHT:"):
            self.current_weight = line.split(":")[1]
            self.frames[ProfileScreen].set_weight(self.current_weight)
            self.show_frame(ProfileScreen)

    def send_uart_command(self, cmd):
        if self.serial_port:
            print(f"Pi -> ESP32: {cmd}")
            self.serial_port.write(f"{cmd}\n".encode('utf-8'))

    def save_current_profile(self):
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        folder_name = f"{self.current_rfid}_{timestamp}"
        goat_dir = os.path.join(self.db_path, folder_name)
        os.makedirs(goat_dir, exist_ok=True)
        
        profile_data = {
            "name": self.current_name,
            "id": self.current_rfid,
            "weight": self.current_weight + " kg",
            "gender": self.current_gender,
            "breed": self.current_breed,
            "health": self.current_health,
            "date_saved": timestamp
        }
        
        # Save JSON file in the new directory
        with open(os.path.join(goat_dir, "profile.json"), "w") as f:
            json.dump(profile_data, f, indent=4)
            
        print(f"Profile saved to: {goat_dir}")
        
        # Reset state variables for the next scan
        self.current_name = "Unnamed"
        self.current_gender = "Not Selected"
        self.current_breed = "Not Selected"
        self.current_health = "Not Selected"

    def show_frame(self, cont):
        frame = self.frames[cont]
        frame.tkraise()
        if hasattr(frame, 'on_show'):
            frame.on_show()

    def exit_kiosk(self):
        if self.serial_port:
            self.serial_port.close()
        self.destroy()


# --- VIRTUAL KEYBOARD WIDGET ---
class VirtualKeyboard(ctk.CTkFrame):
    def __init__(self, parent, entry_widget, close_callback):
        super().__init__(parent, fg_color="#343A40", corner_radius=15, border_width=2, border_color="#495057")
        self.entry_widget = entry_widget
        self.close_callback = close_callback
        self.is_caps = True
        self.setup_keyboard()
        
    def setup_keyboard(self):
        # Clear existing keys if toggling caps
        for widget in self.winfo_children():
            widget.destroy()
            
        layout = [
            ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
            ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
            ['CAPS', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK']
        ]
        
        # Add padding at top
        ctk.CTkFrame(self, fg_color="transparent", height=10).pack()
        
        for row in layout:
            row_frame = ctk.CTkFrame(self, fg_color="transparent")
            row_frame.pack(pady=4)
            for key in row:
                display_key = key if self.is_caps else key.lower()
                btn_width = 75 if key in ['CAPS', 'BACK'] else 65
                btn_color = "#495057" if key in ['CAPS', 'BACK'] else "#F8F9FA"
                text_color = "white" if key in ['CAPS', 'BACK'] else "black"
                
                if key in ['CAPS', 'BACK']:
                    display_key = key
                    
                btn = ctk.CTkButton(
                    row_frame, text=display_key, width=btn_width, height=55, 
                    font=("Arial", 18, "bold"), fg_color=btn_color, text_color=text_color,
                    hover_color="#ADB5BD", command=lambda k=key: self.key_press(k)
                )
                btn.pack(side="left", padx=4)
                
        # Bottom row (Space, Close)
        bottom_row = ctk.CTkFrame(self, fg_color="transparent")
        bottom_row.pack(pady=(4, 15))
        
        space_btn = ctk.CTkButton(
            bottom_row, text="SPACE", width=400, height=55, 
            font=("Arial", 18, "bold"), fg_color="#F8F9FA", text_color="black",
            hover_color="#ADB5BD", command=lambda: self.key_press("SPACE")
        )
        space_btn.pack(side="left", padx=5)
        
        close_btn = ctk.CTkButton(
            bottom_row, text="DONE", width=120, height=55, 
            fg_color="#c0392b", hover_color="#e74c3c", font=("Arial", 18, "bold"), 
            command=self.close_callback
        )
        close_btn.pack(side="left", padx=5)

    def key_press(self, key):
        if key == 'CAPS':
            self.is_caps = not self.is_caps
            self.setup_keyboard()
        elif key == 'BACK':
            current = self.entry_widget.get()
            self.entry_widget.delete(0, 'end')
            self.entry_widget.insert(0, current[:-1])
        elif key == 'SPACE':
            self.entry_widget.insert('end', ' ')
        else:
            char = key if self.is_caps else key.lower()
            self.entry_widget.insert('end', char)


# --- SCREEN 1: LANDING GRID ---
class LandingScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        self.title_font = ctk.CTkFont(family="Arial", size=24, weight="bold")
        self.card_font = ctk.CTkFont(family="Arial", size=18, weight="bold")
        self.sub_font = ctk.CTkFont(family="Arial", size=14)
        self.add_font = ctk.CTkFont(family="Arial", size=56, weight="bold")
        
        self.start_y = 0
        self.setup_ui()
        
    def setup_ui(self):
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        
        ctk.CTkButton(header, text="Exit Terminal", width=100, fg_color="#c0392b", hover_color="#e74c3c", command=self.controller.exit_kiosk).pack(side="right", padx=15, pady=15)
        ctk.CTkLabel(header, text="Goat Profiling System - Waiting for RFID...", font=self.title_font, text_color="white").pack(side="left", padx=20, pady=15)
        
        self.scroll_frame = ctk.CTkScrollableFrame(self, fg_color="transparent")
        self.scroll_frame.pack(fill="both", expand=True, padx=40, pady=20)
        self.scroll_frame._scrollbar.grid_forget()
        
        self.enable_touch_scroll(self.scroll_frame)
        self.enable_touch_scroll(self.scroll_frame._parent_canvas)
        self.enable_touch_scroll(self.scroll_frame._parent_frame)

    def on_show(self):
        for widget in self.scroll_frame.winfo_children():
            widget.destroy()
        self.populate_grid()
        
    def populate_grid(self):
        columns = 3
        self.scroll_frame.grid_columnconfigure((0, 1, 2), weight=1)
        self.create_add_card(self.scroll_frame, 0, 0)
        
        goats = []
        if os.path.exists(self.controller.db_path):
            for folder in sorted(os.listdir(self.controller.db_path), reverse=True):
                profile_path = os.path.join(self.controller.db_path, folder, "profile.json")
                if os.path.exists(profile_path):
                    with open(profile_path, "r") as f:
                        goats.append(json.load(f))
        
        for i, goat in enumerate(goats, start=1):
            row = i // columns
            col = i % columns
            self.create_goat_card(self.scroll_frame, goat, row, col)
        
    def create_goat_card(self, parent, goat, row, col):
        card = ctk.CTkFrame(parent, width=290, height=290, corner_radius=15, fg_color="white", border_width=1, border_color="#dce4ee")
        card.grid(row=row, column=col, padx=10, pady=15)
        card.grid_propagate(False)
        
        img_box = ctk.CTkFrame(card, height=130, corner_radius=10, fg_color="#e9ecef")
        img_box.pack(fill="x", padx=20, pady=(20, 10))
        img_box.pack_propagate(False)
        ctk.CTkLabel(img_box, text="[ Images Saved in DB ]", font=self.sub_font, text_color="gray").pack(expand=True)
        
        display_title = goat.get("name", goat.get("breed", "Unknown"))
        ctk.CTkLabel(card, text=display_title, font=self.card_font, text_color="#212529").pack(pady=(5, 0))
        ctk.CTkLabel(card, text=f"RFID: {goat.get('id', 'Unknown')}", font=self.sub_font, text_color="#6c757d").pack(pady=(0, 10))
        
        weight_box = ctk.CTkFrame(card, height=50, corner_radius=8, fg_color="#F0FDF4")
        weight_box.pack(fill="x", padx=20, pady=(0, 15))
        weight_box.pack_propagate(False)
        ctk.CTkLabel(weight_box, text="WEIGHT:", font=ctk.CTkFont(family="Arial", size=11, weight="bold"), text_color="#48BB78").pack(side="left", padx=15)
        ctk.CTkLabel(weight_box, text=goat.get("weight", "0.0 kg"), font=ctk.CTkFont(family="Arial", size=18, weight="bold"), text_color="#2F855A").pack(side="right", padx=15)

    def create_add_card(self, parent, row, col):
        card = ctk.CTkFrame(parent, width=290, height=290, corner_radius=15, fg_color="#e3f2fd", border_width=2, border_color="#90caf9")
        card.grid(row=row, column=col, padx=10, pady=15)
        card.grid_propagate(False)
        btn = ctk.CTkButton(card, text="+", font=self.add_font, fg_color="transparent", text_color="#1976d2", hover_color="#bbdefb", command=lambda: self.controller.show_frame(PreparationScreen))
        btn.pack(expand=True, fill="both", padx=15, pady=(15, 0))
        ctk.CTkLabel(card, text="Add New Goat\n(Or Tap RFID)", font=self.card_font, text_color="#1976d2").pack(pady=(0, 25))

    def enable_touch_scroll(self, widget):
        widget.bind("<ButtonPress-1>", self.on_touch_start, add="+")
        widget.bind("<B1-Motion>", self.on_touch_drag, add="+")
        for child in widget.winfo_children():
            self.enable_touch_scroll(child)

    def on_touch_start(self, event):
        self.start_y = event.y_root

    def on_touch_drag(self, event):
        delta_y = self.start_y - event.y_root
        if abs(delta_y) > 5: 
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
        self.controller.show_frame(LandingScreen)

    def update_status(self, text):
        self.status_label.configure(text=text)

    def on_show(self):
        self.update_status("Waiting for RFID sequence...")


# --- SCREEN 3: PROFILE & HARDWARE DATA ---
class ProfileScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkButton(header, text="Cancel", width=80, fg_color="#c0392b", hover_color="#e74c3c", font=("Arial", 16, "bold"), command=lambda: controller.show_frame(LandingScreen)).pack(side="left", padx=15, pady=15)
        ctk.CTkLabel(header, text="Create Goat Profile", font=("Arial", 24, "bold"), text_color="white").pack(side="left", padx=20, pady=15)
        
        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(fill="both", expand=True, padx=10, pady=10)
        
        left_panel = ctk.CTkFrame(body, width=350, fg_color="white")
        left_panel.pack(side="left", fill="y", padx=(0, 10))
        left_panel.pack_propagate(False)
        
        ctk.CTkLabel(left_panel, text="AUTOMATED WEIGHT", font=("Arial", 12, "bold"), text_color="gray").pack(pady=20)
        
        self.weight_lbl = ctk.CTkLabel(left_panel, text="0.00", font=("Arial", 80, "bold"), text_color=THEME_GREEN)
        self.weight_lbl.pack(pady=(40,0))
        ctk.CTkLabel(left_panel, text="KG", font=("Arial", 20, "bold"), text_color="gray").pack()
        
        right_panel = ctk.CTkFrame(body, fg_color="transparent")
        right_panel.pack(side="right", fill="both", expand=True)
        
        name_frame = ctk.CTkFrame(right_panel, fg_color="transparent")
        name_frame.pack(fill="x", pady=(0, 10))
        
        ctk.CTkLabel(name_frame, text="0. GOAT NAME", font=("Arial", 12, "bold")).pack(anchor="w")
        
        input_row = ctk.CTkFrame(name_frame, fg_color="transparent")
        input_row.pack(fill="x", pady=(5, 0))
        
        self.name_entry = ctk.CTkEntry(input_row, height=45, placeholder_text="Tap to enter name...")
        self.name_entry.pack(side="left", fill="x", expand=True, padx=(0, 10))
        
        # Bind the touch event to show the virtual keyboard
        self.name_entry.bind("<Button-1>", self.show_keyboard)
        
        random_btn = ctk.CTkButton(input_row, text="🎲 Randomize", width=120, height=45, fg_color="#4285F4", hover_color="#3367D6", command=self.generate_random_name)
        random_btn.pack(side="right")

        self.gender_vars = []
        self.breed_vars = []
        self.health_vars = []
        
        self.create_selection_group(right_panel, "1. SELECT GENDER", ["Buck", "Doe"], 2, "gender", self.gender_vars)
        self.create_selection_group(right_panel, "2. SELECT BREED", ["Native", "Boer", "Anglo-Nubian"], 3, "breed", self.breed_vars)
        self.create_selection_group(right_panel, "3. VISUAL HEALTH", ["Healthy", "Sick", "Injured"], 3, "health", self.health_vars)
        
        ctk.CTkButton(self, text="SAVE & CAPTURE IMAGES →", font=("Arial", 20, "bold"), fg_color=THEME_GREEN, height=60, command=self.proceed_to_capture).pack(fill="x", padx=10, pady=10)

        # Initialize the Virtual Keyboard (hidden by default)
        self.keyboard = VirtualKeyboard(self, self.name_entry, self.hide_keyboard)

    def show_keyboard(self, event=None):
        # Places the keyboard directly on top of the screen elements, anchored to the bottom center
        self.keyboard.place(relx=0.5, rely=0.98, anchor="s")

    def hide_keyboard(self):
        self.keyboard.place_forget()

    def generate_random_name(self):
        adjectives = [
            "Happy", "Lucky", "Brave", "Swift", "Noble", "Golden", "Silver", "Rustic", "Majestic", "Wild", 
            "Gentle", "Mighty", "Little", "Big", "Chief", "Flying", "Dancing", "Sleepy", "Sneaky", "Cheeky", 
            "Fuzzy", "Woolly", "Spotted", "Patchy", "Sunny", "Stormy", "Midnight", "Crimson", "Shadow", "Snowy", 
            "Dusty", "Rusty", "Copper", "Velvet", "Marble", "Diamond", "Pearl", "Cosmic", "Lunar", "Solar"
        ]
        base_names = [
            "Billy", "Daisy", "Buster", "Luna", "Apollo", "Bella", "Barnaby", "Clover", "Gatsby", "Hazel", 
            "Oreo", "Bandit", "Cinnamon", "Duke", "Ginger", "Jasper", "Mocha", "Zeus", "Thor", "Loki", 
            "Freya", "Stella", "Coco", "Peanut", "Buttercup", "Snowdrop", "Olive", "Penny", "Rosie", "Ruby"
        ]

        if random.random() > 0.5:
            chosen_name = f"{random.choice(adjectives)} {random.choice(base_names)}"
        else:
            chosen_name = random.choice(base_names)
        
        self.name_entry.delete(0, 'end')
        self.name_entry.insert(0, chosen_name)

    def proceed_to_capture(self):
        self.hide_keyboard()
        name_val = self.name_entry.get().strip()
        self.controller.current_name = name_val if name_val else "Unnamed"
        self.controller.show_frame(CaptureScreen)

    def set_weight(self, weight_str):
        self.weight_lbl.configure(text=weight_str)

    def create_selection_group(self, parent, title, options, columns, category, btn_list):
        frame = ctk.CTkFrame(parent, fg_color="transparent")
        frame.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(frame, text=title, font=("Arial", 12, "bold")).pack(anchor="w")
        grid = ctk.CTkFrame(frame, fg_color="transparent")
        grid.pack(fill="x")
        
        for i, opt in enumerate(options):
            btn = ctk.CTkButton(
                grid, text=opt, fg_color="white", text_color="black", 
                border_width=1, hover_color="#F0F0F0", height=45,
                command=lambda o=opt, c=category, bl=btn_list: self.select_option(o, c, bl)
            )
            btn.grid(row=i//columns, column=i%columns, padx=5, pady=5, sticky="ew")
            grid.grid_columnconfigure(i%columns, weight=1)
            btn_list.append((opt, btn))

    def select_option(self, selected_opt, category, btn_list):
        for opt, btn in btn_list:
            if opt == selected_opt:
                btn.configure(fg_color="#D1E7DD", border_color=THEME_GREEN)
            else:
                btn.configure(fg_color="white", border_color="#979DA2")
                
        if category == "gender":
            self.controller.current_gender = selected_opt
        elif category == "breed":
            self.controller.current_breed = selected_opt
        elif category == "health":
            self.controller.current_health = selected_opt

    def on_show(self):
        self.hide_keyboard()
        self.name_entry.delete(0, 'end')
        for _, btn in self.gender_vars + self.breed_vars + self.health_vars:
            btn.configure(fg_color="white", border_color="#979DA2")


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
            self.controller.save_current_profile()
            self.after(2000, lambda: self.controller.show_frame(LandingScreen))

if __name__ == "__main__":
    app = SmartScaleApp()
    app.mainloop()