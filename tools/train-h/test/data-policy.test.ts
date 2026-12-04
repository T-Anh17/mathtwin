import { describe, expect, it } from 'vitest';
import type { WorkLine } from '@mathtwin/work';
import { alignmentDecision, assertSplit, assertTrainId, TRAIN_IDS, VAL_IDS } from '../src/data-policy.js';

const line = (text: string, index = 0, overrides: Partial<WorkLine> & { truncated?: boolean } = {}): WorkLine & { truncated?: boolean } => ({ text, index, page: 0, region: 'solution', conf: .1, alternatives: [], ...overrides });
const group = { observed: [0], truth: [0] };
describe('8.2 dataset isolation and label acceptance', () => {
  it('accepts only the frozen train IDs and fails closed for every validation ID', () => {
    for (const id of TRAIN_IDS) expect(() => assertTrainId(id)).not.toThrow();
    for (const id of [...VAL_IDS, 'real-02', '../real-01']) expect(() => assertTrainId(id)).toThrow();
  });
  it('rejects split drift, duplicate IDs and redirected roots', () => {
    const split = { allowedRoot: 'D:/work_place/mathtwin-real-dev', trainDev: [...TRAIN_IDS], valDev: [...VAL_IDS] };
    expect(() => assertSplit(split)).not.toThrow();
    expect(() => assertSplit({ ...split, trainDev: [...TRAIN_IDS.slice(1), VAL_IDS[0]!] })).toThrow();
    expect(() => assertSplit({ ...split, valDev: [...VAL_IDS, VAL_IDS[0]!] })).toThrow();
    expect(() => assertSplit({ ...split, allowedRoot: 'D:/other' })).toThrow();
  });
  it('accepts corrected accents without using model confidence or grades', () => {
    expect(alignmentDecision([line('Tong độ dài là 125.')], [line('Tổng độ dài là 125.')], group)).toBeNull();
  });
  it('refuses a changed multi-digit number even at very small CER', () => {
    expect(alignmentDecision([line('Tổng độ dài đường đi là 126 mét.')], [line('Tổng độ dài đường đi là 125 mét.')], group)).toBe('digits');
  });
  it('rejects a second equally plausible location, even across repeated truth lines', () => {
    expect(alignmentDecision([line('Tổng độ dài là 125.')], [line('Tổng độ dài là 125.'), line('Tổng độ dài là 125.', 1)], group)).toBe('ambiguous');
  });
  it('keeps page boundaries and rejects question, struck and mixed-region groups', () => {
    for (const overrides of [{ page: 1 }, { region: 'question' as const }, { struck: true }]) {
      expect(alignmentDecision([line('Tổng độ dài là 125.')], [line('Tổng độ dài là 125.', 0, overrides)], group)).toBe('region-or-strike');
    }
    expect(alignmentDecision([line('Tổng độ dài là 125.')], [line('Tổng độ dài'), line('là 125.', 1, { region: 'table' })], { observed: [0], truth: [0, 1] })).toBe('region-or-strike');
  });
  it('permits 1:N truth fragments but never assigns a full label to N image crops', () => {
    const truth = [line('Tổng độ dài'), line('là 125.', 1)];
    expect(alignmentDecision([line('Tổng độ dài là 125.')], truth, { observed: [0], truth: [0, 1] })).toBeNull();
    expect(alignmentDecision([line('Tổng độ dài'), line('là 125.', 1)], [line('Tổng độ dài là 125.')], { observed: [0, 1], truth: [0] })).toBe('not-one-crop');
  });
  it('rejects short labels, large text differences and decode truncation', () => {
    expect(alignmentDecision([line('A = 1')], [line('A = 1')], group)).toBe('label-length');
    expect(alignmentDecision([line('Đồ thị không liên thông.')], [line('Tổng độ dài là 125.')], group)).toBe('text-distance');
    expect(alignmentDecision([line('Tổng độ dài là 125.', 0, { truncated: true })], [line('Tổng độ dài là 125.')], group)).toBe('truncated');
  });
});
