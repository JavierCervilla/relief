/**
 * Linearity checks that do not depend on how loaded the runner is. An absolute bound («under 50 ms»)
 * goes red when the machine is busy (CI ran the suite in parallel shards and it did); the ratio of
 * two sizes of the same input barely moves, because load slows both alike. Linear work grows like
 * the input; backtracking or expansion grows like its square or worse.
 *
 * Time is the process's CPU time (see `perCall`). The two sizes are timed in alternation, so a burst of load hits both, and each sample repeats the
 * call until it lasts a couple of milliseconds, so the timer's resolution and a single GC pause do
 * not decide the ratio. The best sample of each size is the one the scheduler disturbed least.
 */

const SAMPLES = 5;
/** A sample of the small size lasts at least this long (the call is repeated to get there). */
const SAMPLE_MS = 1;
const MAX_REPEATS = 10_000;
const WARM_UP = 3;
/**
 * A hang guard, not the assertion: a sample past this is already broken, and stopping here keeps a
 * mutated (quadratic or exponential) build from running for minutes inside the mutation battery.
 */
const HANG_GUARD_MS = 500;

/**
 * CPU milliseconds per call, over `repeats` calls. CPU time, not wall time: a test file runs in its
 * own process (vitest's `forks` pool), and the time it spends preempted by other processes, which
 * is what a loaded runner adds, is not CPU time of this one.
 */
function perCall(run: () => void, repeats: number): number {
  const started = process.cpuUsage();
  for (let i = 0; i < repeats; i += 1) run();
  const used = process.cpuUsage(started);
  return (used.user + used.system) / 1000 / repeats;
}

/** How much slower one call of `large` is than one of `small`. Infinity if either one hangs. */
export function growth(small: () => void, large: () => void): number {
  // Warm-up, so the first samples do not pay for the JIT compiling the code under test.
  if (perCall(small, WARM_UP) > HANG_GUARD_MS || perCall(large, 1) > HANG_GUARD_MS) return Infinity;
  const once = perCall(small, 1);
  const repeats = Math.min(MAX_REPEATS, Math.max(1, Math.ceil(SAMPLE_MS / Math.max(once, 0.001))));
  let a = Infinity;
  let b = Infinity;
  for (let i = 0; i < SAMPLES; i += 1) {
    a = Math.min(a, perCall(small, repeats));
    const sample = perCall(large, repeats);
    if (sample * repeats > HANG_GUARD_MS) return Infinity;
    b = Math.min(b, sample);
  }
  return b / a;
}
