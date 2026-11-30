import { describe, expect, it } from 'vitest';
import { evaluateStatement, grade, validateSpec } from '../src/index.js';
import type { ClaimBody, ProblemSpec } from '../src/index.js';

const spec: ProblemSpec = { graph: { directed: false, vertices: ['v1', 'v2', 'v3', 'v4'].map((id, i) => ({ id, label: ['P', 'Q', 'R', 'S'][i]! })), edges: [
  { id: 'pq', name: 'a', u: 'v1', v: 'v2', w: 2 }, { id: 'qr', name: 'b', u: 'v2', v: 'v3', w: 3 },
  { id: 'rp', name: 'c', u: 'v3', v: 'v1', w: 4 }, { id: 'rs', name: 'd', u: 'v3', v: 'v4', w: 5 },
] }, task: { type: 'postman', start: 'v1' }, questionFormat: 'tu_luan' };
const refs = ['pq', 'qr', 'rp', 'rs'];
const check = (body: ClaimBody, problem = spec) => grade(problem, [{ ...body, step: 1, raw: 'Lời giải học sinh' }]);
const base = { type: 'postman_base_length' as const, edges: refs, terms: [2, 3, 4, 5], value: 14 };
const tour = { type: 'postman_route_length' as const, edges: [...refs, 'rs'], terms: [2, 3, 4, 5, 5], value: 19 };

describe('named base and complete postman-route sums', () => {
  it.each([
    refs, ['a', 'b', 'c', 'd'], [['Q', 'P'], ['R', 'Q'], ['P', 'R'], ['S', 'R']].map((pair) => JSON.stringify(pair)),
    [['v2', 'v1'], ['v3', 'v2'], ['v1', 'v3'], ['v4', 'v3']].map((pair) => JSON.stringify(pair)),
  ])('resolves explicit identities without selecting by weight: %j', (...edges) => expect(check({ ...base, edges }).verdict).toBe('DUNG'));
  it('checks edge identity, rather than just the multiset of written weights', () => {
    const result = check({ ...base, terms: [3, 2, 4, 5] });
    expect(result).toMatchObject({ verdict: 'SAI', errorCode: 'HIEU_SAI_DE', facts: { expected: 2, got: 3, edgeId: 'pq', index: 0 } });
    expect(result.message).toContain('cạnh a');
    expect(result.message).toContain('đúng là 2, bài chép 3');
  });
  it('checks coverage even if repeated named edges have equal weights', () => {
    const equal: ProblemSpec = { ...spec, graph: { ...spec.graph, edges: spec.graph.edges.map((edge) => ({ ...edge, w: 2 })) } };
    expect(check({ ...base, edges: ['pq', 'pq', 'rp', 'rs'], terms: [2, 2, 2, 2], value: 8 }, equal).errorCode).toBe('HIEU_SAI_DE');
  });
  it('accepts a minimum repeated route and reports a bad addition separately', () => {
    expect(check(tour).verdict).toBe('DUNG');
    expect(check({ ...tour, value: 20 })).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_PHEP_TINH', facts: { expected: 19, got: 20 } });
  });
  it.each([
    { ...tour, edges: [...refs, 'qr'], terms: [2, 3, 4, 5, 3], value: 17 },
    { ...tour, edges: ['pq', 'qr', 'rp', 'pq'], terms: [2, 3, 4, 2], value: 11 },
    { ...tour, terms: [2, 3, 4, 6, 4] },
    { ...tour, edges: [...refs, 'missing'] },
    { ...tour, terms: [2, 3, 4, 5] },
  ])('rejects invalid whole-route data: %j', (claim) => expect(check(claim)).toMatchObject({ verdict: 'SAI', errorCode: 'HIEU_SAI_DE' }));
  it('checks optimality only after copying, coverage and odd parity', () => {
    const result = check({ ...tour, edges: [...tour.edges, 'pq', 'pq'], terms: [...tour.terms, 2, 2], value: 23 });
    expect(result).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_LUA_CHON', facts: { expected: 5, got: 9 } });
  });
  it('asks about parallel identities rather than using the term to choose an edge', () => {
    const parallel: ProblemSpec = { ...spec, graph: { ...spec.graph, edges: [...spec.graph.edges, { id: 'pq2', u: 'v1', v: 'v2', w: 9 }] } };
    expect(check({ ...base, edges: [JSON.stringify(['P', 'Q']), 'qr', 'rp', 'rs'] }, parallel).verdict).toBe('CAN_XAC_NHAN');
  });
  it('respects reading confidence and uncertain graph weights', () => {
    const result = grade(spec, [{ ...base, terms: [9, 3, 4, 5], step: 1, raw: '', conf: 0.2 }]);
    expect(result.verdict).toBe('CAN_XAC_NHAN');
    expect(check({ ...base, terms: [9, 3, 4, 5], value: 21 }, { ...spec, uncertain: [{ item: 'pq.w', candidates: [9] }] }).verdict).toBe('CAN_XAC_NHAN');
  });
  it('keeps every number in the error message grounded in facts', () => {
    for (const claim of [{ ...base, terms: [9, 3, 4, 5] }, { ...tour, value: 20 }, { ...tour, terms: [2, 3] }]) {
      const result = check(claim);
      const numbers = (value: unknown): number[] => typeof value === 'number' ? [value] : Array.isArray(value) ? value.flatMap(numbers)
        : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbers) : [];
      for (const token of result.message.matchAll(/\d+(?:[.,]\d+)?/gu)) expect(numbers(result.facts)).toContain(Number(token[0].replace(',', '.')));
    }
  });
  it('checks original Euler paths without imposing the closed postman start', () => {
    expect(check({ type: 'walk', kind: 'euler_path', vertices: ['v3', 'v1', 'v2', 'v3', 'v4'] }).verdict).toBe('DUNG');
    expect(check({ type: 'walk', kind: 'euler_path', vertices: ['v3', 'v1', 'v2', 'v3', 'v1', 'v3', 'v4'] }).errorCode).toBe('LAP');
  });
});

