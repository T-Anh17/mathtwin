import { Children, createElement, isValidElement } from 'react';
import type { ChangeEvent, PointerEvent, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ active: false, index: 0, slots: [] as unknown[], effects: [] as (() => void)[] }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react,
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
});
import { AssumptionChoices, SolutionGraph, SolutionScreen, SolutionSteps } from '../src/SolutionScreen.js';
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { previewReaders } from '../src/preview-readers.js';
import { solutionVi as m } from '../src/solution.vi.js';
import { CameraScreen } from '../src/CameraScreen.js';
import { WorkFlowScreen } from '../src/WorkFlowScreen.js';
import { cameraVi } from '../src/camera.vi.js';

function screen(render: () => ReactNode) {
  hooks.index = 0; hooks.active = true;
  try { return render(); } finally { hooks.active = false; }
}
function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<{ children?: ReactNode }>(tree)) return [];
  return [tree as ReactElement<Record<string, unknown>>, ...Children.toArray(tree.props.children).flatMap(nodes)];
}
function find(tree: ReactNode, predicate: (p: Record<string, unknown>, type: unknown) => boolean) {
  const node = nodes(tree).find((node) => predicate(node.props, node.type));
  if (!node) throw new Error('Missing element');
  return node;
}
const click = (node: ReactElement<Record<string, unknown>>) => (node.props.onClick as () => void)();
const button = (tree: ReactNode, label: string) => find(tree, (p, type) => type === 'button' && (p['aria-label'] === label || p.children === label || (Array.isArray(p.children) && p.children.includes(label))));
const photo = { id: 'photo', width: 1000, height: 900, page: 0 };
async function solved(assumed = false) {
  const outcome = await previewReaders().problem([]);
  outcome.spec!.uncertain = assumed ? [{ item: 'e1.w', candidates: [3, 8] }] : []; outcome.graphUncertain = [];
  return reduce({ ...createSession('sheet', ''), stage: 'problem_reading', problemPhotos: [photo] }, { type: 'auto_solved', outcome, ms: 1 });
}
beforeEach(() => { hooks.index = 0; hooks.slots = []; hooks.effects = []; hooks.active = false; });

it('opens a single confirmation sheet from Grade and only continues after every assumption is confirmed', async () => {
  let session = await solved(true);
  const onWork = vi.fn(), onEvent = vi.fn((event) => { session = reduce(session, event); });
  const render = () => screen(() => SolutionScreen({ session, busy: false, onBack: () => {}, onWork, onEvent }));
  expect(button(render(), m.grade).props.disabled).toBe(false);
  click(button(render(), m.grade));
  expect(onWork).not.toHaveBeenCalled();
  expect(find(render(), (p) => p.role === 'dialog').props['aria-label']).toBe(m.confirmTitle);
  expect(button(render(), m.continue).props.disabled).toBe(true);
  click(button(render(), m.continue)); expect(onWork).not.toHaveBeenCalled();
  let choices = AssumptionChoices({ session, busy: false, onEvent })!;
  click(button(choices, '8'));
  expect(session.stage).toBe('solution'); expect(session.solution?.answer).toMatchObject({ length: 10 });
  choices = AssumptionChoices({ session, busy: false, onEvent })!;
  expect(button(choices, '8').props['aria-pressed']).toBe(true);
  click(button(choices, m.confirm));
  expect(session.specConfirmed).toBe(true); expect(button(render(), m.continue).props.disabled).toBe(false);
  click(button(render(), m.continue)); expect(onWork).toHaveBeenCalledExactlyOnceWith('photo');
});

it('shows one Confirm-all button only when several values are pending, and it unlocks grading', async () => {
  const one = await solved(true);
  expect(nodes(AssumptionChoices({ session: one, busy: false, onEvent: () => {} })).some((n) => n.props.className?.toString().includes('assumption-all'))).toBe(false);
  const outcome = await previewReaders().problem([]);
  outcome.spec!.uncertain = [{ item: 'e1.w', candidates: [3, 8] }, { item: 'e2.w', candidates: [2, 4] }]; outcome.graphUncertain = [];
  let session = reduce({ ...createSession('all', ''), stage: 'problem_reading', problemPhotos: [photo] }, { type: 'auto_solved', outcome, ms: 1 });
  const onEvent = vi.fn((event) => { session = reduce(session, event); });
  click(button(AssumptionChoices({ session, busy: false, onEvent })!, m.confirmAll(2)));
  expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: 'assumption_confirm_all' });
  expect(session).toMatchObject({ specConfirmed: true, assumed: [] });
  expect(button(AssumptionChoices({ session: { ...session, assumed: [{ item: 'e1.w', used: 3, alternatives: [8] }, { item: 'e2.w', used: 2, alternatives: [4] }] }, busy: true, onEvent })!, m.confirmAll(2)).props.disabled).toBe(true);
});

it('certain solutions go straight from Grade to the work camera; new problem returns to camera', async () => {
  const session = await solved(), onWork = vi.fn(), onBack = vi.fn();
  const render = () => screen(() => SolutionScreen({ session, busy: false, onBack, onWork }));
  click(button(render(), m.grade)); expect(onWork).toHaveBeenCalledExactlyOnceWith('photo');
  click(button(render(), m.newProblem)); expect(onBack).toHaveBeenCalledOnce();
  expect(nodes(render()).some((n) => n.props.role === 'dialog')).toBe(false);
});

