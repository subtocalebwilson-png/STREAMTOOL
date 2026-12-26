import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { fetchPlatforms } from '../lib/api';
import { formatBytes, formatClock, loadSetting, saveSetting } from '../lib/storage';
import type { Platform } from '../lib/types';
import { drawStudioFrame, pickLayerAt, type DrawableMedia, type StudioLayer } from './compositor';
import { startMusicBed, type Mood, type MusicBed } from './music';
import { startWhip, type WhipHandle, type WhipState } from './whip';

interface RecordingItem {
  id: string;
  name: string;
  url: string;
  blob: Blob;
  size: number;
  seconds: number;
  mime: string;
  kind: 'video' | 'photo';
}

interface AudioGraph {
  ctx: AudioContext;
  dest: MediaStreamAudioDestinationNode;
  micGain?: GainNode;
  micAnalyser?: AnalyserNode;
  musicGain?: GainNode;
  musicBed?: MusicBed;
}

const ONE_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function stamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.';
}

function pickRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

interface StudioProps {
  onOpenConnect: () => void;
}

export default function Studio({ onOpenConnect }: StudioProps) {
  const [layers, setLayers] = useState<StudioLayer[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [canvasPortrait, setCanvasPortrait] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [screenOn, setScreenOn] = useState(false);

  const [micOn, setMicOn] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [musicOn, setMusicOn] = useState(false);
  const [mood, setMood] = useState<Mood>(() => loadSetting<Mood>('musicMood', 'chill'));

  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recordings, setRecordings] = useState<RecordingItem[]>([]);

  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [destId, setDestId] = useState<string>(() => loadSetting('destination', 'whip'));
  const [whipUrl, setWhipUrl] = useState<string>(() => loadSetting('whipUrl', ''));
  const [liveState, setLiveState] = useState<'off' | WhipState>('off');
  const [liveSeconds, setLiveSeconds] = useState(0);
  const [liveDetail, setLiveDetail] = useState('');

  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'info' } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hiddenHostRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const layersRef = useRef<StudioLayer[]>([]);
  layersRef.current = layers;
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const recordingRef = useRef(false);
  recordingRef.current = recording;

  const mediaRef = useRef<Map<string, DrawableMedia>>(new Map());
  const videoElsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const camStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraLayerIdRef = useRef<string | null>(null);
  const screenLayerIdRef = useRef<string | null>(null);
  const screenAudioCleanupRef = useRef<(() => void) | null>(null);

  const audioRef = useRef<AudioGraph | null>(null);
  const audioCtxPromiseRef = useRef<Promise<AudioGraph> | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micTimerRef = useRef<number | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordStartedAtRef = useRef(0);
  const recTimerRef = useRef<number | null>(null);

  const whipRef = useRef<WhipHandle | null>(null);
  const liveTimerRef = useRef<number | null>(null);

  const dragRef = useRef<{ layerId: string; startX: number; startY: number; moved: boolean; layer: StudioLayer } | null>(null);

  const portrait = canvasPortrait;
  const selected = layers.find((l) => l.id === selectedId) ?? null;
  const destPlatform = platforms.find((p) => p.id === destId);

  const showNotice = useCallback((text: string, kind: 'error' | 'info' = 'error') => {
    setNotice({ text, kind });
  }, []);

  /* ---------------------------------------------------------------- toast */
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    fetchPlatforms()
      .then(setPlatforms)
      .catch(() => undefined);
  }, []);

  /* ------------------------------------------------------------ compositor */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const startedAt = performance.now();
    const loop = () => {
      drawStudioFrame(ctx, canvas.width, canvas.height, layersRef.current, (l) => mediaRef.current.get(l.id) ?? null, {
        selectedId: selectedIdRef.current,
        time: (performance.now() - startedAt) / 1000,
        showHint: true,
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* ---------------------------------------------------------------- audio */
  const ensureAudio = useCallback(async (): Promise<AudioGraph> => {
    if (audioRef.current) {
      if (audioRef.current.ctx.state === 'suspended') await audioRef.current.ctx.resume().catch(() => undefined);
      return audioRef.current;
    }
    if (audioCtxPromiseRef.current) {
      const g = await audioCtxPromiseRef.current;
      if (g.ctx.state === 'suspended') await g.ctx.resume().catch(() => undefined);
      return g;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      throw new Error('This browser does not support audio mixing (Web Audio).');
    }
    const ctx = new Ctor();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
    const dest = ctx.createMediaStreamDestination();
    const graph: AudioGraph = { ctx, dest };
    audioRef.current = graph;
    audioCtxPromiseRef.current = Promise.resolve(graph);
    return graph;
  }, []);

  const applyMood = useCallback(async (next: Mood) => {
    setMood(next);
    saveSetting('musicMood', next);
    const graph = audioRef.current;
    if (graph?.musicBed) {
      graph.musicBed.stop();
      const bed = startMusicBed(graph.ctx, graph.musicGain ?? graph.dest, next, 0.55);
      graph.musicBed = bed;
    }
  }, []);

  const startMic = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showNotice('This browser cannot use the microphone. Use Chrome, Edge or Safari over HTTPS.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      const graph = await ensureAudio();
      const src = graph.ctx.createMediaStreamSource(stream);
      const gain = graph.ctx.createGain();
      gain.gain.value = 1;
      const analyser = graph.ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(gain);
      gain.connect(analyser);
      gain.connect(graph.dest);
      graph.micGain = gain;
      graph.micAnalyser = analyser;
      micStreamRef.current = stream;
      setMicOn(true);

      const buf = new Uint8Array(analyser.fftSize);
      if (micTimerRef.current) window.clearInterval(micTimerRef.current);
      micTimerRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        setMicLevel(clamp(rms * 2.4, 0, 1));
      }, 120);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        showNotice('Microphone permission was denied. Allow mic access in your browser settings.');
      } else {
        showNotice(errorMessage(err));
      }
    }
  }, [ensureAudio, showNotice]);

  const stopMic = useCallback(() => {
    if (micTimerRef.current) {
      window.clearInterval(micTimerRef.current);
      micTimerRef.current = null;
    }
    const graph = audioRef.current;
    if (graph?.micAnalyser) {
      try {
        graph.micAnalyser.disconnect();
        graph.micGain?.disconnect();
      } catch {
        /* already disconnected */
      }
      graph.micAnalyser = undefined;
      graph.micGain = undefined;
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    setMicOn(false);
    setMicLevel(0);
  }, []);

  const toggleMic = useCallback(async () => {
    if (micOn) stopMic();
    else await startMic();
  }, [micOn, startMic, stopMic]);

  const startMusic = useCallback(async () => {
    try {
      const graph = await ensureAudio();
      const gain = graph.ctx.createGain();
      gain.gain.value = 1;
      const bed = startMusicBed(graph.ctx, gain, mood, 0.55);
      gain.connect(graph.dest);
      graph.musicBed = bed;
      graph.musicGain = gain;
      setMusicOn(true);
    } catch (err) {
      showNotice(errorMessage(err));
    }
  }, [ensureAudio, mood, showNotice]);

  const stopMusic = useCallback(() => {
    const graph = audioRef.current;
    graph?.musicBed?.stop();
    try {
      graph?.musicGain?.disconnect();
    } catch {
      /* already disconnected */
    }
    if (graph) {
      graph.musicBed = undefined;
      graph.musicGain = undefined;
    }
    setMusicOn(false);
  }, []);

  const toggleMusic = useCallback(async () => {
    if (musicOn) stopMusic();
    else await startMusic();
  }, [musicOn, startMusic, stopMusic]);

  /* ------------------------------------------------------- media attaching */
  const attachVideo = useCallback((stream: MediaStream): HTMLVideoElement => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.setAttribute('playsinline', '');
    v.srcObject = stream;
    void v.play().catch(() => undefined);
    hiddenHostRef.current?.appendChild(v);
    return v;
  }, []);

  const cleanupCameraResources = useCallback(() => {
    const stream = camStreamRef.current;
    stream?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    const id = cameraLayerIdRef.current;
    if (id) {
      const el = videoElsRef.current.get(id);
      if (el) {
        el.srcObject = null;
        el.remove();
      }
      videoElsRef.current.delete(id);
      mediaRef.current.delete(id);
      cameraLayerIdRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    const id = cameraLayerIdRef.current;
    cleanupCameraResources();
    if (id) {
      setLayers((ls) => ls.filter((l) => l.id !== id));
      setSelectedId((prev) => (prev === id ? null : prev));
    }
    setCamOn(false);
  }, [cleanupCameraResources]);

  const camAspect = canvasPortrait ? 720 / 1280 : 1280 / 720;

  const startCamera = useCallback(
    async (nextFacing: 'user' | 'environment' = facing) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        showNotice('This browser cannot open the camera. Use Chrome, Edge or Safari over HTTPS.');
        return;
      }
      const oldId = cameraLayerIdRef.current;
      if (oldId) {
        cleanupCameraResources();
        setLayers((ls) => ls.filter((l) => l.id !== oldId));
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: nextFacing === 'user' ? 'user' : { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
        const v = attachVideo(stream);
        const id = uid();
        cameraLayerIdRef.current = id;
        camStreamRef.current = stream;
        mediaRef.current.set(id, v);
        videoElsRef.current.set(id, v);
        setFacing(nextFacing);
        const track = stream.getVideoTracks()[0];
        if (track) track.addEventListener('ended', () => stopCamera());

        setLayers((ls) => {
          const screenIdx = ls.findIndex((l) => l.kind === 'screen');
          const hasScreen = screenIdx !== -1;
          let geom: Pick<StudioLayer, 'x' | 'y' | 'w' | 'h'>;
          if (hasScreen) {
            const pw = canvasPortrait ? 0.32 : 0.24;
            const ph = pw * camAspect;
            geom = { x: canvasPortrait ? 0.64 : 0.72, y: canvasPortrait ? 0.76 : 0.74, w: pw, h: ph };
          } else {
            geom = { x: 0, y: 0, w: 1, h: 1 };
          }
          const camera: StudioLayer = {
            id,
            kind: 'camera',
            label: 'Camera',
            ...geom,
            fit: hasScreen ? 'cover' : 'contain',
            mirror: nextFacing === 'user',
            radius: hasScreen ? 0.14 : 0,
          };
          if (!hasScreen) return [camera, ...ls];
          const next = [...ls];
          next.splice(screenIdx + 1, 0, camera);
          return next;
        });
        setCamOn(true);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          showNotice('Camera permission was denied. Allow camera access in your browser settings.');
        } else if (err instanceof DOMException && err.name === 'NotFoundError') {
          showNotice('No camera was found on this device.');
        } else {
          showNotice(errorMessage(err));
        }
      }
    },
    [attachVideo, camAspect, canvasPortrait, cleanupCameraResources, facing, showNotice, stopCamera],
  );

  const cleanupScreenResources = useCallback(() => {
    screenAudioCleanupRef.current?.();
    screenAudioCleanupRef.current = null;
    const stream = screenStreamRef.current;
    stream?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    const id = screenLayerIdRef.current;
    if (id) {
      const el = videoElsRef.current.get(id);
      if (el) {
        el.srcObject = null;
        el.remove();
      }
      videoElsRef.current.delete(id);
      mediaRef.current.delete(id);
      screenLayerIdRef.current = null;
    }
  }, []);

  const stopScreen = useCallback(() => {
    const id = screenLayerIdRef.current;
    cleanupScreenResources();
    setLayers((ls) => {
      const rest = ls
        .filter((l) => l.id !== id)
        .map((l) => (l.kind === 'camera' ? { ...l, x: 0, y: 0, w: 1, h: 1, radius: 0, fit: 'contain' as const } : l));
      const cam = rest.filter((l) => l.kind === 'camera');
      const others = rest.filter((l) => l.kind !== 'camera');
      return [...cam, ...others];
    });
    if (id) setSelectedId((prev) => (prev === id ? null : prev));
    setScreenOn(false);
  }, [cleanupScreenResources]);

  const startScreen = useCallback(async () => {
    if (screenOn) {
      stopScreen();
      return;
    }
    const md = navigator.mediaDevices as MediaDevices | undefined;
    if (!md || typeof md.getDisplayMedia !== 'function') {
      showNotice(
        'Screen/game capture is not offered by this browser. On iPhone use the Camera (or iOS screen recording); Chrome on Android and desktop browsers support Game / screen.',
      );
      return;
    }
    try {
      const stream = await md.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: true });
      const v = attachVideo(stream);
      const id = uid();
      screenLayerIdRef.current = id;
      screenStreamRef.current = stream;
      mediaRef.current.set(id, v);
      videoElsRef.current.set(id, v);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => stopScreen());

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0) {
        try {
          const graph = await ensureAudio();
          const src = graph.ctx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
          const g = graph.ctx.createGain();
          g.gain.value = 1;
          src.connect(g);
          g.connect(graph.dest);
          screenAudioCleanupRef.current = () => {
            try {
              src.disconnect();
              g.disconnect();
            } catch {
              /* noop */
            }
          };
        } catch {
          /* optional tab audio */
        }
      }

      const pw = canvasPortrait ? 0.32 : 0.24;
      const ph = pw * camAspect;
      setLayers((ls) => {
        const others = ls
          .filter((l) => l.kind !== 'screen')
          .map((l) =>
            l.kind === 'camera'
              ? {
                  ...l,
                  x: canvasPortrait ? 0.64 : 0.74,
                  y: canvasPortrait ? 0.76 : 0.74,
                  w: pw,
                  h: ph,
                  fit: 'cover' as const,
                  radius: 0.14,
                }
              : l,
          );
        const screenLayer: StudioLayer = {
          id,
          kind: 'screen',
          label: 'Game / screen',
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          fit: 'cover',
          mirror: false,
          radius: 0,
        };
        return [screenLayer, ...others];
      });
      setScreenOn(true);
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
        showNotice('Screen capture was cancelled or blocked.');
      } else {
        showNotice(errorMessage(err));
      }
    }
  }, [attachVideo, camAspect, canvasPortrait, ensureAudio, screenOn, showNotice, stopScreen]);

  /* ------------------------------------------------------------- recording */
  const startRecording = useCallback(async () => {
    if (recordingRef.current) return;
    if (typeof MediaRecorder === 'undefined') {
      showNotice('Video recording (MediaRecorder) is not supported in this browser. Try Chrome, Edge or Safari.');
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const videoStream = canvas.captureStream(30);
      const graph = await ensureAudio();
      const tracks: MediaStreamTrack[] = [
        ...videoStream.getVideoTracks(),
        ...graph.dest.stream.getAudioTracks(),
      ];
      const out = new MediaStream(tracks);
      const mime = pickRecorderMime();
      const rec = new MediaRecorder(out, {
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: 4_000_000,
        audioBitsPerSecond: 128_000,
      });
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      rec.onstop = () => {
        const type = rec.mimeType || mime || 'video/webm';
        const blob = new Blob(chunks, { type });
        const seconds = Math.max(0.1, (performance.now() - recordStartedAtRef.current) / 1000);
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const url = URL.createObjectURL(blob);
        const item: RecordingItem = {
          id: uid(),
          name: `streamtool-${stamp()}.${ext}`,
          url,
          blob,
          size: blob.size,
          seconds,
          mime: type,
          kind: 'video',
        };
        setRecordings((prev) => [item, ...prev]);
        for (const t of out.getTracks()) {
          if (t.kind === 'video') t.stop();
        }
        showNotice(`Recording saved to Captures (${formatClock(seconds)}). Tap Save to keep the file on your phone.`, 'info');
      };
      rec.start(1000);
      recorderRef.current = rec;
      recordStartedAtRef.current = performance.now();
      setRecSeconds(0);
      setRecording(true);
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds(Math.floor((performance.now() - recordStartedAtRef.current) / 1000));
      }, 500);
      if (layersRef.current.length === 0) {
        showNotice('Recording started — but the stage is empty. Add Camera or Game / screen to capture something.', 'info');
      }
    } catch (err) {
      showNotice(errorMessage(err));
    }
  }, [ensureAudio, showNotice]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    setRecording(false);
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        /* already stopping */
      }
    }
    recorderRef.current = null;
  }, []);

  const takeScreenshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const finish = (blob: Blob | null) => {
      if (!blob) {
        showNotice('Could not capture the stage.');
        return;
      }
      const url = URL.createObjectURL(blob);
      const item: RecordingItem = {
        id: uid(),
        name: `streamtool-${stamp()}.png`,
        url,
        blob,
        size: blob.size,
        seconds: 0,
        mime: 'image/png',
        kind: 'photo',
      };
      setRecordings((prev) => [item, ...prev]);
      showNotice('Photo captured — see Captures below.', 'info');
    };
    try {
      canvas.toBlob((blob) => finish(blob), 'image/png');
    } catch {
      showNotice('Could not capture the stage.');
    }
  }, [showNotice]);

  /* ------------------------------------------------------------- live (WHIP) */
  const stopLive = useCallback(async () => {
    const handle = whipRef.current;
    whipRef.current = null;
    if (liveTimerRef.current) {
      window.clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
    if (handle) {
      try {
        await handle.stop();
      } catch {
        /* already closed */
      }
    }
    setLiveState((s) => (s === 'error' ? s : 'off'));
  }, []);

  const goLive = useCallback(async () => {
    const url = whipUrl.trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      showNotice('Paste a WHIP ingest URL in the Go live card first (or see Connect for how to get one free).');
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof RTCPeerConnection === 'undefined') {
      showNotice('This browser does not support WebRTC live streaming.');
      return;
    }
    setLiveDetail('');
    setLiveSeconds(0);
    setLiveState('connecting');
    try {
      const videoStream = canvas.captureStream(30);
      const graph = await ensureAudio();
      const out = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...graph.dest.stream.getAudioTracks(),
      ]);
      const handle = await startWhip({ url, stream: out, onState: (state: WhipState, detail?: string) => {
        if (whipRef.current !== handle) return;
        if (state === 'live') {
          setLiveState('live');
          setLiveDetail(detail ?? '');
          if (liveTimerRef.current) window.clearInterval(liveTimerRef.current);
          const startedAt = performance.now();
          liveTimerRef.current = window.setInterval(() => {
            setLiveSeconds(Math.floor((performance.now() - startedAt) / 1000));
          }, 500);
        } else if (state === 'closed') {
          setLiveState('off');
          if (liveTimerRef.current) {
            window.clearInterval(liveTimerRef.current);
            liveTimerRef.current = null;
          }
          whipRef.current = null;
          showNotice(detail || 'Live stream ended.', 'info');
        } else if (state === 'error') {
          if (liveTimerRef.current) {
            window.clearInterval(liveTimerRef.current);
            liveTimerRef.current = null;
          }
          whipRef.current = null;
          setLiveState('error');
          setLiveDetail(detail ?? 'Connection failed.');
          showNotice(detail || 'Live connection failed.');
        }
        },
      });
      whipRef.current = handle;
    } catch (err) {
      whipRef.current = null;
      setLiveState('error');
      const text = errorMessage(err);
      setLiveDetail(text);
      showNotice(`Could not go live: ${text}`);
    }
  }, [ensureAudio, showNotice, whipUrl]);

  /* --------------------------------------------------------------- layers UI */
  function pipRect(): Pick<StudioLayer, 'x' | 'y' | 'w' | 'h'> {
    const pw = portrait ? 0.32 : 0.24;
    const ph = pw * camAspect;
    return { x: portrait ? 0.64 : 0.72, y: portrait ? 0.76 : 0.74, w: pw, h: ph };
  }

  function updateLayer(id: string, patch: Partial<StudioLayer>) {
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function resizeLayer(id: string, newW: number) {
    setLayers((ls) =>
      ls.map((l) => {
        if (l.id !== id) return l;
        const w = clamp(newW, 0.05, 1.4);
        const ratio = w / l.w;
        const h = clamp(l.h * ratio, 0.04, 1.6);
        return {
          ...l,
          w,
          h,
          x: clamp(l.x + (l.w - w) / 2, -0.6, 0.9),
          y: clamp(l.y + (l.h - h) / 2, -0.6, 0.9),
        };
      }),
    );
  }

  function moveLayer(id: string, dir: 1 | -1) {
    setLayers((ls) => {
      const i = ls.findIndex((l) => l.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= ls.length) return ls;
      const next = [...ls];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function removeLayer(id: string) {
    const layer = layersRef.current.find((l) => l.id === id);
    if (!layer) return;
    if (layer.kind === 'camera') {
      stopCamera();
      return;
    }
    if (layer.kind === 'screen') {
      stopScreen();
      return;
    }
    videoElsRef.current.delete(id);
    mediaRef.current.delete(id);
    setLayers((ls) => ls.filter((l) => l.id !== id));
    setSelectedId((prev) => (prev === id ? null : prev));
  }

  function addText() {
    const id = uid();
    const layer: StudioLayer = {
      id,
      kind: 'text',
      label: 'Text',
      x: 0.1,
      y: 0.1,
      w: 0.8,
      h: 0.14,
      fit: 'cover',
      mirror: false,
      radius: 0,
      text: 'Your stream title',
      fontSize: portrait ? 40 : 46,
      weight: 800,
      color: '#f8fafc',
      pill: true,
    };
    setLayers((ls) => [...ls, layer]);
    setSelectedId(id);
  }

  function onPickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showNotice('Pick an image file (PNG, JPG, WebP or GIF).');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const id = uid();
      mediaRef.current.set(id, img);
      const pixelAspect = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
      const canvasAspect = portrait ? 720 / 1280 : 1280 / 720;
      let w = 0.42;
      let h = (w * canvasAspect) / pixelAspect;
      if (h > 0.8) {
        const s = 0.8 / h;
        w *= s;
        h *= s;
      }
      const layer: StudioLayer = {
        id,
        kind: 'image',
        label: file.name.slice(0, 22) || 'Image',
        x: 0.5 - w / 2,
        y: 0.42 - h / 2,
        w,
        h,
        fit: 'contain',
        mirror: false,
        radius: 0.05,
      };
      setLayers((ls) => [...ls, layer]);
      setSelectedId(id);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      showNotice('That image could not be loaded.');
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  /* ------------------------------------------------------ stage interaction */
  function stageCoords(e: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    const { x, y } = stageCoords(e);
    const cw = e.currentTarget.clientWidth;
    const ch = e.currentTarget.clientHeight;
    const ctx2d = e.currentTarget.getContext('2d');
    const hit = ctx2d ? pickLayerAt(ctx2d, layersRef.current, cw, ch, x / cw, y / ch) : null;
    if (!hit) {
      setSelectedId(null);
      return;
    }
    setSelectedId(hit.id);
    dragRef.current = { layerId: hit.id, startX: x, startY: y, moved: false, layer: hit };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* older browsers */
    }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - rect.left - drag.startX) / Math.max(1, rect.width);
    const dy = (e.clientY - rect.top - drag.startY) / Math.max(1, rect.height);
    if (!drag.moved && Math.hypot(dx, dy) < 0.012) return;
    drag.moved = true;
    const nx = clamp(drag.layer.x + dx, -drag.layer.w + 0.12, 0.94);
    const ny = clamp(drag.layer.y + dy, -drag.layer.h + 0.12, 0.94);
    setLayers((ls) => ls.map((l) => (l.id === drag.layerId ? { ...l, x: nx, y: ny } : l)));
  }

  function onPointerUp(e: ReactPointerEvent<HTMLCanvasElement>) {
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* never captured */
    }
  }

  /* --------------------------------------------------------- destinations UI */
  function updateWhipUrl(value: string) {
    setWhipUrl(value);
    saveSetting('whipUrl', value.trim());
  }

  function changeDestination(id: string) {
    setDestId(id);
    saveSetting('destination', id);
  }

  /* -------------------------------------------- capture save/share helpers */
  function downloadItem(it: RecordingItem) {
    const a = document.createElement('a');
    a.href = it.url;
    a.download = it.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function shareItem(it: RecordingItem) {
    try {
      const file = new File([it.blob], it.name, { type: it.mime });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: it.name });
      } else {
        showNotice('Sharing files is not supported in this browser — tap Save to download it first.');
      }
    } catch {
      /* share sheet dismissed */
    }
  }

  function removeItem(id: string) {
    setRecordings((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((r) => r.id !== id);
    });
  }

  /* ------------------------------------------------------------- unmount */
  useEffect(() => {
    return () => {
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      if (micTimerRef.current) window.clearInterval(micTimerRef.current);
      if (liveTimerRef.current) window.clearInterval(liveTimerRef.current);
      const rec = recorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          /* ignore */
        }
      }
      whipRef.current?.stop().catch(() => undefined);
      cleanupCameraResources();
      cleanupScreenResources();
      if (micTimerRef.current) window.clearInterval(micTimerRef.current);
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioRef.current?.musicBed?.stop();
      void audioRef.current?.ctx.close().catch(() => undefined);
      mediaRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const screenActive = screenOn;
  const liveBusy = liveState === 'live' || liveState === 'connecting';

  return (
    <div className="studio">
      <div className={`stage${canvasPortrait ? ' portrait' : ''}`}>
        <canvas
          ref={canvasRef}
          width={canvasPortrait ? 720 : 1280}
          height={canvasPortrait ? 1280 : 720}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        <div className="stage-badge">
          {recording && <span className="chip rec">● REC {formatClock(recSeconds)}</span>}
          {liveState === 'live' && <span className="chip live">LIVE {formatClock(liveSeconds)}</span>}
          {liveState === 'connecting' && <span className="chip warn">Connecting…</span>}
        </div>
      </div>

      <div className="video-hidden" ref={hiddenHostRef} aria-hidden="true" />

      {notice && (
        <div className={`notice${notice.kind === 'error' ? ' error' : ''}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      )}

      <div className="action-row">
        <button
          type="button"
          className={recording ? 'btn record' : 'btn primary'}
          onClick={recording ? stopRecording : () => void startRecording()}
        >
          {recording ? `■ Stop ${formatClock(recSeconds)}` : '● Record'}
        </button>
        <button type="button" className="btn" onClick={takeScreenshot}>
          Photo
        </button>
        <button
          type="button"
          className={liveBusy ? 'btn danger' : 'btn live'}
          onClick={() => {
            if (liveBusy) void stopLive();
            else void goLive();
          }}
        >
          {liveBusy ? 'Stop live' : 'Go live'}
        </button>
      </div>

      <div className="card">
        <div className="row between">
          <h2>Sources</h2>
          <span className="chip">{canvasPortrait ? '9:16 · Shorts/Shorts' : '16:9 · Landscape'}</span>
        </div>
        <div className="row">
          <button
            type="button"
            className={camOn ? 'btn small on' : 'btn small'}
            onClick={() => void (camOn ? stopCamera() : startCamera())}
          >
            {camOn ? 'Camera on' : 'Camera'}
          </button>
          {camOn && (
            <button
              type="button"
              className="btn small"
              onClick={() => void startCamera(facing === 'user' ? 'environment' : 'user')}
            >
              Flip ({facing === 'user' ? 'front' : 'back'})
            </button>
          )}
          <button
            type="button"
            className={screenActive ? 'btn small on' : 'btn small'}
            onClick={() => void startScreen()}
          >
            {screenActive ? 'Game / screen on' : 'Game / screen'}
          </button>
          <button type="button" className="btn small" onClick={addText}>
            + Text
          </button>
          <button type="button" className="btn small" onClick={() => fileInputRef.current?.click()}>
            + Image
          </button>
          <button
            type="button"
            className="btn small"
            disabled={recording || liveBusy}
            onClick={() => setCanvasPortrait((p) => !p)}
          >
            {canvasPortrait ? 'Switch to 16:9' : 'Switch to 9:16'}
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={onPickImage}
        />
        <p className="muted">
          {screenActive
            ? 'Sharing your game or screen. Use your browser’s stop-sharing control to end it. Drag any layer on the preview to reposition it.'
            : 'Add your Game / screen (Android Chrome, desktop; iPhone can film with the Camera) or film it with the Camera. Drag layers on the preview to move them; tap a layer to select and adjust it.'}
        </p>
      </div>

      {layers.length > 0 && (
        <div className="card">
          <div className="row between">
            <h2>Layers</h2>
            <span className="muted small">Top of list = drawn in front</span>
          </div>
          <div className="layer-list">
            {[...layers].reverse().map((l) => (
              <button
                key={l.id}
                type="button"
                className={l.id === selectedId ? 'layer-item selected' : 'layer-item'}
                onClick={() => setSelectedId(l.id)}
                style={{ textAlign: 'left' }}
              >
                <span className="badge">{l.kind}</span>
                <span className="grow">{l.label}</span>
                {l.mirror ? <span className="chip">mirrored</span> : null}
              </button>
            ))}
          </div>

          {selected && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <hr className="hr" />
              <h3>{selected.label} · adjust</h3>

              {selected.kind === 'text' && (
                <>
                  <input
                    type="text"
                    aria-label="Layer text"
                    value={selected.text ?? ''}
                    maxLength={120}
                    onChange={(e) => updateLayer(selected.id, { text: e.target.value })}
                  />
                  <div className="field">
                    <label htmlFor="layer-font">Font size · {selected.fontSize ?? 44}px</label>
                    <input
                      id="layer-font"
                      type="range"
                      min={20}
                      max={96}
                      step={2}
                      value={selected.fontSize ?? 44}
                      onChange={(e) => updateLayer(selected.id, { fontSize: Number(e.target.value) })}
                    />
                  </div>
                  <div className="row">
                    <label className="muted small">
                      Color{' '}
                      <input
                        type="color"
                        style={{ width: 46, height: 32, padding: 2, verticalAlign: 'middle' }}
                        value={selected.color ?? '#ffffff'}
                        onChange={(e) => updateLayer(selected.id, { color: e.target.value })}
                      />
                    </label>
                    <button
                      type="button"
                      className={selected.pill ? 'btn small on' : 'btn small'}
                      onClick={() => updateLayer(selected.id, { pill: !selected.pill })}
                    >
                      Pill background
                    </button>
                  </div>
                </>
              )}

              {selected.kind !== 'text' && (
                <div className="field">
                  <label htmlFor="layer-size">Size · {Math.round(selected.w * 100)}%</label>
                  <input
                    id="layer-size"
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    value={clamp(Math.round(selected.w * 100), 10, 100)}
                    onChange={(e) => resizeLayer(selected.id, Number(e.target.value) / 100)}
                  />
                </div>
              )}

              {(selected.kind === 'camera' || selected.kind === 'screen' || selected.kind === 'image') && (
                <div className="row">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => updateLayer(selected.id, { fit: selected.fit === 'cover' ? 'contain' : 'cover' })}
                  >
                    Fit: {selected.fit}
                  </button>
                  {selected.kind === 'camera' && (
                    <button
                      type="button"
                      className={selected.mirror ? 'btn small on' : 'btn small'}
                      onClick={() => updateLayer(selected.id, { mirror: !selected.mirror })}
                    >
                      Mirror
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => updateLayer(selected.id, { radius: (selected.radius ?? 0) > 0 ? 0 : 0.14 })}
                  >
                    Corners
                  </button>
                </div>
              )}

              <div className="row">
                <button type="button" className="btn small" onClick={() => moveLayer(selected.id, 1)}>
                  ▲ Forward
                </button>
                <button type="button" className="btn small" onClick={() => moveLayer(selected.id, -1)}>
                  ▼ Back
                </button>
                <button type="button" className="btn small danger" onClick={() => removeLayer(selected.id)}>
                  Remove
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <h2>Audio mixer</h2>
        <div className="row">
          <button type="button" className={micOn ? 'btn small on' : 'btn small'} onClick={() => void toggleMic()}>
            {micOn ? 'Mic on' : 'Mic'}
          </button>
          <button type="button" className={musicOn ? 'btn small on' : 'btn small'} onClick={() => void toggleMusic()}>
            {musicOn ? 'Music on' : 'Music'}
          </button>
          <select
            aria-label="Music mood"
            value={mood}
            style={{ width: 'auto' }}
            onChange={(e) => void applyMood(e.target.value as Mood)}
          >
            <option value="chill">Chill</option>
            <option value="energetic">Energetic</option>
            <option value="epic">Epic</option>
          </select>
        </div>
        <div className="row">
          <span className="muted small">Mic level</span>
          <div className="level-meter" aria-hidden="true">
            <span style={{ width: `${Math.round(micLevel * 100)}%` }} />
          </div>
        </div>
        <p className="muted">
          The built-in music loops are synthesized on your phone for free — no downloads or licenses. Mic, music, game audio and live
          text all mix into recordings and live streams.
        </p>
      </div>

      {recordings.length > 0 && (
        <div className="card">
          <div className="row between">
            <h2>Captures</h2>
            <span className="chip">{recordings.length}</span>
          </div>
          <div className="rec-list">
            {recordings.map((r) => (
              <div className="rec-item" key={r.id}>
                <div className="grow">
                  <strong>{r.name}</strong>
                  <br />
                  <span className="muted small">
                    {r.kind === 'photo' ? 'Photo' : `Video · ${formatClock(r.seconds)}`} · {formatBytes(r.size)}
                  </span>
                </div>
                <button type="button" className="btn small primary" onClick={() => downloadItem(r)}>
                  Save
                </button>
                <button type="button" className="btn small" onClick={() => void shareItem(r)}>
                  Share
                </button>
                <button type="button" className="btn small danger" onClick={() => removeItem(r.id)}>
                  ✕
                </button>
              </div>
            ))}
          </div>
          <p className="muted small">
            Captures live in this tab until you reload — tap Save to keep them on your phone. Long recordings stay in memory, so save
            important ones right away.
          </p>
        </div>
      )}

      <div className="card">
        <div className="row between">
          <h2>Go live</h2>
          <span
            className={`chip ${
              liveState === 'live' ? 'live' : liveState === 'connecting' ? 'warn' : liveState === 'error' ? 'rec' : ''
            }`}
          >
            {liveState === 'off'
              ? 'offline'
              : liveState === 'live'
                ? `LIVE ${formatClock(liveSeconds)}`
                : liveState === 'connecting'
                  ? 'connecting…'
                  : liveState === 'error'
                    ? 'failed'
                    : 'ended'}
          </span>
        </div>
        <div className="field">
          <label htmlFor="dest">Destination</label>
          <select id="dest" value={destId} onChange={(e) => changeDestination(e.target.value)}>
            {platforms.length === 0 && <option value="whip">Custom WHIP endpoint</option>}
            {platforms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.ingest === 'rtmp' ? ' · RTMP (via relay)' : p.ingest === 'whip' ? ' · WHIP direct' : ' · phone app only'}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="whip-url">WHIP ingest URL</label>
          <input
            id="whip-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://your-relay.example.com/whip/endpoint"
            value={whipUrl}
            onChange={(e) => updateWhipUrl(e.target.value)}
          />
        </div>
        {destPlatform && <p className="muted">{destPlatform.note}</p>}
        {liveDetail && <p className="muted small">{liveDetail}</p>}
        <div className="row between">
          <button type="button" className="btn small" onClick={onOpenConnect}>
            Platform guides & keys →
          </button>
          {destPlatform && (
            <a className="link" href={destPlatform.dashboardUrl} target="_blank" rel="noreferrer noopener">
              Open {destPlatform.name} dashboard ↗
            </a>
          )}
        </div>
        <p className="muted small">
          Live output uses WHIP (WebRTC) — the one live protocol phone browsers can send directly. Paste a WHIP endpoint from your relay or
          bridge (for example a free self-hosted MediaMTX, or the bridge your provider offers) and tap Go live. RTMP-only platforms such as
          Twitch, YouTube and Kick reach the platform through that relay; the Connect tab has step-by-step guides.
        </p>
      </div>
    </div>
  );
}
