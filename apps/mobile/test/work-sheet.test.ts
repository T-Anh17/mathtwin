import { Children, createElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ active: false, index: 0, slots: [] as unknown[], effects: [] as (() => void)[] }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  const mocked = { ...react,
    useState: <T,>(initial: T | (() => T)) => {
      if (!hooks.active) return react.useState(initial);
      const index = hooks.index++;
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [hooks.slots[index] as T, (next: T | ((old: T) => T)) => {
        hooks.slots[index] = typeof next === 'function' ? (next as (old: T) => T)(hooks.slots[index] as T) : next;
      }];
    },
    useRef: <T,>(initial: T) => {
      if (!hooks.active) return react.useRef(initial);
      const index = hooks.index++;
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
      return hooks.slots[index];
    },
    useEffect: (effect: () => void, deps: unknown[]) => {
      if (!hooks.active) return react.useEffect(effect, deps);
      const index = hooks.index++, old = hooks.slots[index] as unknown[] | undefined;
      if (!old || deps.some((dep, i) => !Object.is(dep, old[i]))) hooks.effects.push(effect);
      hooks.slots[index] = deps;
    },
  };
  return { ...mocked, default: { ...react, useState: mocked.useState } };
});
const io = vi.hoisted(() => ({ save: vi.fn(), read: vi.fn() }));
vi.mock('../src/capture.js', async (original) => ({ ...await original<typeof import('../src/capture.js')>(), savePhoto: io.save }));
vi.mock('../src/flow/work-reading.js', async (original) => ({ ...await original<typeof import('../src/flow/work-reading.js')>(), readWorkPages: io.read }));
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { resultView, workResultSteps } from '../src/flow/view.js';
import { RegionPicker, WorkFlowScreen } from '../src/WorkFlowScreen.js';
import { WorkScreen } from '../src/WorkScreen.js';
import { WorkPhoto, WorkSheet } from '../src/WorkSheet.js';
import { CameraScreen } from '../src/CameraScreen.js';
import { ResultScreen } from '../src/ResultScreen.js';
import { workVi as m } from '../src/work.vi.js';
import { cameraVi } from '../src/camera.vi.js';
import { emptyProductActions } from '../src/sample-data.js';
import type { ProblemSpec } from '@mathtwin/core';
import type { WorkLine } from '@mathtwin/work';
import type { Session, SessionEvent } from '../src/flow/types.js';
import type { readWorkPages } from '../src/flow/work-reading.js';

function screen(render: () => ReactNode) {
  hooks.index = 0; hooks.active = true;
  try { return render(); } finally { hooks.active = false; }
}
function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<{ children?: ReactNode }>(tree)) return [];
  return [tree as ReactElement<Record<string, unknown>>, ...Children.toArray(tree.props.children).flatMap(nodes)];
}
function button(tree: ReactNode, label: string) {
  const node = nodes(tree).find((node) => node.type === 'button' && (node.props['aria-label'] === label || node.props.children === label
    || Array.isArray(node.props.children) && node.props.children.includes(label)));
  if (!node) throw new Error(`Missing button: ${label}`);
  return node;
}
const click = (tree: ReactNode, label: string) => (button(tree, label).props.onClick as () => void)();
function propsOf<T>(tree: ReactNode, component: (props: T) => ReactNode): T {
  const node = nodes(tree).find((node) => node.type === component);
  if (!node) throw new Error('Missing component');
  return node.props as T;
}
const noop = () => {};
const spec: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'v1', label: 'A' }, { id: 'v2', label: 'B' }],
  edges: [{ id: 'e1', u: 'v1', v: 'v2', w: 7 }] }, task: { type: 'elements' }, questionFormat: 'tu_luan' };
const ref = (page: number) => ({ id: `work-${page}`, width: 1000, height: 1800, page });
const photos = [{ image: 'blob:page-0', width: 1000, height: 1800 }, { image: 'blob:page-1', width: 1000, height: 1800 }];
function line(index: number, text: string, page = 0, conf = 1): WorkLine {
  return { index, text, page, conf, alternatives: [], region: 'solution', box: [40, 200 + index * 100, 950, 250 + index * 100] };
}
function captured() {
  const solved = reduce(createSession('work-sheet', ''), { type: 'manual_spec', spec });
  return reduce(solved, { type: 'work_capture', source: 'photo' });
}
function graded(lines: WorkLine[]): Session {
  return reduce(reduce(captured(), { type: 'work_photos', photos: [ref(0), ref(1)] }), { type: 'work_read', lines, ms: 10 });
}
beforeEach(() => {
  hooks.index = 0; hooks.slots = []; hooks.effects = []; hooks.active = false;
  io.save.mockReset().mockImplementation(async (_store, _data, page: number) => ref(page)); io.read.mockReset();
});

