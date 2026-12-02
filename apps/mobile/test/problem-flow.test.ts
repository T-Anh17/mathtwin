import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyConfirmation, normalizeDraft } from '@mathtwin/reader';
import type { ReadOutcome } from '@mathtwin/reader';
import { validateSpec } from '@mathtwin/core';
import { previewReaders } from '../src/preview-readers.js';
import { confirmationQuestions, confirmationValue, confirmProblem, initialProblem, replaceGraph, replaceSuggestedFields, taskSuggestion } from '../src/flow/confirmation.js';
import { combineProblemPages, readProblemPages, shouldReadProblem } from '../src/flow/reading.js';
import type { ProblemPageRead, Readers, ReadingProgress } from '../src/flow/reading.js';
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import { ProblemConfirmScreen } from '../src/ProblemConfirmScreen.js';
import { ProblemFlowScreen } from '../src/ProblemFlowScreen.js';
import { ProblemForm, defaultTask } from '../src/ProblemForm.js';
import { editorFromGraph, toGraph } from '../src/graph-editor.js';
import { problemVi as m, confirmationQuestionText } from '../src/problem.vi.js';

const image = { width: 2, height: 2, pixels: new Uint8ClampedArray(16) };
const fresh = () => createSession('problem-test', '2026-11-18T00:00:00Z');
const photo = { id: 'photo', width: 2, height: 2, page: 0 };
const outcome = () => previewReaders().problem([image]);
const pageRead = (outcome: ReadOutcome, page = 0): ProblemPageRead => ({ page, outcome, ms: 4, figureMs: 2 });

