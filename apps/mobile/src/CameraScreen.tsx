import React, { useEffect, useRef, useState } from 'react';
import { History, Image, Keyboard, Settings2, X, Zap } from 'lucide-react';
import { cameraVi as m } from './camera.vi.js';
import { CameraPreview, blobDataUrl, watchCameraLifecycle } from './live-camera.js';
import type { CameraState } from './live-camera.js';
import { fileDataUrl } from './capture.js';
import type { CaptureMethod } from './flow/types.js';
import type { Tab } from './product-types.js';
import samplePhoto from './assets/de-bai.png';
import workPhoto from './assets/bai-lam.png';
import { capturePreviewWork, previewWorkImage, previewWorkVariant } from './preview-work.js';
import './camera.css';

export interface CameraProps {
  preview: boolean; busy: boolean; error?: string;
  onPhotos: (loaders: (() => Promise<string>)[], method?: CaptureMethod | (() => CaptureMethod)) => void;
  onManualInput: () => void; onNavigate: (tab: Tab) => void;
  workMode?: boolean; onBack?: () => void; onSamePhoto?: () => void;
  notice?: React.ReactNode;
  workPages?: React.ReactNode; pageCount?: number; onReadWork?: () => void; readDisabled?: boolean;
}

export function CameraScreen({ preview, busy, error, onPhotos, onManualInput, onNavigate, workMode = false, onBack, onSamePhoto, notice,
  workPages, pageCount = 0, onReadWork, readDisabled = false }: CameraProps) {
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
  const variant = previewWorkVariant(typeof window === 'undefined' ? '' : window.location?.search ?? '');
  const sampleImage = workMode && preview ? previewWorkImage(variant) : workMode ? workPhoto : samplePhoto;
  const takePhoto = () => {
    if (sample) {
      onPhotos([async () => {
        if (workMode) return capturePreviewWork(variant);
        const response = await fetch(sampleImage);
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
  return <main className="cam" aria-label={workMode ? m.workTitle : m.title} {...(workMode ? { 'data-stage': 'work_capture' } : {})}>
    <div className="cam-view">
      <div className="cam-photo">
        <video ref={video} autoPlay muted playsInline hidden={state !== 'live'} aria-label={m.title}/>
        {sample && <img src={sampleImage} alt={workMode ? m.workHint : m.photo}/>}
      </div>
      <div className="cam-dim" aria-hidden="true"/>
      <div className="frame" aria-hidden="true"><i/><i/><i/><i/></div>
      <div className="cam-top">
        {workMode ? <button className="icon-btn" disabled={busy} aria-label={m.back} onClick={onBack}><X aria-hidden="true"/></button>
          : <button className="icon-btn" disabled={busy} aria-label={m.history} onClick={() => onNavigate('history')}><History aria-hidden="true"/></button>}
        {sample && <span className="cam-preview" role="status">{m.preview}</span>}
        {torchAvailable && <button className="icon-btn" disabled={busy} aria-label={m.torch} aria-pressed={torch} onClick={() => {
          void camera.current?.setTorch(!torch).then(() => setTorch(!torch)).catch(() => setTorchAvailable(false));
        }}><Zap aria-hidden="true"/></button>}
        <button className="icon-btn" disabled={busy} aria-label={m.settings} onClick={() => onNavigate('settings')}><Settings2 aria-hidden="true"/></button>
      </div>
      <div className="cam-hint"><span>{workMode ? m.workHint : m.hint}</span></div>
      {workMode && onSamePhoto && !pageCount && <button className="chip cam-same-photo" disabled={busy} onClick={onSamePhoto}>{m.samePhoto}</button>}
      {error && <p className="cam-notice banner-error" role="alert">{error}</p>}
      {!error && notice && <div className="cam-notice" role="status">{notice}</div>}
      {!error && !notice && state !== 'live' && !sample && <p className="cam-notice" role="status">{state === 'starting' ? m.starting : m.fallback}</p>}
      <input ref={files} type="file" accept="image/jpeg,image/png" multiple hidden onChange={(event) => {
        const selected = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
        if (selected.length) onPhotos(selected.map((file) => () => fileDataUrl(file)), 'upload');
      }}/>
      {workMode && pageCount > 0 && <div className="cam-pages">{workPages}
        <button className="btn btn-primary btn-block" disabled={busy || readDisabled} onClick={onReadWork}>{m.readWork(pageCount)}</button></div>}
      <div className="cam-tools">
        <span className="cam-tool-label"><button className="icon-btn" disabled={busy} aria-label={m.upload} onClick={() => files.current?.click()}><Image aria-hidden="true"/></button>{m.upload}</span>
        <span className="cam-tool-label"><button className="shutter" disabled={busy || state === 'starting' || state === 'paused'} aria-label={workMode ? pageCount ? m.addPage : m.workCapture : m.capture} onClick={takePhoto}><span/></button>{workMode && pageCount > 0 && m.addPage}</span>
        <span className="cam-tool-label"><button className="icon-btn" disabled={busy} aria-label={workMode ? m.workManual : m.manual} onClick={onManualInput}><Keyboard aria-hidden="true"/></button>{workMode ? m.workManual : m.manual}</span>
      </div>
    </div>
  </main>;
}
