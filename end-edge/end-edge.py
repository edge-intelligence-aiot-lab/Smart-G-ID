# end-edge.py
import customtkinter as ctk
import serial
import os
import re
import json
import shutil
from datetime import datetime
import config
from config import BG_LIGHT, ESP32_PORT, BAUD_RATE

# Import screens and BLE server
from screens.login_screen import LoginScreen
from screens.landing_screen import LandingScreen
from screens.prep_screen import PreparationScreen
from screens.profile_screen import ProfileScreen
from screens.capture_screen import CaptureScreen
from screens.detail_screen import DetailScreen
from screens.edit_prompt_screen import EditPromptScreen
from screens.calibration_screen import CalibrationScreen
from screens.sync_qr_screen import SyncQrScreen
from ble_sync_server import BleSyncServer

# Set to False for production to hide on-screen testing/timing UI add-ons
TESTING = True

ENABLE_SCALE_TEST_SCREEN = getattr(config, "ENABLE_SCALE_TEST_SCREEN", False)
if ENABLE_SCALE_TEST_SCREEN:
    from screens.scale_test_screen import ScaleTestScreen

ctk.set_appearance_mode("Light")


class SmartScaleApp(ctk.CTk):
    def __init__(self):
        super().__init__()
        self.testing = TESTING

        self.geometry("1024x600+0+0")
        self.title("Smart G-ID Kiosk")
        self.configure(fg_color=BG_LIGHT)

        # Defer fullscreen until the window is mapped so the desktop hides the taskbar
        self.bind("<F11>", lambda e: self._enforce_fullscreen(toggle=True))
        self.after(250, self._enforce_fullscreen)
        self.after(1200, self._enforce_fullscreen)

        self.db_path = os.path.join(os.getcwd(), "Goat_Database")
        os.makedirs(self.db_path, exist_ok=True)

        self.config_file = os.path.join(os.getcwd(), "config.json")
        self.calibration_factor = self.load_calibration_factor()
        self.current_frame_name = None
        self.active_account = None

        self.reset_current_data()

        # Start BLE GATT sync/login server in background daemon thread
        self.ble_server = BleSyncServer(db_path=self.db_path, testing=self.testing)
        self.ble_server.start()

        self.container = ctk.CTkFrame(self, fg_color="transparent")
        self.container.pack(fill="both", expand=True)
        self.container.grid_rowconfigure(0, weight=1)
        self.container.grid_columnconfigure(0, weight=1)

        screen_classes = [
            LoginScreen,
            LandingScreen,
            PreparationScreen,
            ProfileScreen,
            CaptureScreen,
            DetailScreen,
            EditPromptScreen,
            CalibrationScreen,
            SyncQrScreen,
        ]
        if ENABLE_SCALE_TEST_SCREEN:
            screen_classes.append(ScaleTestScreen)

        self.frames = {}
        for F in screen_classes:
            frame = F(parent=self.container, controller=self)
            self.frames[F.__name__] = frame
            frame.grid(row=0, column=0, sticky="nsew")

        self.serial_port = None
        self.setup_serial()

        self.protocol("WM_DELETE_WINDOW", self.exit_kiosk)

        # Boot into LoginScreen first
        self.show_frame("LoginScreen")
        self.after(100, self.poll_serial)
        # Send saved calibration factor to ESP32 shortly after boot
        self.after(2000, self.sync_calibration_to_esp32)

    def _enforce_fullscreen(self, toggle=False):
        self.update_idletasks()
        if toggle:
            is_full = bool(self.attributes("-fullscreen"))
            self.attributes("-fullscreen", not is_full)
        else:
            self.attributes("-fullscreen", True)
            self.lift()
            self.focus_force()

    def load_calibration_factor(self):
        if os.path.exists(self.config_file):
            try:
                with open(self.config_file, "r") as f:
                    data = json.load(f)
                    return float(data.get("calibration_factor", 1.0))
            except Exception as e:
                print(f"Error reading config.json: {e}")
        # Create default config.json if it doesn't exist
        self.save_calibration_factor(1.0)
        return 1.0

    def save_calibration_factor(self, factor):
        self.calibration_factor = float(factor)
        try:
            with open(self.config_file, "w") as f:
                json.dump({"calibration_factor": self.calibration_factor}, f, indent=4)
            print(f"Saved calibration_factor={self.calibration_factor} to config.json")
        except Exception as e:
            print(f"Error saving config.json: {e}")

    def sync_calibration_to_esp32(self):
        self.send_uart_command(f"CMD:SET_CAL:{self.calibration_factor}")

    def reset_current_data(self):
        self.current_name = "Unnamed"
        self.current_rfid = "Unknown_RFID"
        self.current_weight = "0.00"
        self.current_gender = "Not Selected"
        self.current_breed = "Not Selected"
        self.current_health = "Not Selected"

    def on_login_success(self, result):
        """Called by LoginScreen after BLE login replaces/updates local inventory."""
        self.active_account = result.get("account")
        self.reset_current_data()
        self.send_uart_command("CMD:CANCEL")
        self.show_frame("LandingScreen")

    def logout(self):
        """Logs out the active account and returns to a fresh Login QR screen."""
        self.active_account = None
        self.reset_current_data()
        if self.ble_server:
            self.ble_server.logout()
        self.show_frame("LoginScreen")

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
                    line = raw_line.decode("utf-8").strip()
                    if line:
                        self.handle_uart_message(line)
            except Exception as e:
                print(f"Error reading serial: {e}")

        self.after(100, self.poll_serial)

    def check_rfid_exists(self, rfid):
        """Checks if the RFID already exists in the database and pre-loads data if true."""
        if not os.path.exists(self.db_path):
            return False

        for folder in os.listdir(self.db_path):
            if folder.startswith("."):
                continue
            folder_path = os.path.join(self.db_path, folder)
            if not os.path.isdir(folder_path):
                continue

            if folder == rfid or folder.startswith(f"{rfid}_"):
                profile_path = os.path.join(folder_path, "profile.json")
                if os.path.exists(profile_path):
                    with open(profile_path, "r") as f:
                        data = json.load(f)
                        self.current_name = data.get("name", "Unnamed")
                        self.current_gender = data.get("gender", "Not Selected")
                        self.current_breed = data.get("breed", "Not Selected")
                        self.current_health = data.get("health", "Not Selected")
                    return True
        return False

    def handle_uart_message(self, line):
        print(f"ESP32 -> Pi: {line}")

        # --- CALIBRATION & LIVE SCALE TEST MESSAGES ---
        if line == "STATUS:CAL_TARE_DONE":
            if (
                self.current_frame_name == "ScaleTestScreen"
                and "ScaleTestScreen" in self.frames
            ):
                self.frames["ScaleTestScreen"].on_tare_done()
            else:
                self.frames["CalibrationScreen"].on_tare_done()
            return
        elif line.startswith("CAL_FACTOR:"):
            try:
                new_factor = float(line.split(":")[1])
                self.save_calibration_factor(new_factor)
                self.frames["CalibrationScreen"].on_calibration_saved(new_factor)
            except ValueError:
                print(f"Invalid CAL_FACTOR received: {line}")
            return
        elif line.startswith("LIVE_WEIGHT:"):
            weight_val = line.split(":")[1]
            if (
                self.current_frame_name == "ScaleTestScreen"
                and "ScaleTestScreen" in self.frames
            ):
                self.frames["ScaleTestScreen"].update_live_weight(weight_val)
            else:
                self.frames["CalibrationScreen"].update_live_weight(weight_val)
            return

        # Ignore RFID scans while logged out, calibrating, testing scale, or syncing to mobile
        if self.current_frame_name in (
            "LoginScreen",
            "CalibrationScreen",
            "SyncQrScreen",
            "ScaleTestScreen",
        ):
            # Release ESP32 from WAIT_TARE_CMD if a tag was tapped on an ignored screen
            if line.startswith("RFID:"):
                self.send_uart_command("CMD:CANCEL")
            return

        # --- NORMAL WORKFLOW MESSAGES ---
        if line.startswith("RFID:"):
            # Ignore stray RFID taps while an intake/edit workflow is already in progress
            if self.current_frame_name in (
                "EditPromptScreen",
                "PreparationScreen",
                "ProfileScreen",
                "CaptureScreen",
            ):
                self.send_uart_command("CMD:CANCEL")
                return

            rfid_id = line.split(":", 1)[1].strip()
            self.current_rfid = rfid_id

            if self.check_rfid_exists(self.current_rfid):
                self.show_frame("EditPromptScreen")
            else:
                self.reset_current_data()
                self.current_rfid = rfid_id
                self.show_frame("PreparationScreen")
                self.send_uart_command("CMD:TARE")
                self.frames["PreparationScreen"].update_status(
                    f"RFID: {self.current_rfid} detected. Sending Tare..."
                )

        elif line == "STATUS:TARING":
            if self.current_frame_name != "PreparationScreen":
                return
            self.frames["PreparationScreen"].update_status(
                "⏳ Zeroing the scale... Do not touch platform."
            )

        elif line == "STATUS:TARE_DONE":
            if self.current_frame_name != "PreparationScreen":
                return
            self.frames["PreparationScreen"].update_status(
                "🐐 *** TARE COMPLETE ***\n>>> YOU CAN NOW PLACE THE GOAT <<<"
            )

        elif line == "STATUS:WEIGHING":
            if self.current_frame_name != "PreparationScreen":
                return
            self.frames["PreparationScreen"].update_status(
                "⚖️ Goat detected! Calculating precise weight..."
            )

        elif line.startswith("WEIGHT:"):
            if self.current_frame_name != "PreparationScreen":
                return
            self.current_weight = line.split(":", 1)[1].strip()
            self.frames["ProfileScreen"].set_weight(self.current_weight)
            self.show_frame("ProfileScreen")

    def send_uart_command(self, cmd):
        if self.serial_port:
            print(f"Pi -> ESP32: {cmd}")
            self.serial_port.write(f"{cmd}\n".encode("utf-8"))

    def save_current_profile(self, save_dir, timestamp):
        save_folder_name = os.path.basename(save_dir)
        for folder in os.listdir(self.db_path):
            if folder.startswith(".") or folder == save_folder_name:
                continue
            if folder == self.current_rfid or folder.startswith(f"{self.current_rfid}_"):
                old_folder_path = os.path.join(self.db_path, folder)
                if os.path.isdir(old_folder_path):
                    try:
                        shutil.rmtree(old_folder_path)
                        print(f"Deleted old record: {old_folder_path}")
                    except Exception as e:
                        print(f"Failed to delete old record: {e}")

        profile_data = {
            "name": self.current_name,
            "id": self.current_rfid,
            "weight": self.current_weight + " kg",
            "gender": self.current_gender,
            "breed": self.current_breed,
            "health": self.current_health,
            "date_saved": timestamp,
            "sync_dirty": True,
        }
        if isinstance(self.active_account, dict):
            account_id = (
                self.active_account.get("id")
                or self.active_account.get("email")
                or self.active_account.get("name")
            )
            if account_id:
                profile_data["account_id"] = str(account_id)

        with open(os.path.join(save_dir, "profile.json"), "w", encoding="utf-8") as f:
            json.dump(profile_data, f, indent=4)

        print(f"JSON Profile saved to: {save_dir} (sync_dirty=True)")
        self.reset_current_data()

    def clone_test_goat_profile(self):
        """Testing helper: clones an existing goat profile + all its images under a new name & unique RFID."""
        if not self.testing:
            raise RuntimeError("Clone Goat is disabled when TESTING = False.")

        image_exts = (".jpg", ".jpeg", ".png", ".webp")
        existing_rfids = set()
        existing_names = set()
        candidates = []

        if os.path.exists(self.db_path):
            for folder in sorted(os.listdir(self.db_path)):
                if folder.startswith("."):
                    continue
                folder_path = os.path.join(self.db_path, folder)
                if not os.path.isdir(folder_path):
                    continue

                profile_path = os.path.join(folder_path, "profile.json")
                if not os.path.exists(profile_path):
                    continue

                try:
                    with open(profile_path, "r", encoding="utf-8") as f:
                        data = json.load(f)
                except Exception as e:
                    print(f"Skipping unreadable profile {profile_path}: {e}")
                    continue

                rfid_val = str(data.get("id") or folder.split("_")[0]).strip()
                name_val = str(data.get("name") or "").strip()
                if rfid_val:
                    existing_rfids.add(rfid_val.lower())
                if name_val:
                    existing_names.add(name_val.lower())

                img_files = [
                    fname
                    for fname in sorted(os.listdir(folder_path))
                    if fname.lower().endswith(image_exts)
                    and os.path.isfile(os.path.join(folder_path, fname))
                ]
                is_clone = rfid_val.upper().startswith("TEST-")
                candidates.append(
                    (len(img_files), not is_clone, folder_path, data, rfid_val, img_files)
                )

        # Prefer an original profile with the most images
        candidates.sort(key=lambda item: (item[0], item[1]), reverse=True)
        source = candidates[0] if candidates else None

        # Pick next unused RFID (TEST-001, TEST-002, ...)
        idx = 1
        while f"test-{idx:03d}" in existing_rfids:
            idx += 1
        new_rfid = f"TEST-{idx:03d}"

        # Pick a distinct goat name based on the source goat
        if source:
            _, _, src_folder, src_data, src_rfid, src_images = source
            raw_base = str(src_data.get("name") or "Test Goat").strip()
            base_name = re.sub(r"\s+#\d+$", "", raw_base).strip() or "Test Goat"
        else:
            src_folder, src_data, src_rfid, src_images = None, {}, "", []
            base_name = "Test Goat"

        name_num = 2 if source else 1
        new_name = f"{base_name} #{name_num}"
        while new_name.lower() in existing_names:
            name_num += 1
            new_name = f"{base_name} #{name_num}"

        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        save_dir = os.path.join(self.db_path, f"{new_rfid}_{timestamp}")
        os.makedirs(save_dir, exist_ok=True)

        # Copy all photos from the source profile and rename RFID prefixes so angles stay mapped
        copied_images = 0
        if src_folder and src_images:
            src_prefix = f"{src_rfid}_" if src_rfid else ""
            for fname in src_images:
                if src_prefix and fname.startswith(src_prefix):
                    dst_name = f"{new_rfid}_{fname[len(src_prefix):]}"
                else:
                    dst_name = fname
                shutil.copy2(
                    os.path.join(src_folder, fname),
                    os.path.join(save_dir, dst_name),
                )
                copied_images += 1

        profile_data = {
            "name": new_name,
            "id": new_rfid,
            "weight": str(src_data.get("weight") or "25.00 kg"),
            "gender": str(src_data.get("gender") or src_data.get("sex") or "Buck"),
            "breed": str(src_data.get("breed") or "Boer"),
            "health": str(src_data.get("health") or "Healthy"),
            "date_saved": timestamp,
            "sync_dirty": True,
        }

        if isinstance(self.active_account, dict):
            account_id = (
                self.active_account.get("id")
                or self.active_account.get("email")
                or self.active_account.get("name")
            )
            if account_id:
                profile_data["account_id"] = str(account_id)
        elif src_data.get("account_id"):
            profile_data["account_id"] = str(src_data["account_id"])

        with open(os.path.join(save_dir, "profile.json"), "w", encoding="utf-8") as f:
            json.dump(profile_data, f, indent=4)

        print(
            f"[TEST] Cloned profile '{new_name}' ({new_rfid}) with {copied_images} image(s) -> {save_dir}"
        )
        return profile_data, copied_images

    def show_frame(self, cont_name):
        if self.current_frame_name and self.current_frame_name != cont_name:
            prev_frame = self.frames.get(self.current_frame_name)
            if prev_frame and hasattr(prev_frame, "on_hide"):
                prev_frame.on_hide()

        self.current_frame_name = cont_name
        frame = self.frames[cont_name]
        frame.tkraise()
        if hasattr(frame, "on_show"):
            frame.on_show()

    def exit_kiosk(self):
        if self.current_frame_name in ("CalibrationScreen", "ScaleTestScreen"):
            self.send_uart_command("CMD:LIVE_STOP")
        if hasattr(self, "ble_server") and self.ble_server:
            self.ble_server.shutdown()
        if self.serial_port:
            self.serial_port.close()
        self.destroy()


if __name__ == "__main__":
    app = SmartScaleApp()
    app.mainloop()