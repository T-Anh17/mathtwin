import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { normalizeDraft } from '@mathtwin/reader';
import type { ReadOutcome } from '@mathtwin/reader';
import { autoSolveDecision, autoSolveFailure } from '../src/flow/auto-solve.js';
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { previewReaders, cameraPreviewReaders } from '../src/preview-readers.js';
import { AskTask, PhotoSolveFlow, ReadingTrace } from '../src/PhotoSolveFlow.js';
import { SolutionScreen } from '../src/SolutionScreen.js';
import { autoSolveVi as m } from '../src/auto-solve.vi.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import type { SessionEvent } from '../src/flow/types.js';

const photo = { id: 'photo', page: 0, width: 1000, height: 900 };
const reading = () => reduce(reduce(createSession('auto', ''), { type: 'problem_photos', photos: [photo] }), { type: 'problem_read_request' });
async function certain(): Promise<ReadOutcome> {
  const outcome = await previewReaders().problem([]);
  outcome.spec!.uncertain = []; outcome.graphUncertain = [];
  return outcome;
}

describe('10.2 automatic decision', () => {
  it('solves certain, valid readings without any confirmation or assumptions and does not mutate evidence', async () => {
    const outcome = await certain(), before = structuredClone(outcome);
    expect(autoSolveDecision(outcome)).toEqual({ kind: 'solve', spec: outcome.spec, assumed: [] });
    expect(outcome).toEqual(before);
    const solve = vi.fn().mockReturnValue({ answer: 5, steps: [], notes: [] });
    const result = reduce(reading(), { type: 'auto_solved', outcome, ms: 20 }, { solve, gradeWork: vi.fn() });
    expect(result).toMatchObject({ stage: 'solution', specSource: 'photo', assumed: [], specConfirmed: true, timings: { problemRead: 20 } });
    expect(solve).toHaveBeenCalledOnce(); expect(result.problemPhotos).toEqual([photo]);
  });
  it('uses the first weight candidate even when it differs from the original graph', async () => {
    const outcome = await certain(); outcome.spec!.uncertain = [{ item: 'e1.w', candidates: [8, 3] }];
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'solve', spec: { graph: { edges: [{ w: 8 }, { w: 2 }] } },
      assumed: [{ item: 'e1.w', used: 8, alternatives: [3] }] });
  });
  it('supports vertex renaming and absent edges, mapping task references and recording assumptions', async () => {
    const outcome = await certain(); outcome.spec!.uncertain = [{ item: 'A', candidates: ['X', 'A'] }, { item: 'e1', candidates: [false, true] }];
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'solve', spec: { task: { from: 'X', to: 'C' },
      graph: { vertices: [{ id: 'X', label: 'X' }, { id: 'B' }, { id: 'C' }], edges: [{ id: 'e2' }] } },
      assumed: [{ item: 'A', used: 'X' }, { item: 'e1', used: false }] });
  });
  it('applies simultaneous endpoint/label/existence choices in the original reference namespace', async () => {
    const outcome = await certain(); outcome.spec!.uncertain = [
      { item: 'A', candidates: ['X', 'A'] }, { item: 'e2', candidates: [false, true] },
      { item: 'e1.u', candidates: ['A', 'B'] }, { item: 'e2.w', candidates: [2, 8] },
    ];
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'solve', spec: { task: { from: 'X' },
      graph: { edges: [{ id: 'e1', u: 'X' }] } } });
  });
  it.each(['task.type', 'task.from', 'task.to', 'questionFormat'])('asks one task question for %s uncertainty', async (item) => {
    const outcome = await certain(); outcome.spec!.uncertain = [{ item, candidates: ['A'] }];
    outcome.drafts[0]!.question!.rawText = 'Tìm đường đi ngắn nhất từ A đến C';
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'ask_task', seen: 'Tìm đường đi ngắn nhất từ A đến C' });
  });
  it('suggests a task from the raw text when no task was read', async () => {
    const outcome = await certain(); outcome.spec = null;
    outcome.drafts[0]!.question!.rawText = 'Tìm đường đi ngắn nhất từ A đến C';
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'ask_task', spec: { task: { type: 'shortest_path', from: 'A', to: 'C' } } });
  });
  it('asks for missing task parameters instead of guessing a vertex', async () => {
    const outcome = await certain(); outcome.spec!.task = { type: 'postman', start: '' };
    expect(autoSolveDecision(outcome).kind).toBe('ask_task');
  });
  it('falls back when no graph was read', async () => {
    const outcome = await certain(); outcome.graph = null; outcome.spec = null;
    expect(autoSolveDecision(outcome)).toEqual({ kind: 'manual', reason: 'no_graph' });
  });
  it.each([0, -1])('rejects nonpositive weight %s even for an unweighted task', async (w) => {
    const outcome = await certain(); outcome.graph!.edges[0]!.w = w; outcome.spec!.task = { type: 'elements' };
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'manual', reason: 'invalid_spec' });
  });
  it('rejects a missing weight in a weighted question and an invalid candidate', async () => {
    const outcome = await certain(); delete outcome.spec!.graph.edges[0]!.w;
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'manual', reason: 'invalid_spec' });
    const invalid = await certain(); invalid.spec!.uncertain = [{ item: 'e1.w', candidates: [-1, 3] }];
    expect(autoSolveDecision(invalid)).toMatchObject({ kind: 'manual', reason: 'invalid_spec' });
  });
  it('allows an explicitly unweighted edge for an unweighted task, recording the first candidate', async () => {
    const outcome = await certain(); outcome.graph!.edges.forEach((e) => { delete e.w; }); outcome.spec!.graph.edges.forEach((e) => { delete e.w; });
    outcome.spec!.task = { type: 'euler', want: 'any' };
    outcome.spec!.uncertain = [{ item: 'e1.w', candidates: [null] }];
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'solve', assumed: [{ item: 'e1.w', used: null }] });
  });
  it('never auto-solves a question with unapplied postprocessing', async () => {
    const outcome = await certain(); outcome.issues.push({ code: 'needs_postprocessing', severity: 'warning', message: '' });
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'manual', reason: 'invalid_spec' });
  });
  it.each(['offline', 'quota', 'auth', 'server', 'timeout', 'blocked', 'bad_response'] as const)('preserves failure code %s without retaining error text', async (reason) => {
    expect(autoSolveFailure({ code: reason, message: 'secret' })).toBe(reason);
    const outcome = await certain(); outcome.usage.fallbackReason = reason;
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'manual', reason });
  });
  it('maps unknown errors and read_failed to a safe reason', async () => {
    expect(autoSolveFailure(new Error('secret'))).toBe('bad_response');
    const outcome = await certain(); outcome.issues.push({ code: 'read_failed', severity: 'blocking', message: 'secret' });
    expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'manual', reason: 'bad_response' });
  });
});

