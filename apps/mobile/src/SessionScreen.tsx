import React, { useEffect, useState } from 'react';
import type { Session, SessionEvent } from './flow/types.js';
import type { PhotoStore } from './flow/store.js';
import type { Readers } from './flow/reading.js';
import { ProblemFlowScreen } from './ProblemFlowScreen.js';
import { SolutionScreen } from './SolutionScreen.js';
import { WorkFlowScreen } from './WorkFlowScreen.js';
import { SessionTimings } from './SessionTimings.js';
import { settingsVi } from './settings.vi.js';
import { entryVi } from './entry.vi.js';

/** Stage-driven resume surface for persisted problem and work flows. */
export function SessionScreen({ session: s, busy, onEvent, onBack, resumed = false, developerMode = false, ...reading }: {
  session: Session; busy: boolean; onEvent: (event: SessionEvent) => void | Promise<void>; onBack: () => void;
  photoStore?: PhotoStore; readers?: Readers; readerReady?: boolean; preview?: boolean; onSettings?: () => void;
  resumed?: boolean; developerMode?: boolean;
}) {
  const [editingProblem, setEditingProblem] = useState(false);
  useEffect(() => { window.scrollTo(0, 0); }, [s.stage]);
  const entering = ['problem_capture', 'problem_reading', 'problem_confirm'].includes(s.stage);
  const screen = entering || editingProblem ? <ProblemFlowScreen
    editing={editingProblem}
    session={editingProblem ? { ...s, stage: 'problem_confirm' } : s} busy={busy} onEvent={async (event) => {
      await onEvent(event);
      if (event.type === 'manual_spec' || event.type === 'spec_confirmed') setEditingProblem(false);
    }} onBack={editingProblem ? () => setEditingProblem(false) : onBack} developerMode={developerMode} {...reading}/>
    : s.stage === 'solution' ? <SolutionScreen session={s} busy={busy} onBack={onBack} onEditProblem={() => setEditingProblem(true)}
      onEvent={onEvent} {...(reading.photoStore ? { photoStore: reading.photoStore } : {})}
      onWork={(source) => { void Promise.resolve(onEvent({ type: 'work_capture', source })).catch(() => {}); }}/>
    : <WorkFlowScreen session={s} busy={busy} onEvent={onEvent} onBack={onBack} {...reading}/>;
  const fullscreen = !editingProblem && (s.stage === 'solution' || s.stage === 'work_capture' && !s.workPhotos.length && s.workSource !== 'manual');
  return <>{resumed && <p className={`banner${fullscreen ? ' resumed-overlay' : ''}`} role="status">{settingsVi.resumed}</p>}
    {screen}
    {/* Work screens own their top bar; the problem edit entry sits below their content. */}
    {!entering && !editingProblem && !fullscreen && s.stage !== 'solution' && s.spec && <div className="content"><button className="btn btn-ghost btn-block" disabled={busy}
      onClick={() => setEditingProblem(true)}>{entryVi.editProblem}</button></div>}
    {developerMode && !s.quickPhoto && <SessionTimings timings={s.timings}/>}</>;
}