describe('4.2 problem confirmation', () => {
  it('keeps a rule suggestion unconfirmed until one explicit confirmation, and form edits replace it', async () => {
    const read = await outcome();
    read.spec = null; read.graphUncertain = [];
    read.drafts[0]!.question!.rawText = 'Tìm đường đi ngắn nhất từ A đến C.';
    const suggestion = taskSuggestion(read)!;
    expect(suggestion.task).toEqual({ type: 'shortest_path', from: 'A', to: 'C' });
    let session = reduce(fresh(), { type: 'problem_photos', photos: [photo] });
    session = reduce(session, { type: 'problem_read_request' });
    session = reduce(session, { type: 'problem_read', outcome: read, ms: 1 });
    expect(session.specConfirmed).toBe(false); expect(session.solution).toBeUndefined();
    expect(session.spec?.task).toEqual(suggestion.task);
    const accepted = confirmProblem(session.spec!, Object.fromEntries(session.spec!.uncertain!.map((item) => [item.item, item.candidates[0]])));
    session = reduce(session, { type: 'spec_confirmed', spec: accepted });
    expect(session.specConfirmed).toBe(true); expect(session.spec?.task).toEqual(suggestion.task);
    const edited = replaceSuggestedFields({ ...initialProblem(read), task: { type: 'connectivity' } });
    expect(edited.uncertain).toEqual([]);
    expect(confirmProblem(edited, {}).task).toEqual({ type: 'connectivity' });
    const html = renderToStaticMarkup(createElement(ProblemConfirmScreen, { outcome: read, developerMode: true,
      photos: [{ image: 'blob:question', width: 2, height: 2 }], manual: false, busy: false,
      runner: previewReaders().figure!, onBack: () => {}, onDone: () => {} }));
    expect(html).toContain(m.suggested); expect(html).toContain('từ A đến C'); expect(html).toContain(m.acceptSuggestion);
  });
  it('locks one-tap confirmation when a suggested postman route still lacks its required start', async () => {
    const read = await outcome();
    read.spec = null; read.graphUncertain = [];
    read.drafts[0]!.question!.rawText = 'Xe thu gom rác trên toàn bộ các con đường để quét sạch các tuyến đường.';
    expect(taskSuggestion(read)?.task).toEqual({ type: 'postman', start: '' });
    const html = renderToStaticMarkup(createElement(ProblemConfirmScreen, { outcome: read, developerMode: true,
      photos: [{ image: 'blob:question', width: 2, height: 2 }], manual: false, busy: false,
      runner: previewReaders().figure!, onBack: () => {}, onDone: () => {} }));
    expect(html).toContain(`<button class="btn btn-outline" disabled="">${m.acceptSuggestion}</button>`);
  });
  it('maps every uncertainty to candidates and a coarse measured endpoint crop', async () => {
    const read = await outcome(), questions = confirmationQuestions(read);
    expect(questions.map((q) => q.item)).toEqual(read.spec!.uncertain!.map((q) => q.item));
    expect(questions.find((q) => q.item === 'e1.w')).toMatchObject({ candidates: [3, 8], page: 0, box: [100, 300, 480, 380] });
    expect(questions.every((q) => Array.isArray(q.candidates))).toBe(true);
  });
  it('maps vertex crops, graph-only outcomes and unknown regions without inventing boxes', async () => {
    const read = await outcome();
    read.spec = null; read.graphUncertain = [{ item: 'B', candidates: ['B', 'D'] }, { item: 'graph', candidates: [] }];
    expect(confirmationQuestions(read, 2)).toEqual([
      { item: 'B', candidates: ['B', 'D'], page: 2, box: [400, 300, 480, 380] },
      { item: 'graph', candidates: [], page: 2 },
    ]);
    expect(initialProblem(read).graph).toEqual(read.graph);
  });
  it('applies typed candidates or another value atomically and keeps unresolved flags', async () => {
    const read = await outcome(), spec = read.spec!, before = structuredClone(spec);
    const next = applyConfirmation(spec, { 'e1.w': confirmationValue('5') });
    expect(spec).toEqual(before); expect(next.graph.edges[0]?.w).toBe(5);
    expect(next.uncertain?.some((u) => u.item === 'e1.w')).toBe(false);
    if (next.uncertain?.length) expect(() => confirmProblem(next, {})).toThrow(m.unresolved);
    const answers = Object.fromEntries(spec.uncertain!.map((u) => [u.item, u.item === 'e1.w' ? 5 : u.candidates[0]]));
    expect(confirmProblem(spec, answers).uncertain).toEqual([]);
    expect(confirmationValue('C')).toBe('C'); expect(confirmationValue('false')).toBe(false);
  });
  it('rejects bad weights, missing endpoints and stale graph references without solving', async () => {
    const spec = (await outcome()).spec!;
    expect(() => applyConfirmation(spec, { 'e1.w': -1 })).toThrow();
    const invalid = { ...spec, uncertain: [], task: { type: 'shortest_path' as const, from: 'A', to: 'missing' } };
    expect(() => confirmProblem(invalid, {})).toThrow();
    const s = reduce(fresh(), { type: 'manual_spec', spec: invalid });
    expect(s.solution).toBeUndefined(); expect(s.specConfirmed).toBe(false);
  });
  it('graph edits clear graph flags while preserving task and question format questions', async () => {
    const spec = (await outcome()).spec!;
    spec.uncertain!.push({ item: 'task.to', candidates: ['C', 'B'] }, { item: 'questionFormat', candidates: ['tu_luan'] });
    const graph = toGraph(editorFromGraph(spec.graph)).graph!;
    const edited = replaceGraph(spec, graph);
    expect(edited.uncertain?.map((u) => u.item)).toEqual(['task.to', 'questionFormat']);
    expect(validateSpec({ ...edited, uncertain: [] }).ok).toBe(true);
  });
  it('renders real photos, every question, candidates, input and editable parameters', async () => {
    const read = await outcome();
    const html = renderToStaticMarkup(createElement(ProblemConfirmScreen, { outcome: read, developerMode: true,
      photos: [{ image: 'blob:real-photo', width: 2, height: 2 }], manual: false, busy: false,
      runner: previewReaders().figure!, onBack: () => {}, onDone: () => {} }));
    expect(html).toContain('blob:real-photo'); expect(html).toContain(m.edit); expect(html).toContain(m.other);
    for (const q of read.spec!.uncertain!) expect(html).toContain(confirmationQuestionText(read.spec!, q.item));
    expect(html).toContain('viewBox="100 300 380 80"'); expect(html).toContain(m.from); expect(html).toContain(m.to);
    expect(html).toContain(m.format); expect(html).toContain('disabled');
  });
  it('manual forms cover all supported task kinds and block invalid parameters through core', () => {
    const types = ['elements', 'degree', 'degree_sequence', 'path', 'connectivity', 'euler', 'hamilton', 'shortest_path', 'tsp', 'postman', 'statements'] as const;
    for (const type of types) {
      const spec = { ...initialProblem(), task: defaultTask(type) };
      const html = renderToStaticMarkup(createElement(ProblemForm, { spec, onChange: () => {} }));
      expect(html).toContain(m.task); expect(html).toContain(`value="${type}" selected`);
    }
    expect(validateSpec({ ...initialProblem(), task: defaultTask('postman') }).ok).toBe(false);
  });
  it('offers reader download/manual input and labels simulated preview explicitly', () => {
    const html = renderToStaticMarkup(createElement(ProblemFlowScreen, { session: fresh(), busy: false,
      preview: true, readerReady: false, developerMode: true, onEvent: () => {}, onBack: () => {} }));
    expect(html).toContain(m.missing); expect(html).toContain(m.settings); expect(html).toContain(m.manual); expect(html).toContain(m.preview);
  });
});

