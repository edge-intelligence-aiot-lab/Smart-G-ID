import RPi.GPIO as GPIO
import time

# Pin configuration
DOUT_PIN = 5
SCK_PIN = 6

def setup():
    GPIO.setmode(GPIO.BCM)
    GPIO.setwarnings(False)
    GPIO.setup(DOUT_PIN, GPIO.IN)
    GPIO.setup(SCK_PIN, GPIO.OUT)
    GPIO.output(SCK_PIN, False)

def read_hx711_fast():
    # Wait for DOUT to drop, indicating data is ready
    timeout = 10000
    while GPIO.input(DOUT_PIN) == 1:
        timeout -= 1
        if timeout <= 0:
            return None # Sensor not ready or disconnected
        
    data = 0
    
    # HYPER-FAST LOOP: No time.sleep() allowed here!
    # This prevents the HX711 60us power-down bug
    for _ in range(24):
        GPIO.output(SCK_PIN, True)
        bit = GPIO.input(DOUT_PIN)
        GPIO.output(SCK_PIN, False)
        data = (data << 1) | bit
        
    # 1 extra pulse for Channel A, Gain 128
    GPIO.output(SCK_PIN, True)
    GPIO.output(SCK_PIN, False)
    
    # MATH FILTER: Drop perfect binary string errors (e.g. 1023, 4095, 32767)
    if data > 0 and (data & (data + 1)) == 0:
        return None 
        
    # Convert 24-bit 2's complement to signed integer
    if data & 0x800000:
        data -= 0x1000000
        
    return data

def main():
    setup()
    print("Reading load cell directly. Press Ctrl+C to stop.")
    print("-" * 65)
    print(f"{'Raw Data':<15} | {'Smoothed Output (EMA)':<25}")
    print("-" * 65)
    
    ALPHA = 0.1  # EMA Smoothing factor
    smoothed_value = None
    
    try:
        while True:
            val = read_hx711_fast()
            
            # If the read was successful and wasn't a binary error
            if val is not None:
                # Discard weird tiny anomalies caused by partial shifting
                if abs(val) < 5000: 
                    continue 
                    
                if smoothed_value is None:
                    smoothed_value = val
                else:
                    smoothed_value = (ALPHA * val) + ((1.0 - ALPHA) * smoothed_value)
                    
                print(f"{val:>15} | {smoothed_value:>25.0f}")
                
            time.sleep(0.1) # Rest the CPU between full cycles

    except (KeyboardInterrupt, SystemExit):
        print("\nStopping...")
    finally:
        GPIO.cleanup()

if __name__ == "__main__":
    main()