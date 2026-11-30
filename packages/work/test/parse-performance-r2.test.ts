import { expect, it } from 'vitest';
import { gradeWork, createWorkParser, vocabularyOf, applyWorkAnswers } from '../src/index.js';
import type { ProblemSpec } from '@mathtwin/core';
import type { WorkLine } from '../src/index.js';

it.each([false, true])('bounds 50 synthetic noisy OCR lines and repeated answers (alternatives: %s)', alternatives => {
  const spec: ProblemSpec = { graph: { directed: false, vertices: ['A','B','C','D','E','F'].map(id => ({ id, label: id })), edges: [] }, task: { type: 'connectivity' }, questionFormat: 'tu_luan' };
  const question = ['Cho đồ thị vô hướng với các đỉnh A, B, C, D, E, F. Hãy xét tính liên thông và tìm đường đi giữa các đỉnh trong đồ thị.'];
  let lines: WorkLine[] = Array.from({ length: 50 }, (_, index) => {
    const text = `Ta nhậnn xétt đừơng đj ngắnn nhấtt từ a tới B${index} qua đỉnh c: nhãnn khoảg cách ∅ § ${index}, thàhh phầnn liêh thôhg chưaa biếtt.`;
    return { index, page: 0, text, conf: 0.91, alternatives: alternatives ? [text.replace('B', 'D'), text + ' ?'] : [] };
  });
  const parseSession = createWorkParser();
  const durations: number[] = [];
  for (let i = 0; i < 4; i++) {
    const start = performance.now();
    const parsed = parseSession(lines, vocabularyOf(spec, question));
    const graded = gradeWork(spec, parsed);
    durations.push(performance.now() - start);
    expect(graded.result.verdict).toBe('CAN_XAC_NHAN');
    lines = applyWorkAnswers(lines, [{ line: i, text: 'Đồ thị không liên thông.' }]);
  }
  console.log('R2 OCR milliseconds:', JSON.stringify(durations));
  expect(Math.max(...durations)).toBeLessThan(alternatives ? 3000 : 300);
  // The standalone benchmark enforces the 300 ms target without competing
  // renderer/property-test workers; retain the prompt's 3 s CI stress allowance.
}, 120000);
