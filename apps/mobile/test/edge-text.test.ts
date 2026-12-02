import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { validateSpec } from '@mathtwin/core';
import type { Graph, ProblemSpec } from '@mathtwin/core';
import { normalizeLabel } from '@mathtwin/reader';
import { autoLayout, formatEdgeText, parseEdgeText } from '../src/flow/edge-text.js';
import type { EdgeTextErrorCode } from '../src/flow/edge-text.js';
import { edgeTextVi as m } from '../src/flow/edge-text.vi.js';
import { editorFromGraph, editorLayout, moveVertex, toGraph } from '../src/graph-editor.js';

function parse(text: string) {
  const result = parseEdgeText(text);
  if ('errors' in result) throw new Error(JSON.stringify(result.errors));
  expect(validateSpec({ graph: result.graph, task: { type: 'elements' }, questionFormat: 'tu_luan' }).ok).toBe(true);
  return result;
}
function expectError(text: string, code: EdgeTextErrorCode, marked: string, occurrence = 0) {
  const result = parseEdgeText(text);
  expect(result).toHaveProperty('errors');
  if (!('errors' in result)) throw new Error('Expected parse failure');
  let start = text.indexOf(marked);
  for (let i = 0; i < occurrence; i++) start = text.indexOf(marked, start + 1);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(result.errors).toContainEqual({ code, message: m[code], start, end: start + marked.length });
  for (const e of result.errors) {
    expect(e.start).toBeGreaterThanOrEqual(0);
    expect(e.end).toBeGreaterThan(e.start);
    expect(e.end).toBeLessThanOrEqual(text.length);
    expect(e.message).not.toMatch(/\be\d+\b|graph\.|task\.|undefined/);
  }
}
function equivalent(graph: Graph) {
  const labels = new Map(graph.vertices.map((v) => [v.id, v.label]));
  return {
    vertices: graph.vertices.map((v) => v.label).sort(),
    edges: graph.edges.map((e) => JSON.stringify([[labels.get(e.u), labels.get(e.v)].sort(), e.w, e.name])).sort(),
  };
}

