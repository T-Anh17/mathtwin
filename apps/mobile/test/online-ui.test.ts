import { Children, createElement, isValidElement } from 'react';
import type { DependencyList, EffectCallback, JSXElementConstructor, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const hooks = vi.hoisted(() => ({ active: false, index: 0, slots: [] as unknown[], effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react,
    useState: <T,>(initial: T | (() => T)) => {
      if (!hooks.active) return react.useState(initial);
      const index = hooks.index++;
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [hooks.slots[index] as T, (next: T | ((previous: T) => T)) => {
        hooks.slots[index] = typeof next === 'function' ? (next as (previous: T) => T)(hooks.slots[index] as T) : next;
      }];
    },
    useRef: <T,>(initial: T) => {
      if (!hooks.active) return react.useRef(initial);
      const index = hooks.index++;
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
      return hooks.slots[index];
    },
    useEffect: (effect: EffectCallback, deps?: DependencyList) => {
      if (!hooks.active) return react.useEffect(effect, deps);
      const index = hooks.index++, previous = hooks.slots[index] as DependencyList | undefined;
      if (!previous || !deps || deps.some((v, i) => v !== previous[i])) hooks.effects.push(() => {
        const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup);
      });
      hooks.slots[index] = deps;
    },
  };
});
vi.mock('../src/images.js', async (original) => ({ ...await original<typeof import('../src/images.js')>(),
  decodeImage: async () => ({ original: { width: 1, height: 1, pixels: new Uint8ClampedArray(4) } }),
}));
vi.mock('../src/capture.js', async (original) => ({ ...await original<typeof import('../src/capture.js')>(),
  fileDataUrl: async () => 'data:image/png;base64,AQID',
}));
import { App } from '../src/App.js';
import { OnlineSettings } from '../src/OnlineSettings.js';
import { ReaderNotice } from '../src/ReaderNotice.js';
import { ProblemFlowScreen } from '../src/ProblemFlowScreen.js';
import { PhotoSolveFlow } from '../src/PhotoSolveFlow.js';
import { autoSolveVi } from '../src/auto-solve.vi.js';
import type { Readers } from '../src/flow/reading.js';
import type { SessionEvent } from '../src/flow/types.js';
import { ProblemEntryScreen } from '../src/ProblemEntryScreen.js';
import { CameraScreen } from '../src/CameraScreen.js';
import { SessionScreen } from '../src/SessionScreen.js';
import { onlineVi as m } from '../src/online.vi.js';
import { OnlineAccess, memoryOnlineStore } from '../src/online-access.js';
import { withOnlineReaders } from '../src/online-readers.js';
import { previewReaders } from '../src/preview-readers.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';

function screen(render: () => ReactNode) {
  hooks.index = 0; hooks.active = true;
  try { return render(); } finally { hooks.active = false; }
}
function find(tree: ReactNode, match: (node: { type: unknown; props: { children?: ReactNode } }) => boolean): ReactNode {
  if (!isValidElement<{ children?: ReactNode }>(tree)) return;
  if (match(tree)) return tree;
  for (const child of Children.toArray(tree.props.children)) { const found = find(child, match); if (found) return found; }
}
function propsOf<P>(tree: ReactNode, type: JSXElementConstructor<P>): P {
  const element = find(tree, (node) => node.type === type);
  if (!isValidElement<P>(element)) throw new Error('Missing component');
  return element.props;
}
const button = (tree: ReactNode, label: string) => {
  const element = find(tree, (node) => node.type === 'button' && node.props.children === label);
  if (!isValidElement<{ onClick: () => void }>(element)) throw new Error(`Missing button ${label}`);
  return element.props.onClick;
};
const runEffects = () => { const effects = hooks.effects.splice(0); effects.forEach((effect) => effect()); };
const key = 'AIza-ui-secret-value';
beforeEach(() => {
  hooks.slots = []; hooks.effects = []; hooks.cleanups = []; hooks.active = false;
  vi.stubGlobal('localStorage', { getItem: () => null });
});
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); vi.unstubAllGlobals(); });

