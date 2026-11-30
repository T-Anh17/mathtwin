import type { ClaimBody } from '@mathtwin/core';
import type { ParsedStep, ParsedWork, WorkLine, WorkVocabulary } from '../types.js';
import { workMessages } from '../messages.vi.js';
import { primaryCache, parsePrimary } from './primary.js';
import { tableLike, validTableReading } from './table.js';
import { strikeUncertain } from '../strikes.js';
import { lostDiacritics } from '../diacritics.js';
import { questionNumbers } from './understanding.js';

const bodyOf = ({ step: _step, raw: _raw, conf: _conf, box: _box, ...body }: ParsedStep['claim']): ClaimBody => body;
const key = (step: ParsedStep): string => step.lines.join(',');
const equalBody = (a: ClaimBody, b: ClaimBody): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Session-local cache: memo entries depend on lexical state and source lines.
 * Changes to vocabulary, confidence, regions or neighbouring syntax invalidate
 * affected entries; unchanged lines replay their previous parse results. */
export function createWorkParser(): typeof parseWork {
  const memo = primaryCache();
  return (lines, vocab, opts) => safeParse(lines, vocab, opts, memo);
}
export function parseWork(lines: WorkLine[], vocab: WorkVocabulary, opts?: { confThreshold?: number }): ParsedWork {
  return safeParse(lines, vocab, opts, primaryCache());
}
function safeParse(lines: WorkLine[], vocab: WorkVocabulary, opts: { confThreshold?: number } | undefined, memo: ReturnType<typeof primaryCache>): ParsedWork {
  try { return parseWorkWithCache(lines, vocab, opts, memo); }
  catch {
    // Public OCR boundary: even pathological strings (e.g. deeply nested
    // arithmetic) must yield a question rather than take down the grading UI.
    // Ordinary label failures are caught locally by each grammar transaction.
    memo.entries.clear(); memo.complete.clear(); delete memo.seed;
    const unchecked = lines.filter(line => !line.skipped && !line.struck && !['question', 'figure'].includes(line.region ?? '')).map(line => line.index);
    return { steps: [], ignored: [], unchecked, sourceLines: lines, issues: [{ code: 'read_failed', severity: 'blocking', lines: unchecked, message: workMessages.unparsed_line }] };
  }
}
function parseWorkWithCache(lines: WorkLine[], vocab: WorkVocabulary, opts: { confThreshold?: number } | undefined, memo: ReturnType<typeof primaryCache>): ParsedWork {
  memo.fingerprints = new WeakMap();
  delete memo.seed;
  memo.complete.clear();
  const threshold = opts?.confThreshold ?? 0.85;
  // Complete accent loss in OCR text is a doubtful reading (rule 6): drop the
  // per-character scores and cap conf, so it is asked as 'reading' and can never
  // become silent prose or evidence for ĐÚNG. User-confirmed text is exempt.
  const selected = lines.map((line): WorkLine => {
    const text = line.text.normalize('NFC');
    if (line.textConfirmed || !lostDiacritics(text, vocab)) return { ...line, text };
    const { charConf: _charConf, ...withoutScores } = line;
    return { ...withoutScores, text, conf: Math.min(line.conf, threshold - 0.01) };
  });
  const protectedLines = new Set(lines.some((line) => line.alternatives.length)
    ? parsePrimary(selected, vocab, opts, memo).ignored.filter((item) => ['question', 'figure', 'struck'].includes(item.reason)).map((item) => item.line) : []);
  const replace = (position: number, text: string): WorkLine[] => selected.map((line, i) => i === position ? { ...line, text } : line);
  const eligible = (line: WorkLine): boolean => !protectedLines.has(line.index) && !line.skipped && !line.struck && !strikeUncertain(line) && line.region !== 'question' && line.region !== 'figure';
  for (let i = 0; i < selected.length; i++) {
    const line = selected[i]!;
    if (!eligible(line) || !line.alternatives.length) continue;
    const table = line.region === 'table' || tableLike(line, vocab);
    for (const text of [line.text, ...line.alternatives].map((s) => s.normalize('NFC'))) {
      const trialLine = { ...line, text };
      let valid: boolean;
      if (table) valid = validTableReading(trialLine, vocab);
      else {
        const trial = parsePrimary(replace(i, text), vocab, opts, memo);
        valid = trial.steps.some((s) => s.lines.includes(line.index)) && !trial.unchecked.includes(line.index);
      }
      if (!valid) continue;
      if (text !== line.text) {
        const { charConf: _charConf, ...withoutScores } = line;
        selected[i] = { ...withoutScores, text, conf: Math.min(line.conf, threshold - 0.01) };
      }
      break;
    }
  }
  const parsed = structuredClone(parsePrimary(selected, vocab, opts, memo));
  parsed.calculationInputs = questionNumbers(vocab.questionText);
  parsed.sourceLines = selected;
  for (const step of parsed.steps) step.candidateTexts = [step.claim.raw];
  // Change one transcription at a time with the already selected context. No cartesian search.
  for (let i = 0; i < selected.length; i++) {
    const line = selected[i]!;
    if (!eligible(line)) continue;
    for (const text of [...new Set([lines[i]!.text, ...line.alternatives])]) {
      if (text.normalize('NFC') === line.text) continue;
      const trial = parsePrimary(replace(i, text.normalize('NFC')), vocab, opts, memo);
      if (trial.unchecked.includes(line.index)) continue;
      const counts = new Map<string, number>();
      for (const step of parsed.steps) {
        const source = key(step), index = counts.get(source) ?? 0;
        counts.set(source, index + 1);
        const other = trial.steps.filter((s) => key(s) === source)[index];
        if (!other) continue;
        const body = bodyOf(other.claim);
        if (step.candidates.some((candidate) => equalBody(candidate, body))) continue;
        step.candidates.push(body); step.candidateTexts!.push(other.claim.raw);
        if (!parsed.issues.some((issue) => issue.code === 'ambiguous_line' && issue.lines?.includes(line.index))) {
          parsed.issues.push({ code: 'ambiguous_line', severity: 'warning', lines: [line.index], message: workMessages.ambiguous_line });
        }
      }
    }
  }
  return parsed;
}
