# camera.py
import argparse
import csv
import os
import time
from datetime import datetime

import cv2
import numpy as np
from PIL import Image

# Configuration
SAVE_DIR = "/home/admin/smartg-id/end-edge/camera_captures"
CSV_FILENAME = "camera_test_3a_cli_log.csv"
CAMERA_INDICES = [0, 2, 4, 6]
CAMERA_META = {
    0: ("Face", "Cam 1: Front"),
    2: ("LeftSide", "Cam 3: Left"),
    4: ("RightSide", "Cam 4: Right"),
    6: ("Rear", "Cam 2: Back"),
}
LATENCY_THRESHOLD_S = 2.00
DEFAULT_TRIALS_PER_CAM = 5
INIT_TIMEOUT_S = 10.0
USB_RESET_DELAY_S = 0.5

CSV_FIELDNAMES = [
    "session_id",
    "session_timestamp",
    "trial_overall",
    "session_trial",
    "timestamp",
    "camera_slot",
    "camera_idx",
    "angle",
    "angle_trial",
    "open_and_warmup_s",
    "frame_grab_s",
    "jpeg_write_s",
    "verify_s",
    "capture_to_save_s",
    "total_cold_capture_s",
    "latency_pass_2s",
    "overall_pass",
    "usb_dropout",
    "file_size_bytes",
    "width",
    "height",
    "mean_luma",
    "std_luma",
    "focus_laplacian_var",
    "is_corrupted",
    "is_blank",
    "error_detail",
    "image_path",
    "operator_note",
]


def inspect_saved_jpeg(img_path):
    file_exists = os.path.exists(img_path)
    file_size = os.path.getsize(img_path) if file_exists else 0
    decode_ok = False
    width = 0
    height = 0
    mean_luma = 0.0
    std_luma = 0.0
    focus_var = 0.0
    errors = []

    if file_exists and file_size > 0:
        try:
            with Image.open(img_path) as img:
                img.load()
                rgb = img.convert("RGB")
                width, height = rgb.size
                decode_ok = width > 0 and height > 0
                if decode_ok:
                    gray = np.asarray(rgb.convert("L"), dtype=np.uint8)
                    mean_luma = float(np.mean(gray))
                    std_luma = float(np.std(gray))
                    focus_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                else:
                    errors.append("Invalid zero dimensions")
        except Exception as e:
            errors.append(f"JPEG decode error: {e}")
    else:
        errors.append("Saved JPEG missing or 0 bytes")

    is_corrupted = (not file_exists) or (file_size <= 0) or (not decode_ok)
    is_blank = (not is_corrupted) and (
        std_luma < 3.0 or mean_luma < 5.0 or mean_luma > 250.0
    )
    if is_blank:
        errors.append(f"Blank/flat frame (mean={mean_luma:.1f}, std={std_luma:.1f})")

    return {
        "file_size_bytes": file_size,
        "width": width,
        "height": height,
        "mean_luma": round(mean_luma, 1),
        "std_luma": round(std_luma, 1),
        "focus_laplacian_var": round(focus_var, 1),
        "is_corrupted": 1 if is_corrupted else 0,
        "is_blank": 1 if is_blank else 0,
        "errors": errors,
    }


def ensure_master_csv(csv_path, session_id):
    total_rows = 0
    if os.path.exists(csv_path) and os.path.getsize(csv_path) > 0:
        with open(csv_path, "r", newline="", encoding="utf-8") as f:
            reader = csv.reader(f)
            existing_header = next(reader, [])
            if existing_header == CSV_FIELDNAMES:
                total_rows = sum(1 for _ in reader)
                return total_rows
        backup_path = f"{csv_path}.bak_{session_id}"
        os.replace(csv_path, backup_path)
        print(f"[TEST 3A CLI] Rotated older CSV schema to {backup_path}")

    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=CSV_FIELDNAMES)
        writer.writeheader()
        f.flush()
    return total_rows


