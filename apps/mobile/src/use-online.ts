import { useEffect, useState } from 'react';
import type { OnlineAccess } from './online-access.js';

export function useOnlineSnapshot(access: OnlineAccess) {
  const [snapshot, setSnapshot] = useState(() => access.snapshot());
  useEffect(() => {
    const unsubscribe = access.subscribe(() => setSnapshot(access.snapshot()));
    setSnapshot(access.snapshot());
    void access.load();
    return unsubscribe;
  }, [access]);
  return snapshot;
}
