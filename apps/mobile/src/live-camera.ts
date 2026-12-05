import { Capacitor } from '@capacitor/core';
import { Camera } from '@capacitor/camera';
import { captureImage } from './capture.js';
import type { CaptureMethod } from './flow/types.js';

export interface CameraShot { data: string; method: CaptureMethod }
export type CameraState = 'starting' | 'live' | 'fallback' | 'paused';
interface StillCamera { takePhoto(): Promise<Blob> }
type StillConstructor = new (track: MediaStreamTrack) => StillCamera;

export function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject({ code: 'image_invalid' });
    reader.onerror = () => reject({ code: 'image_invalid' });
    reader.readAsDataURL(blob);
  });
}

async function requestCamera(signal: AbortSignal): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw { code: 'image_invalid' };
  if (Capacitor.isNativePlatform()) {
    const permission = await Camera.requestPermissions({ permissions: ['camera'] });
    if (permission.camera !== 'granted') throw { code: 'image_invalid' };
  }
  signal.throwIfAborted();
  return navigator.mediaDevices.getUserMedia({ audio: false, video: {
    facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 },
  } });
}

export class CameraPreview {
  private stream: MediaStream | undefined;
  private video: HTMLVideoElement | undefined;
  private generation = 0;
  private detach: (() => void) | undefined;
  private requestAbort: AbortController | undefined;
  state: CameraState = 'paused';

  constructor(private readonly onChange: (state: CameraState) => void,
    private readonly request: (signal: AbortSignal) => Promise<MediaStream> = requestCamera,
    private readonly systemCapture: () => Promise<string> = captureImage) {}

  private update(state: CameraState) { this.state = state; this.onChange(state); }

  async start(video: HTMLVideoElement): Promise<void> {
    this.stop();
    const generation = this.generation;
    this.requestAbort = new AbortController();
    this.update('starting');
    try {
      const stream = await this.request(this.requestAbort.signal);
      if (generation !== this.generation) { stream.getTracks().forEach((track) => track.stop()); return; }
      this.stream = stream; this.video = video; video.srcObject = stream;
      const ended = () => { this.stop(); this.update('fallback'); };
      stream.getTracks().forEach((track) => track.addEventListener('ended', ended));
      video.addEventListener('error', ended);
      this.detach = () => {
        stream.getTracks().forEach((track) => track.removeEventListener('ended', ended));
        video.removeEventListener('error', ended);
      };
      const track = stream.getVideoTracks().find((item) => item.readyState === 'live');
      if (!track) throw { code: 'image_invalid' };
      try {
        const capabilities = track.getCapabilities?.();
        if (capabilities?.width?.max && capabilities.height?.max) await track.applyConstraints({
          width: { ideal: capabilities.width.max }, height: { ideal: capabilities.height.max },
        });
      } catch {}
      if (generation !== this.generation) return;
      await video.play();
      if (generation === this.generation) this.update('live');
    } catch {
      if (generation === this.generation) { this.stop(); this.update('fallback'); }
    }
  }

  stop(): void {
    this.generation += 1;
    this.requestAbort?.abort(); this.requestAbort = undefined;
    this.detach?.(); this.detach = undefined;
    this.stream?.getTracks().forEach((track) => track.stop()); this.stream = undefined;
    if (this.video) { this.video.srcObject = null; this.video = undefined; }
    this.update('paused');
  }

  get hasTorch(): boolean {
    const track = this.stream?.getVideoTracks()[0];
    try {
      const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      return this.state === 'live' && capabilities?.torch === true;
    } catch { return false; }
  }

  async setTorch(enabled: boolean): Promise<void> {
    if (!this.hasTorch) return;
    await this.stream!.getVideoTracks()[0]!.applyConstraints({ advanced: [{ torch: enabled } as MediaTrackConstraintSet] });
  }

  async capture(): Promise<CameraShot> {
    const track = this.stream?.getVideoTracks()[0];
    const video = this.video;
    if (this.state === 'live' && track?.readyState === 'live' && video) {
      const ImageCapture = (globalThis as typeof globalThis & { ImageCapture?: StillConstructor }).ImageCapture;
      if (ImageCapture) {
        try {
          const blob = await new ImageCapture(track).takePhoto();
          if (blob.size && ['image/jpeg', 'image/png'].includes(blob.type)) {
            return { data: await blobDataUrl(blob), method: 'image-capture' };
          }
        } catch {}
      }
      try {
        const canvas = document.createElement('canvas');
        try {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          const context = canvas.getContext('2d');
          if (!context || !canvas.width || !canvas.height) throw { code: 'image_invalid' };
          context.drawImage(video, 0, 0);
          return { data: canvas.toDataURL('image/jpeg', 0.95), method: 'video-frame' };
        } finally { canvas.width = 0; canvas.height = 0; }
      } catch { this.stop(); this.update('fallback'); }
    }
    return { data: await this.systemCapture(), method: 'system' };
  }
}

export function watchCameraLifecycle(camera: CameraPreview, video: HTMLVideoElement, source: Document = document): () => void {
  let foreground = true, active = false;
  const sync = () => {
    const visible = foreground && source.visibilityState !== 'hidden';
    if (active === visible) return;
    active = visible;
    if (visible) void camera.start(video); else camera.stop();
  };
  const pause = () => { foreground = false; sync(); };
  const resume = () => { foreground = true; sync(); };
  source.addEventListener('visibilitychange', sync);
  source.addEventListener('pause', pause); source.addEventListener('resume', resume);
  sync();
  return () => {
    source.removeEventListener('visibilitychange', sync);
    source.removeEventListener('pause', pause); source.removeEventListener('resume', resume);
    camera.stop();
  };
}