it('masks key entry, explains privacy, keeps online off on decline, and enables only after agreement', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
  const access = new OnlineAccess(memoryOnlineStore(), true, request); await access.load();
  const render = () => screen(() => OnlineSettings({ access, preview: true }));
  let tree = render(); runEffects();
  const input = find(tree, (node) => node.type === 'input' && 'type' in node.props && node.props.type === 'password');
  if (!isValidElement<{ onChange: (event: { target: { value: string } }) => void }>(input)) throw new Error('Missing password input');
  input.props.onChange({ target: { value: key } });
  button(render(), m.save)();
  expect(renderToStaticMarkup(render())).toContain(m.consent); expect(request).not.toHaveBeenCalled();
  button(render(), m.decline)();
  await vi.waitFor(() => expect(access.snapshot().hasKey).toBe(true));
  expect(access.available()).toBe(false); tree = render();
  const html = renderToStaticMarkup(tree); expect(html).not.toContain(key); expect(html).toContain(access.snapshot().maskedKey);
  const toggle = find(tree, (node) => node.type === 'input' && 'type' in node.props && node.props.type === 'checkbox');
  if (!isValidElement<{ onChange: (event: { target: { checked: boolean } }) => void }>(toggle)) throw new Error('Missing online toggle');
  toggle.props.onChange({ target: { checked: true } }); button(render(), m.agree)();
  await vi.waitFor(() => expect(access.available()).toBe(true));
  expect(renderToStaticMarkup(render())).not.toContain('role="dialog"');
  button(render(), m.check)(); await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(renderToStaticMarkup(render())).toContain(m.valid));
  button(render(), m.remove)(); await vi.waitFor(() => expect(access.snapshot().hasKey).toBe(false));
});

it.each(['auth', 'quota'])('renders a usable fallback notice for %s', (reason) => {
  const open = vi.fn();
  const tree = ReaderNotice({ engine: 'h2', reason, onSettings: open });
  const html = renderToStaticMarkup(tree);
  expect(html).toContain(m.fallback(m.reasons[reason as 'auth' | 'quota']));
  if (reason === 'auth') { button(tree, m.settings)(); expect(open).toHaveBeenCalledOnce(); }
});

it('auto-starts online problem reading from Home and follows online/offline browser events', async () => {
  const request = vi.fn<typeof fetch>();
  const access = new OnlineAccess(memoryOnlineStore(), true, request); await access.saveKey(key, true);
  const storage = createMemoryStorage();
  const events = new Map<string, () => void>();
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', { addEventListener: (name: string, fn: () => void) => events.set(name, fn), removeEventListener: (name: string) => events.delete(name) });
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos, onlineAccess: access }));
  const tree = render(); runEffects();
  propsOf(tree, CameraScreen).onPhotos([async () => 'data:image/png;base64,AQID']);
  await vi.waitFor(async () => expect(await storage.sessions.list()).toHaveLength(1));
  expect(propsOf(render(), SessionScreen).session.stage).toBe('problem_reading');
  expect(request).not.toHaveBeenCalled(); // The reading screen owns the eventual request, never Home.
  vi.stubGlobal('navigator', { onLine: false }); events.get('offline')!(); expect(access.reason()).toBe('offline');
  vi.stubGlobal('navigator', { onLine: true }); events.get('online')!(); expect(access.available()).toBe(true);
  await storage.close();
});

