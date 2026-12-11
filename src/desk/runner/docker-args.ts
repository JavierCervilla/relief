/**
 * The docker argv of both phases, as arrays (never a shell). Each phase
 * starts one detached container that only idles (`startArgs`), and runs its
 * steps in it with `docker exec`: what the steps write stays in the
 * container's tmpfs, which outlives each step but not the container. In an
 * exec, everything after the container name is the command, so no argument
 * there can become a docker option.
 */

import {
  REPORT_DIR, sizeBytes, WORK_DIR, type RunnerConfig,
} from "./config.js";

export const REPORT_FILE = `${REPORT_DIR}/report.json`;
const MODULES = `${WORK_DIR}/node_modules`;
/** The deps phase: npm installs in DEPS_DIR (tmpfs), OUT_DIR is the host. */
const DEPS_DIR = "/deps";
const OUT_DIR = "/out";
const CA_IN_CONTAINER = "/relevo-ca.pem";
/**
 * npm runs as nobody, who cannot write OUT_DIR (the desk's user owns it,
 * 0755): only `cp`, bounded by the tmpfs it copies from, writes the host.
 */
const NOBODY = "65534:65534";

/**
 * What vite and vitest write under node_modules (the bundled config, the
 * dep and module caches): a tmpfs each, so the modules stay read-only. Their
 * mount points are made in every cache entry (`cache-entry.ts`).
 */
export const MODULE_CACHE_DIRS = [".vite", ".vite-temp", ".vitest-cache"];

/** The first line of every answer of REPORT_READER. */
export const REPORT_FRAME = "relevo-report:";

/**
 * Reads the report in the container: never through a symlink, never a FIFO,
 * only a regular UTF-8 file of at most argv[2] bytes. It always answers in a
 * frame, `relevo-report:ok:<bytes>` and the bytes, `relevo-report:missing`
 * or `relevo-report:invalid`, and exits 0. An error it cannot tell apart is
 * thrown, with no frame: the runner's fault, never the agent's.
 */
export const REPORT_READER = [
  "const fs = require('node:fs');",
  "const { isUtf8 } = require('node:buffer');",
  "const [path, max] = process.argv.slice(1);",
  "const c = fs.constants;",
  "const theirs = ['ELOOP', 'EACCES', 'ENXIO', 'EISDIR'];",
  "function read() {",
  "  let fd;",
  "  try {",
  "    fd = fs.openSync(path, c.O_RDONLY | c.O_NOFOLLOW | c.O_NONBLOCK);",
  "  } catch (e) {",
  "    if (e.code === 'ENOENT') return ['missing'];",
  "    if (theirs.includes(e.code)) return ['invalid'];",
  "    throw e;",
  "  }",
  "  const st = fs.fstatSync(fd);",
  "  if (!st.isFile() || st.size > Number(max)) return ['invalid'];",
  "  const b = fs.readFileSync(fd);",
  "  if (b.length > Number(max) || !isUtf8(b)) return ['invalid'];",
  "  return ['ok:' + b.length, b];",
  "}",
  "const [status, body] = read();",
  `process.stdout.write('${REPORT_FRAME}' + status + '\\n');`,
  "if (body !== undefined) process.stdout.write(body);",
].join("\n");

/**
 * Fails when the install filled its tmpfs (bytes or inodes): `npm ci` exits
 * 0 when it cannot write a tarball's entry (ENOSPC is a warning to it), so
 * a full tmpfs means a partial install, never one to cache.
 */
export const FULL_CHECK = [
  "const s = require('node:fs').statfsSync(process.argv[1]);",
  "if (s.bavail * s.bsize < 1024 * 1024 || s.ffree < 16) {",
  "  console.error('the install filled depsTmpfsSize or depsMaxFiles');",
  "  process.exit(1);",
  "}",
].join("\n");

export interface RunMounts {
  checkout: string;
  modules: string;
}

const bind = (src: string, dst: string, readonly: boolean): string[] => [
  "--mount",
  `type=bind,src=${src},dst=${dst}${readonly ? ",readonly" : ""}`,
];

