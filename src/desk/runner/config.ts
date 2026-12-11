/**
 * The configuration of the Docker runner (RELE-31): trusted, set by whoever
 * deploys the desk, and validated once, here. Nothing in `runner/` reads
 * `process.env`: what the `git` and `docker` clients need travels in
 * `hostEnv`.
 */

import { z } from "zod";

/** The checkout inside the container: the `root` of every RunResult. */
export const WORK_DIR = "/work";
/** Where vitest writes its JSON report: a tmpfs of `reportTmpfsSize`. */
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
const GIB = 1024 * MIB;

/** The bytes of a `Size` (`512m`, `2g`). */
export const sizeBytes = (size: string): number =>
  Number(size.slice(0, -1)) * (size.endsWith("g") ? GIB : MIB);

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
    /**
     * The run's /report, where vitest writes its JSON report: a tmpfs in
     * the container, never a host directory, so a test cannot fill the
     * host's disk through it.
     */
    reportTmpfsSize: Size.default("16m"),
    /**
     * The deps phase installs into a tmpfs of this size, with at most
     * `depsMaxFiles` inodes, and only then copies node_modules to the host:
     * a cache entry takes at most this many bytes plus a block per inode.
     * The deps container gets `memory` plus this, since tmpfs is memory.
     */
    depsTmpfsSize: Size.default("2g"),
    depsMaxFiles: z.int().min(1_000).max(10_000_000).default(200_000),
    /** Lockfiles cached at once; a new one past this is a runner fault. */
    maxCacheEntries: z.int().min(1).max(10_000).default(32),
    /**
     * The commit's tree, counted before the checkout: the sum of its blob
     * sizes plus one 4 KiB block per entry. A commit above it is a runner
     * fault, never checked out.
     */
    maxCheckoutBytes: z.int().min(64 * 1024).max(64 * GIB).default(256 * MIB),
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
