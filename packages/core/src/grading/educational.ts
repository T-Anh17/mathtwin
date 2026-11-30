import type { ClaimBody, Graph } from '../types.js';
import { connectedComponents, degrees, oddVertices } from '../graph/basic.js';
import { floydWarshall, weightedGraph } from '../graph/weighted.js';
import { minimumMatching } from '../graph/matching.js';
import { fail, pass, sameNumber, skip } from './result.js';
import type { CheckResult } from './result.js';

export type EducationalClaim = Extract<ClaimBody, { type: 'postman_pairing' | 'vertex_parity' | 'reachable' | 'no_edge_between' | 'unit_conversion' | 'arithmetic' }>;
export const conversionFactors = [60, 1000, 3600] as const;
export const conversionUnits: Readonly<Record<string, { dimension: string; scale: number }>> = {
  m: { dimension: 'length', scale: 1 }, km: { dimension: 'length', scale: 1000 },
  giây: { dimension: 'time', scale: 1 }, phút: { dimension: 'time', scale: 60 }, giờ: { dimension: 'time', scale: 3600 },
};

/** Small bounded recursive descent grammar. Never execute student source code. */
export function arithmeticValue(expression: string): number | undefined {
  if (/\d\s+\d/u.test(expression)) return undefined;
  const source = expression.replace(/[−–]/gu, '-').replace(/[×·]/gu, '*').replace(/:/gu, '/').replace(/,/gu, '.').replace(/\s+/gu, '');
  if (!source || source.length > 2000 || /[^\d.+*/()\-]/u.test(source)) return undefined;
  const tokens = source.match(/\d+(?:\.\d+)?|[+*/()\-]/gu) ?? [];
  if (tokens.join('') !== source) return undefined;
  let offset = 0;
  const atom = (): number => {
    const token = tokens[offset++];
    if (token === '+' || token === '-') return (token === '-' ? -1 : 1) * atom();
    if (token === '(') { const value = sum(); if (tokens[offset++] !== ')') return NaN; return value; }
    return token !== undefined && /^\d/u.test(token) ? Number(token) : NaN;
  };
  const product = (): number => {
    let value = atom();
    while (tokens[offset] === '*' || tokens[offset] === '/') { const op = tokens[offset++]; const next = atom(); value = op === '*' ? value * next : value / next; }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[offset] === '+' || tokens[offset] === '-') { const op = tokens[offset++]; const next = product(); value = op === '+' ? value + next : value - next; }
    return value;
  };
  const value = sum();
  return offset === tokens.length && Number.isFinite(value) ? value : undefined;
}

