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


class FfmpegPipeWriter:
    """
    Single-pass BGR24 rawvideo stdin pipe to H.264 MP4 (+faststart).
    Eliminates intermediate mp4v encoding and 2nd-pass transcoding.
    """

    def __init__(self, output_path: Path, width: int, height: int, fps: float) -> None:
        self.output_path = output_path
        self.width = int(width)
        self.height = int(height)
        self.fps = float(fps) if math.isfinite(fps) and 1.0 <= fps <= 240.0 else 25.0
        self._proc: Optional[subprocess.Popen[bytes]] = None
        ffmpeg_exe = find_ffmpeg_executable()
        if ffmpeg_exe and self.width >= 2 and self.height >= 2:
            try:
                self._proc = subprocess.Popen(
                    [
                        ffmpeg_exe,
                        "-y",
                        "-f",
                        "rawvideo",
                        "-vcodec",
                        "rawvideo",
                        "-pix_fmt",
                        "bgr24",
                        "-s",
                        f"{self.width}x{self.height}",
                        "-r",
                        f"{self.fps:.3f}",
                        "-i",
                        "pipe:0",
                        "-an",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "ultrafast",
                        "-crf",
                        "24",
                        "-pix_fmt",
                        "yuv420p",
                        "-movflags",
                        "+faststart",
                        str(self.output_path),
                    ],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except Exception:
                self._proc = None

    def is_opened(self) -> bool:
        return self._proc is not None and self._proc.stdin is not None and self._proc.poll() is None

    def write(self, frame_bgr: Any) -> bool:
        if not self.is_opened() or self._proc is None or self._proc.stdin is None:
            return False
        try:
            self._proc.stdin.write(frame_bgr.tobytes())
            return True
        except Exception:
            return False

    def close(self) -> bool:
        if self._proc is None:
            return False
        try:
            if self._proc.stdin:
                self._proc.stdin.close()
            self._proc.wait(timeout=180)
            ok = self._proc.returncode == 0 and self.output_path.exists() and self.output_path.stat().st_size > 1024
            if self._proc.stderr:
                self._proc.stderr.close()
            return ok
        except Exception:
            try:
                self._proc.kill()
            except Exception:
                pass
            return False