it('keeps the photo on the auth error sheet without exposing server text', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () => new Response(new Blob(['photo'], { type: 'image/png' }))));
  const request = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ message: key }), { status: 401 }));
  const access = new OnlineAccess(memoryOnlineStore(), true, request); await access.saveKey(key, true);
  const readers = withOnlineReaders(previewReaders(), access, async () => '/9j/2Q==');
  const storage = createMemoryStorage();
  let session = sessionReducer(createSession('failure', ''), { type: 'problem_photos', photos: [{ id: 'p0', page: 0, width: 1, height: 1 }] });
  session = sessionReducer(session, { type: 'problem_read_request' });
  const onEvent = vi.fn((event: Parameters<typeof sessionReducer>[1]) => { session = sessionReducer(session, event); });
  const render = () => screen(() => PhotoSolveFlow({ session, busy: false, readers, preview: false,
    photoStore: { ...storage.photos, url: async () => 'blob:photo' }, onEvent, onBack: () => {}, onManual: () => {}, onSettings: () => {} }));
  render(); runEffects();
  await vi.waitFor(() => expect(session.stage).toBe('problem_confirm'));
  const html = renderToStaticMarkup(render());
  expect(html).toContain(autoSolveVi.reasons.auth); expect(html).toContain(autoSolveVi.retry);
  expect(html).not.toContain('textarea'); expect(html).not.toContain(key); expect(session.solution).toBeUndefined();
  await storage.close();
});

it('retries the same stored photo after a mid-read outage and reaches solution without a Solve tap', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () => new Response(new Blob(['photo'], { type: 'image/png' }))));
  const outcome = await previewReaders().problem([]); outcome.spec!.uncertain = []; outcome.graphUncertain = [];
  const problem = vi.fn<Readers['problem']>().mockRejectedValueOnce({ code: 'offline' }).mockResolvedValue(outcome);
  const readers: Readers = { ...previewReaders(), onlineProblem: () => true, problem };
  const storage = createMemoryStorage(); const photoStore = { ...storage.photos, url: vi.fn(async () => 'blob:photo') };
  const photos = [{ id: 'retained-photo', page: 0, width: 1, height: 1 }];
  let session = sessionReducer(createSession('retry', ''), { type: 'problem_photos', photos });
  session = sessionReducer(session, { type: 'problem_read_request' });
  const onEvent = async (event: SessionEvent) => { session = sessionReducer(session, event); await storage.sessions.put(session); };
  const render = () => screen(() => PhotoSolveFlow({ session, busy: false, readers, preview: false,
    photoStore, onEvent, onBack: () => {}, onManual: () => {} }));
  render(); runEffects();
  await vi.waitFor(() => expect(session.autoSolve).toMatchObject({ kind: 'manual', reason: 'offline' }));
  expect(session.problemPhotos).toEqual(photos); expect(problem).toHaveBeenCalledOnce();
  button(render(), autoSolveVi.retry)();
  await vi.waitFor(() => expect(session.stage).toBe('problem_reading'));
  render(); runEffects();
  await vi.waitFor(() => expect(session.stage).toBe('solution'));
  expect(problem).toHaveBeenCalledTimes(2); expect(session.problemPhotos).toEqual(photos);
  expect((await storage.sessions.get(session.id))?.solution).toBeDefined();
  expect(session.specConfirmed).toBe(true); await storage.close();
});

it.each(['offline', 'no_key'] as const)('does not invoke the problem reader when unavailable: %s', async (reason) => {
  const storage = createMemoryStorage();
  const problem = vi.fn<Readers['problem']>();
  const readers = { ...previewReaders(), problem, onlineProblem: () => false, onlineReason: () => reason };
  let session = sessionReducer(createSession('unavailable', ''), { type: 'problem_photos', photos: [{ id: 'photo', page: 0, width: 1, height: 1 }] });
  const onManual = vi.fn(), onSettings = vi.fn();
  const photoStore = { ...storage.photos, url: async () => 'blob:photo' };
  const render = () => screen(() => PhotoSolveFlow({ session, busy: false, readers, preview: false, photoStore,
    onEvent: (event) => { session = sessionReducer(session, event); }, onBack: () => {}, onManual, onSettings }));
  render(); runEffects();
  await vi.waitFor(() => expect(session.autoSolve).toMatchObject({ kind: 'manual', reason }));
  expect(problem).not.toHaveBeenCalled();
  const html = renderToStaticMarkup(render()); expect(html).toContain(autoSolveVi.manual);
  if (reason === 'no_key') { button(render(), autoSolveVi.settings)(); expect(onSettings).toHaveBeenCalledOnce(); }
  const tree = render();
  const manualButton = find(tree, (node) => node.type === 'button' && Children.toArray(node.props.children).includes(autoSolveVi.manual));
  if (!isValidElement<{ onClick: () => void }>(manualButton)) throw new Error('Missing manual action');
  manualButton.props.onClick(); expect(onManual).toHaveBeenCalledOnce(); await storage.close();
});

