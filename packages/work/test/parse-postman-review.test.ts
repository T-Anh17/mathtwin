import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { gradeWork, parseWork } from '../src/index.js';
import type { WorkLine, WorkVocabulary } from '../src/index.js';

const spec: ProblemSpec = {
  graph: { directed: false, vertices: ['A', 'B', 'C', 'D'].map((id) => ({ id, label: id })), edges: [
    { id: 'ab', u: 'A', v: 'B', w: 6 }, { id: 'bc', u: 'B', v: 'C', w: 5 },
    { id: 'ca', u: 'C', v: 'A', w: 7 }, { id: 'cd', u: 'C', v: 'D', w: 4 },
  ] }, task: { type: 'postman', start: 'A' }, questionFormat: 'tu_luan',
};
const vocab: WorkVocabulary = { vertexLabels: ['A', 'B', 'C', 'D'], edgeNames: [], task: 'postman', questionFormat: 'tu_luan', statementIds: [], questionText: [] };
const lines = (texts: string[]): WorkLine[] => texts.map((text, index) => ({ text, index, page: 0, conf: 0.95, alternatives: [] }));
const parse = (texts: string[]) => parseWork(lines(texts), vocab);

describe('postman review regressions', () => {
  it('does not grade an unrelated sum after intervening prose (review 1)', () => {
    const parsed = parse(['Tổng trọng số ban đầu là:', 'bằng tổng các cạnh', '2 + 2 = 4']);
    expect(parsed.steps).toEqual([]);
    expect(parsed.unchecked).toContain(2);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('SAI');
  });
  it.each(['Một phép tính phụ chưa rõ = ?', 'Đồ thị liên thông', 'Chu trình:', 'a) có bậc 3'])('clears the heading after another logical line: %s', (barrier) => {
    const parsed = parse(['Tổng trọng số ban đầu là:', barrier, '2 + 2 = 4']);
    expect(parsed.steps.every(({ claim }) => claim.type !== 'postman_base_length')).toBe(true);
    expect(parsed.unchecked).toContain(2);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('SAI');
  });
  it.each(['bằng tổng các cạnh; 2 + 2 = 4', 'Đồ thị liên thông; 2 + 2 = 4', 'x = ?; 2 + 2 = 4'])('also consumes the local heading after a different clause: %s', (text) => {
    const parsed = parse(['Tổng trọng số ban đầu là:', text]);
    expect(parsed.steps).toEqual([]);
    expect(parsed.unchecked).toContain(1);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('SAI');
  });
  it('keeps an immediately following wrapped sum and its original source lines', () => {
    const parsed = parse(['Tổng trọng số ban đầu là:', 'S = 6 + 5 + 7', '+ 4 = 22']);
    expect(parsed.steps).toMatchObject([{ lines: [1, 2], claim: { type: 'postman_base_length', terms: [6, 5, 7, 4], value: 22 } }]);
    expect(gradeWork(spec, parsed).result.verdict).toBe('DUNG');
  });
  it('does not reuse a heading after a low confidence reading, ignored region, or table', () => {
    for (const barrier of [
      { text: 'không rõ', conf: 0.2 },
      { text: 'A', region: 'figure' as const },
      { text: 'x = ?', region: 'table' as const },
      { text: 'bằng tổng các cạnh', skipped: true },
    ]) {
      const source = lines(['Tổng trọng số ban đầu là:', barrier.text, '2 + 2 = 4']);
      source[1] = { ...source[1]!, ...barrier };
      expect(parseWork(source, vocab).steps).toEqual([]);
    }
    const source = lines(['Tổng trọng số ban đầu là:', '2 + 2 = 4']);
    source[0]!.conf = 0.2;
    expect(parseWork(source, vocab).steps).toEqual([]);
  });
  it.each([
    ['S = 6 + 5 + 7 + 3 = 22', 'HIEU_SAI_DE', 'thiếu 4, thừa 3'],
    ['S = 6 + 5 + 7 + 4 = 23', 'SAI_PHEP_TINH', 'đúng là 22, bài ghi 23'],
  ])('grades the first base error on its source line: %s (review 2)', (sum, errorCode, message) => {
    const parsed = parse(['Tổng trọng số ban đầu là:', sum, 'Tổng trọng số nhỏ nhất của chu trình:', '22 + 4 = 26']);
    const result = gradeWork(spec, parsed);
    expect(result).toMatchObject({ result: { verdict: 'SAI', firstErrorStep: 1, errorCode }, firstErrorLines: [1] });
    expect(result.result.message).toContain(message);
  });
  it.each([
    ['22 + 9 = 31', 'SAI_LUA_CHON', 'phần đi lặp ngắn nhất là 4, bài lấy 9'],
    ['21 + 4 = 25', 'HIEU_SAI_DE', 'tổng trọng số ban đầu đúng là 22, bài lấy 21'],
    ['22 + 4 = 27', 'SAI_PHEP_TINH', 'đúng là 26, bài ghi 27'],
  ])('grades the first total error on its source line: %s (review 3)', (sum, errorCode, message) => {
    const parsed = parse(['Tổng trọng số ban đầu là:', '6 + 5 + 7 + 4 = 22', 'Tổng trọng số nhỏ nhất của chu trình:', sum]);
    const result = gradeWork(spec, parsed);
    expect(result).toMatchObject({ result: { verdict: 'SAI', firstErrorStep: 2, errorCode }, firstErrorLines: [3] });
    expect(result.result.message).toContain(message);
  });
  it.each([
    'Tổng trọng số ban đầu là:', 'Tổng trọng số các cạnh:', 'Tổng độ dài ban đầu',
    'Tổng trọng số của đồ thị là', 'Tổng độ dài các cạnh là:',
  ])('recognizes an unambiguous base heading: %s (review 4)', (heading) => {
    expect(parse([heading, '6 + 5 + 7 + 4 = 22']).steps).toMatchObject([
      { lines: [1], claim: { type: 'postman_base_length', terms: [6, 5, 7, 4], value: 22 } },
    ]);
  });
  it.each([
    'Tổng trọng số nhỏ nhất của chu trình:', 'Tổng trọng số nhỏ nhất của chu trình',
    'Tổng độ dài nhỏ nhất', 'Tổng trọng số hành trình:', 'Tổng độ dài của hành trình là',
    'Tổng trọng số chu trình:', 'Tổng độ dài của chu trình nhỏ nhất là:',
  ])('recognizes an unambiguous total heading: %s (review 4)', (heading) => {
    expect(parse([heading, '22 + 4 = 26']).steps).toMatchObject([
      { lines: [1], claim: { type: 'postman_total_length', terms: [22, 4], value: 26 } },
    ]);
  });
  it.each([
    'Tổng trọng số:', 'Tổng độ dài:', 'Tổng trọng số ban đầu hay hành trình:',
    'Tổng trọng số các cạnh chưa biết:', 'Tổng trọng số ban đầu của chu trình:',
    'Tổng độ dài ban đầu của chu trình là', 'Tổng độ dài ban đầu của chu trình',
  ])('leaves ambiguous headings unchecked: %s (review 4)', (heading) => {
    const parsed = parse([heading, '2 + 2 = 4']);
    expect(parsed.steps).toEqual([]);
    expect(parsed.unchecked).toEqual([0, 1]);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('SAI');
  });
  it('accepts comma decimal arithmetic through parsing and grading (review 5)', () => {
    const decimal: ProblemSpec = { ...spec, graph: { ...spec.graph, edges: [
      { id: 'ab1', u: 'A', v: 'B', w: 0.1 }, { id: 'ab2', u: 'A', v: 'B', w: 0.2 },
    ] } };
    const parsed = parse(['Tổng trọng số các cạnh:', '0,1 + 0,2 = 0,3', 'Tổng độ dài nhỏ nhất:', '0,3 + 0 = 0,3']);
    expect(parsed.steps).toHaveLength(2);
    expect(gradeWork(decimal, parsed).result.verdict).toBe('DUNG');
  });
  it.each([
    ['Tổng trọng số ban đầu là: 6 + 5 + 7 + 4 = 22', { type: 'postman_base_length', terms: [6, 5, 7, 4], value: 22 }],
    ['Tổng trọng số nhỏ nhất của chu trình: 22 + 4 = 26', { type: 'postman_total_length', terms: [22, 4], value: 26 }],
  ])('reads a heading and its sum on one line: %s (round 2, point 2)', (text, claim) => {
    expect(parse([text]).steps).toMatchObject([{ lines: [0], claim }]);
  });
  it('grades a one-line base sum with a miscopied weight on that line', () => {
    const parsed = parse(['Tổng trọng số ban đầu là: 6 + 5 + 7 + 3 = 21']);
    expect(gradeWork(spec, parsed)).toMatchObject({ result: { verdict: 'SAI', errorCode: 'HIEU_SAI_DE' }, firstErrorLines: [0] });
  });
  it('keeps the ordinary reading when a one-line heading is not followed by a complete sum', () => {
    const parsed = parse(['Tổng trọng số nhỏ nhất của chu trình: 26']);
    expect(parsed.steps).toEqual([]);
    expect(parsed.unchecked).toEqual([0]);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('SAI');
  });
  it('does not grade a tour added edge by edge as a postman total', () => {
    const parsed = parse(['Tổng trọng số của chu trình:', '6 + 5 + 4 + 4 + 7 = 27']);
    expect(parsed.steps.every(({ claim }) => claim.type !== 'postman_total_length')).toBe(true);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('SAI');
  });
  it('does not invent an edge count from a repeated-edge action (review 6, also reproduced on HEAD)', () => {
    const parsed = parse(['Ta lặp cạnh CD nên', '4 + 0 = 4']);
    expect(parsed.steps).toEqual([]);
    expect(parsed.unchecked.length).toBeGreaterThan(0);
    expect(gradeWork(spec, parsed).result.verdict).not.toBe('DUNG');
  });
});

