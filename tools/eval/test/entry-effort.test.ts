import { readFileSync, readdirSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { Graph, ProblemSpec } from '@mathtwin/core';
import { parseEdgeText } from '../../../apps/mobile/src/flow/edge-text.js';
import { formEffort, manualGraphOps, shortestEdgeText, statistics, photoEntryEffort } from '../src/entry-effort.js';
import { cameraPreviewReaders } from '../../../apps/mobile/src/preview-readers.js';

function signature(graph: Graph) {
  const label = new Map(graph.vertices.map((v) => [v.id, v.label]));
  return { vertices: graph.vertices.map((v) => v.label).sort(), edges: graph.edges.map((e) =>
    JSON.stringify([[label.get(e.u), label.get(e.v)].sort(), e.w, e.name])).sort() };
}
it('measures shortest supported spellings without changing any of the 60 core graphs', () => {
  const root = new URL('../../../testdata/core/', import.meta.url);
  const dirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  expect(dirs).toHaveLength(60);
  for (const dir of dirs) {
    const spec = JSON.parse(readFileSync(new URL(`${dir.name}/spec.json`, root), 'utf8')) as ProblemSpec;
    const result = parseEdgeText(shortestEdgeText(spec.graph));
    if ('errors' in result) throw new Error(dir.name);
    expect(signature(result.graph), dir.name).toEqual(signature(spec.graph));
    expect(manualGraphOps(spec.graph)).toBeGreaterThanOrEqual(spec.graph.vertices.length + spec.graph.edges.length);
  }
});
it('counts form defaults and a shortest path as four taps, and reports both middle values for even groups', () => {
  expect(formEffort({ type: 'shortest_path', from: 'A', to: 'C' }, 'tu_luan')).toEqual({ oldForm: 5, newTaps: 4, extraCharacters: 0 });
  expect(formEffort({ type: 'euler', want: 'any' }, 'tu_luan').newTaps).toBe(2);
  expect(formEffort({ type: 'tsp', method: 'nearest_neighbor', start: 'A' }, 'dung_sai').newTaps).toBe(6);
  expect(formEffort({ type: 'postman', start: 'A' }, 'tu_luan').newTaps).toBe(4);
  expect(formEffort({ type: 'elements' }, 'tu_luan').newTaps).toBe(3);
  expect(statistics([1, 4, 2, 8])).toEqual({ mean: 3.75, median: 3, max: 8 });
  expect(statistics([])).toBeNull();
});

it('counts the readable photo as one tap and task clarification with read endpoints as three taps', async () => {
  vi.useFakeTimers();
  try {
    const read = cameraPreviewReaders().problem([]), ask = cameraPreviewReaders('hoi').problem([]);
    await vi.runAllTimersAsync();
    expect(photoEntryEffort(await read)).toEqual({ route: 'solve', taps: 1 });
    const outcome = await ask;
    expect(photoEntryEffort(outcome)).toEqual({ route: 'ask_task', taps: 3 });
    if (!outcome.spec || outcome.spec.task.type !== 'shortest_path') throw new Error('Expected shortest path');
    outcome.spec.task.from = ''; outcome.spec.task.to = '';
    expect(photoEntryEffort(outcome)).toEqual({ route: 'ask_task', taps: 5 });
  } finally { vi.useRealTimers(); }
});
