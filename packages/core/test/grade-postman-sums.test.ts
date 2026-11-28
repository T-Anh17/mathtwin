import { describe, expect, it } from 'vitest';
import { grade } from '../src/index.js';
import type { ClaimBody, ProblemSpec } from '../src/index.js';

const spec: ProblemSpec = {
  graph: { directed: false, vertices: ['A', 'B', 'C'].map((id) => ({ id, label: id })), edges: [
    { id: 'ab', u: 'A', v: 'B', w: 3 }, { id: 'bc', u: 'B', v: 'C', w: 4 }, { id: 'ca', u: 'C', v: 'A', w: 5 },
  ] }, task: { type: 'postman', start: 'A' }, questionFormat: 'tu_luan',
};
const reviewSpec: ProblemSpec = {
  ...spec,
  graph: { directed: false, vertices: ['A', 'B', 'C', 'D'].map((id) => ({ id, label: id })), edges: [
    { id: 'ab', u: 'A', v: 'B', w: 6 }, { id: 'bc', u: 'B', v: 'C', w: 5 },
    { id: 'ca', u: 'C', v: 'A', w: 7 }, { id: 'cd', u: 'C', v: 'D', w: 4 },
  ] },
};
const check = (body: ClaimBody, problem = spec) => grade(problem, [{ ...body, step: 1, raw: 'Phép cộng của học sinh' }]);

function expectNumbersFromFacts(message: string, facts: unknown): void {
  const numbers = (value: unknown): number[] => typeof value === 'number' ? [value]
    : Array.isArray(value) ? value.flatMap(numbers)
      : typeof value === 'object' && value !== null ? Object.values(value).flatMap(numbers) : [];
  const allowed = numbers(facts);
  for (const value of message.matchAll(/\d+(?:[.,]\d+)?/gu)) expect(allowed).toContain(Number(value[0].replace(',', '.')));
}

