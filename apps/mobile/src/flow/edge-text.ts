import { validateSpec } from '@mathtwin/core';
import type { Graph } from '@mathtwin/core';
import { normalizeLabel } from '@mathtwin/reader';
import type { GraphLayout } from './types.js';
import { edgeTextVi as m } from './edge-text.vi.js';

export type EdgeTextErrorCode = 'syntax' | 'joinedLabels' | 'ambiguousLabels' | 'missingWeightSpace' | 'invalidWeight'
  | 'mixedWeights' | 'tooManyVertices' | 'invalidVertex' | 'invalidGraph';
/** Half-open UTF-16 offsets, usable directly with textarea selectionStart/selectionEnd. */
export interface EdgeTextError { code: EdgeTextErrorCode; message: string; start: number; end: number }
export type EdgeTextResult = { graph: Graph; order: string[] } | { errors: EdgeTextError[] };
interface Span { start: number; end: number }
interface Atom extends Span { value: string }

const letterPair = /^\p{L}{2}$/u;
const bareAtom = /^[\p{L}_][\p{L}\p{M}\p{N}_'′]*/u;
const number = /^\d+(?:[.,]\d+)?(?:e[+-]?\d+)?$/iu;
const normalizeKeyword = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\u0111/gu, 'd');
const error = (code: EdgeTextErrorCode, span: Span): EdgeTextError => ({ code, message: m[code], start: span.start, end: span.end });
const trimSpan = (text: string, start: number, end: number): Span => {
  while (start < end && /\s/u.test(text[start]!)) start++;
  while (end > start && /\s/u.test(text[end - 1]!)) end--;
  return { start, end };
};
const skipSpace = (text: string, at: number, end: number): number => {
  while (at < end && /\s/u.test(text[at]!)) at++;
  return at;
};

/** JSON-quoted atoms let the formatter preserve names/labels containing punctuation or spaces. */
function atomAt(text: string, start: number, end: number): Atom | undefined {
  const source = text.slice(start, end);
  if (source.startsWith('"')) {
    const match = /^"(?:[^"\\\r\n]|\\[^\r\n])*"/u.exec(source);
    if (!match) return undefined;
    try {
      const value: unknown = JSON.parse(match[0]);
      if (typeof value === 'string') return { value, start, end: start + match[0].length };
    } catch { /* Invalid escapes are reported at the containing edge/directive. */ }
    return undefined;
  }
  const match = bareAtom.exec(source);
  return match ? { value: match[0], start, end: start + match[0].length } : undefined;
}

/** Split only outside quoted atoms. A decimal comma must touch digits on both sides. */
function splitEdges(text: string): Span[] {
  const spans: Span[] = [];
  let start = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted && c === '\\') { i++; continue; }
    if (c === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    const commaSeparator = c === ',' && !(/\d/u.test(text[i - 1] ?? '') && /\d/u.test(text[i + 1] ?? ''));
    if (c === '\n' || c === '\r' || c === ';' || commaSeparator) {
      const span = trimSpan(text, start, i);
      if (span.start < span.end) spans.push(span);
      start = i + 1;
    }
  }
  const span = trimSpan(text, start, text.length);
  if (span.start < span.end) spans.push(span);
  return spans;
}

/**
 * Edges: AB 3, A-B 3, A B 3, AB=3, AB:3. Name prefix: @a: AB 3.
 * Isolated vertices: one `đỉnh: E` declaration per segment (also allows connected vertices).
 * Bare labels start with a letter/underscore; quote any other label as a JSON string.
 * Blank text is the empty graph, needed by degree-sequence fixtures; the task UI decides readiness.
 */