it('keeps every captured page on the same live camera and reads only after choosing to finish adding pages', async () => {
  let session = captured();
  const events: SessionEvent[] = [];
  const onEvent = vi.fn((event: SessionEvent) => { events.push(event); session = reduce(session, event); });
  const store = { put: vi.fn(), remove: vi.fn(), url: vi.fn().mockResolvedValue('blob:photo') };
  const render = () => screen(() => WorkFlowScreen({ session, busy: false, readerReady: true, photoStore: store, onEvent, onBack: noop }));
  let camera = propsOf(render(), CameraScreen);
  camera.onPhotos([async () => 'page 0', async () => 'page 1']);
  await vi.waitFor(() => expect(io.save).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(propsOf(render(), CameraScreen).busy).toBe(false));
  expect(session.stage).toBe('work_capture'); expect(session.workPhotos).toHaveLength(2);
  expect(events.every((e) => e.type === 'work_capture_photos')).toBe(true);
  camera = propsOf(render(), CameraScreen); expect(camera.pageCount).toBe(2);
  const html = renderToStaticMarkup(createElement(CameraScreen, camera));
  expect(html).toContain(cameraVi.addPage); expect(html).toContain(cameraVi.readWork(2));
  expect(html).not.toContain(cameraVi.samePhoto);
  // Reorder and delete before reading; every operation uses the current photo references.
  click(camera.workPages, m.down);
  await vi.waitFor(() => expect(propsOf(render(), CameraScreen).busy).toBe(false));
  expect(session.workPhotos.map((p) => p.id)).toEqual(['work-1', 'work-0']);
  camera = propsOf(render(), CameraScreen); click(camera.workPages, m.remove);
  await vi.waitFor(() => expect(propsOf(render(), CameraScreen).busy).toBe(false));
  expect(session.workPhotos.map((p) => p.id)).toEqual(['work-0']);
  propsOf(render(), CameraScreen).onReadWork!();
  await vi.waitFor(() => expect(session.stage).toBe('work_reading'));
  expect(session.workPhotos).toHaveLength(1);
});

it('shows actual page progress over the current work photo and aborts without dropping any pages', async () => {
  const session = reduce(captured(), { type: 'work_photos', photos: [ref(0), ref(1)] });
  let readingSignal: AbortSignal | undefined;
  io.read.mockImplementation(async (options: Parameters<typeof readWorkPages>[0]) => {
    readingSignal = options.signal; options.progress(1);
    await new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  });
  const onBack = vi.fn(), onEvent = vi.fn();
  const store = { put: vi.fn(), remove: vi.fn(), url: vi.fn().mockImplementation(async (id: string) => `blob:${id}`) };
  const readers = { problem: vi.fn(), text: { engine: 'fake', readLines: vi.fn() } };
  const render = () => screen(() => WorkFlowScreen({ session, busy: false, readers, readerReady: true, photoStore: store, onEvent, onBack }));
  render(); hooks.effects.splice(0).forEach((effect) => effect());
  await vi.waitFor(() => expect(io.read).toHaveBeenCalledOnce());
  const sheet = propsOf(render(), WorkSheet);
  expect(sheet.reading).toBe(true); expect(sheet.page).toBe(1); expect(sheet.title).toBe(m.readingTitle(1, 2));
  expect(renderToStaticMarkup(createElement(WorkSheet, sheet))).toContain('scan-line');
  sheet.onBack(); expect(onBack).toHaveBeenCalledOnce(); expect(readingSignal?.aborted).toBe(true);
  expect(session.workPhotos).toHaveLength(2); expect(onEvent).not.toHaveBeenCalled();
});

