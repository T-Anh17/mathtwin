import { editDistance } from '@mathtwin/reader';
import type { TextLine } from '@mathtwin/reader';

export type ConfidenceSource = 'token_logprobs' | 'avg_logprobs' | 'offline_h2' | 'unavailable';
export interface ConfidenceEvidence { source: ConfidenceSource; conf: number }
export const unknownConfidence = 0;
const probability = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n <= 0;
const cap = (p: number) => Math.min(.999, Math.max(0, p));
export const record = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Tokens must reconstruct the exact visible JSON. Never borrow probabilities
 * from thought tokens, another candidate, or a different repeated text field. */
export function logprobEvidence(candidate: Record<string, unknown>, raw: string, span?: [number, number]): ConfidenceEvidence | undefined {
  const chosen = record(candidate.logprobsResult).chosenCandidates;
  if (Array.isArray(chosen) && chosen.length && chosen.every((token) => typeof record(token).token === 'string' && probability(record(token).logProbability))) {
    const tokens = chosen.map(record);
    if (tokens.map((token) => token.token).join('') === raw) {
      let offset = 0;
      const scores: number[] = [];
      for (const token of tokens) {
        const end = offset + (token.token as string).length;
        if (!span || offset < span[1] && end > span[0]) scores.push(Math.exp(token.logProbability as number));
        offset = end;
      }
      if (scores.length) return { source: 'token_logprobs', conf: cap(Math.min(...scores)) };
    }
  }
  // A response-wide average can conceal a wrong digit. It is evidence, but never
  // sufficient to let one particular line bypass the .85 reading review gate.
  if (probability(candidate.avgLogprobs)) return { source: 'avg_logprobs', conf: Math.min(.84, cap(Math.exp(candidate.avgLogprobs))) };
  return undefined;
}

/** Locate literal values without depending on JSON property order/whitespace. */
export function fieldSpans(raw: string, field: string): [number, number][] {
  const pattern = new RegExp(`"${field}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`, 'gu');
  return [...raw.matchAll(pattern)].map((match) => {
    const start = match.index + match[0].length - match[1]!.length;
    return [start, start + match[1]!.length];
  });
}

/** JSON-pointer spans in an already validated JSON document. Keep numbers,
 * nulls and nested values at their exact source offsets; repeated keys in other
 * objects (or key-like text inside strings) must never select another value. */
export function jsonValueSpans(raw: string): Map<string, [number, number]> {
  const tokens = [...raw.matchAll(/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/gu)];
  const spans = new Map<string, [number, number]>();
  let cursor = 0;
  const visit = (path: string): void => {
    const first = tokens[cursor++]!;
    if (first[0] === '{') {
      while (tokens[cursor]![0] !== '}') {
        const key = JSON.parse(tokens[cursor++]![0]) as string;
        cursor++; // colon
        visit(`${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
        if (tokens[cursor]![0] !== ',') break;
        cursor++;
      }
      cursor++; // closing brace
    } else if (first[0] === '[') {
      let index = 0;
      while (tokens[cursor]![0] !== ']') {
        visit(`${path}/${index++}`);
        if (tokens[cursor]![0] !== ',') break;
        cursor++;
      }
      cursor++; // closing bracket
    }
    const last = tokens[cursor - 1]!;
    spans.set(path, [first.index, last.index + last[0].length]);
  };
  visit('');
  return spans;
}

/** Geometry-only one-to-one matching. Text similarity cannot choose which
 * offline line to compare; that would hide disagreements and repeated rows. */
export function offlineEvidence(lines: TextLine[], offline: TextLine[]): (ConfidenceEvidence | undefined)[] {
  const overlap = (a: TextLine, b: TextLine): number => {
    if (!a.box || !b.box) return 0;
    const [x1, y1, x2, y2] = a.box, [u1, v1, u2, v2] = b.box;
    const intersection = Math.max(0, Math.min(x2, u2) - Math.max(x1, u1)) * Math.max(0, Math.min(y2, v2) - Math.max(y1, v1));
    return intersection / ((x2 - x1) * (y2 - y1) + (u2 - u1) * (v2 - v1) - intersection);
  };
  const scores = lines.map((line) => offline.map((other) => overlap(line, other)));
  return lines.map((line, i) => {
    const matches = scores[i]!.flatMap((score, j) => score >= .5 ? [j] : []);
    if (matches.length !== 1) return undefined;
    const j = matches[0]!;
    if (scores.filter((row) => row[j]! >= .5).length !== 1) return undefined;
    const other = offline[j]!;
    if (!Number.isFinite(other.conf) || other.conf < 0 || other.conf > 1) return undefined;
    const a = [...line.text.normalize('NFC')], b = [...other.text.normalize('NFC')];
    const distance = editDistance(a, b);
    return { source: 'offline_h2', conf: cap(Math.min(other.conf, distance ? .84 : .999, 1 - distance / Math.max(a.length, b.length, 1))) };
  });
}
