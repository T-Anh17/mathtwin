import { readFileSync } from 'node:fs';
import { Children, createElement, isValidElement } from 'react';
import type { ChangeEvent, JSXElementConstructor, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';

const hooks = vi.hoisted(() => ({ active: false, index: 0, slots: [] as unknown[] }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react,
    useState: <T,>(initial: T | (() => T)) => {
      if (!hooks.active) return react.useState(initial);
      const index = hooks.index++, slots = hooks.slots;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [slots[index] as T, (next: T | ((previous: T) => T)) => {
        slots[index] = typeof next === 'function' ? (next as (previous: T) => T)(slots[index] as T) : next;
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
import { ProblemEntryScreen } from '../src/ProblemEntryScreen.js';
import { ProblemConfirmScreen } from '../src/ProblemConfirmScreen.js';
import { ProblemFlowScreen } from '../src/ProblemFlowScreen.js';
import { SessionScreen } from '../src/SessionScreen.js';
import { SolutionScreen } from '../src/SolutionScreen.js';
import { EntryTaskForm } from '../src/EntryTaskForm.js';
import { GraphEditScreen } from '../src/GraphEditScreen.js';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import { previewReaders } from '../src/preview-readers.js';
import { formatEdgeText, parseEdgeText } from '../src/flow/edge-text.js';
import { entryVi as m } from '../src/entry.vi.js';
import { problemVi } from '../src/problem.vi.js';
import { entryBlockedReason, entryGraph } from '../src/flow/entry.js';

function screen(render: () => ReactNode): ReactNode {
  hooks.index = 0; hooks.active = true;
  try { return render(); } finally { hooks.active = false; }
}
function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<{ children?: ReactNode }>(tree)) return [];
  return [tree as ReactElement<Record<string, unknown>>, ...Children.toArray(tree.props.children).flatMap(nodes)];
}
function propsOf<P>(tree: ReactNode, type: JSXElementConstructor<P>): P {
  const element = nodes(tree).find((n) => n.type === type);
  if (!element) throw new Error('Missing component');
  return element.props as P;
}
function button(tree: ReactNode, label: string) {
  const found = nodes(tree).find((n) => n.type === 'button' && n.props.children === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found.props as { onClick: () => void; disabled?: boolean; 'aria-pressed'?: boolean };
}
function group(tree: ReactNode, label: string) {
  return nodes(tree).find((n) => n.props.role === 'group' && n.props['aria-label'] === label)!;
}
function textarea(tree: ReactNode) {
  return nodes(tree).find((n) => n.type === 'textarea')!.props as { value: string; onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void };
}
const change = (tree: ReactNode, value: string) => textarea(tree).onChange({ target: { value } } as ChangeEvent<HTMLTextAreaElement>);
const photo = { id: 'photo', width: 200, height: 300, page: 0 };
const runner = previewReaders().figure!;
const baseProps = { photos: [{ image: 'blob:photo', width: 200, height: 300 }], busy: false, runner, onBack: () => {} };
const triangle: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'v1', label: 'A' }, { id: 'v2', label: 'B' }, { id: 'v3', label: 'C' }],
  edges: [{ id: 'e1', u: 'v1', v: 'v2', w: 3 }, { id: 'e2', u: 'v2', v: 'v3', w: 4 }, { id: 'e3', u: 'v1', v: 'v3', w: 5 }] },
  task: { type: 'shortest_path', from: 'v1', to: 'v3' }, questionFormat: 'tu_luan' };
beforeEach(() => { hooks.slots = []; hooks.index = 0; hooks.active = false; });

it('places manual entry on a photo-backed sheet or fills the screen when no photo exists', () => {
  const props = { ...baseProps, initialSpec: triangle, onDone: () => {} };
  const photographed = renderToStaticMarkup(createElement(ProblemEntryScreen, props));
  expect(photographed).toContain('photo-strip entry-photos'); expect(photographed).toContain('class="sheet"');
  expect(photographed).toContain('Gõ đề'); expect(photographed).toContain(m.photoHint);
  expect(photographed.indexOf('photo-strip')).toBeLessThan(photographed.indexOf('class="sheet"'));
  const manual = renderToStaticMarkup(createElement(ProblemEntryScreen, { ...props, photos: [] }));
  expect(manual).toContain('entry-screen no-photo'); expect(manual).not.toContain('photo-strip');
  const form = EntryTaskForm({ spec: triangle, reviewed: true, onChange: () => {} });
  const topChoices = nodes(form).find((n) => n.props['aria-label'] === problemVi.task)!;
  expect(nodes(topChoices).filter((n) => n.type === 'button').map((n) => n.props.children)).toEqual([
    m.tasks.shortest_path, m.tasks.euler, m.tasks.hamilton, m.tasks.degree, m.tasks.tsp,
  ]);
  expect(renderToStaticMarkup(form)).toContain(m.moreTasks);
});

it('keeps every selected chip legible in interaction states with a thicker border', () => {
  const css = readFileSync(new URL('../src/problem.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/gu)];
  for (const state of ['', ':hover', ':active', ':focus']) {
    const selector = `.entry-chips .chip[aria-pressed=true]${state}`;
    const rule = rules.find((r) => r[1]!.split(',').map((s) => s.trim()).includes(selector));
    expect(rule, selector).toBeDefined();
    const declarations = rule![2]!;
    expect(declarations).toMatch(/background:\s*var\(--foreground\)/u);
    expect(declarations).toMatch(/color:\s*var\(--surface\)/u);
    expect(declarations).toMatch(/border-color:\s*var\(--foreground\)/u);
    expect(declarations).toMatch(/border-width:\s*3px/u);
  }
  for (const task of [triangle.task, { type: 'degree' }, { type: 'euler', want: 'any' }, { type: 'tsp', method: 'both' }] as const) {
    const tree = EntryTaskForm({ spec: { ...triangle, task }, reviewed: true, onChange: () => {} });
    const chips = nodes(tree).filter((n) => n.props.className === 'entry-chips').flatMap((n) => nodes(n).map((chip) => chip.props));
    const selected = nodes(tree).filter((n) => n.props['aria-pressed'] === true);
    expect(selected.length).toBeGreaterThan(0);
    for (const chip of selected) {
      expect(chips).toContain(chip.props);
      expect(chip.props.className).toBe('chip');
    }
  }
});

it('types a photographed triangle, taps shortest path / A / C / Solve and gets length 5', () => {
  let session = sessionReducer(createSession('entry', ''), { type: 'problem_photos', photos: [photo] });
  const flow = screen(() => ProblemFlowScreen({ session, editing: true, busy: false, readers: previewReaders(), onBack: () => {}, onEvent: (event) => {
    session = sessionReducer(session, event);
  } }));
  const entry = propsOf(ProblemConfirmScreen(propsOf(flow, ProblemConfirmScreen)), ProblemEntryScreen);
  hooks.slots = [];
  const render = () => screen(() => ProblemEntryScreen({ ...entry, photos: baseProps.photos }));
  expect(button(render(), m.solve).disabled).toBe(true);
  change(render(), 'AB 3, BC 4, AC 5');
  let form = EntryTaskForm(propsOf(render(), EntryTaskForm));
  button(form, m.tasks.shortest_path).onClick();
  form = EntryTaskForm(propsOf(render(), EntryTaskForm)); button(group(form, problemVi.from), 'A').onClick();
  expect(button(render(), m.solve).disabled).toBe(true);
  form = EntryTaskForm(propsOf(render(), EntryTaskForm)); button(group(form, problemVi.to), 'C').onClick();
  expect(button(render(), m.solve).disabled).toBe(false);
  const html = renderToStaticMarkup(render());
  expect(html).not.toMatch(/\be\d+\b|\bv\d+\b|task\.|<select/);
  expect(html).not.toContain(problemVi.done); expect(html).toContain('inputMode="text"');
  button(render(), m.solve).onClick();
  expect(session.stage).toBe('solution'); expect(session.specConfirmed).toBe(true);
  expect(session.solution?.answer).toMatchObject({ length: 5 }); expect(session.graphLayout?.vertices).toHaveLength(3);
});

it('marks the exact bad text, blocks all submit paths, and recovers after correction', () => {
  const done = vi.fn();
  const render = () => screen(() => ProblemEntryScreen({ ...baseProps, initialSpec: triangle, onDone: done }));
  change(render(), 'AB 3, BC 0, AC 5');
  const html = renderToStaticMarkup(render());
  expect(html).toContain('<mark>BC 0</mark>');
  for (const label of [m.solve]) {
    expect(button(render(), label).disabled).toBe(true); button(render(), label).onClick();
  }
  expect(done).not.toHaveBeenCalled();
  change(render(), 'AB 3,BC 4,AC 5');
  expect(button(render(), m.solve).disabled).toBe(false);
  button(render(), m.solve).onClick(); expect(done).toHaveBeenCalledOnce();
  expect(done.mock.calls[0]![0].task).toEqual({ type: 'shortest_path', from: 'A', to: 'C' });
});

it('opens the visual editor and formats its graph and dragged layout on return', () => {
  const done = vi.fn(), render = () => screen(() => ProblemEntryScreen({ ...baseProps, initialSpec: triangle, onDone: done }));
  button(render(), m.edit).onClick();
  const editor = propsOf(render(), GraphEditScreen);
  expect(editor.initial?.edges).toHaveLength(3);
  const parsed = parseEdgeText('AB 8; BC 4; AC 5; AA 2; đỉnh:E');
  if ('errors' in parsed) throw new Error('Fixture parse');
  const layout = { aspect: 1.5, vertices: parsed.graph.vertices.map((v, i) => ({ id: v.id, x: i / 5, y: 0.7 })) };
  editor.onDone?.(parsed.graph, layout);
  expect(textarea(render()).value).toBe(formatEdgeText(parsed.graph));
  button(render(), m.solve).onClick();
  expect(done.mock.calls[0]![1]).toEqual(layout);
  button(render(), m.edit).onClick(); propsOf(render(), GraphEditScreen).onBack();
  expect(textarea(render()).value).toBe(formatEdgeText(parsed.graph));
});

it('reopens a persisted historical spec through SessionScreen with filled text and the original layout', async () => {
  const storage = createMemoryStorage();
  const layout = { aspect: 1.4, vertices: triangle.graph.vertices.map((v, i) => ({ id: v.id, x: 0.2 * (i + 1), y: 0.6 })) };
  const saved = sessionReducer(createSession('saved', ''), { type: 'manual_spec', spec: triangle, graphLayout: layout });
  await storage.sessions.put(saved);
  const restored = (await storage.sessions.get(saved.id))!;
  const render = () => screen(() => SessionScreen({ session: restored, resumed: true, busy: false, onBack: () => {}, onEvent: () => {} }));
  propsOf(render(), SolutionScreen).onEditProblem!();
  const flow = propsOf(render(), ProblemFlowScreen);
  expect(flow.session.spec).toEqual(triangle);
  hooks.slots = [];
  const confirmProps = propsOf(screen(() => ProblemFlowScreen(flow)), ProblemConfirmScreen);
  expect(confirmProps.initialSpec).toEqual(triangle); expect(confirmProps.initialLayout).toEqual(layout);
  const entry = propsOf(ProblemConfirmScreen(confirmProps), ProblemEntryScreen);
  hooks.slots = [];
  const done = vi.fn();
  const entryRender = () => screen(() => ProblemEntryScreen({ ...entry, onDone: done }));
  expect(textarea(entryRender()).value).toBe(formatEdgeText(triangle.graph));
  expect(renderToStaticMarkup(entryRender())).not.toMatch(/\be\d+\b|\bv\d+\b|task\./);
  button(entryRender(), m.solve).onClick(); expect(done.mock.calls[0]![1]).toEqual(layout);
  await storage.close();
});

it('10.3 replaces the old grading shortcuts with Solve; work entry now belongs to the solution', () => {
  let session = sessionReducer(createSession('photo', ''), { type: 'problem_photos', photos: [photo] });
  const render = () => screen(() => ProblemEntryScreen({ ...baseProps, initialSpec: triangle, onDone: (spec, graphLayout, next) => {
    session = sessionReducer(session, { type: 'manual_spec', spec, ...(graphLayout ? { graphLayout } : {}), ...(next ? { next } : {}) });
  } }));
  const html = renderToStaticMarkup(render());
  expect(html).not.toContain(problemVi.gradeCombined); expect(html).not.toContain(problemVi.gradeSeparate);
  button(render(), m.solve).onClick();
  expect(session.stage).toBe('solution');
  expect(session.reviewAcknowledged).toBe(false);
});

it('10.3 Edit from the solution saves a changed spec and returns to the newly solved answer', async () => {
  let session = sessionReducer(createSession('edit-solution', ''), { type: 'manual_spec', spec: triangle });
  const render = () => screen(() => SessionScreen({ session, busy: false, onBack: () => {}, onEvent: (event) => { session = sessionReducer(session, event); } }));
  propsOf(render(), SolutionScreen).onEditProblem!();
  const flowProps = propsOf(render(), ProblemFlowScreen), sessionSlots = hooks.slots;
  hooks.slots = [];
  const confirmProps = propsOf(screen(() => ProblemFlowScreen(flowProps)), ProblemConfirmScreen);
  const entryProps = propsOf(ProblemConfirmScreen(confirmProps), ProblemEntryScreen);
  hooks.slots = [];
  const entry = () => screen(() => ProblemEntryScreen(entryProps));
  expect(textarea(entry()).value).toBe(formatEdgeText(triangle.graph));
  change(entry(), 'AB 2, BC 1, AC 5');
  button(entry(), m.solve).onClick();
  await Promise.resolve();
  expect(session.stage).toBe('solution'); expect(session.solution?.answer).toMatchObject({ length: 3 });
  hooks.slots = sessionSlots;
  expect(propsOf(render(), SolutionScreen).session.solution?.answer).toMatchObject({ length: 3 });
});

it('shows horizontal photo pages, opens the requested zoom and wires change/rotate without losing text', () => {
  const onEditPhotos = vi.fn(), onRotatePhoto = vi.fn();
  let photos = [...baseProps.photos, { image: 'blob:second', width: 200, height: 300 }];
  const render = () => screen(() => ProblemEntryScreen({ ...baseProps, photos, onEditPhotos, onRotatePhoto, onDone: () => {} }));
  change(render(), 'AB 2');
  const zoom = nodes(render()).filter((n) => n.type === 'button' && String(n.props['aria-label']).startsWith(m.zoom))[1]!;
  (zoom.props.onClick as () => void)();
  expect(renderToStaticMarkup(render())).toContain('role="dialog"');
  expect(renderToStaticMarkup(render())).not.toContain(problemVi.gradeCombined);
  button(render(), m.close).onClick(); button(render(), m.changePhoto).onClick(); button(render(), m.rotate).onClick();
  expect(onEditPhotos).toHaveBeenCalledOnce(); expect(onRotatePhoto).toHaveBeenCalledWith(0);
  photos = [{ image: 'blob:rotated', width: 300, height: 200 }];
  expect(textarea(render()).value).toBe('AB 2');
});

it('uses chips for optional endpoints and defaults, and hides other question options', () => {
  for (const type of ['euler', 'hamilton', 'tsp', 'postman', 'degree'] as const) {
    const spec = { ...triangle, task: { type, ...(type === 'euler' ? { want: 'any' } : type === 'hamilton' ? { want: 'cycle' } : type === 'tsp' ? { method: 'both' } : type === 'postman' ? { start: '' } : {}) } } as ProblemSpec;
    const html = renderToStaticMarkup(createElement(EntryTaskForm, { spec, reviewed: true, onChange: () => {} }));
    expect(html).not.toMatch(/<select|<input(?![^>]*type="checkbox")/);
    expect(html).toContain('<details>');
    expect(html).toContain(m.more);
  }
});

it('changing photos in entry invalidates confirmation while keeping the saved graph and layout', () => {
  const saved = sessionReducer(createSession('photos', ''), { type: 'manual_spec', spec: triangle });
  const updated = sessionReducer(saved, { type: 'problem_entry_photos', photos: [{ ...photo, id: 'rotated' }] });
  expect(updated.stage).toBe('problem_confirm'); expect(updated.specConfirmed).toBe(false);
  expect(updated.spec).toEqual(saved.spec); expect(updated.problemPhotos[0]?.id).toBe('rotated');
  expect(updated.solution).toBeUndefined(); expect(updated.workGrade).toBeUndefined();
});

it('requires a task even after changing question format, and solves typed entry with no extra confirmation', () => {
  const done = vi.fn();
  const render = () => screen(() => ProblemEntryScreen({ ...baseProps, photos: [], onDone: done }));
  change(render(), 'AB');
  button(EntryTaskForm(propsOf(render(), EntryTaskForm)), problemVi.formats.trac_nghiem).onClick();
  expect(button(render(), m.solve).disabled).toBe(true);
  button(EntryTaskForm(propsOf(render(), EntryTaskForm)), m.tasks.elements).onClick();
  expect(button(render(), m.solve).disabled).toBe(false);
  expect(renderToStaticMarkup(render())).not.toContain(problemVi.gradeCombined);
  button(render(), m.solve).onClick(); expect(done).toHaveBeenCalledOnce();
});

it('remaps historical statement vertex/edge references by meaning, and invalidates removed references', () => {
  const spec: ProblemSpec = { ...triangle, task: { type: 'statements', items: [
    { id: 'a', text: 'Có đường đi từ A qua B đến C.', check: { type: 'walk', kind: 'path', vertices: ['v1', 'v2', 'v3'], edgeIds: ['e1', 'e2'] } },
  ] } };
  const parsed = parseEdgeText('BC 4; AC 5; AB 3');
  if ('errors' in parsed) throw new Error('Fixture parse');
  const mapped = entryGraph(spec, parsed.graph);
  expect(mapped.task).toMatchObject({ items: [{ check: { vertices: ['A', 'B', 'C'], edgeIds: ['e3', 'e1'] } }] });
  const html = renderToStaticMarkup(createElement(ProblemEntryScreen, { ...baseProps, initialSpec: spec, onDone: () => {} }));
  expect(html).not.toMatch(/\be\d+\b|\bv\d+\b/);
  const missing = entryGraph(triangle, { directed: false, vertices: [{ id: 'v1', label: 'X' }], edges: [] });
  expect(missing.task).toMatchObject({ from: '', to: '' });
  expect(entryBlockedReason(missing, true, false)).toBe(m.endpoints);
});

it('blocks empty advanced questions and weighted tasks without weights', () => {
  expect(entryBlockedReason({ ...triangle, task: { type: 'degree_sequence', sequence: [], simple: true } }, true, false)).toBe(m.noSequence);
  expect(entryBlockedReason({ ...triangle, task: { type: 'statements', items: [] } }, true, false)).toBe(m.noStatements);
  const unweighted = { ...triangle, graph: { ...triangle.graph, edges: triangle.graph.edges.map(({ w: _w, ...e }) => e) } };
  expect(entryBlockedReason(unweighted, true, false)).toBe(m.weights);
});

it('drops a path-only Hamilton endpoint when switching to a circuit', () => {
  const change = vi.fn();
  const spec: ProblemSpec = { ...triangle, task: { type: 'hamilton', want: 'path', start: 'v1', end: 'v3' } };
  button(EntryTaskForm({ spec, reviewed: true, onChange: change }), problemVi.circuit).onClick();
  expect(change.mock.calls[0]![0].task).toEqual({ type: 'hamilton', want: 'cycle', start: 'v1' });
});
