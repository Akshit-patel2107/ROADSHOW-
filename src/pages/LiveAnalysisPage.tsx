import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Radio, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { roadshadowFetch } from '../lib/apiClient';

import type { VideoSourceRecord, VideoSourceType } from '../types/roadshadow';

const SOURCE_TYPE_OPTIONS: VideoSourceType[] = [
  'Uploaded video',
  'Uploaded image',
  'Authorised CCTV stream',
  'RTSP stream',
  'Dashcam / mobile survey',
  'Other configured source',
];

export function LiveAnalysisPage() {
  const {
    cameras,
    locations,
    projects,
    selectedProjectId,
    serverHealth,
    refreshServerHealth,
    currentUser,
    isDemoMode,
    pushToast,
  } = useRoadshadow();
  const navigate = useNavigate();

  const [sources, setSources] = useState<VideoSourceRecord[]>([]);
  const [srcName, setSrcName] = useState('');
  const [srcType, setSrcType] = useState<VideoSourceType>('Dashcam / mobile survey');
  const [srcHost, setSrcHost] = useState('');
  const [srcFps, setSrcFps] = useState(2);
  const [probingId, setProbingId] = useState<string | null>(null);

  const loadSources = async () => {
    if (isDemoMode) return;
    const resp = await roadshadowFetch('/api/phase6/sources');
    if (resp.ok) {
      const d = await resp.json();
      setSources(Array.isArray(d.sources) ? d.sources : []);
    }
  };

  useEffect(() => {
    void loadSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemoMode]);

  const handleCreateSource = async (e: React.FormEvent) => {
    e.preventDefault();
    const projId = selectedProjectId !== 'ALL' ? selectedProjectId : projects[0]?.id || 'proj_default';
    const resp = await roadshadowFetch('/api/phase6/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: projId,
        locationId: locations[0]?.id,
        sourceName: srcName,
        sourceType: srcType,
        config: {
          streamHost: srcHost.trim() || undefined,
          inferenceFps: Number(srcFps) || 2,
          protocol: srcType.includes('RTSP') ? 'rtsp' : 'file',
        },
      }),
    });
    const d = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Source Rejected', description: d.error || 'Unable to register source' });
      return;
    }
    pushToast({ type: 'success', title: 'Video Source Registered', description: `${d.source.sourceName} (${d.source.connectionStatus})` });
    setSrcName('');
    setSrcHost('');
    await loadSources();
  };

  const handleProbeSource = async (id: string) => {
    setProbingId(id);
    try {
      const resp = await roadshadowFetch(`/api/phase6/sources/${id}/probe`, { method: 'POST' });
      const d = await resp.json();
      if (resp.ok && d.source) {
        pushToast({
          type: d.source.connectionStatus === 'CONNECTED' ? 'success' : 'info',
          title: `Source Probe: ${d.source.connectionStatus}`,
          description: d.source.lastError || d.source.processingStatus,
        });
        await loadSources();
      }
    } finally {
      setProbingId(null);
    }
  };

  const scopedCameras = useMemo(
    () =>
      cameras.filter((c) =>
        selectedProjectId === 'ALL' ? true : c.projectId === selectedProjectId
      ),
    [cameras, selectedProjectId]
  );

  const [selectedCameraId, setSelectedCameraId] = useState(scopedCameras[0]?.id || cameras[0]?.id || '');
  const [streamHost, setStreamHost] = useState('');
  const [protocol, setProtocol] = useState<'rtsp' | 'rtsps'>('rtsps');
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    const pool = scopedCameras.length > 0 ? scopedCameras : cameras;
    if (pool.length === 0) return;
    if (!selectedCameraId || !pool.some((c) => c.id === selectedCameraId)) {
      setSelectedCameraId(pool[0].id);
    }
  }, [scopedCameras, cameras, selectedCameraId]);

  const handleValidateRtsp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestResult(null);
    if (!selectedCameraId || !streamHost.trim()) {
      setTestResult({ ok: false, message: 'Select a camera and enter a permitted RTSP host domain.' });
      return;
    }
    setTesting(true);
    try {
      const resp = await roadshadowFetch('/api/cameras/rtsp-config', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cameraId: selectedCameraId,
          streamHost: streamHost.trim(),
          protocol,
          streamPort: 554,
          streamPath: '/stream1',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setTestResult({ ok: false, message: data.error || 'RTSP validation failed.' });
      } else {
        const liveConnected = Boolean(data.liveConnected);
        setTestResult({ ok: liveConnected, message: data.message });
        pushToast({
          type: liveConnected ? 'success' : 'info',
          title: liveConnected ? 'RTSP Stream Connected' : 'RTSP Endpoint Validated (Not Connected)',
          description: data.message,
        });
      }
    } catch {
      setTestResult({ ok: false, message: 'Network error validating RTSP adapter.' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div>
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">Live CCTV &amp; RTSP Analysis Adapter</h1>
        <p className="text-sm text-[#52645C] mt-1">
          Secure server-side RTSP-to-Processing-Service architecture. ROADSHOW never renders fake live CCTV feeds or exposes camera credentials to browsers.
        </p>
      </div>

      {/* Honest Worker Connection State */}
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-6 space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3">
            <Radio
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                serverHealth.cvAdapter.rtspIngestionReady ? 'text-[#398B78]' : 'text-[#7A5810]'
              }`}
            />
            <div>
              <h2 className="text-base font-semibold text-[#344B45]">
                Live RTSP Stream Ingestion Status:{' '}
                {serverHealth.cvAdapter.rtspIngestionReady
                  ? 'Connected'
                  : serverHealth.cvWorker?.workerReachable
                    ? 'Python YOLOv8 + ByteTrack Worker Active (Upload Mode)'
                    : 'Upload Analysis Pipeline Ready'}
              </h2>
              <p className="text-sm text-[#52645C] mt-1 leading-relaxed">
                ROADSHOW runs real YOLOv8 + ByteTrack computer vision ({serverHealth.cvWorker?.modelVersion || 'yolov8n.pt'} · {serverHealth.cvWorker?.status || 'checked'}) and optional Gemini AI summarization on uploaded traffic footage (MP4/MOV/AVI/WebM). Continuous live RTSP stream decoding requires a dedicated stream relay worker; use Upload Video to analyse recorded junction clips.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                try {
                  await refreshServerHealth(true);
                } finally {
                  setRefreshing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#EDF4EC] hover:bg-[#D5E0D0] border border-[#DCE5DC] text-[#344B45] text-xs font-medium rounded-full whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-sm font-medium rounded-full whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              Analyse Uploaded Video
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-4 border-t border-[#DCE5DC] text-xs">
          {[
            { step: '01. Traffic Footage', detail: 'Upload recorded MP4, MOV, AVI, or WebM clips from roadside cameras or NVR exports.' },
            { step: '02. Metadata & Calibration', detail: 'Server probes clip FPS/dimensions and validates optional Mode B ground-plane homography points.' },
            { step: '03. YOLOv8 + ByteTrack CV', detail: 'Python worker detects road users, assigns persistent IDs, calculates TTC/PET, and exports annotated MP4.' },
            { step: '04. Intelligence & Storage', detail: 'Persists tracks, spatial hotspots, Priority Index, and optional Gemini explanations safely.' },
          ].map((item) => (
            <div key={item.step} className="p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC]">
              <p className="font-semibold text-[#344B45]">{item.step}</p>
              <p className="text-[#52645C] mt-1 leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Secure Server-Side RTSP Policy Validator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleValidateRtsp}
          className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#398B78]" />
            <h2 className="text-base font-semibold text-[#344B45]">
              Validate RTSP Stream Policy
            </h2>
          </div>
          <p className="text-xs text-[#52645C]">
            Checks camera stream host security policy on the server without persisting or returning credentials to client state.
          </p>

          <div>
            <label htmlFor="rtsp-cam" className="block text-xs font-medium text-[#52645C] mb-1.5">
              Registered Camera
            </label>
            <select
              id="rtsp-cam"
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
            >
              {(scopedCameras.length > 0 ? scopedCameras : cameras).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.status})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="rtsp-proto" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Protocol
              </label>
              <select
                id="rtsp-proto"
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as 'rtsp' | 'rtsps')}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] font-mono"
              >
                <option value="rtsps">rtsps://</option>
                <option value="rtsp">rtsp://</option>
              </select>
            </div>
            <div className="col-span-2">
              <label htmlFor="rtsp-host" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Stream Gateway Hostname
              </label>
              <input
                id="rtsp-host"
                type="text"
                value={streamHost}
                onChange={(e) => setStreamHost(e.target.value)}
                placeholder="cctv-gateway.smartcity.gov.in"
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] font-mono"
              />
            </div>
          </div>

          {testResult && (
            <div
              role="status"
              className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? 'bg-[#398B78]/10 border-[#398B78]/40 text-[#344B45]'
                  : 'bg-[#E9B94D]/10 border-[#E9B94D]/40 text-[#344B45]'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-[#398B78] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#E9B94D] shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{testResult.message}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={testing}
            className="px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-sm font-medium rounded-full"
          >
            {testing ? 'Validating...' : 'Validate & Probe RTSP Adapter'}
          </button>
        </form>

        {/* Registered Cameras Readiness */}
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#344B45]">
              Camera Stream Readiness ({scopedCameras.length})
            </h2>
            <button
              type="button"
              onClick={() => navigate('/cameras')}
              className="text-xs text-[#398B78] hover:underline"
            >
              Manage Cameras
            </button>
          </div>
          {scopedCameras.length === 0 ? (
            <p className="text-xs text-[#52645C] py-4">
              No cameras registered under the currently selected project.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC]">
              {scopedCameras.map((cam) => {
                const loc = locations.find((l) => l.id === cam.locationId);
                return (
                  <div key={cam.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#344B45] truncate">{cam.name}</p>
                      <p className="text-xs text-[#52645C] truncate">
                        {loc?.name || cam.locationId} · {cam.resolution} · {cam.status}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-[#52645C] whitespace-nowrap">
                      {cam.rtspAdapterEnabled
                        ? serverHealth.cvAdapter.rtspIngestionReady
                          ? 'RTSP Ready'
                          : 'RTSP Not Connected'
                        : 'Upload Only'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Phase 6.2 Authorised Video Source Management & Honest Probe Status */}
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#344B45]">
              Video Source Registry &amp; Stream Health ({sources.length})
            </h2>
            <p className="text-xs text-[#52645C] mt-0.5">
              Tracks uploaded videos, dashcam surveys, and authorised stream endpoints with real TCP connectivity checks and backoff status — zero simulated live CCTV feeds.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateSource} className="grid grid-cols-1 sm:grid-cols-5 gap-2 p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] text-xs">
          <input
            type="text"
            required
            value={srcName}
            onChange={(e) => setSrcName(e.target.value)}
            placeholder="Source Name (e.g., NH-48 Survey Van 02)"
            className="sm:col-span-2 px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
          />
          <select
            value={srcType}
            onChange={(e) => setSrcType(e.target.value as VideoSourceType)}
            className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
          >
            {SOURCE_TYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={srcHost}
            onChange={(e) => setSrcHost(e.target.value)}
            placeholder="Stream host (RTSP only)"
            className="px-2.5 py-1.5 rounded border border-[#DCE5DC] bg-[#FFFFFF]"
          />
          <button type="submit" className="px-3 py-1.5 rounded-full bg-[#344B45] text-white font-medium">
            Register Source
          </button>
        </form>

        {sources.length > 0 && (
          <div className="divide-y divide-[#DCE5DC] text-xs">
            {sources.map((s) => (
              <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-[#344B45]">
                    {s.sourceName} <span className="font-normal text-[#52645C]">· {s.sourceType}</span>
                  </p>
                  <p className="text-[11px] text-[#52645C]">
                    Status: <strong className="font-mono text-[#344B45]">{s.connectionStatus}</strong> ·{' '}
                    {s.processingStatus}
                    {s.lastError ? ` · Error: ${s.lastError}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={probingId === s.id}
                  onClick={() => void handleProbeSource(s.id)}
                  className="px-3 py-1 rounded-full bg-[#EDF4EC] border border-[#DCE5DC] text-[#344B45] font-medium hover:border-[#398B78]"
                >
                  {probingId === s.id ? 'Probing...' : 'Probe Connection'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