export function checkEducational(graph: Graph, claim: EducationalClaim): CheckResult {
  switch (claim.type) {
    case 'arithmetic': {
      const expected = arithmeticValue(claim.expression);
      if (expected === undefined || !Number.isFinite(claim.value)) return fail('SAI_PHEP_TINH', { reason: 'invalid_arithmetic', expected: null, got: claim.value });
      const raw = 'raw' in claim && typeof claim.raw === 'string' ? claim.raw : '';
      const written = [...raw.matchAll(/≈\s*(-?\d+(?:[.,]\d+)?)/gu)].find(m => Number(m[1]!.replace(',', '.')) === claim.value)?.[1];
      const digits = (written ?? claim.value.toString()).split(/[.,]/u)[1]?.length ?? 0;
      if (digits > 100) return skip('unsupported_precision');
      const rounded = Number(expected.toFixed(digits));
      const target = claim.approx ? rounded : expected;
      return sameNumber(target, claim.value) ? pass({ expected: target, got: claim.value }) : fail('SAI_PHEP_TINH', { expected: target, got: claim.value });
    }
    case 'unit_conversion': {
      const from = conversionUnits[claim.from.unit], to = conversionUnits[claim.to.unit];
      if (!from || !to || from.dimension !== to.dimension || !Number.isFinite(claim.from.value) || !Number.isFinite(claim.to.value)) return skip('unknown_unit');
      const expected = claim.from.value * from.scale / to.scale;
      return sameNumber(expected, claim.to.value) ? pass({ expected, got: claim.to.value }) : fail('SAI_PHEP_TINH', { expected, got: claim.to.value });
    }
    case 'vertex_parity': {
      const all = degrees(graph), parity = claim.parity === 'odd' ? 1 : 0;
      const expected = graph.vertices.filter(v => all[v.id]! % 2 === parity).map(v => v.id);
      if (claim.exclusive && (new Set(claim.vertices).size !== claim.vertices.length || expected.length !== claim.vertices.length || expected.some(v => !claim.vertices.includes(v)))) return fail('BO_SOT', { expected, got: claim.vertices });
      const wrong = claim.vertices.find(v => all[v] === undefined || all[v]! % 2 !== parity);
      return wrong === undefined ? pass({ expected, got: claim.vertices }) : fail('SAI_PHEP_TINH', { vertex: wrong, degree: all[wrong] ?? null, expected: claim.parity, got: all[wrong] ?? null });
    }
    case 'reachable': {
      const component = connectedComponents(graph).find(c => c.includes(claim.from));
      if (!component || claim.vertices.some(v => !graph.vertices.some(node => node.id === v))) return fail('KET_LUAN_KHONG_SUY_RA', { from: claim.from, got: claim.vertices });
      const expected = graph.vertices.map(v => v.id).filter(v => v !== claim.from && component.includes(v) === claim.value);
      const valid = claim.vertices.every(v => component.includes(v) === claim.value) && (!claim.exclusive || expected.length === new Set(claim.vertices).size && expected.every(v => claim.vertices.includes(v)));
      return valid ? pass({ expected, got: claim.vertices }) : fail('KET_LUAN_KHONG_SUY_RA', { from: claim.from, expected, got: claim.vertices });
    }
    case 'no_edge_between': {
      const unknown = [...claim.a, ...claim.b].find(v => !graph.vertices.some(node => node.id === v));
      const edge = graph.edges.find(e => claim.a.includes(e.u) && claim.b.includes(e.v) || claim.a.includes(e.v) && claim.b.includes(e.u));
      return unknown !== undefined || edge ? fail('KET_LUAN_KHONG_SUY_RA', { a: claim.a, b: claim.b, ...(edge ? { edgeId: edge.id } : { vertex: unknown }) }) : pass({ a: claim.a, b: claim.b });
    }
    case 'postman_pairing': {
      const odd = oddVertices(graph), got = claim.pairs.flat();
      if (new Set(got).size !== got.length || odd.length !== got.length || odd.some(v => !got.includes(v))) return fail('HIEU_SAI_DE', { expected: odd, got });
      if (graph.edges.some(e => e.w === undefined)) return skip('missing_weights');
      const input = weightedGraph(graph), shortest = floydWarshall(input);
      const distance = (a: string, b: string): number => shortest.distances[input.indices.get(a)!]![input.indices.get(b)!]!;
      const terms = claim.pairs.map(([a, b]) => distance(a, b));
      if (!terms.every(Number.isFinite)) return skip('disconnected');
      if (claim.terms) {
        if (claim.terms.length !== terms.length) return fail('SAI_PHEP_TINH', { expected: terms, got: claim.terms });
        const index = terms.findIndex((v, i) => !sameNumber(v, claim.terms![i]!));
        if (index >= 0) return fail('SAI_PHEP_TINH', { pair: claim.pairs[index], from: claim.pairs[index]![0], to: claim.pairs[index]![1], expected: terms[index], got: claim.terms[index] });
      }
      const expected = terms.reduce((sum, v) => sum + v, 0);
      if (!sameNumber(expected, claim.value)) return fail('SAI_PHEP_TINH', { expected, got: claim.value });
      const best = minimumMatching(odd.map(a => odd.map(b => distance(a, b)))).length;
      return claim.chosen && !sameNumber(best, expected) ? fail('SAI_LUA_CHON', { expected: best, got: expected }) : pass({ expected, got: claim.value });
    }
  }
}
