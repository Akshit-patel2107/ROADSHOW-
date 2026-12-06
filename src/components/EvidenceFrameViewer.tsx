import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Eye } from 'lucide-react';
import { withMediaToken } from '../lib/apiClient';
import type { ConflictEvent, VideoRecord } from '../types/roadshadow';

export function EvidenceFrameViewer({
  event,
  video,
}: {
  event: ConflictEvent;
  video?: VideoRecord | null;
}) {
  const [viewMode, setViewMode] = useState<'annotated' | 'original'>('annotated');
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Extract nearest frame directly from playable local video when available
  useEffect(() => {
    setCapturedUrl(null);
    if (!video?.fileUrl || video.isDemonstration) return;
    let cancelled = false;
    const vid = document.createElement('video');
    vid.muted = true;
    vid.playsInline = true;
    vid.crossOrigin = 'anonymous';
    vid.preload = 'auto';
    const rawSrc =
      viewMode === 'annotated' && video.annotatedVideoUrl
        ? video.annotatedVideoUrl
        : video.fileUrl;
    vid.src = withMediaToken(rawSrc) || rawSrc;

    const onSeeked = () => {
      if (cancelled) return;
      try {
        const w = vid.videoWidth || 960;
        const h = vid.videoHeight || 540;
        const off = document.createElement('canvas');
        off.width = Math.min(960, w);
        off.height = Math.round((off.width / w) * h);
        const ctx = off.getContext('2d');
        if (ctx) {
          ctx.drawImage(vid, 0, 0, off.width, off.height);
          setCapturedUrl(off.toDataURL('image/jpeg', 0.85));
        }
      } catch {
        // Keep poster fallback cleanly if frame capture blocked
      }
    };

    const onLoaded = () => {
      if (cancelled) return;
      const target = Math.max(
        0,
        Math.min(vid.duration || event.timestampSec, event.timestampSec)
      );
      vid.currentTime = target;
    };

    vid.addEventListener('loadedmetadata', onLoaded, { once: true });
    vid.addEventListener('seeked', onSeeked, { once: true });

    return () => {
      cancelled = true;
      vid.removeEventListener('loadedmetadata', onLoaded);
      vid.removeEventListener('seeked', onSeeked);
      vid.src = '';
    };
  }, [event.id, event.timestampSec, video?.fileUrl, video?.annotatedVideoUrl, video?.isDemonstration, viewMode]);

  const frameDetections = useMemo(() => {
    const dets = video?.detections || [];
    if (dets.length === 0) return [];
    const targetIds = new Set(event.involvedTrackIds || []);
    let bestDiff = Infinity;
    let bestTime = event.timestampSec;
    for (const d of dets) {
      const diff = Math.abs(d.timestampSec - event.timestampSec);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestTime = d.timestampSec;
      }
    }
    if (bestDiff > 1.5) return [];
    const slice = dets.filter((d) => Math.abs(d.timestampSec - bestTime) < 0.08);
    if (targetIds.size === 0) return slice;
    const matched = slice.filter((d) => targetIds.has(d.trackingId));
    return matched.length > 0 ? matched : slice;
  }, [video?.detections, event.timestampSec, event.involvedTrackIds]);

  const conflictPointNorm = useMemo<[number, number] | null>(() => {
    if (!event.locationXy || event.locationXy.length !== 2) return null;
    const [x, y] = event.locationXy;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return [x, y];
    const w = video?.width && video.width > 0 ? video.width : 1280;
    const h = video?.height && video.height > 0 ? video.height : 720;
    return [
      Math.max(0.03, Math.min(0.97, x / w)),
      Math.max(0.03, Math.min(0.97, y / h)),
    ];
  }, [event.locationXy, video?.width, video?.height]);

  // Draw annotated bounding boxes, track IDs, trajectories, and conflict reticle
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const cw = canvas.width;
    const ch = canvas.height;
    ctx.clearRect(0, 0, cw, ch);

    if (viewMode === 'original') return;

    const targetIds = new Set(event.involvedTrackIds || []);
    for (const traj of video?.trajectories || []) {
      if (targetIds.size > 0 && !targetIds.has(traj.trackingId)) continue;
      const pts = traj.positions.filter((p) => p.timestampSec <= event.timestampSec + 0.3);
      if (pts.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = traj.objectClass === 'person' ? '#F28C38' : '#398B78';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pts[0].cx * cw, pts[0].cy * ch);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].cx * cw, pts[i].cy * ch);
      }
      ctx.stroke();
      ctx.restore();
    }

    for (const det of frameDetections) {
      const x = det.bbox.x * cw;
      const y = det.bbox.y * ch;
      const w = det.bbox.w * cw;
      const h = det.bbox.h * ch;
      const color = det.objectClass === 'person' ? '#D97868' : '#398B78';
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      const label = `${det.trackingId} · ${det.objectClass} ${Math.round(det.confidence * 100)}%`;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(x, Math.max(0, y - 20), tw + 10, 19);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(label, x + 5, Math.max(13, y - 6));
    }

    if (conflictPointNorm) {
      const cx = conflictPointNorm[0] * cw;
      const cy = conflictPointNorm[1] * ch;
      ctx.save();
      ctx.strokeStyle = '#D97868';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(220, 85, 85, 0.25)';
      ctx.fill();
      ctx.restore();
    }
  }, [viewMode, frameDetections, conflictPointNorm, video?.trajectories, event.involvedTrackIds, event.timestampSec]);

  const imgSrc =
    capturedUrl ||
    withMediaToken(event.evidenceScreenshotUrl) ||
    withMediaToken(video?.posterUrl) ||
    null;

  return (
    <div className="rounded-xl border border-[#DCE5DC] bg-[#F5F8F2] overflow-hidden space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#344B45] flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-[#398B78]" />
          Evidence Frame Viewer (@{event.timestampSec.toFixed(2)}s · #{event.frameNumber})
        </span>
        <div className="inline-flex rounded-md border border-[#DCE5DC] overflow-hidden text-[11px]">
          <button
            type="button"
            onClick={() => setViewMode('annotated')}
            className={`px-2 py-1 font-medium ${
              viewMode === 'annotated' ? 'bg-[#2F7565] text-white' : 'bg-[#FFFFFF] text-[#52645C]'
            }`}
          >
            Annotated Frame
          </button>
          <button
            type="button"
            onClick={() => setViewMode('original')}
            className={`px-2 py-1 font-medium ${
              viewMode === 'original' ? 'bg-[#2F7565] text-white' : 'bg-[#FFFFFF] text-[#52645C]'
            }`}
          >
            Original Frame
          </button>
        </div>
      </div>

      <div className="relative aspect-[16/9] rounded-lg overflow-hidden bg-[#1F2D29] border border-[#DCE5DC]">
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={`Evidence frame for ${event.id} at ${event.timestampSec}s`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-slate-300">
            <Eye className="w-4 h-4 mr-1.5" /> Frame snapshot unavailable for this clip
          </div>
        )}
        <canvas
          ref={canvasRef}
          width={960}
          height={540}
          className="absolute inset-0 w-full h-full pointer-events-none"
        />
        <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-[#1F2D29]/85 text-white text-[10px] font-mono">
          {event.interactionTier || 'Potential conflict'} · {event.involvedTrackIds.join(' ↔ ') || 'Tracked interaction'}
        </div>
      </div>
    </div>
  );
}
