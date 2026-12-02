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
import { HomeScreen } from '../src/HomeScreen.js';
import { PhotoActions } from '../src/PhotoActions.js';
import { SessionScreen } from '../src/SessionScreen.js';
import { SettingsScreen } from '../src/SettingsScreen.js';
import { WorkFlowScreen } from '../src/WorkFlowScreen.js';
import { captureImage } from '../src/capture.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';
import { productVi } from '../src/product-messages.vi.js';

function screen(render: () => ReactNode): ReactNode {
  hooks.index = 0; hooks.active = true;
  try { return render(); } finally { hooks.active = false; }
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

it('starts from Home with no models, saves a camera photo and enters confirmation without reading B', async () => {
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  const tree = render();
  const html = renderToStaticMarkup(tree);
  expect(html).not.toContain(productVi.missingReader);
  expect(html).toMatch(/class="btn btn-hero btn-block">/);
  camera.getPhoto.mockResolvedValue({ format: 'jpeg', base64String: 'AQID' });
  propsOf(tree, HomeScreen).onPhotos([captureImage]);
  await vi.waitFor(async () => expect(await storage.sessions.list()).toHaveLength(1));
  const next = propsOf(render(), SessionScreen).session;
  expect(next.stage).toBe('problem_confirm'); expect(next.problemPhotos).toHaveLength(1);
  expect((await storage.sessions.get(next.id))?.stage).toBe('problem_confirm');
  expect(camera.problem).not.toHaveBeenCalled(); expect(camera.text).not.toHaveBeenCalled();
  await storage.close();
});

it('cancels the camera on Home silently without saving an empty session or displaying an alert', async () => {
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  camera.getPhoto.mockRejectedValue(new Error('User cancelled photos app'));
  propsOf(render(), HomeScreen).onPhotos([captureImage]);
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
  propsOf(render(), PhotoActions).onPhotos([captureImage]);
  await vi.waitFor(() => { expect(camera.cleanup).toHaveBeenCalledOnce(); expect(propsOf(render(), PhotoActions).disabled).toBe(false); });
  expect(renderToStaticMarkup(render())).not.toContain('role="alert"'); expect(onEvent).not.toHaveBeenCalled();
  await storage.close();
});

it('wires the settings switch to persistent developer mode and restores it on the next app start', async () => {
  let saved: string | null = null;
  vi.stubGlobal('localStorage', { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } });
  const storage = createMemoryStorage();
  const render = () => screen(() => App({ sessionStore: storage.sessions, photoStore: storage.photos }));
  propsOf(render(), HomeScreen).onNavigate('settings');
  expect(propsOf(render(), SettingsScreen).developerMode).toBe(false);
  propsOf(render(), SettingsScreen).onDeveloperMode?.(true);
  expect(saved).toBe('true'); expect(propsOf(render(), SettingsScreen).developerMode).toBe(true);
  hooks.slots = [];
  propsOf(render(), HomeScreen).onNavigate('settings');
  expect(propsOf(render(), SettingsScreen).developerMode).toBe(true);
  propsOf(render(), SettingsScreen).onDeveloperMode?.(false);
  expect(saved).toBe('false'); expect(propsOf(render(), SettingsScreen).developerMode).toBe(false);
  await storage.close();
});
