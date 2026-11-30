import { expect, it } from 'vitest';
import { parseWork, gradeWork } from '@mathtwin/work';
import type { ProblemSpec } from '@mathtwin/core';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';
import { sessionVocabulary } from '../src/flow/work-vocabulary.js';
import { reviewWork } from '../src/work-session.js';

const spec: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'u', label: 'U' }], edges: [] }, task: { type: 'elements' }, questionFormat: 'tu_luan' };
it('uses supplied question lines to check time arithmetic and retain the note', () => {
  const lines = [
    { text: 'Thời gian dừng là 25 phút', region: 'question' as const, index: 0, page: 0, conf: 1, alternatives: [] },
    { text: '60+25=85', region: 'solution' as const, index: 1, page: 0, conf: 1, alternatives: [] },
  ];
  const review = reviewWork(spec, lines);
  expect(review.grade.result.verdict).toBe('DUNG');
  expect(review.grade.result.notes.some(note => note.includes('chỉ kiểm phép tính'))).toBe(true);
  const state = { ...createSession('h4', ''), spec, specConfirmed: true, solution: { answer: {}, steps: [], notes: [] }, stage: 'work_review' as const,
    workSource: 'manual' as const, workLines: lines };
  const graded = sessionReducer(state, { type: 'work_answer', answer: { line: 1, text: '60+25=85' } });
  expect(graded.workGrade?.result.verdict).toBe('DUNG');
  const emptyQuestion = { ...state, workLines: lines.slice(1) };
  expect(gradeWork(spec, parseWork(emptyQuestion.workLines, sessionVocabulary(emptyQuestion, spec))).result.verdict).toBe('CAN_XAC_NHAN');
});