describe('7.2 edge text grammar', () => {
  it.each(['AB 3', 'A-B 3', 'A–B 3', 'A B 3', 'AB=3', 'AB: 3', 'A - B = 3', 'A B:3', '\tAB 3  '])('reads %s', (text) => {
    expect(parse(text)).toEqual({ graph: { directed: false,
      vertices: [{ id: 'A', label: 'A' }, { id: 'B', label: 'B' }], edges: [{ id: 'e1', u: 'A', v: 'B', w: 3 }] }, order: ['A', 'B'] });
  });
  it.each(['AB', 'A-B', 'A B'])('keeps %s unweighted instead of inventing weights', (text) => {
    expect(parse(text).graph.edges).toEqual([{ id: 'e1', u: 'A', v: 'B' }]);
  });
  it.each(['v1-v2 4', 'x1 x2 4', 'AB CD 4', 'x₁–x₂ 4', 'Đỉnh_1 Đỉnh_2 4'])('reads explicit multi-character labels: %s', (text) => {
    expect(parse(text).graph.edges[0]?.w).toBe(4);
    expect(parse(text).graph.vertices).toHaveLength(2);
  });
  it.each(['AA 2', 'A-A 2'])('keeps loop %s', (text) => {
    expect(parse(text).graph.edges).toEqual([{ id: 'e1', u: 'A', v: 'A', w: 2 }]);
  });
  it('keeps parallel edges with different weights and names, including reversed endpoints', () => {
    expect(parse('@a: AB 3, @b: AB 5; @c: BA 5').graph.edges).toEqual([
      { id: 'e1', u: 'A', v: 'B', w: 3, name: 'a' },
      { id: 'e2', u: 'A', v: 'B', w: 5, name: 'b' },
      { id: 'e3', u: 'B', v: 'A', w: 5, name: 'c' },
    ]);
  });
  it.each(['AB 2,5', 'AB 2.5', 'AB=2,5', 'AB:2.5'])('reads decimal %s', (text) => {
    expect(parse(text).graph.edges[0]?.w).toBe(2.5);
  });
  it('accepts newlines, CRLF, semicolons, spaced commas and final commas together', () => {
    const text = 'AB 2,5, BC 3; CD 4\r\nDE 5\nEA 6,\tAA 7,   ';
    expect(parse(text).graph.edges.map((e) => e.w)).toEqual([2.5, 3, 4, 5, 6, 7]);
    expect(parse(text).order).toEqual(['A', 'B', 'C', 'D', 'E']);
  });
  it('accepts unspaced comma separators between unweighted edges', () => {
    expect(parse('AB,BC,CD').graph.edges).toEqual([
      { id: 'e1', u: 'A', v: 'B' }, { id: 'e2', u: 'B', v: 'C' }, { id: 'e3', u: 'C', v: 'D' },
    ]);
  });
  it.each(['AB 3,BC 4', 'AB 3, BC 4'])('accepts comma separators in %s', (text) => {
    expect(parse(text).graph.edges).toEqual([
      { id: 'e1', u: 'A', v: 'B', w: 3 }, { id: 'e2', u: 'B', v: 'C', w: 4 },
    ]);
  });
  it('keeps decimal commas distinct from adjacent unspaced separators', () => {
    expect(parse('AB 2,5,BC 3').graph.edges).toEqual([
      { id: 'e1', u: 'A', v: 'B', w: 2.5 }, { id: 'e2', u: 'B', v: 'C', w: 3 },
    ]);
    expect(parse('AB 2,5; CD 3,5').graph.edges.map((e) => e.w)).toEqual([2.5, 3.5]);
  });
  it('declares isolated vertices explicitly, including graphs without edges', () => {
    const result = parse('đỉnh: v1; AB; đỉnh: E; đỉnh: A; đỉnh: "A-B"');
    expect(result.order).toEqual(['v1', 'A', 'B', 'E', 'A-B']);
    expect(result.graph.edges).toHaveLength(1);
    expect(parse('đỉnh: E').graph.edges).toEqual([]);
  });
  it.each(['dinh', 'Dinh', 'ĐỈNH', 'ĐỈNH'.normalize('NFD')])('accepts vertex keyword %s without changing label spelling', (keyword) => {
    expect(parse(`${keyword}: Ê`).graph).toEqual({ directed: false, vertices: [{ id: 'Ê', label: 'Ê' }], edges: [] });
  });
  it.each(['AB3-C 4', 'AB3 C 4', '"AB3"-C 4'])('keeps explicit labels in %s instead of splitting a weight', (text) => {
    expect(parse(text).graph.vertices.map((v) => v.label)).toEqual(['AB3', 'C']);
  });
  it('merges labels with normalizeLabel while retaining the first spelling and appearance order', () => {
    const result = parse('aB 3; A-c 4; x₁-x2 5; X1-A 6; đỉnh: b');
    expect(result.order).toEqual(['a', 'B', 'c', 'x₁', 'x2']);
    expect(result.graph.edges[1]).toMatchObject({ u: 'a', v: 'c' });
    expect(result.graph.edges[3]).toMatchObject({ u: 'x₁', v: 'a' });
    expect(new Set(result.graph.vertices.map((v) => normalizeLabel(v.label))).size).toBe(5);
  });
  it('accepts exactly two Unicode letters in compact notation with UTF-16 positions', () => {
    expect(parse('ĐÊ').order).toEqual(['Đ', 'Ê']);
    const text = '"😀"-A 3; ABC 2';
    expectError(text, 'joinedLabels', 'ABC');
  });
  it('supports JSON-quoted labels and names without interpreting their punctuation as grammar', () => {
    const text = '@"đường; a, b: \\"c\\"": "A, B"-"v-2" 4; đỉnh: "E; F"';
    const result = parse(text);
    expect(result.order).toEqual(['A, B', 'v-2', 'E; F']);
    expect(result.graph.edges[0]?.name).toBe('đường; a, b: "c"');
    expect(parse('@"": AB').graph.edges[0]?.name).toBe('');
  });
  it.each(['', ' \t\r\n ', ' ; , '])('represents empty input %j as the empty graph for degree-sequence tasks', (text) => {
    expect(parse(text)).toEqual({ graph: { directed: false, vertices: [], edges: [] }, order: [] });
  });
});

