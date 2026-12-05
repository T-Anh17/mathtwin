import { Children, isValidElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ active: false, index: 0, slots: [] as unknown[], effects: [] as (() => void | (() => void))[] }));
const mocks = vi.hoisted(() => ({ permissions: vi.fn(), system: vi.fn(), file: vi.fn() }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react,
    useState: <Value,>(initial: Value | (() => Value)) => {
      if (!hooks.active) return react.useState(initial);
      const index = hooks.index++;
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => Value)() : initial;
      return [hooks.slots[index] as Value, (next: Value) => { hooks.slots[index] = next; }];
    },
    useRef: <Value,>(initial: Value) => {
      if (!hooks.active) return react.useRef(initial);
      const index = hooks.index++;
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
      return hooks.slots[index];
    },
    useEffect: (effect: () => void | (() => void), dependencies: unknown[]) => {
      if (!hooks.active) return react.useEffect(effect, dependencies);
      hooks.effects.push(effect);
    },
  };
});
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/camera', () => ({ Camera: { requestPermissions: mocks.permissions } }));
vi.mock('../src/capture.js', () => ({ captureImage: mocks.system, fileDataUrl: mocks.file }));
import { CameraScreen } from '../src/CameraScreen.js';
import type { CameraProps } from '../src/CameraScreen.js';
import { cameraVi as m } from '../src/camera.vi.js';

function element(tree: ReactNode, predicate: (props: Record<string, unknown>, type: unknown) => boolean): Record<string, unknown> {
  function visit(node: ReactNode): Record<string, unknown> | undefined {
    if (!isValidElement<Record<string, unknown> & { children?: ReactNode }>(node)) return;
    if (predicate(node.props, node.type)) return node.props;
    for (const child of Children.toArray(node.props.children)) { const result = visit(child); if (result) return result; }
  }
  const found = visit(tree); if (!found) throw new Error('Element missing'); return found;
}
const click = (tree: ReactNode, label: string) => (element(tree, (props, type) => type === 'button' && props['aria-label'] === label).onClick as () => void)();
let props: CameraProps;
let cleanups: (() => void)[];
let getUserMedia: ReturnType<typeof vi.fn>;
const image = 'data:image/jpeg;base64,AQID';
function render(): ReactNode {
  hooks.index = 0; hooks.active = true;
  try { return CameraScreen(props); } finally { hooks.active = false; }
}
function mount(video: HTMLVideoElement) {
  const tree = render();
  const ref = element(tree, (_props, type) => type === 'video').ref as { current: HTMLVideoElement | null }; ref.current = video;
  const effects = hooks.effects.splice(0);
  for (const effect of effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); }
}
beforeEach(() => {
  vi.clearAllMocks(); hooks.slots = []; hooks.effects = []; cleanups = [];
  props = { preview: false, busy: false, onPhotos: vi.fn(), onManualInput: vi.fn(), onNavigate: vi.fn() };
  mocks.permissions.mockResolvedValue({ camera: 'granted' }); mocks.system.mockResolvedValue(image); mocks.file.mockResolvedValue(image);
  getUserMedia = vi.fn().mockRejectedValue(new Error('denied'));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('FileReader', class { result = image; onload: (() => void) | undefined; readAsDataURL() { this.onload?.(); } });
});
afterEach(() => { cleanups.forEach((cleanup) => cleanup()); vi.unstubAllGlobals(); });
const video = () => Object.assign(new EventTarget(), { srcObject: null, videoWidth: 4096, videoHeight: 3072,
  play: vi.fn().mockResolvedValue(undefined) }) as unknown as HTMLVideoElement;

