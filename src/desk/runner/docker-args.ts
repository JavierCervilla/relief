/**
 * The `docker run` argv of both phases, as arrays (never a shell).
 * Everything after the image is the container's command, so no argument
 * there can become a docker option.
 */

import { REPORT_DIR, WORK_DIR, type RunnerConfig } from "./config.js";

export const REPORT_FILE = `${REPORT_DIR}/report.json`;
const MODULES = `${WORK_DIR}/node_modules`;
const DEPS_DIR = "/deps";
const CA_IN_CONTAINER = "/relevo-ca.pem";

/**
 * What vite and vitest write under node_modules (the bundled config, the
 * dep and module caches): a tmpfs each, so the modules stay read-only. Their
 * mount points are made in every cache entry (`cache-entry.ts`).
 */
export const MODULE_CACHE_DIRS = [".vite", ".vite-temp", ".vitest-cache"];

export interface RunMounts {
  checkout: string;
  modules: string;
  report: string;
}

const bind = (src: string, dst: string, readonly: boolean): string[] => [
  "--mount",
  `type=bind,src=${src},dst=${dst}${readonly ? ",readonly" : ""}`,
];

/** Both phases: removed at exit, no root, no capabilities, bounded. */
function hardening(config: RunnerConfig, name: string): string[] {
  return [
    "run", "--rm", "--name", name,
    // No log file on the host: a huge output would fill its disk.
    "--log-driver", "none",
    "--read-only", "--tmpfs", `/tmp:rw,size=${config.tmpfsSize}`,
    "--user", config.user,
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--pids-limit", String(config.pidsLimit),
    "--memory", config.memory,
    "--memory-swap", config.memory,
    "--cpus", String(config.cpus),
    "--env", "HOME=/tmp",
  ];
}

/** The test run: no network, checkout and modules read-only, report rw. */
export function runArgs(
  config: RunnerConfig,
  name: string,
  mounts: RunMounts,
  argv: readonly string[],
): string[] {
  const [program = "", ...rest] = argv;
  const caches = MODULE_CACHE_DIRS.flatMap((d) => [
    "--tmpfs", `${MODULES}/${d}:rw,size=${config.tmpfsSize},mode=1777`,
  ]);
  return [
    ...hardening(config, name),
    "--network", "none",
    ...caches,
    ...bind(mounts.checkout, WORK_DIR, true),
    ...bind(mounts.modules, MODULES, true),
    ...bind(mounts.report, REPORT_DIR, false),
    "--workdir", WORK_DIR,
    `--entrypoint=${program}`,
    config.image,
    ...rest,
    // The JSON reporter is the evidence. TAP is the output the failure hash
    // and excerpt read: the message, place, actual and expected of a failed
    // case, and no summary line (vitest 5's default one prints a timing
    // breakdown in % that failure-output.ts does not normalize).
    "--reporter=tap-flat", "--reporter=json",
    `--outputFile.json=${REPORT_FILE}`,
  ];
}

/** The deps phase: network, `npm ci` without lifecycle scripts, in `dir`. */
export function depsArgs(
  config: RunnerConfig,
  name: string,
  dir: string,
): string[] {
  const ca = config.depsCaFile === undefined
    ? []
    : [
      ...bind(config.depsCaFile, CA_IN_CONTAINER, true),
      "--env", `NODE_EXTRA_CA_CERTS=${CA_IN_CONTAINER}`,
    ];
  return [
    ...hardening(config, name),
    "--network", "bridge",
    "--env", "npm_config_cache=/tmp/.npm",
    "--env", "npm_config_update_notifier=false",
    ...ca,
    ...bind(dir, DEPS_DIR, false),
    "--workdir", DEPS_DIR,
    "--entrypoint=npm",
    config.image,
    "ci", "--ignore-scripts", "--no-audit", "--no-fund",
  ];
}
