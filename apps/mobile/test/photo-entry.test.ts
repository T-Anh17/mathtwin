import { Children, isValidElement } from 'react';
import type { JSXElementConstructor, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Drive the screen callbacks and state without adding a DOM dependency. Child components
// render through React normally; only the screen under test uses these state/ref slots.
const hooks = vi.hoisted(() => ({ active: false, index: 0, slots: [] as unknown[] }));
const camera = vi.hoisted(() => ({ getPhoto: vi.fn(), cleanup: vi.fn(), problem: vi.fn(), text: vi.fn() }));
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
    useEffect: (...args: Parameters<typeof react.useEffect>) => { if (!hooks.active) react.useEffect(...args); },
  };
});
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/camera', () => ({ Camera: { getPhoto: camera.getPhoto }, CameraSource: { Camera: 'CAMERA' }, CameraResultType: { Base64: 'base64' } }));
vi.mock('../src/native.js', () => ({ mobile: { cleanupCameraTempFiles: camera.cleanup }, transport: { post: vi.fn() } }));
vi.mock('../src/problem-readers.js', () => ({ nativeProblemReaders: () => ({
  problem: camera.problem, text: { engine: 'test', read: camera.text },
}) }));
vi.mock('../src/images.js', async (original) => ({ ...await original<typeof import('../src/images.js')>(),
  decodeImage: async () => ({ original: { width: 1, height: 1, pixels: new Uint8Array(4) } }),
}));

import { App } from '../src/App.js';
import { CameraScreen } from '../src/CameraScreen.js';
import { PhotoActions } from '../src/PhotoActions.js';
import { SessionScreen } from '../src/SessionScreen.js';
import { SettingsScreen } from '../src/SettingsScreen.js';
import { WorkFlowScreen } from '../src/WorkFlowScreen.js';
import { captureImage } from '../src/capture.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';
import { historyItem } from '../src/flow/history.js';
import { productVi } from '../src/product-messages.vi.js';
import { cameraVi } from '../src/camera.vi.js';
import { ProblemEntryScreen } from '../src/ProblemEntryScreen.js';
import { ProblemConfirmScreen } from '../src/ProblemConfirmScreen.js';
import { HistoryScreen } from '../src/SecondaryScreens.js';
import { Topbar } from '../src/product-ui.js';
import { ProblemFlowScreen } from '../src/ProblemFlowScreen.js';

function screen(render: () => ReactNode): ReactNode {
  hooks.index = 0; hooks.active = true;
  try { return render(); } finally { hooks.active = false; }
}
function component(render: () => ReactNode): ReactNode {
  const previous = hooks.slots; hooks.slots = [];
  try { return screen(render); } finally { hooks.slots = previous; }
}
function propsOf<P>(tree: ReactNode, type: JSXElementConstructor<P>): P {
  function visit(node: ReactNode): P | undefined {
    if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
    if (node.type === type) return node.props as P;
    for (const child of Children.toArray(node.props.children)) { const found = visit(child); if (found) return found; }
    return undefined;
  }
  const props = visit(tree); if (!props) throw new Error('Screen component missing'); return props;
}
beforeEach(() => {
  hooks.slots = []; hooks.active = false; hooks.index = 0;
  vi.resetAllMocks(); camera.cleanup.mockResolvedValue(undefined);
  vi.stubGlobal('localStorage', { getItem: () => null });
});
afterEach(() => vi.unstubAllGlobals());

it('starts at the camera without BottomNav or models, saves the full photo and measured capture metadata', async () => {
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  const tree = render();
  const html = renderToStaticMarkup(tree);
  expect(html).not.toContain(productVi.missingReader);
  expect(html).toContain('class="cam"'); expect(html).not.toContain('bottom-nav');
  expect(html).toContain(cameraVi.hint);
  camera.getPhoto.mockResolvedValue({ format: 'jpeg', base64String: 'AQID' });
  propsOf(tree, CameraScreen).onPhotos([captureImage], () => 'system');
  await vi.waitFor(async () => expect(await storage.sessions.list()).toHaveLength(1));
  const next = propsOf(render(), SessionScreen).session;
  expect(next.stage).toBe('problem_confirm'); expect(next.problemPhotos).toHaveLength(1);
  expect((await storage.sessions.get(next.id))?.stage).toBe('problem_confirm');
  expect(next.capture).toEqual({ width: 1, height: 1, method: 'system' });
  expect((await storage.sessions.get(next.id))?.capture).toEqual(next.capture);
  expect(camera.problem).not.toHaveBeenCalled(); expect(camera.text).not.toHaveBeenCalled();
  await storage.close();
});

it('cancels the camera on Home silently without saving an empty session or displaying an alert', async () => {
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  camera.getPhoto.mockRejectedValue(new Error('User cancelled photos app'));
  propsOf(render(), CameraScreen).onPhotos([captureImage], 'system');
  await vi.waitFor(() => {
    expect(camera.cleanup).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(render())).toContain('aria-busy="false"');
  });
  expect(renderToStaticMarkup(render())).not.toContain('role="alert"');
  expect(await storage.sessions.list()).toEqual([]);
  await storage.close();
});

