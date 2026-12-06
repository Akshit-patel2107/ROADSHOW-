"""Utility helpers for finite numeric checks, JSON serialization, and FFmpeg discovery."""

from __future__ import annotations

import math
import shutil
import subprocess
from pathlib import Path
from typing import Any, Optional


def safe_float(val: Any, default: Optional[float] = None, decimals: int = 4) -> Optional[float]:
    """Convert value to a finite rounded float, returning default if NaN/Inf/invalid."""
    if val is None:
        return default
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return round(num, decimals)


def find_ffmpeg_executable() -> Optional[str]:
    """Locate ffmpeg from PATH or imageio-ffmpeg bundled binary."""
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return None


def transcode_to_h264_mp4(input_path: Path, output_path: Path) -> bool:
    """
    Re-encode OpenCV mp4v output into browser-compatible H.264 MP4 with +faststart.
    Returns True if transcode succeeds, False otherwise.
    """
    ffmpeg_exe = find_ffmpeg_executable()
    if not ffmpeg_exe or not input_path.exists():
        return False
    try:
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-i",
                str(input_path),
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "24",
                "-vf",
                "scale='min(1280,iw)':-2",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(output_path),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=180,
            check=False,
        )
        return proc.returncode == 0 and output_path.exists() and output_path.stat().st_size > 1024
    except Exception:
        return False
