import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import type { ReadOutcome } from '@mathtwin/reader';
import type { WorkLine, WorkQuestion } from '@mathtwin/work';
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { QuickReviewScreen, WorkScreen } from '../src/WorkScreen.js';
import { initialTexts, quickAnswers, quickReviewQuestions } from '../src/work-session.js';
import type { QuickItem } from '../src/work-session.js';
import { workVi } from '../src/work.vi.js';

const noop = () => {};
const spec: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'A', label: 'A' }, { id: 'B', label: 'B' }, { id: 'C', label: 'C' }],
  edges: [{ id: 'e1', u: 'A', v: 'B' }, { id: 'e2', u: 'B', v: 'C' }] }, task: { type: 'elements' }, questionFormat: 'tu_luan' };
const line = (index: number, text: string, conf = 1): WorkLine => ({ text, conf, alternatives: [], index, page: 0, region: 'solution' });
const q = (kind: WorkQuestion['kind'], lines: number[], shownText: string, extra: Partial<WorkQuestion> = {}): WorkQuestion =>
  ({ kind, lines, page: 0, shownText, options: [], ...extra });
const item = (question: WorkQuestion, lines: WorkLine[], texts?: Record<number, string>, skip = false): QuickItem => {
  const initial = initialTexts(question, lines);
  return { question, initial, texts: texts ?? { ...initial }, skip };
};

describe('quick review of uncertain lines', () => {
  const lines = [line(0, 'Đồ thị có 3 đỉnh.', 0.5), line(1, 'Vì vậy ta xét tiếp'), line(2, 'Đồ thị có 2 cạnh.', 0.6)];
  const reading = q('reading', [0], 'Đồ thị có 3 đỉnh.'), unparsed = q('unparsed', [1], 'Vì vậy ta xét tiếp');

  it('keeps only questions a reader can settle from the crop and the text', () => {
    const all = [reading, unparsed, q('struck', [2], 'x'), q('region', [2], 'x'), q('reading', [2], '', { reason: 'missing' })];
    expect(quickReviewQuestions(all)).toEqual([reading, unparsed]);
  });

  it('confirms untouched readings, answers not-understood lines only when edited or skipped', () => {
    expect(quickAnswers([item(reading, lines), item(unparsed, lines)])).toEqual([{ line: 0, text: 'Đồ thị có 3 đỉnh.' }]);
    expect(quickAnswers([item(reading, lines, { 0: 'Đồ thị có 8 đỉnh.' })])).toEqual([{ line: 0, text: 'Đồ thị có 8 đỉnh.' }]);
    expect(quickAnswers([item(unparsed, lines, { 1: 'Đồ thị có 2 cạnh.' })])).toEqual([{ line: 1, text: 'Đồ thị có 2 cạnh.' }]);
    expect(quickAnswers([item(unparsed, lines, undefined, true)])).toEqual([{ line: 1, skip: true }]);
    // An emptied field is not an answer: the line stays asked rather than being confirmed as blank.
    expect(quickAnswers([item(reading, lines, { 0: '  ' })])).toEqual([]);
  });

  it('renders every quick item with its crop field, skip box and one submit for all', () => {
    const html = renderToStaticMarkup(createElement(QuickReviewScreen, { questions: [reading, unparsed], lines, pages: [],
      onSubmit: noop, onOneByOne: noop, onBack: noop }));
    expect(html).toContain(workVi.quickCount(2)); expect(html).toContain(workVi.quickReading); expect(html).toContain(workVi.quickUnparsed);
    expect(html.match(/<textarea/gu)?.length).toBe(2); expect(html).toContain(workVi.quickSkip);
    expect(html).toContain(workVi.quickSubmit(1)); expect(html).toContain(workVi.oneByOne);
  });

  it('offers quick review from the work screen when two or more lines are pending', () => {
    const html = renderToStaticMarkup(createElement(WorkScreen, { spec, initialLines: lines, pages: [], onBack: noop }));
    expect(html).toContain(workVi.oneByOne);
    expect(html).toMatch(/Soát nhanh \d+ dòng/u);
  });

  it('applies a batch of answers in one event and grades once', () => {
    const outcome: ReadOutcome = { spec, graph: spec.graph, graphUncertain: [], issues: [], drafts: [], usage: { passes: 1, latencyMs: 1, engine: 'fake' } };
    const photo = { id: 'p1', width: 10, height: 10, page: 0 };
    let s = createSession('s1', '2026-11-30T00:00:00Z');
    s = reduce(s, { type: 'problem_photos', photos: [photo] }); s = reduce(s, { type: 'problem_read_request' });
    s = reduce(s, { type: 'problem_read', outcome, ms: 1 }); s = reduce(s, { type: 'spec_confirmed', spec });
    s = reduce(s, { type: 'retake', target: 'work' }); s = reduce(s, { type: 'work_photos', photos: [{ ...photo, id: 'w1' }] });
    s = reduce(s, { type: 'work_read', lines: [line(0, 'Đồ thị có 3 đỉnh.', 0.3), line(1, 'Đồ thị có 2 cạnh.', 0.3)], ms: 1 });
    expect(s.workGrade?.questions.length).toBe(2);
    const answered = reduce(s, { type: 'work_answers', answers: [{ line: 0, text: 'Đồ thị có 3 đỉnh.' }, { line: 1, text: 'Đồ thị có 2 cạnh.' }] });
    expect(answered.workGrade?.questions).toEqual([]);
    expect(answered.workAnswers).toHaveLength(2);
    expect(answered.workLines.every((l) => l.textConfirmed)).toBe(true);
    // Unknown lines are ignored; a batch with none left is a no-op.
    expect(reduce(s, { type: 'work_answers', answers: [{ line: 9, text: 'x' }] })).toBe(s);
  });
});
