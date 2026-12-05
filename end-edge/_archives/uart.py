import serial
import time

ESP32_PORT = '/dev/ttyAMA0'
BAUD_RATE = 115200

def run_simulation():
    try:
        ser = serial.Serial(ESP32_PORT, BAUD_RATE, timeout=1)
        ser.flush()
        print("--- RASPBERRY PI UI ACTIVE ---")
        print("Waiting for RFID scan...\n")
        
        while True:
            if ser.in_waiting > 0:
                line = ser.readline().decode('utf-8').strip()
                
                # Step 1: ESP32 sends the RFID
                if line.startswith("RFID:"):
                    tag = line.split(":")[1]
                    print(f"✅ TAG DETECTED: {tag}")
                    time.sleep(0.2)
                    
                    # Step 2: Tell ESP32 to Tare
                    print("⚙️  Sending TARE command to scale...")
                    ser.write(b"CMD:TARE\n")
                
                # Step 3: ESP32 acknowledges taring is happening
                elif line == "STATUS:TARING":
                    print("⏳ Zeroing the scale... Do not touch platform.")
                
                # Step 4: Tare is finished, prompt the user
                elif line == "STATUS:TARE_DONE":
                    print("\n🐐 *** TARE COMPLETE ***")
                    print(">>> YOU CAN NOW PLACE THE GOAT ON THE PLATFORM <<<")
                    print("(Waiting for weight to register...)\n")
                
                # Step 5 (Optional): ESP32 tells Pi it detected the goat and is averaging
                elif line == "STATUS:WEIGHING":
                    print("⚖️  Goat detected! Calculating precise weight...")
                
                # Step 6: Final accurate weight received
                elif line.startswith("WEIGHT:"):
                    weight = line.split(":")[1]
                    print(f"\n🎉 SUCCESS: Final Weight is {weight} kg")
                    print("--------------------------------------------------\n")
                    print("Ready for next RFID scan...\n")
                    
    except Exception as e:
        print(f"Error: {e}")

if __name__ == '__main__':
    run_simulation()