/** Both phases: detached, no root, no capabilities, bounded. */
function hardening(
  config: RunnerConfig,
  name: string,
  memory: string,
): string[] {
  return [
    "run", "--detach", "--name", name,
    // No log file on the host: a huge output would fill its disk.
    "--log-driver", "none",
    "--read-only", "--tmpfs", `/tmp:rw,size=${config.tmpfsSize}`,
    "--user", config.user,
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--pids-limit", String(config.pidsLimit),
    "--memory", memory,
    "--memory-swap", memory,
    "--cpus", String(config.cpus),
    "--env", "HOME=/tmp",
  ];
}

/**
 * Past its phase's timeout, what the runner still does in a container (read
 * the report, check it runs, kill it) takes at most this long.
 */
const IDLE_MARGIN_MS = 5 * 60_000;

/**
 * The container's PID 1: it only idles until the runner removes it, and
 * ends on its own past the phase's time, so a container the runner lost
 * track of (a start that timed out, then created) does not idle forever.
 */
const idle = (image: string, phaseMs: number): string[] => [
  "--entrypoint=node", image,
  "-e", `setTimeout(() => {}, ${phaseMs + IDLE_MARGIN_MS})`,
];

/** The test container: no network, checkout and modules read-only. */
export function runArgs(
  config: RunnerConfig,
  name: string,
  mounts: RunMounts,
): string[] {
  const tmpfs = (dst: string, size: string) => [
    "--tmpfs", `${dst}:rw,size=${size},mode=1777`,
  ];
  return [
    ...hardening(config, name, config.memory),
    "--network", "none",
    ...MODULE_CACHE_DIRS.flatMap((d) =>
      tmpfs(`${MODULES}/${d}`, config.tmpfsSize)),
    ...tmpfs(REPORT_DIR, config.reportTmpfsSize),
    ...bind(mounts.checkout, WORK_DIR, true),
    ...bind(mounts.modules, MODULES, true),
    "--workdir", WORK_DIR,
    ...idle(config.image, config.timeoutMs),
  ];
}

/** The test command, in the test container. */
export function testArgs(name: string, argv: readonly string[]): string[] {
  return [
    "exec", name, ...argv,
    // The JSON reporter is the evidence. TAP is the output the failure hash
    // and excerpt read: the message, place, actual and expected of a failed
    // case, and no summary line (vitest 5's default one prints a timing
    // breakdown in % that failure-output.ts does not normalize).
    "--reporter=tap-flat", "--reporter=json",
    `--outputFile.json=${REPORT_FILE}`,
  ];
}

/** The report, out of the test container's tmpfs, to stdout. */
export function reportArgs(name: string, maxBytes: number): string[] {
  return [
    "exec", name, "node", "-e", REPORT_READER, REPORT_FILE, String(maxBytes),
  ];
}

/** Whether the container runs: `true` or `false`, from docker itself. */
export function runningArgs(name: string): string[] {
  return [
    "inspect", "--type", "container", "--format", "{{.State.Running}}", name,
  ];
}

/**
 * The deps container: network, the install dir a tmpfs of bounded bytes and
 * inodes, and `dir` (the host) at OUT_DIR.
 */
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
  const bytes = sizeBytes(config.memory) + sizeBytes(config.depsTmpfsSize);
  return [
    ...hardening(config, name, `${bytes}b`),
    "--network", "bridge",
    "--env", "npm_config_cache=/tmp/.npm",
    "--env", "npm_config_update_notifier=false",
    "--tmpfs", `${DEPS_DIR}:rw,size=${config.depsTmpfsSize},` +
      `nr_inodes=${config.depsMaxFiles},mode=1777`,
    ...ca,
    ...bind(dir, OUT_DIR, false),
    "--workdir", DEPS_DIR,
    ...idle(config.image, config.depsTimeoutMs),
  ];
}

/**
 * The deps steps, in order: manifests in, `npm ci`, the tmpfs not full,
 * node_modules out.
 */
export function depsSteps(name: string): string[][] {
  return [
    [
      "exec", name, "cp", "--",
      `${OUT_DIR}/package.json`, `${OUT_DIR}/package-lock.json`, DEPS_DIR,
    ],
    [
      "exec", "--user", NOBODY, name,
      "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund",
    ],
    ["exec", name, "node", "-e", FULL_CHECK, DEPS_DIR],
    // -P: a symlink is copied as one, never followed. Hard links stay
    // links, so the copy takes no more bytes than the tmpfs held.
    [
      "exec", name, "cp", "-R", "-P", "--preserve=links", "--",
      `${DEPS_DIR}/node_modules`, `${OUT_DIR}/node_modules`,
    ],
  ];
}
