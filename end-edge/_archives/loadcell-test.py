import RPi.GPIO as GPIO
from hx711 import HX711
import time
import sys
import statistics

HX_DOUT_PIN = 5
HX_SCK_PIN = 6

def main():
    # Force Broadcom (BCM) pin numbering
    GPIO.setmode(GPIO.BCM)
    GPIO.setwarnings(False)
    print("Initializing scale...")
    
    try:
        scale = HX711(dout_pin=HX_DOUT_PIN, pd_sck_pin=HX_SCK_PIN)
        
        # Detect the read method
        read_method = None
        for method_name in ['get_raw_data', 'read', 'get_data', 'get_value', 'read_long', 'read_average']:
            if hasattr(scale, method_name):
                read_method = getattr(scale, method_name)
                break
                
        if not read_method:
            print("[ERROR] Could not auto-detect a valid read method.")
            sys.exit(1)

        # --- NOISE FILTER SETTINGS ---
        # ALPHA = 0.05 provides heavy smoothing for high baseline noise (Std Dev > 500)
        ALPHA = 0.05 
        smoothed_value = None

        print("\nReading ADC values with EMA Noise Filter. Press Ctrl+C to stop.")
        print("-" * 75)
        print(f"{'Raw Median':<15} | {'Std Dev':<10} | {'Smoothed Output (EMA)':<25} | {'Delta':<10}")
        print("-" * 75)
        
        while True:
            # Fetch samples from the HX711
            raw_list = read_method()
            
            if isinstance(raw_list, list) and len(raw_list) > 0:
                median_val = statistics.median(raw_list)
                std_val = statistics.stdev(raw_list) if len(raw_list) > 1 else 0.0
                
                # --- APPLY THE EMA FILTER ---
                if smoothed_value is None:
                    smoothed_value = median_val # Initialize on first reading
                    delta = 0.0
                else:
                    prev_smoothed = smoothed_value
                    smoothed_value = (ALPHA * median_val) + ((1.0 - ALPHA) * smoothed_value)
                    delta = smoothed_value - prev_smoothed
                
                print(f"{median_val:>15.0f} | {std_val:>10.1f} | {smoothed_value:>25.0f} | {delta:>10.1f}")
                
            elif isinstance(raw_list, (int, float)):
                if smoothed_value is None:
                    smoothed_value = raw_list
                else:
                    smoothed_value = (ALPHA * raw_list) + ((1.0 - ALPHA) * smoothed_value)
                print(f"{raw_list:>15.0f} | {'N/A':>10} | {smoothed_value:>25.0f} | {'N/A':>10}")

            # Sleep between loop iterations to prevent CPU overuse
            time.sleep(0.1)

    except (KeyboardInterrupt, SystemExit):
        print("\nStopping script...")
    except Exception as e:
        print(f"\n[ERROR] {e}")
    finally:
        GPIO.cleanup()
        print("GPIO cleaned up. Done.")

if __name__ == "__main__":
    main()