it('cancels in-flight reading back to camera, preserves the durable photo and discards a late outcome', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(new Blob(['photo'], { type: 'image/png' }))));
  const outcome = await previewReaders().problem([]);
  let finish: ((value: typeof outcome) => void) | undefined;
  const problem = vi.fn<Readers['problem']>(() => new Promise((resolve) => { finish = resolve; }));
  const readers = { ...previewReaders(), onlineProblem: () => true, problem };
  const storage = createMemoryStorage(); const photoStore = { ...storage.photos, url: async () => 'blob:photo' };
  const photos = [{ id: 'photo', page: 0, width: 1, height: 1 }];
  let session = sessionReducer(createSession('cancel', ''), { type: 'problem_photos', photos });
  session = sessionReducer(session, { type: 'problem_read_request' });
  const onBack = vi.fn();
  const render = () => screen(() => PhotoSolveFlow({ session, busy: false, readers, preview: false, photoStore,
    onEvent: async (event) => { session = sessionReducer(session, event); await storage.sessions.put(session); }, onBack, onManual: () => {} }));
  render(); runEffects(); await vi.waitFor(() => expect(problem).toHaveBeenCalledOnce());
  const cancel = find(render(), (node) => node.type === 'button' && 'aria-label' in node.props && node.props['aria-label'] === autoSolveVi.cancel);
  if (!isValidElement<{ onClick: () => void }>(cancel)) throw new Error('Missing cancel');
  cancel.props.onClick(); await vi.waitFor(() => expect(onBack).toHaveBeenCalledOnce());
  finish!(outcome); await Promise.resolve();
  expect(session.solution).toBeUndefined(); expect(session.problemPhotos).toEqual(photos);
  expect((await storage.sessions.get(session.id))?.problemPhotos).toEqual(photos);
  await storage.close();
});

it('prefills edges and raw question while keeping all actions inside the confirmation form', async () => {
  const outcome = await previewReaders().problem([]);
  outcome.drafts[0]!.question!.rawText = 'Tìm đường đi từ A đến C';
  const onDone = vi.fn();
  const html = renderToStaticMarkup(createElement(ProblemEntryScreen, { outcome, photos: [], busy: false,
    runner: previewReaders().figure!, onBack: () => {}, onDone }));
  expect(html).toContain('Tìm đường đi từ A đến C'); expect(html).toContain('textarea');
  expect(html).toContain('A-B 3'); expect(html).toContain('Giải'); expect(onDone).not.toHaveBeenCalled();
});

it('restricts cloud CSP to the Gemini host and stores credentials only in Android encrypted preferences', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const csp = read('index.html').match(/connect-src ([^;]+)/)![1]!;
  expect(csp).toBe("'self' blob: data: https://generativelanguage.googleapis.com");
  expect(csp).not.toContain('*');
  const native = read('android/app/src/main/java/vn/mathtwin/app/MathTwinPlugin.kt');
  expect(native).toContain('EncryptedSharedPreferences.create'); expect(native).toContain('MasterKey.KeyScheme.AES256_GCM');
  expect(native).toContain('editor.remove("apiKey")');
  expect(read('android/app/src/main/AndroidManifest.xml')).toContain('android:allowBackup="false"');
});
