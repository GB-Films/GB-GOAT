import { doc, onSnapshot, type Firestore } from 'firebase/firestore';

// One timer and one in-flight read per mounted view. Do not lose an invalidation
// arriving while the old response is in flight.
export function projectRefresh(run: () => Promise<void>, visible: () => boolean) {
  let stopped = false, running = false, again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  const schedule = (ms: number) => {
    if (pending && ms === 220) return;
    pending = ms === 220;
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(() => { pending = false; void request(); }, ms);
  };
  const request = async (force = false) => {
    if (stopped || (!force && !visible())) return;
    if (running) { again = true; return; }
    running = true;
    pending = false;
    clearTimeout(timer);
    try { await run(); }
    finally {
      running = false;
      if (!stopped && again) { again = false; void request(true); }
      else if (!pending && visible()) schedule(120_000);
    }
  };
  return {
    invalidate: () => schedule(220),
    accessChanged: () => { void request(true); },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}

export function watchProjectRefresh(db: Firestore, projectId: string, run: () => Promise<void>, email?: string) {
  const task = projectRefresh(run, () => !document.hidden);
  const listen = (path: string[], access: boolean) => {
    let initial = true;
    return onSnapshot(doc(db, path[0], ...path.slice(1)), () => {
      if (!initial && access) task.accessChanged();
      else task.invalidate();
      initial = false;
    }, () => task.accessChanged());
  };
  const signal = listen(['projectViewSignals', projectId], false);
  const membership = email ? listen(['projects', projectId, 'collaborators', email], true) : undefined;
  window.addEventListener('focus', task.invalidate);
  document.addEventListener('visibilitychange', task.invalidate);
  task.invalidate();
  return () => {
    task.stop();
    signal(); membership?.();
    window.removeEventListener('focus', task.invalidate);
    document.removeEventListener('visibilitychange', task.invalidate);
  };
}
