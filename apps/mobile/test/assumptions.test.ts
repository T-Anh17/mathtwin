import { expect, it, vi } from 'vitest';
import { solve } from '@mathtwin/core';
import type { ReadOutcome } from '@mathtwin/reader';
import { createSession, sessionReducer as reduce } from '../src/flow/sessionReducer.js';
import { previewReaders } from '../src/preview-readers.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import type { SessionEvent } from '../src/flow/types.js';

const photo = { id: 'photo', page: 0, width: 1000, height: 900 };
async function reading(flags = [{ item: 'e1.w', candidates: [3, 8] }]): Promise<ReadOutcome> {
  const outcome = await previewReaders().problem([]);
  outcome.spec!.uncertain = flags; outcome.graphUncertain = [];
  return outcome;
}
const start = (outcome: ReadOutcome) => reduce({ ...createSession('assumed', ''), stage: 'problem_reading', problemPhotos: [photo] }, { type: 'auto_solved', outcome, ms: 1 });

it('chooses a weight candidate and immediately solves again on the solution stage, retaining uncertainty', async () => {
  const s = start(await reading()), before = structuredClone(s);
  expect(s.solution?.answer).toMatchObject({ length: 5 });
  const next = reduce(s, { type: 'assumption_choose', item: 'e1.w', value: 8 });
  expect(next).toMatchObject({ stage: 'solution', specConfirmed: false, assumed: [{ item: 'e1.w', used: 8, alternatives: [3] }] });
  expect(next.solution?.answer).toMatchObject({ length: 10 });
  expect(next.problemPhotos).toEqual([photo]); expect(s).toEqual(before);
});

it('confirms every pending value at once only from the solution stage', async () => {
  const s = start(await reading([{ item: 'e1.w', candidates: [3, 8] }, { item: 'e2.w', candidates: [2, 4] }]));
  const chosen = reduce(s, { type: 'assumption_choose', item: 'e1.w', value: 8 });
  const all = reduce(chosen, { type: 'assumption_confirm_all' });
  expect(all).toMatchObject({ stage: 'solution', specConfirmed: true, assumed: [] });
  expect(all.spec).toEqual(chosen.spec); expect(all.solution).toEqual(chosen.solution);
  expect(reduce(all, { type: 'work_capture', source: 'photo' }).stage).toBe('work_capture');
  const reading2 = { ...s, stage: 'problem_reading' as const };
  expect(reduce(reading2, { type: 'assumption_confirm_all' })).toBe(reading2);
});

it('blocks every work path until each pending value has been individually confirmed', async () => {
  let s = start(await reading([{ item: 'e1.w', candidates: [3, 8] }, { item: 'e2.w', candidates: [2, 4] }]));
  const gradeWork = vi.fn(), ops = { solve, gradeWork };
  const events: SessionEvent[] = [{ type: 'work_capture', source: 'photo' }, { type: 'work_capture', source: 'manual' }, { type: 'work_same_photo' },
    { type: 'work_photos', photos: [photo] }, { type: 'work_capture_photos', photos: [photo] }, { type: 'manual_work', lines: ['5'] }, { type: 'review_ack' }];
  for (const event of events) expect(reduce(s, event, ops)).toEqual(s);
  s = reduce(s, { type: 'assumption_confirm', item: 'e1.w' }, ops);
  expect(s.specConfirmed).toBe(false); expect(s.assumed).toHaveLength(1);
  for (const event of events) expect(reduce(s, event, ops)).toEqual(s);
  s = reduce(s, { type: 'assumption_confirm', item: 'e2.w' }, ops);
  expect(s.specConfirmed).toBe(true); expect(s.assumed).toEqual([]);
  expect(reduce(s, events[0]!, ops).stage).toBe('work_capture');
  expect(gradeWork).not.toHaveBeenCalled();
});