describe('written terms of an independent path length', () => {
  const body: Extract<ClaimBody, { type: 'length' }> = { type: 'length', vertices: ['v1', 'v2', 'v3'], terms: [2, 3], value: 5 };
  it('accepts a candidate that is not a shortest-path conclusion', () => {
    const path: ProblemSpec = { ...spec, task: { type: 'shortest_path', from: 'v1', to: 'v3' } };
    expect(check(body, path).verdict).toBe('DUNG');
  });
  it.each([
    [{ ...body, terms: [3, 2] }, 'HIEU_SAI_DE'], [{ ...body, terms: [2] }, 'HIEU_SAI_DE'],
    [{ ...body, value: 6 }, 'SAI_PHEP_TINH'],
  ] satisfies [ClaimBody, string][])('reports copied data separately from arithmetic: %j', (claim, errorCode) => expect(check(claim)).toMatchObject({ verdict: 'SAI', errorCode }));
  it('also evaluates written terms when used as a statement', () => {
    expect(evaluateStatement(spec.graph, { ...body, terms: [3, 2] }).value).toBe(false);
    const statement: ProblemSpec = { ...spec, task: { type: 'statements', items: [{ id: 'a', text: '', check: { ...body, terms: [3, 2] } }] } };
    expect(check({ type: 'statement', id: 'a', value: false }, statement).verdict).toBe('DUNG');
  });
  it('validates the optional terms array before statement solving', () => {
    const statement: ProblemSpec = { ...spec, task: { type: 'statements', items: [{ id: 'a', text: '', check: { ...body, terms: [Number.NaN] } }] } };
    expect(validateSpec(statement).ok).toBe(false);
  });
  it('does not infer a parallel edge from the number the student wrote', () => {
    const parallel: ProblemSpec = { ...spec, graph: { ...spec.graph, edges: [...spec.graph.edges, { id: 'pq2', u: 'v1', v: 'v2', w: 9 }] } };
    expect(check(body, parallel).verdict).toBe('CAN_XAC_NHAN');
  });
});
