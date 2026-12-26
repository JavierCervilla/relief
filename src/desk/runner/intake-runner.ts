/**
 * Who takes the runner's one slot (RELE-53). Intake has 25 s for its three runs and asks again once a
 * second while the slot is taken; the judge has minutes, and asks for its next run the moment one
 * ends, so it always won. Here the judge's next run waits while intake is running or was until a
 * moment ago. The run in flight is never stopped: intake may still wait for that one.
 */

import { setTimeout as wait } from "node:timers/promises";

import type { RunnerPort, RunRequest, RunResult } from "../ports.js";
import { HttpRunner } from "./http-runner.js";

/** Between two runs of one intake there is no wait: past this, intake has ended. */
const GAP_MS = 250;
const LOOK_EVERY_MS = 50;

/** Intake's runner. `judge` is the same service, for whoever can wait for intake. */
export class IntakeRunner extends HttpRunner {
  #running = 0;
  #ended = Number.NEGATIVE_INFINITY;

  readonly judge: RunnerPort = {
    run: async (request) => {
      while (this.#running > 0 || performance.now() - this.#ended < GAP_MS) await wait(LOOK_EVERY_MS);
      return super.run(request);
    },
  };

  override async run(request: RunRequest): Promise<RunResult> {
    this.#running += 1;
    try {
      return await super.run(request);
    } finally {
      this.#running -= 1;
      this.#ended = performance.now();
    }
  }
}
