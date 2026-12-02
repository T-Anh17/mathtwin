import React from 'react';
import { NotebookPen, PencilRuler } from 'lucide-react';
import { Logo } from './Logo.js';
import { productVi as m } from './product-messages.vi.js';
import { BottomNav, HistoryRows, LoadingScreen } from './product-ui.js';
import { PhotoActions } from './PhotoActions.js';
import { problemVi } from './problem.vi.js';
import type { HistoryItem, ProductActions, ScreenState, Tab } from './product-types.js';

export interface HomeProps {
  state: ScreenState; history: readonly HistoryItem[];
  actions: Pick<ProductActions, 'onManualInput' | 'onCancel'>;
  onPhotos: (loaders: (() => Promise<string>)[]) => void; busy?: boolean;
  onNavigate: (tab: Tab) => void; onOpenHistory: (item: HistoryItem) => void;
  onRemove?: (item: HistoryItem) => void;
}
export function HomeScreen({ state, history, actions, onPhotos, busy = false, onNavigate, onOpenHistory, onRemove }: HomeProps) {
  if (state === 'dang-tai') return <LoadingScreen title={m.loading.home} onCancel={actions.onCancel}/>;
  return <div className="screen"><div className="topbar" style={{ padding: '0 12px 0 16px' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}><Logo size={30}/><span style={{ fontWeight: 700, fontSize: 18, letterSpacing: '-.02em', color: 'var(--primary)' }}>{m.math}<span style={{ color: 'var(--brand-amber)' }}>{m.twin}</span></span></div></div>
    <div className="content"><div className="hero-card"><div className="hero-deco"><Logo size={140} ink="#fff" amber="#fff" paper="transparent"/></div>
      <div><h2>{m.heroTitle}</h2><p style={{ marginTop: 6 }}>{m.heroDescription}</p></div>
      <PhotoActions hero captureLabel={problemVi.takePhoto} uploadLabel={m.upload} onPhotos={onPhotos} disabled={busy}/>
    </div>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><span className="section-title">{m.recent}</span>
      {state !== 'rong' && <button className="btn btn-ghost" onClick={() => onNavigate('history')}>{m.viewAll}</button>}</div>
    {state === 'rong' ? <div className="card empty"><div className="empty-icon"><NotebookPen/></div><div className="section-title">{m.noHistory}</div><p className="text-sm muted" style={{ margin: 0 }}>{m.noHistoryDescription}</p></div>
      : <HistoryRows rows={history.slice(0, 3)} onOpen={onOpenHistory} {...(onRemove ? { onRemove } : {})}/>}
    <button className="btn btn-ghost btn-block" disabled={busy} onClick={actions.onManualInput}><PencilRuler/>{m.manualProblem}</button>
    </div><BottomNav active="home" onNavigate={onNavigate}/></div>;
}
