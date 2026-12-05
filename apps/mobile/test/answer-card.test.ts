import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { solve } from '@mathtwin/core';
import type { ProblemSpec } from '@mathtwin/core';
import { answerCard } from '../src/flow/answer-card.js';

const root = new URL('../../../testdata/core/', import.meta.url);
const fixtures = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => ({ name: entry.name,
  spec: JSON.parse(readFileSync(new URL(`${entry.name}/spec.json`, root), 'utf8')) as ProblemSpec,
})).sort((a, b) => a.name.localeCompare(b.name));

describe('10.3 answer cards on all 60 core fixtures', () => {
  it('covers all eight families and the additional task variants', () => {
    expect(fixtures).toHaveLength(60);
    expect(new Set(fixtures.map((f) => f.spec.task.type))).toEqual(new Set([
      'elements', 'degree', 'degree_sequence', 'path', 'connectivity', 'euler', 'hamilton', 'shortest_path', 'tsp', 'postman', 'statements',
    ]));
  });
  for (const { name, spec } of fixtures) it(name, () => {
    const solution = solve(spec), before = structuredClone({ spec, solution }), card = answerCard(spec, solution);
    expect(card.question.trim()).not.toBe(''); expect(card.main.trim()).not.toBe('');
    const text = Object.values(card).join('\n');
    expect(text).not.toMatch(/undefined|\[object Object\]|NaN/);
    const visible = new Set([...spec.graph.vertices.map((v) => v.label), ...spec.graph.edges.map((e) => e.name)]);
    for (const id of text.match(/\be\d+\b|\bv\d+\b/g) ?? []) expect(visible.has(id), text).toBe(true);
    expect(card).toMatchSnapshot();
    expect({ spec, solution }).toEqual(before);
  });
});

it('shows readable labels rather than opaque ids in the question, answer, and detail', () => {
  const spec: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'node_1', label: 'A' }, { id: 'node_2', label: 'B' }],
    edges: [{ id: 'edge_1', u: 'node_1', v: 'node_2', w: 7 }] }, task: { type: 'shortest_path', from: 'node_1', to: 'node_2' }, questionFormat: 'tu_luan' };
  const card = answerCard(spec, solve(spec));
  expect(card).toMatchObject({ question: 'Đường đi ngắn nhất từ A đến B', main: 'A → B', subLabel: 'Độ dài', subValue: '7' });
  expect(JSON.stringify(card)).not.toMatch(/node_|edge_/);
});

it('retains the entire 12-vertex cycle without truncation', () => {
  const vertices = Array.from({ length: 12 }, (_, i) => ({ id: `node_${i}`, label: String.fromCharCode(65 + i) }));
  const spec: ProblemSpec = { graph: { directed: false, vertices, edges: vertices.map((v, i) => ({ id: `edge_${i}`, u: v.id, v: vertices[(i + 1) % 12]!.id })) },
    task: { type: 'hamilton', want: 'cycle' }, questionFormat: 'tu_luan' };
  const card = answerCard(spec, solve(spec));
  expect(card.main.split(' → ')).toHaveLength(13);
  for (const vertex of vertices) expect(card.main).toContain(vertex.label);
  expect(card.main).not.toContain('…');
});
