import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Radio, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { roadshadowFetch } from '../lib/apiClient';

export function LiveAnalysisPage() {
  const {
    cameras,
    locations,
    selectedProjectId,
    serverHealth,
    refreshServerHealth,
    currentUser,
    isDemoMode,
    pushToast,
  } = useRoadshadow();
  const navigate = useNavigate();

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
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#202822]">Live CCTV &amp; RTSP Analysis Adapter</h1>
        <p className="text-sm text-[#727D73] mt-1">
          Secure server-side RTSP-to-Processing-Service architecture. ROADSHADOW never renders fake live CCTV feeds or exposes camera credentials to browsers.
        </p>
      </div>

      {/* Honest Worker Connection State */}
      <div className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-6 space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3">
            <Radio
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                serverHealth.cvAdapter.rtspIngestionReady ? 'text-[#237A4B]' : 'text-[#C68A12]'
              }`}
            />
            <div>
              <h2 className="text-base font-semibold text-[#202822]">
                Live RTSP Stream Ingestion Status:{' '}
                {serverHealth.cvAdapter.rtspIngestionReady
                  ? 'Connected'
                  : serverHealth.cvWorker?.workerReachable
                    ? 'Python YOLOv8 + ByteTrack Worker Active (Upload Mode)'
                    : 'Upload Analysis Pipeline Ready'}
              </h2>
              <p className="text-sm text-[#727D73] mt-1 leading-relaxed">
                ROADSHADOW runs real YOLOv8 + ByteTrack computer vision ({serverHealth.cvWorker?.modelVersion || 'yolov8n.pt'} · {serverHealth.cvWorker?.status || 'checked'}) and optional Gemini AI summarization on uploaded traffic footage (MP4/MOV/AVI/WebM). Continuous live RTSP stream decoding requires a dedicated stream relay worker; use Upload Video to analyse recorded junction clips.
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
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#E4ECE0] hover:bg-[#D5E0D0] border border-[#DCE5D9] text-[#202822] text-xs font-medium rounded-full whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#B6F03C] hover:bg-[#A7E22E] text-[#0F3D2E] border border-[#9FD72C] text-sm font-medium rounded-full whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              Analyse Uploaded Video
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-4 border-t border-[#DCE5D9] text-xs">
          {[
            { step: '01. Traffic Footage', detail: 'Upload recorded MP4, MOV, AVI, or WebM clips from roadside cameras or NVR exports.' },
            { step: '02. Metadata & Calibration', detail: 'Server probes clip FPS/dimensions and validates optional Mode B ground-plane homography points.' },
            { step: '03. YOLOv8 + ByteTrack CV', detail: 'Python worker detects road users, assigns persistent IDs, calculates TTC/PET, and exports annotated MP4.' },
            { step: '04. Intelligence & Storage', detail: 'Persists tracks, spatial hotspots, Priority Index, and optional Gemini explanations safely.' },
          ].map((item) => (
            <div key={item.step} className="p-3 rounded-md bg-[#E4ECE0] border border-[#DCE5D9]">
              <p className="font-semibold text-[#202822]">{item.step}</p>
              <p className="text-[#727D73] mt-1 leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Secure Server-Side RTSP Policy Validator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleValidateRtsp}
          className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#527B61]" />
            <h2 className="text-base font-semibold text-[#202822]">
              Validate RTSP Stream Policy
            </h2>
          </div>
          <p className="text-xs text-[#727D73]">
            Checks camera stream host security policy on the server without persisting or returning credentials to client state.
          </p>

          <div>
            <label htmlFor="rtsp-cam" className="block text-xs font-medium text-[#727D73] mb-1.5">
              Registered Camera
            </label>
            <select
              id="rtsp-cam"
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="w-full bg-[#E4ECE0] border border-[#DCE5D9] rounded-md px-3 py-2 text-sm text-[#202822]"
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
              <label htmlFor="rtsp-proto" className="block text-xs font-medium text-[#727D73] mb-1.5">
                Protocol
              </label>
              <select
                id="rtsp-proto"
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as 'rtsp' | 'rtsps')}
                className="w-full bg-[#E4ECE0] border border-[#DCE5D9] rounded-md px-3 py-2 text-sm text-[#202822] font-mono"
              >
                <option value="rtsps">rtsps://</option>
                <option value="rtsp">rtsp://</option>
              </select>
            </div>
            <div className="col-span-2">
              <label htmlFor="rtsp-host" className="block text-xs font-medium text-[#727D73] mb-1.5">
                Stream Gateway Hostname
              </label>
              <input
                id="rtsp-host"
                type="text"
                value={streamHost}
                onChange={(e) => setStreamHost(e.target.value)}
                placeholder="cctv-gateway.smartcity.gov.in"
                className="w-full bg-[#E4ECE0] border border-[#DCE5D9] rounded-md px-3 py-2 text-sm text-[#202822] font-mono"
              />
            </div>
          </div>

          {testResult && (
            <div
              role="status"
              className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? 'bg-[#237A4B]/10 border-[#237A4B]/40 text-[#202822]'
                  : 'bg-[#C68A12]/10 border-[#C68A12]/40 text-[#202822]'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-[#237A4B] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#C68A12] shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{testResult.message}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={testing}
            className="px-4 py-2 bg-[#B6F03C] hover:bg-[#A7E22E] disabled:opacity-50 text-[#0F3D2E] border border-[#9FD72C] text-sm font-medium rounded-full"
          >
            {testing ? 'Validating...' : 'Validate & Probe RTSP Adapter'}
          </button>
        </form>

        {/* Registered Cameras Readiness */}
        <div className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#202822]">
              Camera Stream Readiness ({scopedCameras.length})
            </h2>
            <button
              type="button"
              onClick={() => navigate('/cameras')}
              className="text-xs text-[#527B61] hover:underline"
            >
              Manage Cameras
            </button>
          </div>
          {scopedCameras.length === 0 ? (
            <p className="text-xs text-[#727D73] py-4">
              No cameras registered under the currently selected project.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5D9]">
              {scopedCameras.map((cam) => {
                const loc = locations.find((l) => l.id === cam.locationId);
                return (
                  <div key={cam.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#202822] truncate">{cam.name}</p>
                      <p className="text-xs text-[#727D73] truncate">
                        {loc?.name || cam.locationId} · {cam.resolution} · {cam.status}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-[#727D73] whitespace-nowrap">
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
    </div>
  );
}
