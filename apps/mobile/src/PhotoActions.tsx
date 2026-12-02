import React, { useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { Camera, ImageUp } from 'lucide-react';
import { captureImage, fileDataUrl } from './capture.js';

export function PhotoActions({ captureLabel, uploadLabel, onPhotos, disabled, hero = false }: {
  captureLabel: string; uploadLabel: string; onPhotos: (loaders: (() => Promise<string>)[]) => void;
  disabled: boolean; hero?: boolean;
}) {
  const cameraInput = useRef<HTMLInputElement>(null), filesInput = useRef<HTMLInputElement>(null);
  const select = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length) onPhotos(files.map((file) => () => fileDataUrl(file)));
  };
  return <>
    <input ref={cameraInput} type="file" accept="image/jpeg,image/png" capture="environment" hidden onChange={select}/>
    <input ref={filesInput} type="file" accept="image/jpeg,image/png" multiple hidden onChange={select}/>
    <button className={`btn ${hero ? 'btn-hero' : 'btn-primary'} btn-block`} disabled={disabled} onClick={() => {
      if (Capacitor.isNativePlatform()) onPhotos([captureImage]); else cameraInput.current?.click();
    }}><Camera/>{captureLabel}</button>
    <button className="btn btn-outline btn-block" disabled={disabled} onClick={() => filesInput.current?.click()}><ImageUp/>{uploadLabel}</button>
  </>;
}
