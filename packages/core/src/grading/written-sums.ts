import type { ClaimBody, Graph } from '../types.js';
import { oddVertices } from '../graph/basic.js';
import { compare, fail, pass, sameNumber } from './result.js';
import type { CheckResult } from './result.js';

/** References are edge ids/names or a JSON pair of vertex ids/display labels. */
export function writtenEdges(graph: Graph, refs: string[]): { ids: string[] } | CheckResult {
  const ids: string[] = [];
  for (const ref of refs) {
    let endpoints: unknown;
    try { endpoints = JSON.parse(ref); } catch { endpoints = undefined; }
    const pair = Array.isArray(endpoints) && endpoints.length === 2 && endpoints.every((v) => typeof v === 'string') ? endpoints as string[] : undefined;
    const matches = graph.edges.filter((edge) => pair
      ? [edge.u, edge.v].every((v, i) => {
        const label = graph.vertices.find((node) => node.id === v)?.label;
        return v === pair[i] || label === pair[i];
      }) || [edge.v, edge.u].every((v, i) => v === pair[i] || graph.vertices.find((node) => node.id === v)?.label === pair[i])
      : edge.id === ref || edge.name === ref);
    if (!matches.length) return fail('HIEU_SAI_DE', { reason: 'unknown_written_edge', edge: ref });
    if (matches.length !== 1) return { status: 'confirm', item: 'edges', facts: { reason: 'ambiguous_written_edge', edge: ref } };
    ids.push(matches[0]!.id);
  }
  return { ids };
}

export function checkWrittenTerms(graph: Graph, refs: string[], terms: number[]): { ids: string[] } | CheckResult {
  const found = writtenEdges(graph, refs);
  if ('status' in found) return found;
  if (found.ids.length !== terms.length) return fail('HIEU_SAI_DE', { reason: 'terms_count', expected: found.ids.length, got: terms.length });
  for (let index = 0; index < terms.length; index++) {
    const edge = graph.edges.find((e) => e.id === found.ids[index])!;
    if (!sameNumber(edge.w!, terms[index]!)) return fail('HIEU_SAI_DE', { reason: 'written_weight', edgeId: edge.id, index, expected: edge.w, got: terms[index] });
  }
  return found;
}

export function checkRouteSum(graph: Graph, claim: Extract<ClaimBody, { type: 'postman_route_length' }>, duplicateLength: number): CheckResult {
  const found = checkWrittenTerms(graph, claim.edges, claim.terms);
  if ('status' in found) return found;
  const missing = graph.edges.filter((edge) => !found.ids.includes(edge.id)).map((edge) => edge.id);
  if (missing.length) return fail('HIEU_SAI_DE', { reason: 'missing_edges', edgeIds: missing });
  const augmented = { ...graph, edges: found.ids.map((id, index) => ({ ...graph.edges.find((edge) => edge.id === id)!, id: String(index) })) };
  if (oddVertices(augmented).length) return fail('HIEU_SAI_DE', { reason: 'unpaired_odd_vertices', vertices: oddVertices(augmented) });
  const sum = claim.terms.reduce((total, term) => total + term, 0);
  const repeated = sum - graph.edges.reduce((total, edge) => total + edge.w!, 0);
  if (!sameNumber(repeated, duplicateLength)) return fail('SAI_LUA_CHON', { reason: 'route_duplicate_length', expected: duplicateLength, got: repeated });
  return sameNumber(sum, claim.value) ? pass({ expected: sum, got: claim.value }) : compare(sum, claim.value, 'SAI_PHEP_TINH');
}
