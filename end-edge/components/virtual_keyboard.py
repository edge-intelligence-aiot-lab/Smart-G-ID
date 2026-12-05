# components/virtual_keyboard.py
import customtkinter as ctk

class VirtualKeyboard(ctk.CTkFrame):
    def __init__(self, parent, entry_widget, close_callback):
        super().__init__(parent, fg_color="#343A40", corner_radius=15, border_width=2, border_color="#495057")
        self.entry_widget = entry_widget
        self.close_callback = close_callback
        self.is_caps = True
        self.setup_keyboard()
        
    def setup_keyboard(self):
        for widget in self.winfo_children():
            widget.destroy()
            
        layout = [
            ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
            ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
            ['CAPS', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK']
        ]
        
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