describe('postman arithmetic claims', () => {
  it('accepts the original edge weights in any order and the optimal total', () => {
    expect(check({ type: 'postman_base_length', terms: [5, 3, 4], value: 12 }).verdict).toBe('DUNG');
    expect(check({ type: 'postman_total_length', terms: [12, 0], value: 12 }).verdict).toBe('DUNG');
    expect(check({ type: 'postman_total_length', terms: [0, 12], value: 12 }).verdict).toBe('DUNG');
  });
  it('finds the first wrong arithmetic step even when its final number is right', () => {
    expect(check({ type: 'postman_base_length', terms: [6, 2, 4], value: 12 })).toMatchObject({ verdict: 'SAI', firstErrorStep: 1, errorCode: 'HIEU_SAI_DE' });
    expect(check({ type: 'postman_base_length', terms: [3, 4, 5], value: 13 })).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_PHEP_TINH' });
    expect(check({ type: 'postman_total_length', terms: [11, 1], value: 12 })).toMatchObject({ verdict: 'SAI', errorCode: 'HIEU_SAI_DE' });
  });
  it('explains copied weights even when the written total equals the correct total (review 2)', () => {
    const result = check({ type: 'postman_base_length', terms: [6, 5, 7, 3], value: 22 }, reviewSpec);
    expect(result).toMatchObject({ verdict: 'SAI', errorCode: 'HIEU_SAI_DE', facts: {
      reason: 'terms_mismatch', expectedTerms: [4, 5, 6, 7], gotTerms: [6, 5, 7, 3], missingTerms: [4], extraTerms: [3],
    } });
    expect(result.message).toContain('bài cộng 6 + 5 + 7 + 3');
    expect(result.message).toContain('trọng số các cạnh là 4, 5, 6, 7: thiếu 4, thừa 3');
    expect(result.message).not.toContain('đúng là 22, bài ghi 22');
    expectNumbersFromFacts(result.message, result.facts);
  });
  it('keeps a wrong sum of correctly copied weights as arithmetic (review 2)', () => {
    const result = check({ type: 'postman_base_length', terms: [6, 5, 7, 4], value: 23 }, reviewSpec);
    expect(result).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_PHEP_TINH', facts: { expected: 22, got: 23 } });
    expect(result.message).toContain('đúng là 22, bài ghi 23');
  });
  it.each([[22, 9], [9, 22]])('diagnoses a nonoptimal repeated part in %j (review 3)', (...terms) => {
    const result = check({ type: 'postman_total_length', terms, value: 31 }, reviewSpec);
    expect(result).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_LUA_CHON', facts: {
      reason: 'duplicate_mismatch', expectedTerms: [22, 4], gotTerms: terms,
    } });
    expect(result.message).toContain('phần đi lặp ngắn nhất là 4, bài lấy 9');
    expect(result.message).not.toContain('Hãy tính lại');
    expectNumbersFromFacts(result.message, result.facts);
  });
  it.each([[21, 4], [21, 9]])('explains an incorrect base term in %j (review 3)', (...terms) => {
    const result = check({ type: 'postman_total_length', terms, value: terms[0]! + terms[1]! }, reviewSpec);
    expect(result).toMatchObject({ verdict: 'SAI', errorCode: 'HIEU_SAI_DE', facts: { reason: 'base_mismatch' } });
    expect(result.message).toContain('tổng trọng số ban đầu đúng là 22, bài lấy 21');
    expectNumbersFromFacts(result.message, result.facts);
  });
  it('only calls the total an arithmetic error once both terms are correct (review 3)', () => {
    expect(check({ type: 'postman_total_length', terms: [22, 4], value: 26 }, reviewSpec).verdict).toBe('DUNG');
    expect(check({ type: 'postman_total_length', terms: [4, 22], value: 27 }, reviewSpec)).toMatchObject({
      verdict: 'SAI', errorCode: 'SAI_PHEP_TINH', facts: { expected: 26, got: 27, sumOfTerms: 26 },
    });
    expect(check({ type: 'postman_total_length', terms: [22, 9], value: 26 }, reviewSpec).errorCode).toBe('SAI_LUA_CHON');
  });
  it.each([
    { terms: [4, 5, 6, 7, 4], missingTerms: [], extraTerms: [4] },
    { terms: [5, 6, 7], missingTerms: [4], extraTerms: [] },
  ])('reports only the missing or extra weights present in facts: $terms', ({ terms, missingTerms, extraTerms }) => {
    const result = check({ type: 'postman_base_length', terms, value: 22 }, reviewSpec);
    expect(result.facts).toMatchObject({ missingTerms, extraTerms });
    expectNumbersFromFacts(result.message, result.facts);
  });
  it('preserves repeated weights of parallel edges when comparing terms', () => {
    const parallel: ProblemSpec = { ...spec, graph: { directed: false, vertices: spec.graph.vertices.slice(0, 2), edges: [
      { id: 'ab1', u: 'A', v: 'B', w: 4 }, { id: 'ab2', u: 'A', v: 'B', w: 4 },
    ] } };
    expect(check({ type: 'postman_base_length', terms: [4, 4], value: 8 }, parallel).verdict).toBe('DUNG');
    expect(check({ type: 'postman_base_length', terms: [4, 5], value: 8 }, parallel)).toMatchObject({
      errorCode: 'HIEU_SAI_DE', facts: { missingTerms: [4], extraTerms: [5] },
    });
  });
  it('accepts decimal sums without accepting material differences (review 5)', () => {
    const decimal: ProblemSpec = { ...spec, graph: { directed: false, vertices: spec.graph.vertices.slice(0, 2), edges: [
      { id: 'ab1', u: 'A', v: 'B', w: 0.1 }, { id: 'ab2', u: 'A', v: 'B', w: 0.2 },
    ] } };
    expect(check({ type: 'postman_base_length', terms: [0.1, 0.2], value: 0.3 }, decimal).verdict).toBe('DUNG');
    expect(check({ type: 'postman_total_length', terms: [0.3, 0], value: 0.3 }, decimal).verdict).toBe('DUNG');
    expect(check({ type: 'postman_total_length', terms: [0, 0.3], value: 0.30001 }, decimal).errorCode).toBe('SAI_PHEP_TINH');
    expect(check({ type: 'postman_base_length', terms: [0.1, 0.20001], value: 0.3 }, decimal).errorCode).toBe('HIEU_SAI_DE');
    expect(check({ type: 'postman_total_length', terms: [0.3, 0.00001], value: 0.30001 }, decimal).errorCode).toBe('SAI_LUA_CHON');
  });
});
