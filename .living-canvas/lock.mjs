#!/usr/bin/env node
// living-canvas lock (T-393, epic T-392). Part of the `living-canvas` skill; the installer vendors this file into each
// repo as `.living-canvas/lock.mjs`, so the repo's CI runs it without the framework. No dependencies, no network.
//
// A project with UI keeps a living canvas: a Design canvas with every screen of the product as it is, generated from
// the running app. `.living-canvas/config.json` says which files make the UI (`ui` globs, `exclude` globs) and where
// the canvas lives (`canvas`). `.living-canvas/lock.json` records, when the canvas was last generated, the sha256 of
// each of those files. The gate:
//
//   node .living-canvas/lock.mjs check [--root <repo>]
//     0  the UI is as it was when the canvas was generated
//     1  it is not (or there is no lock yet): the changed, added and removed files are listed
//     2  configuration error (no config, bad JSON, no `ui` globs)
//
//   node lock.mjs stamp [--root <repo>] [--canvas-version <id>] [--screens <n>] [--assets <assets-used.json>]
//     Writes the lock from the current tree. Run it right after publishing the regenerated canvas, never instead.
//     --assets adds the files this build uploaded (build.mjs writes that map) to the ones the lock already knew.
//
//   node lock.mjs hash [--root <repo>]     prints the current UI hash
//   node lock.mjs --self-test              shows that the check can go red (a gate that cannot is theater)
//
// The files come from `git ls-files` (tracked and untracked, ignored ones left out) and are matched against the
// globs here: `**` spans any number of directories (none included), `*` and `?` stay inside one. The gate's own
// files (the lock, the config and this script) are never part of the UI; any other file under `.living-canvas/` (the
// screens list, a seed, fixtures) is, when a glob names it, since it changes what the canvas draws.
//
// A `ui` entry with no glob character (`*`, `?`, `{`) is one file picked by name, and it wins over `exclude`: a seed
// that reuses a test fixture (tests/e2e/global-setup.ts) is watched by listing that file, while `**/e2e/**` keeps the
// rest of the tests out.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CONFIG = '.living-canvas/config.json'
const LOCK = '.living-canvas/lock.json'
/** The gate's own files: changing them never asks for a new canvas. */
const GATE_FILES = [CONFIG, LOCK, '.living-canvas/lock.mjs']

class ConfigError extends Error {}

/** The CLI's output: one line on stdout. The self-test silences it while it runs its own checks. */
let say = (line) => process.stdout.write(`${line}\n`)

function argValue(args, name) {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}

function readConfig(root) {
  const path = join(root, CONFIG)
  if (!existsSync(path)) throw new ConfigError(`no ${CONFIG} in ${root}`)
  let config
  try {
    config = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new ConfigError(`${CONFIG} is not valid JSON: ${error.message}`)
  }
  if (!Array.isArray(config.ui) || config.ui.length === 0) throw new ConfigError(`${CONFIG} has no "ui" globs`)
  return { canvas: config.canvas ?? null, ui: config.ui, exclude: Array.isArray(config.exclude) ? config.exclude : [] }
}

/** A glob as a regular expression over a repo-relative path. */
/**
 * A glob as people write it, in the form the matcher reads: `./src/**`, `/src/**` and `src\\**` are `src/**`, and a
 * trailing `/` means everything under it (`src/` is `src/**`).
 */
export function normalizeGlob(glob) {
  let out = String(glob).trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '')
  if (out.endsWith('/')) out += '**'
  return out
}

/** `{a,b}` alternatives as JS tools write them (a file pattern like `*.{tsx,css}`), expanded into one glob each. */
export function expandBraces(glob) {
  const open = glob.indexOf('{')
  const close = open === -1 ? -1 : glob.indexOf('}', open)
  if (close === -1) return [glob]
  const [head, tail] = [glob.slice(0, open), glob.slice(close + 1)]
  return glob.slice(open + 1, close).split(',').flatMap((choice) => expandBraces(`${head}${choice}${tail}`))
}

/** The matchers of a list of globs, normalized and with their braces expanded. */
export function matchersOf(globs) {
  return globs.flatMap((glob) => expandBraces(normalizeGlob(glob))).map(globToRegExp)
}