describe('sum headings outside postman keep their earlier reading (round 2, point 1)', () => {
  const triangle: ProblemSpec['graph'] = { directed: false, vertices: ['A', 'B', 'C'].map((id) => ({ id, label: id })), edges: [
    { id: 'ab', u: 'A', v: 'B', w: 3 }, { id: 'bc', u: 'B', v: 'C', w: 4 }, { id: 'ca', u: 'C', v: 'A', w: 5 },
  ] };
  const other = (task: WorkVocabulary['task']): WorkVocabulary => ({ ...vocab, task, vertexLabels: ['A', 'B', 'C'] });
  const tsp: ProblemSpec = { graph: triangle, task: { type: 'tsp', start: 'A', method: 'optimal' }, questionFormat: 'tu_luan' };
  const path: ProblemSpec = { graph: triangle, task: { type: 'shortest_path', from: 'A', to: 'C' }, questionFormat: 'tu_luan' };
  it.each(['Tổng trọng số của chu trình:', 'Tổng trọng số nhỏ nhất:'])('joins a TSP heading with its sum: %s', (heading) => {
    const parsed = parseWork(lines(['Chu trình: A - B - C - A', heading, '3 + 4 + 5 = 12']), other('tsp'));
    expect(parsed.steps).toMatchObject([
      { claim: { type: 'walk', kind: 'tsp_tour', vertices: ['A', 'B', 'C', 'A'] } },
      { lines: [1, 2], claim: { type: 'length', vertices: ['A', 'B', 'C', 'A'], value: 12 } },
      ...(heading.includes('nhỏ nhất') ? [{ lines: [1, 2], claim: { type: 'final_answer', value: 12 } }] : []),
    ]);
    expect(parsed.unchecked).toEqual([]);
    expect(gradeWork(tsp, parsed).result.verdict).toBe('DUNG');
  });
  it('joins a shortest-path length heading with its value', () => {
    const parsed = parseWork(lines(['Đường đi ngắn nhất: A - C', 'Tổng độ dài:', '5']), other('shortest_path'));
    expect(parsed.steps).toMatchObject([
      { claim: { type: 'walk', kind: 'path', vertices: ['A', 'C'] } },
      { lines: [1, 2], claim: { type: 'length', vertices: ['A', 'C'], value: 5 } },
      { lines: [1, 2], claim: { type: 'final_answer', value: 5 } },
    ]);
    expect(gradeWork(path, parsed).result.verdict).not.toBe('SAI');
  });
});
