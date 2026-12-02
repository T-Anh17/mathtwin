import { expect, it, vi } from 'vitest';
import type { DependencyList, EffectCallback } from 'react';
import type { Session, Stage } from '../src/flow/types.js';

const hooks = vi.hoisted(() => ({ useEffect: vi.fn() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useEffect: hooks.useEffect,
  useState: <T,>(initial: T) => [initial, vi.fn()],
}));
import { SessionScreen } from '../src/SessionScreen.js';
import { createSession } from '../src/flow/sessionReducer.js';

it.each(['manual', 'photo', 'quickPhoto'] as const)('scrolls to the top on every stage change for %s sessions', (source) => {
  const scrollTo = vi.fn();
  vi.stubGlobal('window', { scrollTo });
  let previous: DependencyList | undefined;
  hooks.useEffect.mockImplementation((effect: EffectCallback, deps?: DependencyList) => {
    if (!deps || !previous || deps.some((value, i) => !Object.is(value, previous![i]))) effect();
    previous = deps;
  });
  const session: Session = { ...createSession('scroll', ''),
    ...(source === 'manual' ? {} : { problemPhotos: [{ id: 'photo', width: 200, height: 300, page: 0 }] }),
    ...(source === 'quickPhoto' ? { quickPhoto: true } : {}),
  };
  const render = (stage: Stage) => SessionScreen({ session: { ...session, stage }, busy: false, onEvent: () => {}, onBack: () => {} });
  try {
    for (const stage of ['problem_capture', 'problem_reading', 'problem_confirm', 'solution', 'work_capture', 'work_reading', 'work_review', 'result'] as const) {
      scrollTo.mockClear();
      render(stage);
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
      scrollTo.mockClear();
      render(stage);
      expect(scrollTo).not.toHaveBeenCalled();
    }
  } finally {
    vi.unstubAllGlobals();
    hooks.useEffect.mockReset();
  }
});
