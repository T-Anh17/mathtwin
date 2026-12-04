import React from 'react';
import { onlineVi as m, onlineReasonText } from './online.vi.js';

export function ReaderNotice({ engine, reason, problem = false, onSettings }: {
  engine?: string | undefined; reason?: string | undefined; problem?: boolean; onSettings?: (() => void) | undefined;
}) {
  if (!engine && !reason) return null;
  return <div className="text-xs muted" role="status">
    {reason ? m.fallback(onlineReasonText(reason), problem) : engine === 'gemini' ? m.online : m.offline}
    {['auth', 'no_key', 'consent', 'storage'].includes(reason ?? '') && onSettings
      && <button className="btn btn-ghost" onClick={onSettings}>{m.settings}</button>}
  </div>;
}