describe('7.2 errors with exact source positions', () => {
  it.each(['v1v2', 'ABC 3', 'A1B2 4'])('rejects joined labels in %s', (bad) => {
    expectError(`AB 3;  ${bad} \n CD 4`, 'joinedLabels', bad.split(' ')[0]!);
  });
  it.each(['AB3', 'ab12', 'ĐÊ12'])('asks for a space before the weight in %s without guessing endpoints', (bad) => {
    expectError(`"😀"-A 3; ${bad}`, 'missingWeightSpace', bad);
  });
  it.each(['AB NaN', 'AB Infinity', 'AB foo', 'AB CD'])('does not guess the meaning of %s', (bad) => {
    expectError(`\r\n  ${bad}; CD 2`, 'ambiguousLabels', bad);
  });
  it.each(['A-B 0', 'AB -2', 'A-B -0.5', 'A-B NaN', 'A-B Infinity', 'A-B 2kg', 'A-B 1e309', 'A-B='])('rejects invalid weight %s at the edge', (bad) => {
    expectError(`\tCD 4;  ${bad}  \r\nEF 5`, 'invalidWeight', bad);
  });
  it('identifies every unweighted edge when weights are mixed', () => {
    expectError('AB 3; BC; CD', 'mixedWeights', 'BC');
    expectError('AB 3; BC; CD', 'mixedWeights', 'CD');
  });
  it('reports only the non-edge segment after a separating comma', () => {
    const result = parseEdgeText('AB 2, 5');
    expect(result).toEqual({ errors: [{ code: 'syntax', message: m.syntax, start: 6, end: 7 }] });
    expectError('\r\n AB 2, 5 ; EF 4', 'syntax', '5');
  });
  it('rejects multiple decimal commas as an invalid weight', () => {
    expectError('\n AB 2,5,6 ; EF 4', 'invalidWeight', 'AB 2,5,6');
  });
  it.each(['đỉnh:', 'đỉnh: A B', 'đỉnh: ""'])('rejects invalid vertex declaration %s', (bad) => {
    expectError(`AB; ${bad}; CD`, 'invalidVertex', bad === 'đỉnh: ""' ? '""' : bad);
  });
  it.each(['A-', '@a AB 3', '@: AB 3', '"unterminated', 'A-"bad\\q" 3'])('rejects malformed syntax %s', (bad) => {
    expectError(`CD 2; ${bad}`, 'syntax', bad);
  });
  it('marks the vertex that crosses the 20-vertex limit, after normalized merging', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `đỉnh: v${i}`).join('; ');
    expect(parse(`${twenty}; đỉnh: V0`).graph.vertices).toHaveLength(20);
    expectError(`${twenty}; đỉnh: v20`, 'tooManyVertices', 'v20');
  });
  it('reports independent errors in input order without returning a partial graph', () => {
    const result = parseEdgeText('ABC 3; A-B 0; CD 4; EF');
    expect(result).not.toHaveProperty('graph');
    if (!('errors' in result)) throw new Error('Expected errors');
    expect(result.errors.map((e) => e.code)).toEqual(['joinedLabels', 'invalidWeight', 'mixedWeights']);
    expectError('AB 4; AB 0', 'invalidWeight', 'AB 0');
  });
});

const root = new URL('../../../testdata/core/', import.meta.url);
const fixtures = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  .map((name) => ({ name, spec: JSON.parse(readFileSync(new URL(`${name}/spec.json`, root), 'utf8')) as ProblemSpec }));

