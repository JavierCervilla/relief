/**
 * The configuration of the Docker runner (RELE-31): trusted, set by whoever
 * deploys the desk, and validated once, here. Nothing in `runner/` reads
 * `process.env`: what the `git` and `docker` clients need travels in
 * `hostEnv`.
 */

import { z } from "zod";

/** The checkout inside the container: the `root` of every RunResult. */
export const WORK_DIR = "/work";
/** The one directory the run container may write besides its tmpfs. */
export const REPORT_DIR = "/report";

/**
 * An absolute host path of plain characters: it goes inside
 * `--mount type=bind,src=…`, where a `,` or `:` would change the mount, and a
 * `..` segment would point outside what it names.
 */
const HostPath = z
  .string()
  .regex(/^\/[A-Za-z0-9._/-]*$/, "an absolute path of letters, digits, ._-/")
  .refine((p) => !p.split("/").includes(".."), "no .. segment");

/** `name[:tag]@sha256:<64 hex>`, pinned by digest; never starts with `-`. */
const ImageRef = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/, "pinned by digest");

/** Numeric `uid:gid`, neither 0: never root, nor root's group. */
const NonRootUser = z
  .string()
  .regex(/^[1-9]\d{0,9}:[1-9]\d{0,9}$/, "numeric uid:gid, neither 0");

const Size = z.string().regex(/^[1-9]\d{0,5}[mg]$/, "a size such as 512m");

const MIB = 1024 * 1024;

export const RunnerConfigSchema = z
  .object({
    image: ImageRef,
    /** The desk's local clone of the repo (ExecGitPort's `dir`). */
    cloneDir: HostPath,
    /** Installed dependencies, one entry per image and lockfile. */
    cacheDir: HostPath,
    /** Where each run's worktree and report dir are made and removed. */
    workDir: HostPath,
    /** The desk's own uid:gid, unless the desk runs as root (cleanup). */
    user: NonRootUser,
    timeoutMs: z.int().min(1_000).max(3_600_000).default(300_000),
    depsTimeoutMs: z.int().min(10_000).max(3_600_000).default(600_000),
    memory: Size.default("1g"),
    cpus: z.number().min(0.1).max(64).default(1),
    pidsLimit: z.int().min(16).max(65_536).default(256),
    tmpfsSize: Size.default("256m"),
    maxOutputBytes: z.int().min(1024).max(64 * MIB).default(MIB),
    /** A CA bundle the deps phase trusts (a proxy that re-terminates TLS). */
    depsCaFile: HostPath.optional(),
    /** What the `git` and `docker` clients inherit; nothing else does. */
    hostEnv: z
      .object({ PATH: z.string(), HOME: z.string(), DOCKER_HOST: z.string() })
      .partial()
      .strict()
      .default({}),
  })
  .strict();

export type RunnerConfig = z.infer<typeof RunnerConfigSchema>;
export type RunnerConfigInput = z.input<typeof RunnerConfigSchema>;