it('supports three sheet positions by drag, button, and keyboard without toggling twice after a drag', async () => {
  const session = await solved();
  const render = () => screen(() => SolutionScreen({ session, busy: false, onBack: () => {}, onWork: () => {} }));
  const snap = () => find(render(), (p) => p['data-snap'] !== undefined).props['data-snap'];
  const drag = (from: number, to: number) => {
    const grip = button(render(), m.expand);
    (grip.props.onPointerDown as (e: PointerEvent) => void)({ clientY: from, pointerId: 1, currentTarget: { setPointerCapture: () => {} } } as unknown as PointerEvent);
    (grip.props.onPointerUp as (e: PointerEvent) => void)({ clientY: to, preventDefault: () => {} } as PointerEvent);
    click(grip);
  };
  expect(snap()).toBe(1); drag(160, 80); expect(snap()).toBe(0);
  drag(30, 160); expect(snap()).toBe(1); drag(160, 310); expect(snap()).toBe(2);
  (button(render(), m.expand).props.onKeyDown as (e: { key: string; preventDefault: () => void }) => void)({ key: 'ArrowUp', preventDefault: () => {} });
  expect(snap()).toBe(1); click(button(render(), m.expand)); expect(snap()).toBe(0);
});

it('loads original photos, opens fullscreen, zooms up to four times, and closes via Escape', async () => {
  const session = await solved(), photoStore = { put: vi.fn(), remove: vi.fn(), url: vi.fn().mockResolvedValue('blob:original') };
  const render = () => screen(() => SolutionScreen({ session, busy: false, onBack: () => {}, onWork: () => {}, photoStore }));
  render(); hooks.effects.splice(0).forEach((effect) => effect());
  await vi.waitFor(() => expect(renderToStaticMarkup(render())).toContain('src="blob:original"'));
  const tree = render(); expect(renderToStaticMarkup(tree)).toContain('src="blob:original"');
  click(button(tree, `${m.zoom} · 1`));
  const zoom = () => find(render(), (p) => p.role === 'dialog' && p['aria-label'] === m.zoom);
  expect(zoom()).toBeDefined();
  const range = find(zoom(), (p, type) => type === 'input' && p.type === 'range');
  (range.props.onChange as (e: ChangeEvent<HTMLInputElement>) => void)({ target: { value: '4' } } as ChangeEvent<HTMLInputElement>);
  expect(renderToStaticMarkup(zoom())).toContain('width:400%;max-width:none');
  (zoom().props.onKeyDown as (e: { key: string }) => void)({ key: 'Escape' });
  expect(nodes(render()).some((n) => n.props.role === 'dialog')).toBe(false);
});

it('keeps the required order, default final highlight, expandable step text and reduced motion styling', async () => {
  const session = await solved(true), html = renderToStaticMarkup(createElement(SolutionScreen, { session, busy: false, onBack: () => {}, onWork: () => {} }));
  expect(html.indexOf('class="understood"')).toBeLessThan(html.indexOf('class="solution-unsure"'));
  expect(html.indexOf('class="solution-unsure"')).toBeLessThan(html.indexOf('class="answer"'));
  expect(html.indexOf('class="answer"')).toBeLessThan(html.indexOf('class="graph-card"'));
  expect(html.indexOf('class="graph-card"')).toBeLessThan(html.indexOf('class="solution-steps"'));
  expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/\be\d+\b|\bv\d+\b|task\./);
  const css = readFileSync(new URL('../src/solution.css', import.meta.url), 'utf8');
  expect(css).toContain('inset: var(--strip-top) 0 auto'); expect(css).toContain('object-position: top center'); expect(css).toContain('top: 150px');
  expect(css).toContain('white-space: pre-wrap; overflow-wrap: anywhere');
  expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  expect(css).toContain('animation: none; transition: none;');
  const steps = [{ index: 1, kind: 'test', text: 'Dòng chính. Chi tiết của bước.', highlight: { edges: ['e1'] } }];
  const collapsed = renderToStaticMarkup(createElement(SolutionSteps, { steps, onSelect: () => {} }));
  const expanded = renderToStaticMarkup(createElement(SolutionSteps, { steps, selected: 1, onSelect: () => {} }));
  expect(collapsed).not.toContain('Chi tiết của bước.'); expect(expanded).toContain('Chi tiết của bước.');
  const tree = renderToStaticMarkup(createElement(SolutionGraph, { graph: session.spec!.graph, highlight: steps[0]!.highlight }));
  expect(tree.match(/class="hl"/g)).toHaveLength(1);
});

it('shows same-photo only on the single-photo work camera, with manual entry still available', async () => {
  const session = reduce(await solved(), { type: 'work_capture', source: 'photo' }), onEvent = vi.fn();
  const render = (count: number) => screen(() => WorkFlowScreen({ session: { ...session, problemPhotos: Array.from({ length: count }, (_, i) => ({ ...photo, id: `p${i}`, page: i })) },
    busy: false, onEvent, onBack: () => {}, preview: true }));
  for (const count of [0, 1, 2]) {
    const tree = render(count); expect(isValidElement(tree) && tree.type).toBe(CameraScreen);
    const props = (tree as ReactElement<Parameters<typeof CameraScreen>[0]>).props;
    expect(props.workMode).toBe(true); expect(Boolean(props.onSamePhoto)).toBe(count === 1);
    if (count === 1) { props.onSamePhoto!(); await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith({ type: 'work_same_photo' })); }
  }
  const html = renderToStaticMarkup(createElement(CameraScreen, { preview: true, busy: false, workMode: true, onSamePhoto: () => {}, onNavigate: () => {}, onPhotos: () => {}, onManualInput: () => {} }));
  expect(html).toContain(cameraVi.samePhoto); expect(html).toContain(cameraVi.workHint); expect(html).toContain(cameraVi.workManual);
});