it('cancels the camera on the work screen silently and preserves its photos', async () => {
  const storage = createMemoryStorage();
  const confirmed = sessionReducer(createSession('work', ''), { type: 'manual_spec', spec: {
    graph: { directed: false, vertices: [{ id: 'A', label: 'A' }], edges: [] },
    task: { type: 'elements' }, questionFormat: 'tu_luan',
  } });
  const session = sessionReducer(confirmed, { type: 'work_capture', source: 'photo' });
  const onEvent = vi.fn();
  const render = () => screen(() => WorkFlowScreen({ session, busy: false, photoStore: storage.photos, onEvent, onBack: () => {} }));
  camera.getPhoto.mockRejectedValue(new Error('User cancelled photos app'));
  propsOf(render(), CameraScreen).onPhotos([captureImage]);
  await vi.waitFor(() => { expect(camera.cleanup).toHaveBeenCalledOnce(); expect(propsOf(render(), CameraScreen).busy).toBe(false); });
  expect(renderToStaticMarkup(render())).not.toContain('role="alert"'); expect(onEvent).not.toHaveBeenCalled();
  await storage.close();
});

it('wires the settings switch to persistent developer mode and restores it on the next app start', async () => {
  let saved: string | null = null;
  vi.stubGlobal('localStorage', { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } });
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  propsOf(render(), CameraScreen).onNavigate('settings');
  expect(propsOf(render(), SettingsScreen).developerMode).toBe(false);
  propsOf(render(), SettingsScreen).onDeveloperMode?.(true);
  expect(saved).toBe('true'); expect(propsOf(render(), SettingsScreen).developerMode).toBe(true);
  hooks.slots = [];
  propsOf(render(), CameraScreen).onNavigate('settings');
  expect(propsOf(render(), SettingsScreen).developerMode).toBe(true);
  propsOf(render(), SettingsScreen).onDeveloperMode?.(false);
  expect(saved).toBe('false'); expect(propsOf(render(), SettingsScreen).developerMode).toBe(false);
  await storage.close();
});

it('opens a fresh empty manual entry from the camera even after another session', async () => {
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  propsOf(render(), CameraScreen).onPhotos([async () => 'data:image/png;base64,AQID'], 'upload');
  await vi.waitFor(async () => expect(await storage.sessions.list()).toHaveLength(1));
  const previous = propsOf(render(), SessionScreen).session;
  propsOf(render(), SessionScreen).onBack();
  propsOf(render(), CameraScreen).onManualInput();
  await vi.waitFor(async () => expect(await storage.sessions.list()).toHaveLength(2));
  const entry = propsOf(render(), SessionScreen);
  expect(entry.session.id).not.toBe(previous.id); expect(entry.session.specSource).toBe('manual');
  expect(entry.session.spec).toBeUndefined(); expect(entry.session.problemPhotos).toEqual([]);
  const flow = component(() => SessionScreen(entry));
  const problem = propsOf(flow, ProblemFlowScreen);
  const confirmation = propsOf(component(() => ProblemFlowScreen(problem)), ProblemConfirmScreen);
  const manual = propsOf(ProblemConfirmScreen(confirmation), ProblemEntryScreen);
  expect(manual.initialSpec).toBeUndefined(); expect(manual.photos).toEqual([]);
  await storage.close();
});

it.each(['history', 'settings'] as const)('opens %s without BottomNav and returns to the camera', async (page) => {
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  propsOf(render(), CameraScreen).onNavigate(page);
  const tree = render();
  expect(renderToStaticMarkup(tree)).not.toContain('bottom-nav');
  const secondary = page === 'history' ? HistoryScreen(propsOf(tree, HistoryScreen))
    : component(() => SettingsScreen(propsOf(tree, SettingsScreen)));
  propsOf(secondary, Topbar).onBack();
  expect(propsOf(render(), CameraScreen)).toBeDefined();
  await storage.close();
});

it('10.3 returns from a solution reopened in history to the camera for a new problem', async () => {
  const storage = createMemoryStorage();
  const saved = sessionReducer(createSession('history-solution', '2026-12-05T00:00:00Z'), { type: 'manual_spec', spec: {
    graph: { directed: false, vertices: [{ id: 'A', label: 'A' }], edges: [] }, task: { type: 'elements' }, questionFormat: 'tu_luan',
  } });
  await storage.sessions.put(saved);
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  propsOf(render(), CameraScreen).onNavigate('history');
  propsOf(render(), HistoryScreen).onOpenHistory(historyItem(saved));
  await vi.waitFor(() => expect(propsOf(render(), SessionScreen).session.stage).toBe('solution'));
  propsOf(render(), SessionScreen).onBack();
  expect(propsOf(render(), CameraScreen)).toBeDefined();
  expect((await storage.sessions.get(saved.id))?.stage).toBe('solution');
  await storage.close();
});
