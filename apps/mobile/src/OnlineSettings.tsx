import React, { useRef, useState } from 'react';
import type { OnlineAccess } from './online-access.js';
import { useOnlineSnapshot } from './use-online.js';
import { onlineVi as m, onlineReasonText } from './online.vi.js';
import { GeminiReadError } from '@mathtwin/reader-gemini';

export function OnlineSettings({ access, preview = false, disabled = false }: { access: OnlineAccess; preview?: boolean; disabled?: boolean }) {
  const state = useOnlineSnapshot(access);
  const [key, setKey] = useState(''), [working, setWorking] = useState(false), [message, setMessage] = useState('');
  const [pending, setPending] = useState<'save' | 'enable' | null>(null);
  const locked = useRef(false);
  const action = async (work: () => Promise<void>) => {
    if (locked.current || disabled) return;
    locked.current = true; setWorking(true); setMessage('');
    try { await work(); }
    catch (error) { setMessage(error instanceof GeminiReadError ? onlineReasonText(error.code) : m.storage); }
    finally { locked.current = false; setWorking(false); }
  };
  const save = async (consent: boolean) => { await access.saveKey(key, consent); setKey(''); setMessage(m.saved); };
  const blocked = disabled || working || !state.loaded;
  return <section className="settings-section online-settings" aria-label={m.title}>
    <h2 className="section-title">{m.title}</h2>
    <p role="status">{state.connected ? m.connected : m.disconnected}</p>
    {preview && <p className="text-xs muted">{m.preview}</p>}
    {state.hasKey && <p>{m.key}: <span>{state.maskedKey}</span>{state.defaultKey && <> ({m.defaultKey})</>}</p>}
    <label>{m.key}<input type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} value={key}
      disabled={blocked} onChange={(event) => setKey(event.target.value)}/></label>
    <div className="work-buttons">
      <button className="btn btn-primary" disabled={blocked || !key.trim()} onClick={() => {
        if (!state.consent) setPending('save'); else void action(() => save(false));
      }}>{m.save}</button>
      <button className="btn btn-outline" disabled={blocked || !state.hasKey || !state.connected}
        onClick={() => void action(async () => { await access.checkKey(); setMessage(m.valid); })}>{m.check}</button>
      <button className="btn btn-outline" disabled={blocked || !state.savedKey}
        onClick={() => void action(async () => { await access.removeKey(); setKey(''); setMessage(m.removed); })}>{m.remove}</button>
    </div>
    <label className="settings-toggle"><input type="checkbox" checked={state.enabled} disabled={blocked || !state.hasKey}
      onChange={(event) => {
        if (event.target.checked && !state.consent) setPending('enable');
        else void action(() => access.setEnabled(event.target.checked));
      }}/>{m.enabled}</label>
    {pending && <div role="dialog" aria-modal="true" aria-label={m.title} className="question-card"><p>{m.consent}</p>
      <button className="btn btn-primary" disabled={blocked} onClick={() => void action(async () => {
        if (pending === 'save') await save(true); else await access.setEnabled(true, true);
        setPending(null);
      })}>{m.agree}</button>
      <button className="btn btn-outline" disabled={blocked} onClick={() => void action(async () => {
        if (pending === 'save') await save(false);
        setPending(null);
      })}>{m.decline}</button>
    </div>}
    {state.storageError && <p role="alert">{m.storage}<button className="btn btn-outline" disabled={working}
      onClick={() => void access.load()}>{m.retry}</button></p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
