import type { ClaimBody } from '@mathtwin/core';
import type { WorkVocabulary } from '../types.js';
import { fold } from './text.js';

interface Token { value: string; vertex: boolean }
/** Capped DP includes dead suffixes, avoiding exponential failed segmentations. */
function tokensOf(source: string, vocab: WorkVocabulary): Token[] | undefined {
  const ways: Token[][][] = Array.from({ length: source.length + 1 }, () => []);
  ways[source.length] = [[]];
  const dictionary = [...vocab.vertexLabels.map(value => ({ value, vertex: true })), ...vocab.edgeNames.map(value => ({ value, vertex: false }))];
  for (let i = source.length - 1; i >= 0; i--) {
    for (const token of dictionary) {
      if (!token.value || !source.startsWith(token.value, i)) continue;
      for (const tail of ways[i + token.value.length] ?? []) {
        ways[i]!.push([token, ...tail]);
        if (ways[i]!.length === 2) break;
      }
      if (ways[i]!.length === 2) break;
    }
  }
  return ways[0]!.length === 1 ? ways[0]![0] : undefined;
}
export function namedWalk(input: string, vocab: WorkVocabulary): ClaimBody[] | null | undefined {
  if (!vocab.edgeNames.length || !/euler/iu.test(input)) return undefined;
  const match = input.trim().replace(/[.]$/u, '').match(/^(.*?)\s+là\s+([^\s()]+)\s*(.*)$/iu);
  if (!match || !/chu trinh euler/u.test(fold(match[1]!))) return undefined;
  const tokens = tokensOf(match[2]!, vocab);
  if (!tokens) return null;
  if (!tokens.some(t => !t.vertex)) return undefined;
  if (!tokens[0]?.vertex || !tokens.at(-1)?.vertex) return null;
  const vertices: string[] = [], edgeIds: string[] = [];
  let edge: string | undefined;
  const named: { from: string; to: string; name: string }[] = [];
  for (const token of tokens) {
    if (!token.vertex) { if (edge) return null; edge = token.value; continue; }
    if (vertices.length) {
      const from = vertices.at(-1)!;
      edgeIds.push(edge === undefined ? JSON.stringify([from, token.value]) : JSON.stringify({ name: edge }));
      if (edge) named.push({ from, to: token.value, name: edge });
    }
    vertices.push(token.value); edge = undefined;
  }
  const prefix = fold(match[1]!);
  const start = prefix.match(/xuat phat tu(?: dinh)?\s+(\S+)$/u);
  const rest = prefix.replace(/^(?:mot\s+)?chu trinh euler/u, '').replace(/\s*xuat phat tu(?: dinh)?\s+\S+$/u, '').trim();
  if (rest || start && fold(vertices[0]!) !== start[1]) return null;
  const tail = match[3]!.trim();
  if (tail) {
    if (!/^\([^()]*\)$/u.test(tail)) return null;
    const clauses = fold(tail.slice(1, -1)).split(/\s*,?\s*(?:roi|va)\s+/u);
    for (const clause of clauses) {
      const note = clause.match(/^(?:di\s+)?tu\s+(\S+)\s+(?:den|ve)\s+(\S+)\s+theo canh\s+(\S+)$/u);
      if (!note || !named.some(segment => fold(segment.from) === note[1] && fold(segment.to) === note[2] && fold(segment.name) === note[3])) return null;
    }
  }
  return [{ type: 'walk', kind: 'euler_circuit', vertices, edgeIds }];
}
