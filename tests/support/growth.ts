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

/**
 * The bound for an input four times larger: linear work is about 4, quadratic about 16. It was 8
 * until 40 fresh-process runs under 8-way load measured 8.17 once on linear code; 10 keeps every
 * quadratic mutant red with room on both sides.
 */
export const LINEAR_AT_4X = 10;

const SAMPLES = 7;
/** A sample of the small size lasts at least this long (the call is repeated to get there). */
const SAMPLE_MS = 3;
const MAX_REPEATS = 10_000;
/**
 * Calls of each size before measuring. Three were not enough: in a fresh process (vitest runs each
 * file in its own) a 1 ms sample after 3 calls ranged 0.31 to 4.53 for an input twice as large.
 */
const WARM_UP = 30;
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

/**
 * Measurements of a ratio above the bound before it counts. Load only adds noise, so a linear
 * ratio is rarely high twice in a row, while a quadratic one is above 16 every time. One
 * measurement read 10.5 on linear code inside a loaded CI mutation shard (RELE-61).
 */
const ATTEMPTS = 3;

/** How much slower one call of `large` is than one of `small`. Infinity if either one hangs. */
export function growth(small: () => void, large: () => void): number {
  let best = measure(small, large);
  for (let i = 1; i < ATTEMPTS && best >= LINEAR_AT_4X && best !== Infinity; i += 1) {
    best = Math.min(best, measure(small, large));
  }
  return best;
}

function measure(small: () => void, large: () => void): number {
  // Warm-up, so the first samples do not pay for the JIT compiling the code under test.
  if (perCall(large, 1) > HANG_GUARD_MS) return Infinity;
  if (perCall(small, WARM_UP) * WARM_UP > HANG_GUARD_MS * 4) return Infinity;
  perCall(large, Math.min(WARM_UP, 5));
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
