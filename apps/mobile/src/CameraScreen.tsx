import React, { useEffect, useRef, useState } from 'react';
import { History, Image, Keyboard, Settings2, Zap } from 'lucide-react';
import { cameraVi as m } from './camera.vi.js';
import { CameraPreview, blobDataUrl, watchCameraLifecycle } from './live-camera.js';
import type { CameraState } from './live-camera.js';
import { fileDataUrl } from './capture.js';
import type { CaptureMethod } from './flow/types.js';
import type { Tab } from './product-types.js';
import samplePhoto from './assets/bai-lam.png';
import './camera.css';

export interface CameraProps {
  preview: boolean; busy: boolean; error?: string;
  onPhotos: (loaders: (() => Promise<string>)[], method?: CaptureMethod | (() => CaptureMethod)) => void;
  onManualInput: () => void; onNavigate: (tab: Tab) => void;
}

export function CameraScreen({ preview, busy, error, onPhotos, onManualInput, onNavigate }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null), files = useRef<HTMLInputElement>(null);
  const camera = useRef<CameraPreview | null>(null);
  const [state, setState] = useState<CameraState>('starting');
  const [torch, setTorch] = useState(false), [torchAvailable, setTorchAvailable] = useState(false);
  useEffect(() => {
    if (!video.current) return;
    let mounted = true;
    const controller = new CameraPreview((next) => {
      if (!mounted) return;
      setState(next); setTorchAvailable(controller.hasTorch); setTorch(false);
    });
    camera.current = controller;
    const cleanup = watchCameraLifecycle(controller, video.current);
    return () => { mounted = false; cleanup(); camera.current = null; };
  }, []);
  const sample = preview && state === 'fallback';
  const takePhoto = () => {
    if (sample) {
      onPhotos([async () => {
        const response = await fetch(samplePhoto);
        if (!response.ok) throw { code: 'image_invalid' };
        return blobDataUrl(await response.blob());
      }], 'preview');
    } else {
      const controller = camera.current;
      if (!controller) return;
      let method: CaptureMethod = 'system';
      onPhotos([async () => {
        const shot = await controller.capture(); method = shot.method; return shot.data;
      }], () => method);
    }
  };
  return <main className="cam" aria-label={m.title}>
    <div className="cam-view">
      <div className="cam-photo">
        <video ref={video} autoPlay muted playsInline hidden={state !== 'live'} aria-label={m.title}/>
        {sample && <img src={samplePhoto} alt={m.photo}/>}
      </div>
      <div className="cam-dim" aria-hidden="true"/>
      <div className="frame" aria-hidden="true"><i/><i/><i/><i/></div>
      <div className="cam-top">
        <button className="icon-btn" disabled={busy} aria-label={m.history} onClick={() => onNavigate('history')}><History aria-hidden="true"/></button>
        {sample && <span className="cam-preview" role="status">{m.preview}</span>}
        {torchAvailable && <button className="icon-btn" disabled={busy} aria-label={m.torch} aria-pressed={torch} onClick={() => {
          void camera.current?.setTorch(!torch).then(() => setTorch(!torch)).catch(() => setTorchAvailable(false));
        }}><Zap aria-hidden="true"/></button>}
        <button className="icon-btn" disabled={busy} aria-label={m.settings} onClick={() => onNavigate('settings')}><Settings2 aria-hidden="true"/></button>
      </div>
      <div className="cam-hint"><span>{m.hint}</span></div>
      {error && <p className="cam-notice banner-error" role="alert">{error}</p>}
      {!error && state !== 'live' && !sample && <p className="cam-notice" role="status">{state === 'starting' ? m.starting : m.fallback}</p>}
      <input ref={files} type="file" accept="image/jpeg,image/png" multiple hidden onChange={(event) => {
        const selected = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
        if (selected.length) onPhotos(selected.map((file) => () => fileDataUrl(file)), 'upload');
      }}/>
      <div className="cam-tools">
        <span className="cam-tool-label"><button className="icon-btn" disabled={busy} aria-label={m.upload} onClick={() => files.current?.click()}><Image aria-hidden="true"/></button>{m.upload}</span>
        <button className="shutter" disabled={busy || state === 'starting' || state === 'paused'} aria-label={m.capture} onClick={takePhoto}><span/></button>
        <span className="cam-tool-label"><button className="icon-btn" disabled={busy} aria-label={m.manual} onClick={onManualInput}><Keyboard aria-hidden="true"/></button>{m.manual}</span>
      </div>
    </div>
  </main>;
}