describe('4.2 reading, checkpoints and cancellation', () => {
  it('keeps photo entry on the form by default, then reads only after an explicit request', async () => {
    const readers = previewReaders(), checkpoints: ProblemPageRead[] = [], progress: ReadingProgress[] = [];
    let s = reduce(fresh(), { type: 'problem_photos', photos: [photo] });
    expect(s.stage).toBe('problem_confirm'); expect(s.problemRead).toBeUndefined(); expect(s.spec).toBeUndefined();
    let calls = 0;
    const counted = { ...readers, problem: async (...args: Parameters<typeof readers.problem>) => { calls++; return readers.problem(...args); } };
    expect(calls).toBe(0);
    s = reduce(s, { type: 'problem_read_request' });
    expect(s.stage).toBe('problem_reading');
    const read = await readProblemPages({ count: 1, readers: counted, signal: new AbortController().signal, load: async () => image,
      progress: (p) => progress.push(p), checkpoint: async (reading) => { checkpoints.push(reading); s = reduce(s, { type: 'problem_page', reading }); } });
    expect(progress.map((p) => p.phase)).toEqual(['problem', 'figure']);
    expect(checkpoints).toHaveLength(2); expect(checkpoints[0]?.figure).toBeUndefined(); expect(checkpoints[1]?.figure).toBeDefined();
    s = reduce(s, { type: 'problem_read', outcome: read, ms: 0 });
    expect(s.stage).toBe('problem_confirm'); expect(s.solution).toBeUndefined();
    const answers = Object.fromEntries(read.spec!.uncertain!.map((q) => [q.item, q.candidates[0]]));
    const spec = confirmProblem(read.spec!, answers);
    s = reduce(s, { type: 'spec_confirmed', spec });
    expect(s.stage).toBe('solution'); expect(s.specConfirmed).toBe(true); expect(s.solution).toBeDefined();
    expect(calls).toBe(1);
  });
  it('cancels a requested read without publishing partial pages or accepting late output', async () => {
    const read = await outcome();
    let s = reduce(fresh(), { type: 'problem_photos', photos: [photo] });
    s = reduce(s, { type: 'problem_read_request' });
    s = reduce(s, { type: 'problem_page', reading: pageRead(read) });
    s = reduce(s, { type: 'problem_read_cancel' });
    expect(s.stage).toBe('problem_confirm'); expect(s.problemRead).toBeUndefined(); expect(s.spec).toBeUndefined();
    const late = reduce(s, { type: 'problem_read', outcome: read, ms: 1 });
    expect(late).toEqual(s);
  });
  it('lets a user-entered spec next to an unread photo reach the solution as manual input', async () => {
    const spec = replaceGraph(initialProblem(), (await outcome()).spec!.graph);
    spec.task = { type: 'shortest_path', from: 'A', to: 'C' };
    let s = reduce(fresh(), { type: 'problem_photos', photos: [photo] });
    s = reduce(s, { type: 'manual_spec', spec: confirmProblem(spec, {}) });
    expect(s.stage).toBe('solution'); expect(s.specSource).toBe('manual'); expect(s.problemPhotos).toEqual([photo]);
  });
  it('ignores read requests without photos or after a confirmed solution', async () => {
    const empty = reduce(fresh(), { type: 'problem_read_request' });
    expect(empty.stage).toBe('problem_capture');
    const solved = reduce(fresh(), { type: 'manual_spec', spec: (await outcome()).spec! });
    expect(reduce(solved, { type: 'problem_read_request' })).toEqual(solved);
  });
  it('starts the B reader only after an explicit request, never by default', async () => {
    const ready = { manual: false, readerReady: true, available: true };
    let s = reduce(fresh(), { type: 'problem_photos', photos: [photo] });
    expect(shouldReadProblem(s.stage, ready)).toBe(false);
    s = reduce(s, { type: 'problem_read_request' });
    expect(shouldReadProblem(s.stage, ready)).toBe(true);
    expect(shouldReadProblem(s.stage, { ...ready, manual: true })).toBe(false);
    expect(shouldReadProblem(s.stage, { ...ready, readerReady: false })).toBe(false);
    s = reduce(s, { type: 'problem_read', outcome: await outcome(), ms: 1 });
    expect(shouldReadProblem(s.stage, ready)).toBe(false);
  });
  it('offers the optional read only before a reading, and always offers cancel while reading', async () => {
    const render = (session: ReturnType<typeof fresh>, readerReady: boolean) => renderToStaticMarkup(createElement(ProblemFlowScreen, { session, busy: false,
      readerReady, developerMode: true, onEvent: () => {}, onBack: () => {} }));
    const unread = reduce(fresh(), { type: 'problem_photos', photos: [photo] });
    expect(render(unread, true)).toContain(m.done); expect(render(unread, true)).not.toContain(m.resume);
    const stuck = render(reduce(unread, { type: 'problem_read_request' }), false);
    expect(stuck).toContain(m.cancel); expect(stuck).toContain(m.resume);
    const confirm = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(ProblemConfirmScreen, {
      photos: [{ image: 'blob:question', width: 2, height: 2 }], manual: true, busy: false, readerReady: true,
      runner: previewReaders().figure!, onBack: () => {}, onDone: () => {}, ...extra }));
    expect(confirm({ developerMode: true, onReadRequest: () => {} })).toContain(m.machineRead);
    expect(confirm({ onReadRequest: () => {} })).not.toContain(m.machineRead);
    expect(confirm({})).not.toContain(m.machineRead);
  });
  it('manual graph and parameters reach solution without a reader', async () => {
    const spec = replaceGraph(initialProblem(), (await outcome()).spec!.graph);
    spec.task = { type: 'shortest_path', from: 'A', to: 'C' };
    const s = reduce(fresh(), { type: 'manual_spec', spec: confirmProblem(spec, {}) });
    expect(s.specSource).toBe('manual'); expect(s.stage).toBe('solution'); expect(s.problemPhotos).toEqual([]);
  });
  it('cancellation rejects a non-cooperative reader and ignores its late success', async () => {
    const read = await outcome(), controller = new AbortController(); let resolve: (value: ReadOutcome) => void = () => {};
    const checkpoints: ProblemPageRead[] = [];
    const reading = readProblemPages({ count: 1, readers: { ...previewReaders(), problem: () => new Promise((done) => { resolve = done; }) },
      signal: controller.signal, load: async () => image, progress: (p) => { if (p.phase === 'problem') queueMicrotask(() => controller.abort()); },
      checkpoint: async (p) => { checkpoints.push(p); } });
    await expect(reading).rejects.toBeDefined(); resolve(read); await Promise.resolve(); expect(checkpoints).toEqual([]);
  });
  it('keeps the B result if cancelled during the optional D worker', async () => {
    const controller = new AbortController(), checkpoints: ProblemPageRead[] = [];
    const readers = { ...previewReaders(), figure: async () => { controller.abort(); return new Promise<never>(() => {}); } };
    await expect(readProblemPages({ count: 1, readers, signal: controller.signal, load: async () => image, progress: () => {},
      checkpoint: async (p) => { checkpoints.push(p); } })).rejects.toBeDefined();
    expect(checkpoints).toHaveLength(1); expect(checkpoints[0]?.outcome.spec).not.toBeNull();
  });
  it('resumes after app restart without rereading durable pages; reports the next page', async () => {
    const storage = createMemoryStorage(), controller = new AbortController();
    let s = reduce(fresh(), { type: 'problem_photos', photos: [photo, { ...photo, id: 'p2', page: 1 }] });
    s = reduce(s, { type: 'problem_read_request' });
    const readers = previewReaders(); delete readers.figure;
    await expect(readProblemPages({ count: 2, readers, signal: controller.signal, load: async () => image, progress: () => {},
      checkpoint: async (reading) => { s = reduce(s, { type: 'problem_page', reading }); await storage.sessions.put(s); controller.abort(); } })).rejects.toBeDefined();
    const saved = (await storage.sessions.get(s.id))!, loaded: number[] = [], progress: ReadingProgress[] = [];
    const result = await readProblemPages({ count: 2, readers, signal: new AbortController().signal, saved: saved.problemPages!,
      load: async (page) => { loaded.push(page); return image; }, progress: (p) => progress.push(p), checkpoint: async () => {} });
    expect(loaded).toEqual([1]); expect(progress[0]?.page).toBe(1); expect(result.spec?.uncertain?.some((q) => q.item === 'graph')).toBe(true);
    expect(saved.stage).toBe('problem_reading'); expect(saved.solution).toBeUndefined();
  });
  it('D failure leaves the B outcome available for confirmation', async () => {
    const readers = { ...previewReaders(), figure: async () => { throw { code: 'figure_failed' }; } };
    const read = await readProblemPages({ count: 1, readers, signal: new AbortController().signal,
      load: async () => image, progress: () => {}, checkpoint: async () => {} });
    expect(read.spec).not.toBeNull();
  });
  it('merges graph pages conservatively and maps a second-page edge back to its photo', async () => {
    const read = await outcome(), draft = structuredClone(read.drafts[0]!);
    draft.question = null;
    const first = { ...normalizeDraft(draft), drafts: [draft], usage: read.usage };
    const combined = combineProblemPages([pageRead(first), pageRead(read, 1)]);
    expect(combined.spec?.task.type).toBe('shortest_path'); expect(combined.graph?.edges).toHaveLength(4);
    expect(combined.spec?.uncertain?.map((q) => q.item)).toContain('graph');
    expect(combined.spec?.uncertain?.map((q) => q.item)).toContain('task.type');
    expect(confirmationQuestions(combined).find((q) => q.item === 'e3.w')?.page).toBe(1);
    expect(() => confirmProblem(combined.spec!, {})).toThrow(m.unresolved);
  });
  it('does not erase a failed-page issue while merging and never publishes a definitive spec', async () => {
    const read = await outcome(), bad = structuredClone(read);
    bad.issues = [{ code: 'read_failed', severity: 'blocking', message: m.failed }]; bad.spec = null;
    const combined = combineProblemPages([pageRead(read), pageRead(bad, 1)]);
    expect(combined.spec).toBeNull(); expect(combined.issues.some((i) => i.code === 'read_failed')).toBe(true);
  });
  it('capture add/remove/order is persisted and invalidates old results', async () => {
    const storage = createMemoryStorage();
    let s = reduce(fresh(), { type: 'manual_spec', spec: { ...initialProblem(), graph: (await outcome()).spec!.graph } });
    s = reduce(s, { type: 'problem_capture', photos: [{ ...photo, page: 0 }, { ...photo, id: 'two', page: 1 }] });
    await storage.sessions.put(s);
    expect((await storage.sessions.get(s.id))?.problemPhotos.map((p) => p.id)).toEqual(['photo', 'two']);
    s = reduce(s, { type: 'problem_capture', photos: [{ ...photo, id: 'two', page: 0 }] });
    expect(s.stage).toBe('problem_capture'); expect(s.spec).toBeUndefined(); expect(s.solution).toBeUndefined();
    expect(s.problemPhotos[0]?.page).toBe(0);
  });
});