it('shows the first wrong line on its own page, three tutor rows and checked/wrong/later steps', () => {
  const session = graded([line(0, 'Đồ thị có 2 đỉnh.'), line(1, 'Đồ thị có 9 cạnh.', 1), line(2, 'Bậc của A là 1.', 1)]);
  const data = resultView(session); expect(data.verdict).toBe('sai');
  if (data.verdict !== 'sai') throw new Error('Expected SAI');
  const steps = workResultSteps(session);
  expect(steps.map((s) => s.status)).toEqual(['ok', 'bad', 'later']);
  const html = renderToStaticMarkup(createElement(ResultScreen, { state: 'du-lieu', data, steps, pages: photos, actions: emptyProductActions, onBack: noop }));
  expect(html).toContain('href="blob:page-1"'); expect(html).toContain('photo-mark mark-wrong'); expect(html).toContain(m.wrongHere);
  for (const label of [m.written, m.whyWrong, m.correctStep]) expect(html).toContain(label);
  expect(data.written).toBe('Đồ thị có 9 cạnh.'); expect(data.correction).toContain('1');
  const allowed = new Set(JSON.stringify(session.workGrade!.result.facts).match(/\d+(?:\.\d+)?/g));
  for (const number of [data.reason, data.correction].join(' ').match(/\d+(?:\.\d+)?/g) ?? []) expect(allowed.has(number)).toBe(true);
  expect(html).not.toMatch(/\bv1\b|\bv2\b|\be1\b/);
  expect(html).toContain('step-ok'); expect(html).toContain('step-bad'); expect(html).toContain('step-later');
  expect(html.indexOf('class="fix"')).toBeLessThan(html.indexOf('work-result-steps'));
  expect(html).toContain(m.correctSolution); expect(html).toContain(`aria-label="${m.retake}"`);
});

it('opens uncertain reading directly in one quick review sheet, with amber evidence and no wrong verdict', () => {
  const session = graded([line(0, 'Đồ thị có 9 đỉnh.', 1, .2)]);
  expect(session.stage).toBe('work_review'); expect(resultView(session).verdict).toBe('can_xac_nhan');
  const html = renderToStaticMarkup(createElement(WorkScreen, { spec, initialLines: session.workLines, grade: session.workGrade!, pages: photos,
    onBack: noop, onAnswers: noop, onAcknowledge: noop, autoReview: true }));
  expect(html).toContain(m.quickCount(1)); expect(html).toContain('mark-unsure'); expect(html).toContain('blob:page-1');
  expect(html).not.toContain('mark-wrong'); expect(html).not.toContain(m.wrongHere); expect(html).not.toContain('>ĐÚNG<');
  expect(html).toContain(m.quickSubmit(1));
});

it('hides Em viết without source text rather than substituting the tutor message', () => {
  const data = resultView(graded([line(0, 'Đồ thị có 9 đỉnh.')]));
  if (data.verdict !== 'sai') throw new Error('Expected wrong result');
  delete data.written; delete data.readingCheck;
  const render = () => renderToStaticMarkup(createElement(ResultScreen, { state: 'du-lieu', data, actions: emptyProductActions, onBack: noop }));
  expect(render()).not.toContain(m.written); expect(render()).toContain(m.whyWrong); expect(render()).toContain(m.correctStep);
  data.written = '  ';
  expect(render()).not.toContain(m.written);
});

it('cannot display photo correctness until review_ack and invalidates it after editing', () => {
  let session = graded([line(0, 'Đồ thị có 2 đỉnh.')]);
  const html = () => renderToStaticMarkup(createElement(WorkFlowScreen, { session, busy: false, onEvent: noop, onBack: noop }));
  expect(resultView(session).verdict).toBe('can_xac_nhan'); expect(html()).not.toContain('>ĐÚNG<'); expect(html()).toContain(m.ack);
  session = reduce(session, { type: 'review_ack' });
  expect(html()).toContain('>ĐÚNG<'); expect(workResultSteps(session).every((s) => s.status === 'ok')).toBe(true);
  session = reduce(session, { type: 'work_answers', answers: [{ line: 0, text: 'Đồ thị có 3 đỉnh.' }] });
  expect(session.reviewAcknowledged).toBe(false); expect(html()).not.toContain('>ĐÚNG<');
});

it('renders missing evidence neutrally and preserves retake/add/manual routes', () => {
  const data = resultView(graded([])); expect(data.verdict).toBe('khong_du_can_cu');
  if (data.verdict !== 'khong_du_can_cu') throw new Error('Expected insufficient evidence');
  const html = renderToStaticMarkup(createElement(ResultScreen, { state: 'loi', data, pages: photos, actions: emptyProductActions, onBack: noop }));
  expect(html).toContain('v-none'); expect(html).not.toContain('mark-wrong'); expect(html).not.toContain('class="fix"');
  expect(html).toContain('Thêm trang bài làm'); expect(html).toContain('Gõ tay bài làm');
});