describe('7.2 format → parse on the whole core corpus', () => {
  it('covers all 60 fixtures, including loops, parallel/named edges, isolated vertices and empty graphs', () => {
    expect(fixtures).toHaveLength(60);
    expect(fixtures.some(({ spec: { graph: g } }) => g.edges.some((e) => e.u === e.v))).toBe(true);
    expect(fixtures.some(({ spec: { graph: g } }) => g.edges.some((e) => e.name !== undefined))).toBe(true);
    expect(fixtures.some(({ spec: { graph: g } }) => g.vertices.some((v) => g.edges.every((e) => e.u !== v.id && e.v !== v.id)))).toBe(true);
    expect(fixtures.some(({ spec }) => spec.graph.vertices.length === 0)).toBe(true);
  });
  for (const { name, spec } of fixtures) it(name, () => {
    const before = structuredClone(spec.graph);
    const result = parse(formatEdgeText(spec.graph));
    expect(equivalent(result.graph)).toEqual(equivalent(spec.graph));
    expect(spec.graph).toEqual(before);
    expect(autoLayout(result.graph, result.order)).toEqual(autoLayout(result.graph, result.order));
  });
  it('round-trips graph ids different from labels, escaped atoms, optional names and extreme positive weights', () => {
    const graph: Graph = { directed: false, vertices: [
      { id: 'internal-a', label: 'a' }, { id: 'internal-b', label: 'v 2' }, { id: 'isolated', label: '3; \\"\n' },
    ], edges: [
      { id: 'one', u: 'internal-a', v: 'internal-b', w: Number.MIN_VALUE, name: 'line\n; , "\\' },
      { id: 'two', u: 'internal-a', v: 'internal-a', w: Number.MAX_VALUE, name: '' },
    ] };
    expect(equivalent(parse(formatEdgeText(graph)).graph)).toEqual(equivalent(graph));
  });
  it('round-trips generated multigraphs with arbitrary names and quoted labels', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 20 }), fc.boolean(), fc.array(fc.record({
      u: fc.nat(19), v: fc.nat(19), w: fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true }),
      name: fc.option(fc.string(), { nil: undefined }),
    }), { maxLength: 30 }), (n, weighted, edges) => {
      const graph: Graph = { directed: false,
        vertices: Array.from({ length: n }, (_, i) => ({ id: `id${i}`, label: i % 2 ? `v${i}` : `V ${i};\n"` })),
        edges: edges.map((e, i) => ({ id: `edge${i}`, u: `id${e.u % n}`, v: `id${e.v % n}`,
          ...(weighted ? { w: e.w } : {}), ...(e.name === undefined ? {} : { name: e.name }) })),
      };
      expect(equivalent(parse(formatEdgeText(graph)).graph)).toEqual(equivalent(graph));
    }), { numRuns: 100, seed: 7202 });
  });
});

describe('7.2 automatic layout', () => {
  it.each(Array.from({ length: 21 }, (_, n) => n))('is deterministic and separates all vertices for n=%i', (n) => {
    const graph: Graph = { directed: false, vertices: Array.from({ length: n }, (_, i) => ({ id: `v${i}`, label: `V${i}` })), edges: [] };
    const order = graph.vertices.map((v) => v.id).reverse(), before = structuredClone({ graph, order });
    const layout = autoLayout(graph, order);
    expect(layout).toEqual(autoLayout(graph, order));
    expect(layout.aspect).toBe(1);
    expect(layout.vertices.map((v) => v.id)).toEqual(order);
    expect(new Set(layout.vertices.map((v) => `${v.x},${v.y}`)).size).toBe(n);
    for (const a of layout.vertices) {
      expect(a.x).toBeGreaterThanOrEqual(0); expect(a.x).toBeLessThanOrEqual(1);
      expect(a.y).toBeGreaterThanOrEqual(0); expect(a.y).toBeLessThanOrEqual(1);
      for (const b of layout.vertices) if (a.id !== b.id) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.11);
    }
    expect({ graph, order }).toEqual(before);
    if (n === 1) expect(layout.vertices[0]).toMatchObject({ x: 0.5, y: 0.5 });
  });
  it('uses first appearance on the circle and tolerates stale/duplicate order entries', () => {
    const { graph, order } = parse('CB 2; BA 3; đỉnh: E');
    expect(order).toEqual(['C', 'B', 'A', 'E']);
    expect(autoLayout(graph, ['A', 'A', 'missing']).vertices.map((v) => v.id)).toEqual(['A', 'C', 'B', 'E']);
    expect(autoLayout(graph, order).vertices[0]).toMatchObject({ id: 'C', x: 0.5, y: 0.12 });
  });
  it('keeps positions compatible with the existing draggable editor and graphLayout', () => {
    const { graph, order } = parse('AB 2; BC 4; đỉnh: E');
    const layout = autoLayout(graph, order), editor = editorFromGraph(graph, layout);
    const moved = moveVertex(editor, editor.vertices[0]!.key, 0.25, 0.75);
    const saved = editorLayout(moved, layout.aspect);
    expect(saved.vertices[0]).toMatchObject({ id: 'A', x: 0.25, y: 0.75 });
    expect(toGraph(moved).graph).toEqual(graph);
    const reopened = editorFromGraph(parse(formatEdgeText(graph)).graph, saved);
    expect(reopened.vertices[0]).toMatchObject({ label: 'A', x: 0.25, y: 0.75 });
  });
  it('keeps student-facing Vietnamese strings in the template and imports no React/Capacitor', () => {
    const source = readFileSync(new URL('../src/flow/edge-text.ts', import.meta.url), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    expect(source).not.toMatch(/from ['"](?:react|@capacitor)/);
    expect(source).not.toMatch(/['"`][^'"`\n]*[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ][^'"`\n]*['"`]/i);
  });
});
