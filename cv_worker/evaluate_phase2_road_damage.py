"""Real-data & stress evaluation for Phase 2 Road Damage & Infrastructure Defect Detection."""

from __future__ import annotations

import csv
import json
import sys
import tempfile
import time
from pathlib import Path

import cv2

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

import config  # noqa: E402,F401
from motion_analyzer import CameraMotionAnalyzer  # noqa: E402
from road_damage_analyzer import analyze_image_road_damage, analyze_video_road_damage  # noqa: E402


ROOT_DIR = BASE_DIR.parent
OUT_DIR = ROOT_DIR / "ROADSHOW_COMPETITION_EVAL"
OUT_DIR.mkdir(parents=True, exist_ok=True)
IMG_MANIFEST = ROOT_DIR / "test_assets" / "road_damage_eval" / "manifest.json"
IMG_DIR = ROOT_DIR / "test_assets" / "road_damage_eval" / "images"


def build_panning_video_from_photo(img_path: Path, out_mp4: Path, frames: int = 25) -> None:
    """Create a realistic 25-frame slow-panning test video from a real CC/PD pothole/crack photograph."""
    img = cv2.imread(str(img_path))
    if img is None:
        raise ValueError(f"Could not read {img_path}")
    h, w = img.shape[:2]
    crop_w = max(320, int(w * 0.78))
    crop_h = max(240, int(h * 0.78))
    writer = cv2.VideoWriter(str(out_mp4), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (640, 360))
    try:
        for i in range(frames):
            x0 = int((w - crop_w) * (i / max(1, frames - 1)) * 0.7)
            y0 = int((h - crop_h) * 0.5)
            patch = img[y0 : y0 + crop_h, x0 : x0 + crop_w]
            resized = cv2.resize(patch, (640, 360), interpolation=cv2.INTER_AREA)
            writer.write(resized)
    finally:
        writer.release()


def main() -> None:
    img_results = []
    if IMG_MANIFEST.exists():
        manifest = json.loads(IMG_MANIFEST.read_text(encoding="utf-8"))
        print("=== PHASE 2 REAL ROAD SURFACE PHOTO EVALUATION ===", flush=True)
        for rec in manifest:
            p = IMG_DIR / rec["filename"]
            img = cv2.imread(str(p))
            if img is None:
                continue
            res = analyze_image_road_damage(img, conf_threshold=0.25)
            cats = [d["category"] for d in res.get("defects", [])]
            sevs = [d["severity"] for d in res.get("defects", [])]
            confs = [d["peak_confidence"] for d in res.get("defects", [])]
            row = {
                "id": rec["id"],
                "filename": rec["filename"],
                "query_category": rec["query_category"],
                "license": rec["license"],
                "quality_status": (res.get("quality") or {}).get("quality_status"),
                "defects_detected": len(cats),
                "categories": cats,
                "severities": sevs,
                "confidences": confs,
            }
            img_results.append(row)
            print(f"  {rec['id']} [{rec['filename']}]: count={len(cats)} cats={cats} sevs={sevs} confs={confs}", flush=True)

    # Video tests: panning duplicate-grouping test + dark/rainy/dashcam/calm real test clips
    vid_results = []
    print("\n=== PHASE 2 VIDEO PIPELINE EVALUATION ===", flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        video_cases = []
        p_crack = IMG_DIR / "crack_05.jpg"
        if p_crack.exists():
            pan_mp4 = tmp_dir / "panning_road_damage_test.mp4"
            build_panning_video_from_photo(p_crack, pan_mp4, frames=30)
            video_cases.append(("VID-PAN-01", pan_mp4, "Controlled 30-frame panning sequence over real road crack/pothole image (duplicate grouping test)"))

        for vid_id, rel in [
            ("PUB-03", "traffic_sample.mp4"),
            ("PUB-10", "public_real/pub_13_ময_মনস__হ_র_জ_য_ম_ও_ব_ষ_ট_.webm.webm"),
            ("PUB-12", "public_real/pub_15_Fatal_Injury_Felony_Hit_and_Run_in_Hollenbeck_Di.webm"),
            ("PUB-19", "public_real/pub_19_Sequence_Day_11_clip1.mp4"),
            ("PUB-20", "public_real/pub_20_Sequence_Day_11_clip10.mp4"),
            ("PUB-23", "public_real/pub_23_Sequence_Day_11_clip14.mp4"),
        ]:
            vp = ROOT_DIR / "test_assets" / rel
            if vp.exists():
                video_cases.append((vid_id, vp, f"Real public clip ({rel})"))

        for vid_id, vp, desc in video_cases:
            # Quick optical flow pass for camera-motion compensation during defect grouping
            cap = cv2.VideoCapture(str(vp))
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 360)
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0) or 25.0
            cam = CameraMotionAnalyzer(target_width=w, target_height=h)
            f_i = 0
            while f_i < 240:
                if f_i % 5 != 0:
                    if not cap.grab():
                        break
                    f_i += 1
                    continue
                ret, frm = cap.read()
                if not ret or frm is None:
                    break
                cam.update(frm, f_i, f_i / fps, None)
                f_i += 1
            cap.release()

            t0 = time.perf_counter()
            vres = analyze_video_road_damage(
                video_path=vp,
                conf_threshold=0.23,
                damage_sample_stride=5,
                target_width=960,
                camera_samples_by_frame=cam.sample_by_frame(),
            )
            elapsed = round(time.perf_counter() - t0, 2)
            vid_results.append(
                {
                    "video_id": vid_id,
                    "description": desc,
                    "inspection_status": vres["inspection_status"],
                    "sampled_frames": vres["sampled_frames"],
                    "suitable_frames": vres["suitable_frames"],
                    "degraded_frames": vres["degraded_frames"],
                    "insufficient_frames": vres["insufficient_frames"],
                    "raw_observations": vres["raw_defect_observations"],
                    "unique_defects": vres["unique_defects"],
                    "duplicates_grouped": vres["duplicates_grouped"],
                    "counts_by_category": json.dumps(vres["counts_by_category"]),
                    "counts_by_severity": json.dumps(vres["counts_by_severity"]),
                    "quality_flags": json.dumps(vres["quality_flags"]),
                    "elapsed_sec": elapsed,
                }
            )
            print(
                f"  {vid_id:10s} status={vres['inspection_status']:35s} raw={vres['raw_defect_observations']:3d} "
                f"unique={vres['unique_defects']:2d} grouped={vres['duplicates_grouped']:3d} cats={vres['counts_by_category']} flags={vres['quality_flags']} ({elapsed}s)",
                flush=True,
            )

    (OUT_DIR / "PHASE2_ROAD_DAMAGE_EVAL.json").write_text(
        json.dumps({"images": img_results, "videos": vid_results}, indent=2),
        encoding="utf-8",
    )
    if vid_results:
        with open(OUT_DIR / "PHASE2_ROAD_DAMAGE_VIDEOS.csv", "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(vid_results[0].keys()))
            writer.writeheader()
            writer.writerows(vid_results)


if __name__ == "__main__":
    main()
