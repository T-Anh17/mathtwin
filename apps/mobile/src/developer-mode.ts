const key = 'mathtwin.developerMode';

export function readDeveloperMode(): boolean {
  try { return globalThis.localStorage.getItem(key) === 'true'; }
  catch { return false; }
}

export function writeDeveloperMode(enabled: boolean): void {
  try { globalThis.localStorage.setItem(key, String(enabled)); }
  catch { /* A blocked store must not prevent using settings in this session. */ }
}