export function globToRegExp(glob) {
  let pattern = ''
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i]
    if (glob.startsWith('**/', i)) {
      pattern += '(?:.*/)?'
      i += 2
    } else if (glob.startsWith('/**', i) && i + 3 === glob.length) {
      pattern += '(?:/.*)?'
      i += 2
    } else if (glob.startsWith('**', i)) {
      pattern += '.*'
      i += 1
    } else if (char === '*') pattern += '[^/]*'
    else if (char === '?') pattern += '[^/]'
    else pattern += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${pattern}$`)
}

/**
 * Whether a config watches a repo-relative path: a `ui` glob matches it and no `exclude` glob does, or a `ui` entry
 * names exactly that file (no glob character), which wins over `exclude`. The gate's own files never count.
 */
export function watcher(config) {
  const include = matchersOf(config.ui)
  const exclude = matchersOf(config.exclude ?? [])
  const named = new Set(config.ui.map(normalizeGlob).filter((glob) => !/[*?{]/.test(glob)))
  const gate = new Set(GATE_FILES)
  return (path) => !gate.has(path) && (named.has(path) || (include.some((re) => re.test(path)) && !exclude.some((re) => re.test(path))))
}

/** Every UI file of the tree with the sha256 of its content, sorted by path. */
function uiFiles(root, config) {
  const watches = watcher(config)
  const listed = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const files = {}
  const matching = listed
    .split('\0')
    .filter((path) => path && watches(path))
  // Each glob must watch something: one that matches nothing (a typo, a folder renamed since) would be dropped in
  // silence among the others, and the files it meant would never turn the gate red.
  const dead = config.ui.filter((glob) => !matching.some((path) => matchersOf([glob]).some((re) => re.test(path))))
  for (const path of [...new Set(matching)].sort()) {
    const full = join(root, path)
    let stat
    try {
      stat = lstatSync(full)
    } catch {
      continue // tracked but deleted in the working tree: it is gone
    }
    // A symlink to a file is watched through it, so editing the file it points to counts; one to a directory, or a
    // broken one, by the path it points to (reading through it would die).
    const target = stat.isSymbolicLink() ? statSync(full, { throwIfNoEntry: false }) : stat
    const content = target?.isFile() ? readFileSync(full) : stat.isSymbolicLink() ? `symlink:${readlinkSync(full)}` : null
    if (content !== null) files[path] = createHash('sha256').update(content).digest('hex')
  }
  return { files, dead }
}

/**
 * The files a stamp may seal. Globs that match nothing would seal an empty lock, or drop in silence the files one
 * glob meant (a typo, a folder renamed since): a gate that cannot go red. Both are configuration errors, not a pass.
 */
function stampableFiles(root, config) {
  const { files, dead } = uiFiles(root, config)
  if (!Object.keys(files).length) throw new ConfigError(`no file matches the ui globs (${config.ui.join(', ')}): the gate would watch nothing`)
  if (dead.length) throw new ConfigError(`these ui globs match no file: ${dead.join(', ')} (a folder is written folder/**)`)
  return files
}

function hashOf(files) {
  const hash = createHash('sha256')
  for (const [path, sha] of Object.entries(files)) hash.update(`${path}\0${sha}\n`)
  return `sha256:${hash.digest('hex')}`
}

function headCommit(root) {
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

function readAssets(path) {
  if (!path) return {}
  if (!existsSync(path)) throw new ConfigError(`no assets map at ${path}`)
  return JSON.parse(readFileSync(path, 'utf8'))
}

function stamp(root, args) {
  const config = readConfig(root)
  const files = stampableFiles(root, config)
  const path = join(root, LOCK)
  const previous = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  const screens = argValue(args, '--screens')
  const lock = {
    canvas: config.canvas,
    canvasVersion: argValue(args, '--canvas-version') ?? previous.canvasVersion ?? null,
    screens: screens === undefined ? (previous.screens ?? null) : Number(screens),
    generatedAt: new Date().toISOString(),
    sourceCommit: headCommit(root),
    uiHash: hashOf(files),
    files,
    // The canvas's uploaded files, by their content-addressed name: a rebuild reuses them instead of uploading again.
    assets: { ...(previous.assets ?? {}), ...readAssets(argValue(args, '--assets')) },
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`)
  say(`living-canvas: lock written (${Object.keys(files).length} UI files, ${lock.uiHash})`)
  return 0
}

function check(root) {
  const config = readConfig(root)
  const path = join(root, LOCK)
  if (!existsSync(path)) {
    say(`living-canvas: no lock (${LOCK}). Generate the living canvas with the living-canvas skill and commit its lock.`)
    return 1
  }
  const lock = JSON.parse(readFileSync(path, 'utf8'))
  const { files: now, dead } = uiFiles(root, config)
  // A glob that matches nothing never passes, even when the hash agrees: the files it meant are not watched.
  if (dead.length && hashOf(now) === lock.uiHash) throw new ConfigError(`these ui globs match no file: ${dead.join(', ')} (a folder is written folder/**)`)
  if (hashOf(now) === lock.uiHash) {
    say(`living-canvas: up to date (${Object.keys(now).length} UI files, canvas ${lock.canvas ?? 'unknown'})`)
    return 0
  }
  const before = lock.files ?? {}
  const lines = []
  for (const file of Object.keys(now)) {
    if (!(file in before)) lines.push(`  added: ${file}`)
    else if (before[file] !== now[file]) lines.push(`  changed: ${file}`)
  }
  for (const file of Object.keys(before)) if (!(file in now)) lines.push(`  removed: ${file}`)
  say(
    [
      `living-canvas: the UI changed since the canvas was generated (${lines.length} file(s)):`,
      ...lines.slice(0, 50),
      ...(lines.length > 50 ? [`  … and ${lines.length - 50} more`] : []),
      ...(dead.length ? [`These ui globs match no file now: ${dead.join(', ')}. Fix them in ${CONFIG} before stamping.`] : []),
      'Regenerate the living canvas with the living-canvas skill and commit .living-canvas/lock.json in this PR.',
    ].join('\n'),
  )
  return 1
}

function selfTest() {
  const dir = mkdtempSync(join(tmpdir(), 'living-canvas-self-test-'))
  const loud = say
  try {
    execFileSync('git', ['init', '-q', dir])
    mkdirSync(join(dir, '.living-canvas'))
    mkdirSync(join(dir, 'ui'))
    mkdirSync(join(dir, 'ui/e2e'))
    writeFileSync(join(dir, CONFIG), JSON.stringify({ ui: ['ui/**', '.living-canvas/screens.mjs', 'ui/e2e/setup.ts'], exclude: ['**/e2e/**'] }))
    writeFileSync(join(dir, 'ui/page.html'), 'one')
    writeFileSync(join(dir, 'ui/e2e/setup.ts'), 'one')
    writeFileSync(join(dir, '.living-canvas/screens.mjs'), 'one')
    say = () => {}
    stamp(dir, [])
    const fresh = check(dir)
    writeFileSync(join(dir, 'ui/page.html'), 'two')
    const stale = check(dir)
    stamp(dir, [])
    writeFileSync(join(dir, '.living-canvas/screens.mjs'), 'two')
    const dotStale = check(dir)
    stamp(dir, [])
    writeFileSync(join(dir, 'ui/e2e/setup.ts'), 'two')
    const namedStale = check(dir)
    say = loud
    if (fresh !== 0 || stale !== 1 || dotStale !== 1 || namedStale !== 1) {
      say(`living-canvas self-test: FAILED (fresh=${fresh}, stale=${stale}, dot folder=${dotStale}, named=${namedStale})`)
      return 1
    }
    say('living-canvas self-test: ok (a fresh lock passes, a changed UI file fails, also one under .living-canvas/ and one named past exclude)')
    return 0
  } finally {
    say = loud
    rmSync(dir, { recursive: true, force: true })
  }
}

function main(args) {
  if (args.includes('--self-test')) return selfTest()
  const root = resolve(argValue(args, '--root') ?? process.cwd())
  const command = args[0]
  try {
    if (command === 'check') return check(root)
    if (command === 'stamp') return stamp(root, args)
    if (command === 'hash') {
      say(hashOf(stampableFiles(root, readConfig(root))))
      return 0
    }
  } catch (error) {
    if (error instanceof ConfigError) {
      say(`living-canvas: ${error.message}`)
      return 2
    }
    throw error
  }
  say('usage: lock.mjs check|stamp|hash [--root <repo>] [--canvas-version <id>] [--screens <n>] [--assets <file>] | --self-test')
  return 2
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
