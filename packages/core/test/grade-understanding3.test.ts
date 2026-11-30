import { describe, expect, it } from 'vitest';
import { arithmeticValue, conversionFactors, conversionUnits, evaluateStatement, grade, validateSpec } from '../src/index.js';
import type { ClaimBody, ProblemSpec, StatementCheck } from '../src/index.js';

const spec: ProblemSpec = { graph: { directed: false, vertices: ['a', 'b', 'c', 'd'].map(id => ({ id, label: id.toUpperCase() })), edges: [
  { id: 'ab', u: 'a', v: 'b', w: 1 }, { id: 'ac', u: 'a', v: 'c', w: 3 }, { id: 'ad', u: 'a', v: 'd', w: 4 },
  { id: 'bc', u: 'b', v: 'c', w: 4 }, { id: 'bd', u: 'b', v: 'd', w: 3 }, { id: 'cd', u: 'c', v: 'd', w: 1 },
] }, task: { type: 'postman', start: 'a' }, questionFormat: 'tu_luan' };
const check = (body: ClaimBody) => grade(spec, [{ ...body, step: 1, raw: '' }]);

describe('six independent educational claims', () => {
  it('checks parity, including exclusive extras/omissions and loops', () => {
    expect(check({ type: 'vertex_parity', vertices: ['a', 'b'], parity: 'odd' }).verdict).toBe('DUNG');
    expect(check({ type: 'vertex_parity', vertices: ['a'], parity: 'even' })).toMatchObject({ errorCode: 'SAI_PHEP_TINH', facts: { vertex: 'a', degree: 3 } });
    expect(check({ type: 'vertex_parity', vertices: ['a'], parity: 'odd', exclusive: true }).errorCode).toBe('BO_SOT');
    expect(check({ type: 'vertex_parity', vertices: ['a'], parity: 'even', exclusive: true }).errorCode).toBe('BO_SOT');
    const looped = { ...spec, graph: { ...spec.graph, edges: [...spec.graph.edges, { id: 'aa', u: 'a', v: 'a', w: 1 }] } };
    expect(grade(looped, [{ type: 'vertex_parity', vertices: ['a'], parity: 'odd', step: 1, raw: '' }]).verdict).toBe('DUNG');
  });
  it('checks arbitrary matching terms and chosen optimum with pair facts', () => {
    expect(check({ type: 'postman_pairing', pairs: [['a', 'b'], ['c', 'd']], value: 2, chosen: true }).verdict).toBe('DUNG');
    expect(check({ type: 'postman_pairing', pairs: [['a', 'c'], ['b', 'd']], value: 6 }).verdict).toBe('DUNG');
    expect(check({ type: 'postman_pairing', pairs: [['a', 'c'], ['b', 'd']], value: 6, chosen: true }).errorCode).toBe('SAI_LUA_CHON');
    expect(check({ type: 'postman_pairing', pairs: [['a', 'b'], ['b', 'c']], value: 5 }).errorCode).toBe('HIEU_SAI_DE');
    expect(check({ type: 'postman_pairing', pairs: [['a', 'b'], ['c', 'd']], terms: [2, 0], value: 2 })).toMatchObject({ errorCode: 'SAI_PHEP_TINH', facts: { pair: ['a', 'b'], expected: 1, got: 2 } });
    expect(check({ type: 'postman_pairing', pairs: [['a', 'b'], ['c', 'd']], terms: [1, 1], value: 3 }).errorCode).toBe('SAI_PHEP_TINH');
  });
  it('computes reachability through intermediate vertices and checks exclusive sets', () => {
    const chain = { ...spec.graph, edges: [spec.graph.edges[0]!, spec.graph.edges[3]!] };
    expect(evaluateStatement(chain, { type: 'reachable', from: 'a', vertices: ['b', 'c'], value: true, exclusive: true }).value).toBe(true);
    expect(evaluateStatement(chain, { type: 'reachable', from: 'a', vertices: ['b'], value: true, exclusive: true }).value).toBe(false);
    expect(evaluateStatement(chain, { type: 'reachable', from: 'a', vertices: ['d'], value: false }).value).toBe(true);
    expect(evaluateStatement(chain, { type: 'no_edge_between', a: ['a', 'b', 'c'], b: ['d'] }).value).toBe(true);
    expect(evaluateStatement(chain, { type: 'no_edge_between', a: ['a'], b: ['b'] }).value).toBe(false);
  });
  it.each(['33/40*60', '33:40×60', '(30+3)/40·60'])('evaluates deterministic numeric grammar %s', expression => {
    expect(arithmeticValue(expression)).toBe(49.5);
    expect(check({ type: 'arithmetic', expression, value: 49.5 }).verdict).toBe('DUNG');
    expect(check({ type: 'arithmetic', expression, value: 50 }).errorCode).toBe('SAI_PHEP_TINH');
    expect(check({ type: 'arithmetic', expression, value: 50, approx: true }).verdict).toBe('DUNG');
  });
  it.each(['1/0', 'Math.random()', '1+foo', '1e3', '1**2', '1+', '(1+2', '1 2'])('does not execute malformed arithmetic %s', expression => expect(arithmeticValue(expression)).toBeUndefined());
  it('converts only dimensionally compatible fixed units', () => {
    expect(conversionFactors).toEqual([60, 1000, 3600]);
    expect(Object.keys(conversionUnits)).toEqual(['m', 'km', 'giây', 'phút', 'giờ']);
    expect(check({ type: 'unit_conversion', from: { value: 4200, unit: 'm' }, to: { value: 4.2, unit: 'km' } }).verdict).toBe('DUNG');
    expect(check({ type: 'unit_conversion', from: { value: 4200, unit: 'm' }, to: { value: 4.3, unit: 'km' } }).errorCode).toBe('SAI_PHEP_TINH');
    expect(evaluateStatement(spec.graph, { type: 'unit_conversion', from: { value: 60, unit: 'm' }, to: { value: 1, unit: 'phút' } }).value).toBeNull();
  });
  const checks: StatementCheck[] = [
    { type: 'postman_pairing', pairs: [['a', 'c'], ['b', 'd']], value: 6, chosen: true },
    { type: 'vertex_parity', vertices: ['a', 'b', 'c', 'd'], parity: 'odd', exclusive: true },
    { type: 'reachable', from: 'a', vertices: ['b'], value: true },
    { type: 'no_edge_between', a: ['a'], b: ['b'] },
    { type: 'arithmetic', expression: '2+3', value: 5 },
    { type: 'unit_conversion', from: { value: 2, unit: 'giờ' }, to: { value: 120, unit: 'phút' } },
  ];
  it.each(checks)('validates and grades structured statements: $type', body => {
    const statements: ProblemSpec = { ...spec, task: { type: 'statements', items: [{ id: 's', text: '', check: body }] } };
    expect(validateSpec(statements)).toEqual({ ok: true, errors: [] });
    expect(grade(statements, [{ type: 'statement', id: 's', value: evaluateStatement(spec.graph, body).value === true, step: 1, raw: '' }]).verdict).toBe('DUNG');
  });
  it.each([
    { type: 'vertex_parity', vertices: ['x'], parity: 'odd' },
    { type: 'vertex_parity', vertices: ['a'], parity: 'unknown' },
    { type: 'reachable', from: 'x', vertices: ['b'], value: true },
    { type: 'no_edge_between', a: ['a'], b: ['x'] },
    { type: 'postman_pairing', pairs: [['a']], value: 1 },
    { type: 'postman_pairing', pairs: [['a', 'b']], terms: [null], value: 1 },
    { type: 'arithmetic', expression: 'a+2', value: 2 },
    { type: 'arithmetic', expression: '1+2', value: NaN },
    { type: 'unit_conversion', from: { value: 1, unit: 'm' }, to: { value: 1, unit: 'giờ' } },
    { type: 'unit_conversion', from: { value: 1, unit: 'kg' }, to: { value: 1, unit: 'm' } },
  ])('rejects invalid statement shape/references: %j', body => {
    const invalid = { ...spec, task: { type: 'statements', items: [{ id: 's', text: '', check: body }] } } as unknown as ProblemSpec;
    expect(validateSpec(invalid).ok).toBe(false);
  });
  it('keeps uncertainty on a parity-changing endpoint and arithmetic confidence', () => {
    const uncertain: ProblemSpec = { ...spec, uncertain: [{ item: 'ab.u', candidates: ['a', 'c'] }] };
    expect(grade(uncertain, [{ type: 'vertex_parity', vertices: ['a'], parity: 'even', step: 1, raw: '' }]).verdict).toBe('CAN_XAC_NHAN');
    expect(grade(spec, [{ type: 'arithmetic', expression: '2+3', value: 6, conf: 0.4, step: 1, raw: '' }]).verdict).toBe('CAN_XAC_NHAN');
  });
});