it('wires the actual shutter to system capture after getUserMedia is refused, without faking a native photo', async () => {
  mount(video()); await vi.waitFor(() => expect(renderToStaticMarkup(render())).toContain(m.fallback));
  const tree = render(); expect(renderToStaticMarkup(tree)).not.toContain(m.preview);
  expect(element(tree, (attributes, type) => type === 'button' && attributes['aria-label'] === m.capture).disabled).toBe(false);
  click(tree, m.capture);
  const [loaders, method] = vi.mocked(props.onPhotos).mock.calls[0]!;
  expect(await loaders[0]!()).toBe(image); expect(mocks.system).toHaveBeenCalledOnce();
  expect(typeof method === 'function' && method()).toBe('system');
});

it('uses a labelled local sample only in the web preview when camera access fails', async () => {
  props.preview = true; vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['photo'], { type: 'image/jpeg' }))));
  mount(video()); await vi.waitFor(() => expect(renderToStaticMarkup(render())).toContain(m.preview));
  const tree = render(); expect(renderToStaticMarkup(tree)).toContain(m.photo); click(tree, m.capture);
  const [loaders, method] = vi.mocked(props.onPhotos).mock.calls[0]!;
  expect(await loaders[0]!()).toBe(image); expect(method).toBe('preview'); expect(mocks.system).not.toHaveBeenCalled();
  expect(vi.mocked(fetch).mock.calls[0]![0]).toMatch(/bai-lam\.png/);
});

it('stops every live track from the CameraScreen effect cleanup', async () => {
  const stop = vi.fn();
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop, getCapabilities: () => ({}) });
  getUserMedia.mockResolvedValue({ getTracks: () => [track], getVideoTracks: () => [track] });
  const previewVideo = video(); mount(previewVideo);
  await vi.waitFor(() => expect(previewVideo.srcObject).not.toBeNull());
  cleanups.splice(0).forEach((cleanup) => cleanup());
  expect(stop).toHaveBeenCalledOnce(); expect(previewVideo.srcObject).toBeNull();
});

it('only renders a torch control when the live track advertises it', async () => {
  const applyConstraints = vi.fn().mockResolvedValue(undefined);
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn(), getCapabilities: () => ({ torch: true }), applyConstraints });
  getUserMedia.mockResolvedValue({ getTracks: () => [track], getVideoTracks: () => [track] });
  expect(renderToStaticMarkup(render())).not.toContain(m.torch); hooks.effects = []; mount(video());
  await vi.waitFor(() => expect(renderToStaticMarkup(render())).toContain(m.torch));
  click(render(), m.torch); await vi.waitFor(() => expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] }));
});

it('wires history, settings and fresh manual entry without a bottom navigation', () => {
  const tree = render(); const html = renderToStaticMarkup(tree);
  expect(html).not.toContain('bottom-nav'); expect(html).not.toMatch(/task\.from|e1\.w|review_ack/);
  click(tree, m.history); click(tree, m.settings); click(tree, m.manual);
  expect(props.onNavigate).toHaveBeenNthCalledWith(1, 'history'); expect(props.onNavigate).toHaveBeenNthCalledWith(2, 'settings');
  expect(props.onManualInput).toHaveBeenCalledOnce();
});

it('accepts multiple gallery files, resets the file input and measures them through the photo pipeline', async () => {
  const tree = render(); const input = element(tree, (attributes, type) => type === 'input' && attributes.type === 'file');
  const files = [new File(['one'], 'one.jpg', { type: 'image/jpeg' }), new File(['two'], 'two.png', { type: 'image/png' })];
  const currentTarget = { files, value: 'chosen' };
  (input.onChange as (event: { currentTarget: typeof currentTarget }) => void)({ currentTarget });
  expect(currentTarget.value).toBe('');
  const [loaders, method] = vi.mocked(props.onPhotos).mock.calls[0]!;
  expect(loaders).toHaveLength(2); expect(method).toBe('upload'); await Promise.all(loaders.map((load) => load()));
  expect(mocks.file).toHaveBeenNthCalledWith(1, files[0]); expect(mocks.file).toHaveBeenNthCalledWith(2, files[1]);
});
