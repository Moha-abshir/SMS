import { logServerError } from '../../utils/publicError.js';

/** Drain known work, then sleep until an enqueue event or a recorded lease expires. */
export function createNotificationWorker(
  processOne: () => Promise<boolean>,
  nextLease: () => Promise<Date | null>,
  label: string,
) {
  let running = false;
  let requested = false;
  let timer: NodeJS.Timeout | undefined;
  const schedule = (delay: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, delay);
    timer.unref();
  };
  async function run() {
    if (running) return;
    running = true;
    requested = false;
    let nextDelay: number | undefined;
    try {
      if (await processOne()) nextDelay = 1000;
      else {
        const lease = await nextLease();
        if (lease) nextDelay = Math.max(100, lease.getTime() - Date.now() + 50);
      }
    } catch (error) {
      logServerError(label, error);
      // Back off only following actual failures in triggered work.
      nextDelay = 15_000;
    } finally {
      running = false;
      if (requested) schedule(100);
      else if (nextDelay != null) schedule(nextDelay);
    }
  }
  return () => {
    if (running) requested = true;
    else schedule(100);
  };
}