it('persists confirmed selections while changing another pending value after resume', async () => {
  const storage = createMemoryStorage();
  let s = start(await reading([{ item: 'e1.w', candidates: [3, 8] }, { item: 'e2.w', candidates: [2, 4] }]));
  s = reduce(s, { type: 'assumption_choose', item: 'e1.w', value: 8 });
  s = reduce(s, { type: 'assumption_confirm', item: 'e1.w' });
  await storage.sessions.put(s); s = (await storage.sessions.get(s.id))!;
  s = reduce(s, { type: 'assumption_choose', item: 'e2.w', value: 4 });
  expect(s.spec!.graph.edges.map((e) => e.w)).toEqual([8, 4]);
  expect(s.assumed).toEqual([{ item: 'e2.w', used: 4, alternatives: [2] }]);
  expect(s.solution?.answer).toMatchObject({ length: 12 });
  await storage.close();
});

it('can restore an edge that the initial candidate removed', async () => {
  const outcome = await reading(); outcome.spec!.uncertain = [{ item: 'e1', candidates: [false, true] }];
  const s = start(outcome);
  expect(s.spec!.graph.edges).toHaveLength(1);
  const next = reduce(s, { type: 'assumption_choose', item: 'e1', value: true });
  expect(next.spec!.graph.edges).toHaveLength(2); expect(next.solution?.answer).toMatchObject({ length: 5 });
});

it('replays endpoint and label choices in the original namespace without losing confirmed renamed vertices', async () => {
  const outcome = await reading(); outcome.spec!.uncertain = [{ item: 'A', candidates: ['X', 'A'] }, { item: 'e1.u', candidates: ['A', 'B'] }];
  let s = start(outcome);
  s = reduce(s, { type: 'assumption_confirm', item: 'A' });
  s = reduce(s, { type: 'assumption_choose', item: 'e1.u', value: 'B' });
  expect(s.spec!.task).toMatchObject({ from: 'X' });
  expect(s.spec!.graph.edges[0]).toMatchObject({ u: 'B', v: 'B' });
  expect(s.assumed).toHaveLength(1);
});

it('rejects unknown and invalid candidates and ignores stale confirmations', async () => {
  const outcome = await reading([{ item: 'e1.w', candidates: [3, -1] }]), s = start(outcome);
  expect(reduce(s, { type: 'assumption_choose', item: 'e1.w', value: -1 })).toBe(s);
  expect(reduce(s, { type: 'assumption_choose', item: 'e1.w', value: 999 })).toBe(s);
  expect(reduce(s, { type: 'assumption_confirm', item: 'unknown' })).toBe(s);
  expect(reduce({ ...s, stage: 'work_capture' }, { type: 'assumption_confirm', item: 'e1.w' }).specConfirmed).toBe(false);
});

it('saving an edited problem resolves all assumptions, clears their replay answers, and computes the new solution', async () => {
  const s = start(await reading()), spec = structuredClone(s.spec!); spec.graph.edges[0]!.w = 7;
  const next = reduce(s, { type: 'spec_confirmed', spec });
  expect(next.stage).toBe('solution'); expect(next.solution?.answer).toMatchObject({ length: 9 });
  expect(next.assumed).toBeUndefined(); expect(next.assumptionAnswers).toBeUndefined(); expect(next.specConfirmed).toBe(true);
});

it('same-photo work entry only accepts one problem photo and a fully confirmed solution', async () => {
  const s = start(await reading()), confirmed = reduce(s, { type: 'assumption_confirm', item: 'e1.w' });
  expect(reduce(s, { type: 'work_same_photo' })).toEqual(s);
  expect(reduce(confirmed, { type: 'work_same_photo' })).toEqual(confirmed);
  const camera = reduce(confirmed, { type: 'work_capture', source: 'photo' });
  expect(reduce(camera, { type: 'work_same_photo' })).toMatchObject({ stage: 'work_reading', workPhotos: [photo], reviewAcknowledged: false });
  for (const problemPhotos of [[], [photo, { ...photo, id: 'second', page: 1 }]]) {
    const multiple = { ...camera, problemPhotos };
    expect(reduce(multiple, { type: 'work_same_photo' })).toEqual(multiple);
  }
});