it('does not invent a box or label when location is absent or invalid; scales real boxes with the source image', () => {
  const html = renderToStaticMarkup(createElement(WorkPhoto, { photo: photos[0]!, marks: [{ page: 0, box: [100, 200, 700, 300] }] }));
  expect(html).toContain('x="100" y="360" width="600" height="180"');
  const bottom = renderToStaticMarkup(createElement(WorkPhoto, { photo: photos[0]!, marks: [{ page: 0, box: [100, 900, 900, 1000] }] }));
  expect(bottom).toContain('viewBox="0 1270 1000 880"');
  // At 375 px wide, even the end of the marked row is above the sheet's y = 250.
  expect((1800 - 1270) * 375 / 1000).toBeLessThan(250);
  const missing = renderToStaticMarkup(createElement(WorkSheet, { pages: photos, title: m.capture, onBack: noop,
    marks: [{ page: 0, box: [900, 200, 100, 300] }], children: null }));
  expect(missing).not.toContain('<rect'); expect(missing).not.toContain(m.wrongHere);
});

it('keeps region and missing-line checks before any result, in a photo-backed sheet', async () => {
  let session = reduce(captured(), { type: 'work_photos', photos: [ref(0)] });
  session = reduce(session, { type: 'work_page', reading: { page: 0, raw: [], lines: [], ms: 1, needsRegion: true, inspected: true, suggestedRegion: [0, 200, 1000, 900] } });
  session = reduce(session, { type: 'work_read', lines: [], ms: 1 });
  expect(session.stage).toBe('work_reading');
  const store = { put: vi.fn(), remove: vi.fn(), url: vi.fn().mockResolvedValue('blob:work') };
  const render = () => screen(() => WorkFlowScreen({ session, busy: false, photoStore: store, onEvent: noop, onBack: noop }));
  render(); hooks.effects.splice(0).forEach((effect) => effect());
  await vi.waitFor(() => expect(propsOf(render(), RegionPicker).suggestedRegion).toEqual([0, 200, 1000, 900]));
  expect(propsOf(render(), WorkSheet).pages).toHaveLength(1); expect(resultView(session).verdict).toBe('can_xac_nhan');
});

it('keeps result footer actions and the no-photo back action reachable', () => {
  const data = resultView(reduce(graded([line(0, 'Đồ thị có 2 đỉnh.')]), { type: 'review_ack' }));
  if (data.verdict !== 'dung') throw new Error('Expected DUNG');
  const actions = { ...emptyProductActions, onRetake: vi.fn(), onSolution: vi.fn() };
  const result = screen(() => ResultScreen({ state: 'rong', data, pages: photos, actions, onBack: noop }));
  const footer = propsOf(result, WorkSheet).footer;
  click(footer, m.retake); click(footer, m.correctSolution);
  expect(actions.onRetake).toHaveBeenCalledOnce(); expect(actions.onSolution).toHaveBeenCalledOnce();
  hooks.slots = [];
  const onBack = vi.fn();
  const sheet = screen(() => WorkSheet({ pages: [], title: m.capture, onBack, children: null }));
  click(sheet, m.back); expect(onBack).toHaveBeenCalledOnce();
});

it('keeps save errors visible while an uncertain reading opens directly in quick review', () => {
  const session = graded([line(0, 'Đồ thị có 9 đỉnh.', 1, .2)]);
  const html = renderToStaticMarkup(createElement(WorkScreen, { spec, initialLines: session.workLines, grade: session.workGrade!, pages: photos,
    onBack: noop, onAnswers: noop, autoReview: true, notice: createElement('p', { role: 'alert' }, 'Không lưu được bài') }));
  expect(html).toContain('v-confirm'); expect(html).toContain('CẦN XÁC NHẬN'); expect(html).toContain('role="alert"');
  expect(html).toContain('Không lưu được bài');
});

it('keeps fixed footer, readable photo marks, scrollable sheet and reduced-motion behavior', () => {
  const workCss = readFileSync(new URL('../src/work.css', import.meta.url), 'utf8');
  const solutionCss = readFileSync(new URL('../src/solution.css', import.meta.url), 'utf8');
  const readingCss = readFileSync(new URL('../src/photo-solve.css', import.meta.url), 'utf8');
  expect(workCss).toContain('top: 250px'); expect(workCss).toContain('.step-later { opacity: .45; }');
  expect(workCss).toContain('stroke: var(--error-strong)'); expect(workCss).toContain('stroke: var(--warning)');
  expect(solutionCss).toContain('overflow: auto; overscroll-behavior: contain');
  expect(solutionCss).toContain('.sticky-actions { position: static; flex-shrink: 0;');
  expect(solutionCss).toContain('animation: none; transition: none;');
  expect(readingCss).toContain('prefers-reduced-motion: reduce');
});
