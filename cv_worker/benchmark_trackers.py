"""Reproducible tracker benchmark (ByteTrack vs BoT-SORT vs OC-SORT) on real fixed CCTV & dashcam clips."""

from __future__ import annotations

import csv
import json
import sys
import tempfile
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

import config  # noqa: E402,F401
from schemas import AnalysisConfigRequest  # noqa: E402
from video_processor import process_video_pipeline  # noqa: E402


TEST_ASSETS = BASE_DIR.parent / "test_assets"
OUT_DIR = BASE_DIR.parent / "ROADSHOW_COMPETITION_EVAL"
OUT_DIR.mkdir(parents=True, exist_ok=True)

CLIPS = [
    ("PUB-07", TEST_ASSETS / "public_real" / "pub_09_Connect_to_the_opposite_lane_and_bypass_the_traf.webm", "moving_dashcam", "Dashcam opposite-lane bypass / near-miss"),
    ("PUB-12", TEST_ASSETS / "public_real" / "pub_15_Fatal_Injury_Felony_Hit_and_Run_in_Hollenbeck_Di.webm", "fixed_cctv", "Night CCTV street crash + parked cars"),
    ("PUB-17", TEST_ASSETS / "public_real" / "pub_17_clip_002.mp4", "fixed_cctv", "Mixed traffic motorcycle-car cut-in"),
]

TRACKERS = ("bytetrack", "botsort", "ocsort")


def main() -> None:
    rows = []
    for vid_id, path, cam_group, desc in CLIPS:
        if not path.exists():
            print(f"SKIP missing {vid_id}: {path}")
            continue
        for trk in TRACKERS:
            with tempfile.TemporaryDirectory() as tmp:
                cfg = AnalysisConfigRequest(
                    conf_threshold=0.30,
                    iou_threshold=0.45,
                    min_track_length=6,
                    sample_stride=3,  # CPU-friendly reproducible comparison keeping dense motion continuity
                    target_width=640,
                    draw_trajectories=False,
                    tracker_type=trk,  # type: ignore[arg-type]
                )
                t0 = time.perf_counter()
                res = process_video_pipeline(
                    job_id=f"bench_{vid_id}_{trk}",
                    video_path=path,
                    job_dir=Path(tmp),
                    config=cfg,
                )
                elapsed = time.perf_counter() - t0
                tracks = res.tracks
                unique_tracks = len(tracks)
                mean_len = round(sum(t.frame_count for t in tracks) / max(1, unique_tracks), 2)
                proc_fps = round(res.video_metadata.processed_frames / max(1e-3, elapsed), 2)
                statuses = (res.verification_summary or {}).get("status_counts", {})
                suppressed = (res.verification_summary or {}).get("suppressed_normal_interactions", 0)
                col_like = sum(
                    1
                    for c in res.conflicts
                    if c.verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION")
                )
                uncertain = sum(1 for c in res.conflicts if c.verification_status == "UNCERTAIN EVENT")
                near_miss = sum(1 for c in res.conflicts if c.verification_status == "NEAR MISS")
                row = {
                    "video_id": vid_id,
                    "camera_group": cam_group,
                    "tracker": trk,
                    "processed_frames": res.video_metadata.processed_frames,
                    "elapsed_sec": round(elapsed, 2),
                    "fps": proc_fps,
                    "unique_tracks": unique_tracks,
                    "mean_track_len_frames": mean_len,
                    "total_detections": res.detections_summary.total_detections,
                    "conflicts_total": len(res.conflicts),
                    "collision_or_candidate": col_like,
                    "near_miss": near_miss,
                    "uncertain": uncertain,
                    "suppressed_normal": suppressed,
                    "camera_regime": (res.camera_motion or {}).get("regime", "unknown"),
                    "statuses": json.dumps(statuses),
                    "notes": desc,
                }
                rows.append(row)
                print(
                    f"{vid_id} [{trk:9s}] tracks={unique_tracks:3d} mean_len={mean_len:5.1f} "
                    f"fps={proc_fps:5.2f} col={col_like} nm={near_miss} unc={uncertain} supp={suppressed}",
                    flush=True,
                )

    csv_path = OUT_DIR / "TRACKER_BENCHMARK.csv"
    if rows:
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        (OUT_DIR / "TRACKER_BENCHMARK.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
        print(f"Saved tracker benchmark to {csv_path}")


if __name__ == "__main__":
    main()
