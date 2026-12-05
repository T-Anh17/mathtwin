import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cameraPreviewReaders } from '../src/preview-readers.js';
import { previewWorkImage, previewWorkLines, previewWorkVariant } from '../src/preview-work.js';
import { previewVi } from '../src/preview.vi.js';
import { autoSolveDecision } from '../src/flow/auto-solve.js';
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { readWorkPages } from '../src/flow/work-reading.js';
import { sessionVocabulary } from '../src/flow/work-vocabulary.js';
import { resultView } from '../src/flow/view.js';
import { ResultScreen } from '../src/ResultScreen.js';
import { SolutionScreen } from '../src/SolutionScreen.js';
import { emptyProductActions } from '../src/sample-data.js';
import type { PreviewWork } from '../src/preview-work.js';
import type { Session } from '../src/flow/types.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function readProblem(state = 'ok') {
  const reading = cameraPreviewReaders(state).problem([]); await vi.runAllTimersAsync();
  return autoSolveDecision(await reading);
}

async function readPreviewWork(variant: PreviewWork): Promise<Session> {
  const decision = await readProblem();
  if (decision.kind !== 'solve') throw new Error('Expected readable preview');
  let session = reduce(createSession('preview', ''), { type: 'manual_spec', spec: decision.spec });
  session = reduce(session, { type: 'work_capture', source: 'photo' });
  session = reduce(session, { type: 'work_photos', photos: [{ id: 'preview-work', page: 0, width: 1000, height: 900 }] });
  // Model raster ink inside the exact boxes shared by the SVG and transcription.
  const pixels = new Uint8ClampedArray(1000 * 900 * 4).fill(255);
  for (const line of previewWorkLines(variant)) {
    for (let y = Math.ceil(line.box![1] * .9) + 4; y < Math.floor(line.box![3] * .9) - 4; y++) {
      for (let x = 48; x < 500; x++) {
        if (x % 12 > 2) continue;
        const i = (y * 1000 + x) * 4; pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
      }
    }
  }
  const reading = readWorkPages({ count: 1, reader: cameraPreviewReaders('ok', variant).text,
    vocab: sessionVocabulary(session, session.spec!), signal: new AbortController().signal,
    load: async () => ({ width: 1000, height: 900, pixels }), progress: () => {},
    checkpoint: async (reading) => { session = reduce(session, { type: 'work_page', reading }); } });
  await vi.runAllTimersAsync(); await reading;
  expect(session.workPages?.[0]?.needsRegion).toBe(false);
  expect(session.workLines.filter((line) => line.missing)).toHaveLength(0);
  return reduce(session, { type: 'work_read', lines: [], ms: 0 });
}

it('selects both preview transcriptions from bl and keeps the photographed text and boxes in sync', () => {
  expect(previewWorkVariant('?tt=ok&bl=dung')).toBe('dung');
  expect(previewWorkVariant('?bl=sai')).toBe('sai'); expect(previewWorkVariant('?bl=unknown')).toBe('sai');
  for (const variant of ['sai', 'dung'] as const) {
    const svg = decodeURIComponent(previewWorkImage(variant).split(',')[1]!);
    expect(svg).toContain(previewVi.title);
    for (const line of previewWorkLines(variant)) {
      expect(svg).toContain(`>${line.text}</text>`);
      expect(line.box![1]).toBeGreaterThanOrEqual(0); expect(line.box![3]).toBeLessThanOrEqual(1000);
    }
  }
});

it('grades the faulty addition as SAI and circles the matching real preview row', async () => {
  const session = await readPreviewWork('sai');
  expect(session.workGrade?.questions).toHaveLength(0);
  expect(session.workGrade?.result).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_PHEP_TINH' });
  const data = resultView(session); if (data.verdict !== 'sai') throw new Error('Expected wrong preview');
  expect(data.written).toBe('n(D) = n(B) + w(BD) = 1 + 3 = 5');
  expect(data.errorMarks[0]?.box).toEqual(previewWorkLines('sai')[4]!.box);
  const html = renderToStaticMarkup(createElement(ResultScreen, { state: 'du-lieu', data, actions: emptyProductActions,
    pages: [{ image: previewWorkImage('sai'), width: 1000, height: 900 }], onBack: () => {} }));
  expect(html).toContain('mark-wrong'); expect(html).toContain('Sai ở đây');
  expect(html).toContain('n(D) = n(B) + w(BD) = 1 + 3 = 5');
});

it('withholds ĐÚNG for correct photographed work until review_ack', async () => {
  const session = await readPreviewWork('dung');
  expect(session.workGrade?.questions).toHaveLength(0);
  expect(resultView(session).verdict).toBe('can_xac_nhan');
  expect(session.reviewAcknowledged).toBe(false);
  expect(resultView(reduce(session, { type: 'review_ack' })).verdict).toBe('dung');
});

it('solves tt=chua-chac with a visible uncertain weight and blocks grading until confirmation', async () => {
  const read = cameraPreviewReaders('chua-chac').problem([]); await vi.runAllTimersAsync();
  const outcome = await read, decision = autoSolveDecision(outcome);
  expect(decision).toMatchObject({ kind: 'solve', assumed: [{ used: 3, alternatives: [5] }] });
  if (decision.kind !== 'solve') throw new Error('Expected assumed preview');
  let session = reduce({ ...createSession('uncertain', ''), stage: 'problem_reading', problemPhotos: [{ id: 'question', page: 0, width: 1000, height: 900 }] },
    { type: 'auto_solved', outcome, ms: 1 });
  const html = renderToStaticMarkup(createElement(SolutionScreen, { session, busy: false, onBack: () => {}, onWork: () => {} }));
  expect(html).toContain('Máy chưa chắc'); expect(html.replace(/data-edge="[^"]*"/g, '')).not.toMatch(/\be\d+\b|\bv\d+\b/);
  expect(reduce(session, { type: 'work_capture', source: 'photo' }).stage).toBe('solution');
  session = reduce(session, { type: 'assumption_confirm', item: decision.assumed[0]!.item });
  expect(reduce(session, { type: 'work_capture', source: 'photo' }).stage).toBe('work_capture');
});
