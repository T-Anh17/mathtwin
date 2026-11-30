import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { applyWorkAnswers, gradeWork, parseWork, vocabularyOf } from '../src/index.js';
import type { WorkLine } from '../src/index.js';

// Reviewer regressions for understanding batch 3: correct postman work must never be graded SAI,
// including after the user skips every line the grader asks about.
const makeSpec = (labels: string[], edges: [string, string, number][], task: ProblemSpec['task']): ProblemSpec => ({
  graph: { directed: false, vertices: labels.map(id => ({ id, label: id })), edges: edges.map(([u, v, w], i) => ({ id: `e${i}`, u, v, w })) }, task, questionFormat: 'tu_luan',
});
// Odd vertices P and R; shortest P–R is PQR = 5; edge total 18; answer 23.
const O = makeSpec(['P', 'Q', 'R', 'S'], [['P', 'Q', 2], ['Q', 'R', 3], ['R', 'S', 1], ['S', 'P', 6], ['P', 'R', 6]], { type: 'postman', start: 'P' });
const linesOf = (texts: string[]): WorkLine[] => texts.map((text, index) => ({ text, index, page: 0, region: 'solution', conf: 1, alternatives: [] }));
const verdictAfterSkips = (texts: string[], spec = O): string[] => {
  let lines = linesOf(texts);
  const seen: string[] = [];
  for (let round = 0; round < 4; round++) {
    const graded = gradeWork(spec, parseWork(lines, vocabularyOf(spec)));
    seen.push(graded.result.verdict);
    if (graded.result.verdict !== 'CAN_XAC_NHAN') break;
    const asked = [...new Set((graded.questions ?? []).flatMap(q => q.lines ?? []))];
    if (!asked.length) break;
    lines = applyWorkAnswers(lines, asked.map(line => ({ line, skip: true })));
  }
  return seen;
};

describe('understanding batch 3 reviewer regressions', () => {
  it('joins a comma edge list of the repeated path without repeating the meeting vertex', () => {
    const parsed = parseWork(linesOf(['Lặp các cạnh RQ, QP.']), vocabularyOf(O));
    const duplicate = parsed.steps.find(s => s.claim.type === 'postman_duplicate');
    expect(duplicate?.claim).toMatchObject({ vertices: ['R', 'Q', 'P'] });
    expect(gradeWork(O, parsed).result.verdict).not.toBe('SAI');
    expect(verdictAfterSkips(['Các cạnh đi lặp lại: PQ, QR.'])).not.toContain('SAI');
  });

  it('does not read a following tour total as the length of the repeated path', () => {
    const texts = ['Đỉnh bậc lẻ: P và R.', 'Đường ngắn nhất từ R đến P: R → Q → P, dài 5.', 'Lặp các cạnh RQ, QP.', 'Tổng = 18 + 5 = 23.'];
    expect(gradeWork(O, parseWork(linesOf(texts), vocabularyOf(O))).result.verdict).toBe('DUNG');
  });

  it('never checks an untitled open return route as the postman tour', () => {
    for (const texts of [
      ['Ta tìm đường ngắn nhất từ R về P,', 'đó là R → Q → P, dài 3 + 2 = 5.'],
      ['Một đường đi Euler từ P đến R là PQRSPR, tổng độ dài 18.', 'Để quay lại điểm xuất phát và có đường đi ngắn nhất,', 'ta cần tìm đường đi ngắn nhất từ R về P bằng thuật toán', 'Dijkstra. Kết quả cho thấy lộ', 'trình ngắn nhất là R → Q → P, với tổng độ dài là:', '3 + 2 = 5', 'Vậy chu trình cần tìm là PQRSPRQP, dài 18 + 5 = 23.'],
    ]) expect(verdictAfterSkips(texts), texts.join(' / ')).not.toContain('SAI');
  });

  it('still rejects a closed tour that starts away from the start vertex', () => {
    const graded = gradeWork(O, parseWork(linesOf(['Hành trình của người đưa thư là RSPQRPQR.']), vocabularyOf(O)));
    expect(graded.result.verdict).toBe('SAI');
  });

  it('reads a shortest return path without a written length as the repeated path', () => {
    const parsed = parseWork(linesOf(['Đường đi ngắn nhất từ R đến P là RQP và có độ dài']), vocabularyOf(O));
    expect(parsed.steps.map(s => s.claim)).toEqual([expect.objectContaining({ type: 'postman_duplicate', vertices: ['R', 'Q', 'P'] })]);
    expect(gradeWork(O, parsed).result.verdict).toBe('DUNG');
  });

  it('joins a long wrapped sum under a shortest-length heading into the final answer', () => {
    const right = ['Độ dài đường đi ngắn nhất của người đó', '2 + 3 + 1 + 6 + 6 +', '2 + 3', '= 23'];
    expect(gradeWork(O, parseWork(linesOf(right), vocabularyOf(O))).result.verdict).toBe('DUNG');
    const off = ['Độ dài đường đi ngắn nhất của người đó', '2 + 3 + 1 + 6 + 6 +', '6', '= 24'];
    const graded = gradeWork(O, parseWork(linesOf(off), vocabularyOf(O)));
    expect(graded.result.verdict).toBe('SAI');
  });
});