describe('10.2 durable transitions and grading safety', () => {
  it('keeps photos across failure, retry and cancellation; ignores late results', async () => {
    const store = createMemoryStorage();
    const failed = reduce(reading(), { type: 'auto_failed', reason: 'offline' });
    await store.sessions.put(failed);
    expect((await store.sessions.get(failed.id))?.problemPhotos).toEqual([photo]);
    const retry = reduce(failed, { type: 'problem_read_request' });
    expect(retry.stage).toBe('problem_reading'); expect(retry.problemPhotos).toEqual([photo]);
    const cancel = reduce(retry, { type: 'problem_read_cancel' });
    await store.sessions.put(cancel);
    expect((await store.sessions.get(cancel.id))?.problemPhotos).toEqual([photo]);
    expect(reduce(cancel, { type: 'auto_solved', outcome: await certain(), ms: 1 })).toEqual(cancel);
    await store.close();
  });
  it('choosing a task solves immediately while preserving graph assumptions', async () => {
    const outcome = await certain(); outcome.spec!.uncertain = [{ item: 'task.type', candidates: ['shortest_path'] }, { item: 'e1.w', candidates: [3, 8] }];
    const asked = reduce(reading(), { type: 'auto_solved', outcome, ms: 1 });
    expect(asked.autoSolve?.kind).toBe('ask_task'); expect(asked.solution).toBeUndefined();
    const solved = reduce(asked, { type: 'auto_task', task: { type: 'shortest_path', from: 'A', to: 'C' } });
    expect(solved.stage).toBe('solution'); expect(solved.assumed).toEqual([{ item: 'e1.w', used: 3, alternatives: [8] }]);
    expect(solved.specConfirmed).toBe(false);
    const workEvents: SessionEvent[] = [{ type: 'work_capture', source: 'photo' }, { type: 'work_photos', photos: [photo] }, { type: 'manual_work', lines: ['5'] }];
    for (const event of workEvents)
      expect(reduce(solved, structuredClone(event))).toEqual(solved);
    const fixed = reduce(solved, { type: 'spec_confirmed', spec: solved.spec! });
    expect(fixed.assumed).toBeUndefined(); expect(fixed.specConfirmed).toBe(true);
    expect(reduce(fixed, { type: 'work_capture', source: 'photo' }).stage).toBe('work_capture');
    const html = renderToStaticMarkup(createElement(SolutionScreen, { session: solved, busy: false, onBack: () => {}, onWork: () => {} }));
    expect(html).toContain(m.unsure); expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/\be\d+\b|task\./);
  });
  it('all manually entered specs still require validation and an explicit submit', async () => {
    const initial = createSession('manual', '');
    expect(initial.solution).toBeUndefined();
    expect(reduce(initial, { type: 'manual_spec', spec: (await certain()).spec! }).stage).toBe('solution');
  });
});

