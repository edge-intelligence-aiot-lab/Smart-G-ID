# screens/profile_screen.py
import customtkinter as ctk
import random
from config import BG_LIGHT, THEME_GREEN
from components.virtual_keyboard import VirtualKeyboard

class ProfileScreen(ctk.CTkFrame):
    def __init__(self, parent, controller):
        super().__init__(parent, fg_color=BG_LIGHT)
        self.controller = controller
        
        header = ctk.CTkFrame(self, height=70, corner_radius=0, fg_color="#1f538d")
        header.pack(fill="x", side="top")
        header.pack_propagate(False)
        ctk.CTkButton(header, text="Cancel", width=80, fg_color="#c0392b", hover_color="#e74c3c", font=("Arial", 16, "bold"), command=lambda: controller.show_frame("LandingScreen")).pack(side="left", padx=15, pady=15)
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

        self.keyboard = VirtualKeyboard(self, self.name_entry, self.hide_keyboard)

    def show_keyboard(self, event=None):
        self.keyboard.place(relx=0.5, rely=0.98, anchor="s")

    def hide_keyboard(self):
        self.keyboard.place_forget()

    def generate_random_name(self):
        adjectives = ["Happy", "Lucky", "Brave", "Swift", "Noble", "Golden", "Silver", "Rustic", "Majestic", "Wild", "Gentle", "Mighty", "Little", "Big", "Chief", "Flying", "Dancing", "Sleepy", "Sneaky", "Cheeky", "Fuzzy", "Woolly", "Spotted", "Patchy", "Sunny", "Stormy", "Midnight", "Crimson", "Shadow", "Snowy", "Dusty", "Rusty", "Copper", "Velvet", "Marble", "Diamond", "Pearl", "Cosmic", "Lunar", "Solar"]
        base_names = ["Billy", "Daisy", "Buster", "Luna", "Apollo", "Bella", "Barnaby", "Clover", "Gatsby", "Hazel", "Oreo", "Bandit", "Cinnamon", "Duke", "Ginger", "Jasper", "Mocha", "Zeus", "Thor", "Loki", "Freya", "Stella", "Coco", "Peanut", "Buttercup", "Snowdrop", "Olive", "Penny", "Rosie", "Ruby"]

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
        self.controller.show_frame("CaptureScreen")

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