import { validateSpec } from '@mathtwin/core';
import type { Graph, ProblemSpec } from '@mathtwin/core';
import { normalizeLabel } from '@mathtwin/reader';
import { entryVi as m } from '../entry.vi.js';

/** Text and visual editors use labels as ids; historical graphs may use opaque ids. */
export function entryGraph(spec: ProblemSpec, graph: Graph): ProblemSpec {
  const map = new Map(spec.graph.vertices.map((v) => [v.id,
    graph.vertices.find((n) => normalizeLabel(n.label) === normalizeLabel(v.label))?.id ?? '']));
  const endpoints = (g: Graph, u: string, v: string) => [u, v].map((id) => normalizeLabel(g.vertices.find((n) => n.id === id)?.label ?? '')).sort().join('\u0000');
  const used = new Set<string>();
  const edgeMap = new Map(spec.graph.edges.map((edge) => {
    const match = graph.edges.find((next) => !used.has(next.id) && edge.name === next.name && edge.w === next.w
      && endpoints(spec.graph, edge.u, edge.v) === endpoints(graph, next.u, next.v));
    if (match) used.add(match.id);
    return [edge.id, match?.id ?? ''];
  }));
  const remap = (value: unknown, key = ''): unknown => {
    if (Array.isArray(value)) return value.map((v) => remap(v, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, k)]));
    if (typeof value === 'string' && key === 'edgeIds') return edgeMap.get(value) ?? value;
    return typeof value === 'string' && ['from', 'to', 'start', 'end', 'v', 'via', 'source', 'vertices', 'a', 'b', 'pairs'].includes(key)
      ? map.get(value) ?? value : value;
  };
  return { ...spec, graph, task: remap(spec.task) as ProblemSpec['task'],
    uncertain: (spec.uncertain ?? []).filter((u) => u.item.startsWith('task.') || u.item === 'questionFormat')
      .map((u) => ({ ...u, candidates: u.candidates.map((value) => remap(value, u.item.slice(5))) })) };
}

export function entryBlockedReason(spec: ProblemSpec, taskReviewed: boolean, parseErrors: boolean): string | null {
  if (parseErrors) return m.fixEdges;
  if (!taskReviewed) return m.noTask;
  if (spec.task.type === 'degree_sequence' && !spec.task.sequence.length) return m.noSequence;
  if (spec.task.type === 'statements' && (!spec.task.items.length || spec.task.items.some((item) => !item.text.trim()))) return m.noStatements;
  if (spec.task.type !== 'degree_sequence' && !spec.graph.vertices.length) return m.noGraph;
  const has = (id: string) => spec.graph.vertices.some((v) => v.id === id);
  if ((spec.task.type === 'shortest_path' || spec.task.type === 'path') && (!has(spec.task.from) || !has(spec.task.to))) return m.endpoints;
  if (spec.task.type === 'postman' && !has(spec.task.start)) return m.start;
  if (['shortest_path', 'tsp', 'postman'].includes(spec.task.type) && spec.graph.edges.some((e) => e.w === undefined)) return m.weights;
  if (spec.uncertain?.length) return m.unresolved;
  return validateSpec(spec).ok ? null : m.invalid;
}