describe('10.2 photo UI', () => {
  it('shows genuine graph counts only after a page checkpoint; never invents boxes', async () => {
    const outcome = await certain();
    const base = { session: reading(), busy: false, preview: true, onEvent: () => {}, onBack: () => {}, onManual: () => {} };
    const html = renderToStaticMarkup(createElement(PhotoSolveFlow, base));
    expect(html).toContain(m.readingImage); expect(html).not.toContain(m.found(3, 2)); expect(html).not.toContain('class="trace"');
    const updated = reduce(base.session, { type: 'problem_page', reading: { page: 0, outcome, ms: 1, figureMs: 0 } });
    const withPage = renderToStaticMarkup(createElement(PhotoSolveFlow, { ...base, session: updated }));
    expect(withPage).toContain(m.found(3, 2)); expect(withPage).toContain('class="trace"');
    outcome.drafts.forEach((d) => d.vertices.forEach((v) => { delete v.box; }));
    expect(renderToStaticMarkup(createElement(ReadingTrace, { outcome }))).toBe('');
  });
  it('renders eight task choices, a suggested selection and vertex chips with no internal ids', async () => {
    const outcome = await certain();
    const html = renderToStaticMarkup(createElement(AskTask, { spec: outcome.spec!, seen: 'Tìm đường đi', busy: false, onSolve: () => {} }));
    expect(html.match(/class="choice"/g)).toHaveLength(1);
    expect(html).toContain(m.seen('Tìm đường đi')); expect(html).toContain('aria-pressed="true"');
    Object.values(m.tasks).forEach((label) => expect(html).toContain(label));
    expect(html).not.toMatch(/\be\d+\b|task\./);
  });
  it.each(['offline', 'no_key', 'quota', 'auth'] as const)('renders a distinct %s sheet, with retry and manual exits', (reason) => {
    const session = reduce(reading(), { type: 'auto_failed', reason });
    const html = renderToStaticMarkup(createElement(PhotoSolveFlow, { session, busy: false, preview: false,
      onEvent: () => {}, onBack: () => {}, onManual: () => {}, onSettings: () => {} }));
    expect(html).toContain(m.reasons[reason]); expect(html).toContain(m.retry); expect(html).toContain(m.manual);
    if (reason === 'no_key') expect(html).toContain(m.settings);
    expect(html).not.toContain('textarea');
  });
  it('uses the question fixture in camera preview with matching measured boxes and graph', async () => {
    vi.useFakeTimers();
    try {
      const read = cameraPreviewReaders().problem([]); await vi.runAllTimersAsync(); const outcome = await read;
      expect(outcome.graph?.vertices.map((v) => v.label)).toEqual(['A', 'B', 'C', 'D']);
      expect(autoSolveDecision(outcome)).toMatchObject({ kind: 'solve', assumed: [] });
      const ask = cameraPreviewReaders('hoi').problem([]); await vi.runAllTimersAsync();
      expect(autoSolveDecision(await ask).kind).toBe('ask_task');
      expect(cameraPreviewReaders('mang').onlineProblem?.()).toBe(false);
      const draft = outcome.drafts[0]!;
      expect(normalizeDraft(draft).graph).toEqual(outcome.graph);
    } finally { vi.useRealTimers(); }
  });
});