def capture_sequential(
    save_dir=SAVE_DIR,
    csv_path=None,
    trials_per_cam=DEFAULT_TRIALS_PER_CAM,
    interactive=False,
):
    now = datetime.now()
    session_id = now.strftime("%Y%m%d_%H%M%S")
    session_timestamp = now.strftime("%Y-%m-%d %H:%M:%S")
    session_img_dir = os.path.join(save_dir, f"session_{session_id}")
    os.makedirs(session_img_dir, exist_ok=True)

    csv_path = csv_path or os.path.join(save_dir, CSV_FILENAME)
    os.makedirs(os.path.dirname(os.path.abspath(csv_path)), exist_ok=True)

    trial_overall = ensure_master_csv(csv_path, session_id)
    records = []
    session_trial = 0

    with open(csv_path, "a", newline="", encoding="utf-8") as csv_file:
        writer = csv.DictWriter(csv_file, fieldnames=CSV_FIELDNAMES)

        print(f"[TEST 3A CLI] Session    : {session_id} ({session_timestamp})")
        print(f"[TEST 3A CLI] Master CSV : {csv_path} (prior rows: {trial_overall})")
        print(f"[TEST 3A CLI] Images Dir : {session_img_dir}")
        print(
            f"[TEST 3A CLI] Plan       : {len(CAMERA_INDICES)} cameras × "
            f"{trials_per_cam} trials = {len(CAMERA_INDICES) * trials_per_cam} captures\n"
        )

        for idx in CAMERA_INDICES:
            angle, slot_label = CAMERA_META.get(idx, (f"Cam{idx}", f"Cam idx={idx}"))
            for angle_trial in range(1, trials_per_cam + 1):
                trial_overall += 1
                session_trial += 1

                if interactive:
                    input(
                        f"Press Enter to capture {slot_label} ({angle}, idx={idx}) "
                        f"trial {angle_trial}/{trials_per_cam}..."
                    )

                print(
                    f"--- Row #{trial_overall} (Session {session_trial}/{len(CAMERA_INDICES) * trials_per_cam}): "
                    f"{slot_label} ({angle}, /dev/video{idx}) [{angle_trial}/{trials_per_cam}] ---"
                )

                t_start = time.perf_counter()
                cap = cv2.VideoCapture(idx, cv2.CAP_V4L2)
                open_warmup_s = 0.0
                frame_grab_s = 0.0
                jpeg_write_s = 0.0
                verify_s = 0.0
                usb_dropout = 0
                filename = os.path.join(
                    session_img_dir, f"cam{idx}_{angle}_t{angle_trial:02d}_{session_id}.jpg"
                )
                errors = []
                insp = {
                    "file_size_bytes": 0,
                    "width": 0,
                    "height": 0,
                    "mean_luma": 0.0,
                    "std_luma": 0.0,
                    "focus_laplacian_var": 0.0,
                    "is_corrupted": 1,
                    "is_blank": 0,
                    "errors": [],
                }

                if not cap.isOpened():
                    usb_dropout = 1
                    open_warmup_s = time.perf_counter() - t_start
                    errors.append(f"Failed to open camera {idx}")
                else:
                    try:
                        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
                        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

                        deadline = time.perf_counter() + INIT_TIMEOUT_S
                        ready = False
                        while time.perf_counter() < deadline:
                            ret, frame = cap.read()
                            if ret and frame is not None:
                                for _ in range(5):
                                    cap.read()
                                ready = True
                                break
                            time.sleep(0.2)

                        t_warmed = time.perf_counter()
                        open_warmup_s = t_warmed - t_start

                        if not ready:
                            usb_dropout = 1
                            errors.append(f"Timeout waiting for valid frame on camera {idx}")
                        else:
                            ret, final_frame = cap.read()
                            t_grabbed = time.perf_counter()
                            frame_grab_s = t_grabbed - t_warmed

                            if not ret or final_frame is None:
                                usb_dropout = 1
                                errors.append("Final frame read returned empty")
                            else:
                                write_ok = bool(cv2.imwrite(filename, final_frame))
                                t_written = time.perf_counter()
                                jpeg_write_s = t_written - t_grabbed

                                insp = inspect_saved_jpeg(filename)
                                t_verified = time.perf_counter()
                                verify_s = t_verified - t_written

                                if not write_ok:
                                    insp["is_corrupted"] = 1
                                    errors.append("cv2.imwrite returned False")
                                errors.extend(insp["errors"])
                    finally:
                        cap.release()

                capture_to_save_s = frame_grab_s + jpeg_write_s + verify_s
                total_cold_capture_s = open_warmup_s + capture_to_save_s
                latency_pass = (
                    (not usb_dropout)
                    and (not insp["is_corrupted"])
                    and (capture_to_save_s <= LATENCY_THRESHOLD_S)
                )
                overall_pass = latency_pass and (not insp["is_blank"])

                if (
                    (not usb_dropout)
                    and (not insp["is_corrupted"])
                    and capture_to_save_s > LATENCY_THRESHOLD_S
                ):
                    errors.append(
                        f"Capture-to-save {capture_to_save_s:.3f}s > {LATENCY_THRESHOLD_S:.2f}s"
                    )

                row = {
                    "session_id": session_id,
                    "session_timestamp": session_timestamp,
                    "trial_overall": trial_overall,
                    "session_trial": session_trial,
                    "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
                    "camera_slot": slot_label,
                    "camera_idx": idx,
                    "angle": angle,
                    "angle_trial": angle_trial,
                    "open_and_warmup_s": f"{open_warmup_s:.3f}",
                    "frame_grab_s": f"{frame_grab_s:.3f}",
                    "jpeg_write_s": f"{jpeg_write_s:.3f}",
                    "verify_s": f"{verify_s:.3f}",
                    "capture_to_save_s": f"{capture_to_save_s:.3f}",
                    "total_cold_capture_s": f"{total_cold_capture_s:.3f}",
                    "latency_pass_2s": "PASS" if latency_pass else "FAIL",
                    "overall_pass": "PASS" if overall_pass else "FAIL",
                    "usb_dropout": usb_dropout,
                    "file_size_bytes": insp["file_size_bytes"],
                    "width": insp["width"],
                    "height": insp["height"],
                    "mean_luma": insp["mean_luma"],
                    "std_luma": insp["std_luma"],
                    "focus_laplacian_var": insp["focus_laplacian_var"],
                    "is_corrupted": insp["is_corrupted"],
                    "is_blank": insp["is_blank"],
                    "error_detail": "; ".join(errors),
                    "image_path": filename if not usb_dropout else "",
                    "operator_note": "",
                }
                records.append(row)
                writer.writerow(row)
                csv_file.flush()

                print(
                    f"  warm={open_warmup_s:.3f}s | cap->save={capture_to_save_s:.3f}s "
                    f"(grab={frame_grab_s:.3f}s, write={jpeg_write_s:.3f}s, verify={verify_s:.3f}s) | "
                    f"size={insp['file_size_bytes']}B | {insp['width']}x{insp['height']} | "
                    f"focus={insp['focus_laplacian_var']} | drop={usb_dropout} | "
                    f"blank={insp['is_blank']} | corr={insp['is_corrupted']} | {row['overall_pass']}"
                )
                if errors:
                    print(f"  detail: {row['error_detail']}")

                time.sleep(USB_RESET_DELAY_S)

    passes = sum(1 for r in records if r["overall_pass"] == "PASS")
    dropouts = sum(int(r["usb_dropout"]) for r in records)
    corrupted = sum(int(r["is_corrupted"]) for r in records)
    blank = sum(int(r["is_blank"]) for r in records)
    lats = [float(r["capture_to_save_s"]) for r in records if not int(r["usb_dropout"])]
    mean_lat = (sum(lats) / len(lats)) if lats else 0.0
    max_lat = max(lats) if lats else 0.0
    verdict = (
        "PASS"
        if (len(records) > 0 and passes == len(records) and dropouts == 0 and corrupted == 0 and blank == 0)
        else "FAIL / REVIEW"
    )

    print("\n============== TEST 3A CLI SESSION SUMMARY ==============")
    print(f"Session         : {session_id} ({session_timestamp})")
    print(f"Master CSV      : {csv_path} (total rows now: {trial_overall})")
    print(f"Session Results : {passes}/{len(records)} PASS  |  Dropouts: {dropouts}")
    print(f"Mean / Max Save : {mean_lat:.3f} s / {max_lat:.3f} s (limit ≤ {LATENCY_THRESHOLD_S:.2f} s)")
    print(f"Corrupted/Blank : {corrupted} / {blank}")
    print(f"Verdict         : {verdict}")
    print("=========================================================\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Test 3A: 4x USB Webcam Capture Benchmark (Single Master CSV)")
    parser.add_argument("--trials", type=int, default=DEFAULT_TRIALS_PER_CAM, help="Trials per camera in this session (default: 5 -> n=20)")
    parser.add_argument("--save-dir", type=str, default=SAVE_DIR, help="Directory to store captured JPEGs and master CSV")
    parser.add_argument("--csv-path", type=str, default=None, help="Optional custom path for the single master CSV")
    parser.add_argument("--interactive", action="store_true", help="Wait for Enter before each capture")
    args = parser.parse_args()

    capture_sequential(
        save_dir=args.save_dir,
        csv_path=args.csv_path,
        trials_per_cam=max(1, args.trials),
        interactive=args.interactive,
    )