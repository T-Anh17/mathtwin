import { editDistance, stripDiacritics } from '@mathtwin/reader';
import type { WorkLine } from '@mathtwin/work';

export const DATA_SEED = 8202;
export const ALIGNMENT_POLICY = { foldedCer: .15, literalCer: .25, alternativeMargin: .12, minCharacters: 6, maxCharacters: 126, maxWidth: 2051 } as const;
export const TRAIN_IDS = ['real-01', 'real-05', 'real-09', 'real-11', 'real-13', 'real-15', 'real-17', 'real-19', 'real-21', 'real-25', 'real-27', 'real-29', 'real-31', 'real-37', 'real-39'];
export const VAL_IDS = ['real-03', 'real-07', 'real-23', 'real-33', 'real-35', 'real-41'];

export function assertSplit(split: { allowedRoot: string; trainDev: string[]; valDev: string[] }): void {
  if (split.allowedRoot.replace(/\\/gu, '/').toLowerCase() !== 'd:/work_place/mathtwin-real-dev'
    || JSON.stringify(split.trainDev) !== JSON.stringify(TRAIN_IDS) || JSON.stringify(split.valDev) !== JSON.stringify(VAL_IDS)) {
    throw new Error('Frozen 8.1 split changed; STOP');
  }
}
export function assertTrainId(id: string): void {
  if (!TRAIN_IDS.includes(id)) throw new Error('Only the frozen 15 train-dev pairs may enter training');
}
export const cleanText = (text: string): string => text.normalize('NFC').trim().replace(/\s+/gu, ' ');
const fold = (text: string): string => stripDiacritics(cleanText(text)).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function distance(a: string, b: string, folded = false): number {
  const x = folded ? fold(a) : cleanText(a), y = folded ? fold(b) : cleanText(b);
  return editDistance([...x], [...y]) / Math.max(1, [...x].length, [...y].length);
}

/** Only one detected crop can be labelled. Multiple truth fragments may belong to it.
 * Grades and OCR confidence never participate in selecting text. */
export function alignmentDecision(observed: (WorkLine & { truncated?: boolean })[], truth: WorkLine[], group: { observed: number[]; truth: number[] }): string | null {
  if (group.observed.length !== 1 || !group.truth.length) return 'not-one-crop';
  const actual = observed.find((line) => line.index === group.observed[0]);
  const expected = truth.filter((line) => group.truth.includes(line.index));
  if (!actual || expected.length !== group.truth.length || expected.some((line) => line.struck || !['solution', 'table'].includes(line.region ?? '') || line.page !== actual.page)
    || new Set(expected.map((line) => line.region)).size !== 1) return 'region-or-strike';
  const text = cleanText(expected.map((line) => line.text).join(' '));
  if ([...text].length < ALIGNMENT_POLICY.minCharacters || [...text].length > ALIGNMENT_POLICY.maxCharacters) return 'label-length';
  if (actual.truncated) return 'truncated';
  if (distance(actual.text, text, true) > ALIGNMENT_POLICY.foldedCer || distance(actual.text, text) > ALIGNMENT_POLICY.literalCer) return 'text-distance';
  if (JSON.stringify(actual.text.match(/\d+/gu) ?? []) !== JSON.stringify(text.match(/\d+/gu) ?? [])) return 'digits';
  // Reject a similarly plausible truth span on the same page, including repeated lines.
  // All competing 1..4-fragment spans are considered, not just the DP winner.
  const score = distance(actual.text, text, true);
  const page = truth.filter((line) => line.page === actual.page);
  for (let start = 0; start < page.length; start++) for (let count = 1; count <= 4 && start + count <= page.length; count++) {
    const span = page.slice(start, start + count);
    if (span.some((line) => group.truth.includes(line.index))) continue;
    const candidate = span.map((line) => line.text).join(' ');
    if (distance(actual.text, candidate, true) < score + ALIGNMENT_POLICY.alternativeMargin) return 'ambiguous';
  }
  return null;
}
