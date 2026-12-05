import React, { useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { validWorkBox } from '@mathtwin/work';
import type { WorkBox } from '@mathtwin/work';
import type { WorkPage } from './work-session.js';
import { workVi as m } from './work.vi.js';
import './solution.css';
import './work.css';

export interface WorkPhotoMark { page: number; box: WorkBox; uncertain?: boolean }

/** The photo and its marks share source coordinates. No location is inferred from text. */
export function WorkPhoto({ photo, marks = [], full = false }: { photo: WorkPage; marks?: WorkPhotoMark[]; full?: boolean }) {
  const valid = marks.filter((mark) => validWorkBox(mark.box));
  const height = full ? photo.height : Math.min(photo.height, photo.width * .88);
  const center = valid[0] ? (valid[0].box[1] + valid[0].box[3]) / 2000 * photo.height : height / 2;
  // Allow empty space past the paper edge so a bottom-most error stays above the sheet.
  const top = center - height / 2;
  return <svg className="work-photo-image" role="img" aria-label={m.capture} viewBox={`0 ${top} ${photo.width} ${height}`}>
    <image href={photo.image} width={photo.width} height={photo.height}/>
    {valid.map((mark, i) => <g key={i} className={mark.uncertain ? 'photo-mark mark-unsure' : 'photo-mark mark-wrong'}>
      <rect x={mark.box[0] * photo.width / 1000} y={mark.box[1] * photo.height / 1000}
        width={(mark.box[2] - mark.box[0]) * photo.width / 1000} height={(mark.box[3] - mark.box[1]) * photo.height / 1000}
        rx={photo.width * .015} strokeWidth={photo.width * .006}/>
    </g>)}
  </svg>;
}

/** Shared photo-backed sheet for results, review, questions and region selection. */
export function WorkSheet({ pages, marks = [], page: requestedPage, title, onBack, children, footer, reading = false }: {
  pages: WorkPage[]; marks?: WorkPhotoMark[]; page?: number; title: string; onBack: () => void;
  children: React.ReactNode; footer?: React.ReactNode; reading?: boolean;
}) {
  const [selectedPage, setPage] = useState<number | null>(null), [expanded, setExpanded] = useState(false), [zoom, setZoom] = useState(false);
  const page = Math.max(0, Math.min(pages.length - 1, (reading ? requestedPage : selectedPage ?? requestedPage) ?? marks[0]?.page ?? 0));
  const source = pages[page], visibleMarks = marks.filter((m) => m.page === page && validWorkBox(m.box));
  return <main className={`screen solution-screen work-screen work-sheet${reading ? ' work-reading photo-solve' : ''}${pages.length ? '' : ' no-photo'}`}>
    {source && <><div className="work-photo" onClick={() => setZoom(true)} role="button" tabIndex={0} aria-label={m.zoom}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setZoom(true); } }}>
      <WorkPhoto photo={source} marks={visibleMarks} full={reading}/>
      {visibleMarks.length > 0 && <span className={`photo-mark-label ${visibleMarks.some((m) => m.uncertain) ? 'mark-unsure' : 'mark-wrong'}`}>
        {visibleMarks.some((m) => m.uncertain) ? m.uncertainPhoto : m.wrongHere}</span>}
      <div className="scrim"/>{reading && <div className="scan-line" aria-hidden="true"/>}
    </div><div className="cam-top"><button className="icon-btn" aria-label={m.back} onClick={onBack}><X aria-hidden="true"/></button>
      {pages.length > 1 && <select aria-label={m.choosePage} disabled={reading} value={page} onChange={(e) => setPage(Number(e.target.value))}>
        {pages.map((_, i) => <option value={i} key={i}>{m.page(i)}</option>)}</select>}</div></>}
    <section className="sheet" data-snap={expanded ? 0 : 1} aria-label={title}>
      <button className="sheet-grip" aria-label={m.expand} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span className="sheet-handle"/></button>
      <div className="sheet-body"><div className="work-sheet-header">{!source && <button className="icon-btn" aria-label={m.back} onClick={onBack}><X aria-hidden="true"/></button>}
        <h2 className="work-sheet-title" aria-live="polite">{title}</h2></div>{children}</div>
      {footer && <div className="sticky-actions">{footer}</div>}
    </section>
    {zoom && source && <div className="solution-modal photo-zoom" role="dialog" aria-modal="true" aria-label={m.zoom}
      onKeyDown={(e) => { if (e.key === 'Escape') setZoom(false); }}>
      <button autoFocus className="btn btn-outline" onClick={() => setZoom(false)}><ChevronDown aria-hidden="true"/>{m.close}</button>
      <div className="zoom-scroll"><WorkPhoto photo={source} marks={visibleMarks} full/></div>
    </div>}
  </main>;
}
