import RPi.GPIO as GPIO
from hx711 import HX711
import time
import sys

# Define your GPIO pins (BCM numbering)
# Update these to match the pins connected to your single HX711
HX_DOUT_PIN = 5
HX_SCK_PIN = 6

def setup_scale():
    print("Initializing scale. Please ensure the platform is empty...")
    try:
        hx = HX711(dout_pin=HX_DOUT_PIN, pd_sck_pin=HX_SCK_PIN)
        
        # Reset the HX711 and tare (set current weight to zero)
        hx.reset()
        hx.tare()
        
        # This reference unit determines the scale of your output.
        # You will need to calibrate this with a known weight later.
        hx.set_reference_unit(1)
        
        print("[OK] Scale initialized and zeroed.")
        return hx
    except Exception as e:
        print(f"[ERROR] Failed to initialize scale: {e}")
        return None

def main():
    GPIO.setwarnings(False)
    
    scale = setup_scale()
    if scale is None:
        sys.exit(1)

    print("\nReading weight. Press Ctrl+C to stop.")
    print("-" * 40)
    
    try:
        while True:
            # get_weight(5) takes 5 readings and averages them to smooth out noise
            weight = scale.get_weight(5) 
            
            # Print the combined weight
            print(f"Total Weight: {weight:>8.1f}")
            
            # Small delay to keep the CPU from maxing out
            time.sleep(0.5)

    except (KeyboardInterrupt, SystemExit):
        print("\nStopping...")
    finally:
        GPIO.cleanup()
        print("GPIO cleaned up. Done.")

if __name__ == "__main__":
    main()