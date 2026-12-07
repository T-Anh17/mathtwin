import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { BenchmarkScreen } from './BenchmarkScreen.js';
import { CameraScreen } from './CameraScreen.js';
import type { CameraProps } from './CameraScreen.js';
import { HistoryScreen, SettingsScreen } from './SecondaryScreens.js';
import { SessionScreen } from './SessionScreen.js';
import { Topbar } from './product-ui.js';
import { productVi as m } from './product-messages.vi.js';
import { sessionVi } from './flow/messages.vi.js';
import { readingError } from './flow/reading-error.vi.js';
import { isAborted, savePhoto } from './capture.js';
import { createSession } from './flow/sessionReducer.js';
import { runSessionEvent } from './session-runner.js';
import { DemoScreen } from './DemoScreen.js';
import { historyItem } from './flow/history.js';
import { createIndexedDBStorage } from './storage/indexeddb.js';
import { mobile } from './native.js';
import type { PhotoRef, Session, SessionEvent } from './flow/types.js';
import type { SessionStore, PhotoStore, StorageUsage } from './flow/store.js';
import type { Readers } from './flow/reading.js';
import { nativeProblemReaders } from './problem-readers.js';
import { previewReaders, cameraPreviewReaders } from './preview-readers.js';
import { previewWorkVariant } from './preview-work.js';
import { cameraVi } from './camera.vi.js';
import type { HistoryItem, ReaderStatus, Tab } from './product-types.js';
import manifest from '../../../tools/models/manifest.json';
import { preferredHandwritingModel } from './handwriting-model.js';
import { readDeveloperMode, writeDeveloperMode } from './developer-mode.js';
import { OnlineAccess, memoryOnlineStore, nativeOnlineStore } from './online-access.js';
import { defaultGeminiKey } from './default-key.js';
import { withOnlineReaders } from './online-readers.js';
import { useOnlineSnapshot } from './use-online.js';

type Page = Tab | 'session' | 'benchmark' | 'demo';
const handwrittenBytes = manifest.files.filter((file) => file.model === 'h2').reduce((bytes, file) => bytes + file.bytes, 0);