export function parseEdgeText(text: string): EdgeTextResult {
  const spans = splitEdges(text);
  const errors: EdgeTextError[] = [];
  const graph: Graph = { directed: false, vertices: [], edges: [] };
  const byLabel = new Map<string, string>();
  const edgeSpans: Span[] = [];
  const addVertex = (atom: Atom): string | undefined => {
    const key = normalizeLabel(atom.value);
    if (!key) { errors.push(error('invalidVertex', atom)); return undefined; }
    const previous = byLabel.get(key);
    if (previous !== undefined) return previous;
    byLabel.set(key, atom.value);
    graph.vertices.push({ id: atom.value, label: atom.value });
    if (graph.vertices.length > 20) errors.push(error('tooManyVertices', atom));
    return atom.value;
  };
  for (const span of spans) {
    let at = span.start;
    let name: string | undefined;
    if (text[at] === '@') {
      const atom = atomAt(text, at + 1, span.end);
      const colon = atom && skipSpace(text, atom.end, span.end);
      if (!atom || colon === undefined || text[colon] !== ':') { errors.push(error('syntax', span)); continue; }
      name = atom.value;
      at = skipSpace(text, colon + 1, span.end);
    }
    const first = atomAt(text, at, span.end);
    if (!first) { errors.push(error('syntax', span)); continue; }
    let next = skipSpace(text, first.end, span.end);
    if (name === undefined && normalizeKeyword(first.value) === normalizeKeyword(m.vertexKeyword) && text[next] === ':') {
      at = skipSpace(text, next + 1, span.end);
      const vertex = atomAt(text, at, span.end);
      if (!vertex || vertex.end !== span.end) errors.push(error('invalidVertex', span));
      else addVertex(vertex);
      continue;
    }
    let left = first, right: Atom | undefined;
    const compact = text[first.start] !== '"' && letterPair.test(first.value);
    const negativeWeight = compact && next > first.end && text[next] === '-' && /\d/u.test(text[next + 1] ?? '');
    if ((text[next] === '-' || text[next] === '–') && !negativeWeight) {
      at = skipSpace(text, next + 1, span.end);
      right = atomAt(text, at, span.end);
      if (!right) { errors.push(error('syntax', span)); continue; }
      next = skipSpace(text, right.end, span.end);
    } else if (next > first.end && atomAt(text, next, span.end)) {
      // A separated second label is explicit even when the first label has several characters.
      right = atomAt(text, next, span.end)!;
      next = skipSpace(text, right.end, span.end);
      if (compact && next === span.end) { errors.push(error('ambiguousLabels', span)); continue; }
    } else if (compact) {
      const letters = Array.from(first.value), middle = first.start + letters[0]!.length;
      left = { value: letters[0]!, start: first.start, end: middle };
      right = { value: letters[1]!, start: middle, end: first.end };
    } else {
      const code = text[first.start] !== '"' && /^\p{L}{2}\d+$/u.test(first.value) ? 'missingWeightSpace' : 'joinedLabels';
      errors.push(error(code, first));
      continue;
    }
    // Weight must be separated from the labels, or introduced by = or :.
    const endpointEnd = right.end;
    const hasMarker = text[next] === '=' || text[next] === ':';
    if (hasMarker) next = skipSpace(text, next + 1, span.end);
    const rawWeight = text.slice(next, span.end);
    let w: number | undefined;
    if (rawWeight || hasMarker) {
      w = Number(rawWeight.replace(',', '.'));
      if ((!hasMarker && next === endpointEnd) || !number.test(rawWeight) || !Number.isFinite(w) || w <= 0) {
        errors.push(error('invalidWeight', span));
        continue;
      }
    }
    const u = addVertex(left), v = addVertex(right);
    if (u === undefined || v === undefined) continue;
    graph.edges.push({ id: `e${graph.edges.length + 1}`, u, v, ...(w === undefined ? {} : { w }),
      ...(name === undefined ? {} : { name }) });
    edgeSpans.push(span);
  }
  if (graph.edges.some((e) => e.w !== undefined)) graph.edges.forEach((edge, i) => {
    if (edge.w === undefined) errors.push(error('mixedWeights', edgeSpans[i]!));
  });
  if (errors.length) return { errors: errors.sort((a, b) => a.start - b.start || a.end - b.end) };
  const checked = validateSpec({ graph, task: { type: 'elements' }, questionFormat: 'tu_luan' });
  // Never expose core validation paths (internal ids) in student-facing errors.
  if (!checked.ok) return { errors: [error('invalidGraph', trimSpan(text, 0, text.length))] };
  return { graph, order: graph.vertices.map((v) => v.id) };
}

const formatAtom = (value: string): string => bareAtom.exec(value)?.[0] === value ? value : JSON.stringify(value);

/** Preserve labels and the multiset of undirected edges, including weights and optional names. */
export function formatEdgeText(graph: Graph): string {
  const labels = new Map(graph.vertices.map((v) => [v.id, v.label]));
  const incident = new Set(graph.edges.flatMap((e) => [e.u, e.v]));
  const lines = graph.edges.map((e) => `${e.name === undefined ? '' : `@${formatAtom(e.name)}: `}`
    + `${formatAtom(labels.get(e.u)!)}-${formatAtom(labels.get(e.v)!)}`
    + (e.w === undefined ? '' : ` ${e.w}`));
  for (const vertex of graph.vertices) if (!incident.has(vertex.id)) lines.push(`${m.vertexKeyword}: ${formatAtom(vertex.label)}`);
  return lines.join('\n');
}

/** Order contains vertex ids; unknown/duplicate ids are ignored, omitted vertices follow graph order. */
export function autoLayout(graph: Graph, order: string[]): GraphLayout {
  const ids = new Set(graph.vertices.map((v) => v.id));
  const sorted = [...new Set([...order, ...graph.vertices.map((v) => v.id)])].filter((id) => ids.has(id));
  return { aspect: 1, vertices: sorted.map((id, i) => {
    if (sorted.length === 1) return { id, x: 0.5, y: 0.5 };
    const angle = -Math.PI / 2 + i * 2 * Math.PI / sorted.length;
    return { id, x: 0.5 + 0.38 * Math.cos(angle), y: 0.5 + 0.38 * Math.sin(angle) };
  }) };
}