export function App({ sessionStore, photoStore, readers: injectedReaders, onlineAccess: injectedOnlineAccess }: {
  sessionStore?: SessionStore; photoStore?: PhotoStore; readers?: Readers; onlineAccess?: OnlineAccess;
} = {}) {
  const [storage] = useState(() => createIndexedDBStorage());
  const store = sessionStore ?? storage.sessions;
  const photos = photoStore ?? storage.photos;
  const preview = !Capacitor.isNativePlatform();
  const [onlineAccess] = useState(() => injectedOnlineAccess ?? (preview
    ? new OnlineAccess(memoryOnlineStore(), navigator.onLine)
    : new OnlineAccess(nativeOnlineStore(mobile), navigator.onLine, undefined, defaultGeminiKey)));
  const online = useOnlineSnapshot(onlineAccess);
  const [defaultReaders] = useState(() => withOnlineReaders(preview ? previewReaders() : nativeProblemReaders(), onlineAccess, undefined,
    async () => {
      if (preview) return false;
      const { models } = await mobile.models();
      return preferredHandwritingModel(models) === 'h2' && models.some((model) => model.model === 'h2' && model.ready);
    }));
  const [previewCameraReaders] = useState(() => {
    const search = typeof window === 'undefined' ? '' : window.location?.search ?? '';
    return cameraPreviewReaders(new URLSearchParams(search).get('tt') ?? 'ok', previewWorkVariant(search));
  });
  // Labelled web demonstration only; real configured keys always use the online gate.
  const readers = injectedReaders ?? (preview && !injectedOnlineAccess && !online.hasKey ? previewCameraReaders : defaultReaders);
  const [page, setPage] = useState<Page>('home');
  const [returnPage, setReturnPage] = useState<Tab>('home');
  const [session, setSession] = useState<Session | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [usage, setUsage] = useState<StorageUsage>();
  const [resumed, setResumed] = useState(false);
  const [reader, setReader] = useState<ReaderStatus>({ ready: preview || !!injectedReaders, size: sessionVi.readerBytes(handwrittenBytes) });
  const [problemReady, setProblemReady] = useState(preview || !!injectedReaders);
  const [problemReaderEnabled, setProblemReaderEnabled] = useState(false);
  const [developerMode, setDeveloperMode] = useState(readDeveloperMode);
  const [resumeFromSettings, setResumeFromSettings] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const activeSession = useRef<Session | null>(null);
  const refresh = async () => setHistory((await store.list()).map(historyItem));
  useEffect(() => {
    let live = true;
    if (page === 'settings') store.usage().then((value) => { if (live) setUsage(value); }).catch(() => { if (live) setError(true); });
    store.list().then((items) => { if (live) setHistory(items.map(historyItem)); }).catch(() => { if (live) setError(true); });
    if (Capacitor.isNativePlatform()) mobile.models().then(({ models }) => {
      const h = models.find((model) => model.model === preferredHandwritingModel(models));
      if (live) {
        setReader({ ready: h?.ready ?? false, size: sessionVi.readerBytes(h?.bytes ?? handwrittenBytes) });
        setProblemReady(models.find((model) => model.model === 'b')?.ready ?? false);
      }
    }).catch(() => {});
    return () => { live = false; };
  }, [store, page]);
  useEffect(() => () => { void storage.close(); }, [storage]);
  useEffect(() => {
    const update = () => onlineAccess.setConnected(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update); update();
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, [onlineAccess]);

  const run = async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(false);
    try { await action(); } catch { setError(true); }
    finally { locked.current = false; setBusy(false); }
  };
  const openNew = (next: Session) => {
    activeSession.current = next; setSession(next); setResumed(false); setReturnPage('home'); setPage('session');
  };
  const newSession = () => createSession(crypto.randomUUID(), new Date().toISOString());
  const startManual = () => void run(async () => {
    setPhotoError('');
    const next = { ...newSession(), specSource: 'manual' as const };
    await store.put(next); openNew(next);
  });
  const startPhotos: CameraProps['onPhotos'] = (loaders, method) => void run(async () => {
    setPhotoError('');
    const refs: PhotoRef[] = [];
    try {
      for (const load of loaders) refs.push(await savePhoto(photos, await load(), refs.length));
    } catch (error) {
      await Promise.all(refs.map((photo) => photos.remove(photo.id)));
      if (!isAborted(error)) setPhotoError(readingError(error));
      return;
    }
    if (!refs.length) return;
    await onlineAccess.load();
    let next = runSessionEvent({ ...newSession(), quickPhoto: true }, { type: 'problem_photos', photos: refs });
    if (method) next.capture = { width: refs[0]!.width, height: refs[0]!.height, method: typeof method === 'function' ? method() : method };
    if (readers.onlineProblem?.()) next = runSessionEvent(next, { type: 'problem_read_request' });
    try { await store.put(next); }
    catch (error) { await Promise.all(refs.map((photo) => photos.remove(photo.id))); throw error; }
    openNew(next);
  });
  const dispatch = async (event: SessionEvent): Promise<void> => {
    if (!activeSession.current || activeSession.current.id !== session?.id || locked.current) throw new Error(sessionVi.storageError);
    if (event.type === 'problem_read_request') setProblemReaderEnabled(true);
    locked.current = true; setBusy(true);
    try {
      const next = runSessionEvent(activeSession.current, event);
      await store.put(next); activeSession.current = next; setSession(next);
    } catch (e) { setError(true); throw e; }
    finally { locked.current = false; setBusy(false); }
  };
  const openHistory = (item: HistoryItem) => void run(async () => {
    const saved = await store.get(item.id);
    if (!saved) { await refresh(); return; }
    activeSession.current = saved; setSession(saved); setResumed(true); setReturnPage(page === 'history' ? 'history' : 'home'); setPage('session');
  });
  const remove = (item: HistoryItem) => void run(async () => {
    await store.remove(item.id);
    if (session?.id === item.id) { activeSession.current = null; setSession(null); }
    await refresh();
  });
  const navigate = (tab: Tab) => { setResumeFromSettings(false); setPage(tab); };
  return <div className={`product-app${page === 'home' ? ' camera-app' : ''}`} aria-busy={busy}>
    {readers === previewCameraReaders && <span className="preview-badge" role="status">{cameraVi.preview}</span>}
    {error && <div className="card" role="alert">{sessionVi.storageError}<button className="btn btn-outline" disabled={busy} onClick={() => void run(refresh)}>{sessionVi.retry}</button></div>}
    {page === 'home' && <CameraScreen preview={preview} busy={busy} error={photoError}
      onManualInput={startManual} onPhotos={startPhotos} onNavigate={navigate}/>}
    {page === 'history' && <HistoryScreen history={history} onNavigate={setPage} onOpenHistory={openHistory} onRemove={remove}/>}
    {page === 'settings' && <SettingsScreen onNavigate={navigate} onBenchmark={() => setPage('benchmark')} onDemo={() => setPage('demo')} busy={busy}
      onlineAccess={onlineAccess} preview={preview}
      {...(resumeFromSettings && session ? { onResume: () => setPage('session') } : {})}
      problemReaderEnabled={problemReaderEnabled} onProblemReaderEnabled={setProblemReaderEnabled}
      developerMode={developerMode} onDeveloperMode={(enabled) => {
        writeDeveloperMode(enabled); setDeveloperMode(enabled);
        if (!enabled) { setProblemReaderEnabled(false); setPage('settings'); }
      }}
      {...(usage ? { usage } : {})} {...(!preview ? { modelApi: mobile } : {})}
      onClear={async () => {
        await store.clear(); activeSession.current = null; setSession(null); await refresh(); setUsage(await store.usage());
      }}/>}
    {page === 'session' && session && <SessionScreen key={session.id} session={session} resumed={resumed} busy={busy} onEvent={dispatch} onBack={() => setPage(session.stage === 'solution' ? 'home' : returnPage)}
      developerMode={developerMode}
      photoStore={photos} readers={readers} readerReady={preview || !!injectedReaders || (online.hasKey && online.enabled && online.consent)
        || (session.stage.startsWith('problem_') ? problemReady : reader.ready)} preview={preview}
      onSettings={() => { if (developerMode && session.stage.startsWith('problem_')) setProblemReaderEnabled(true); setResumeFromSettings(true); setPage('settings'); }}/>}
    {developerMode && page === 'benchmark' && <div><Topbar title={m.benchmark} onBack={() => setPage('settings')}/><BenchmarkScreen/></div>}
    {developerMode && page === 'demo' && <DemoScreen onBack={() => setPage('settings')}/>}
  </div>;
}
