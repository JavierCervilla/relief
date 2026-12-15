#!/bin/sh
# Entry point of both images (RELE-59). It makes the runner's cache and work
# directories when they are set. With RELEVO_SYNC_DIR set, it keeps a git
# repo of RELEVO_SYNC_URL there with every branch, fetched in the
# background, and then runs the command. Without it, it only runs the
# command.
set -eu

# The runner makes each run's directory inside these and never makes them:
# on a fresh host volume they do not exist yet.
for dir in "${RELEVO_RUNNER_CACHE_DIR:-}" "${RELEVO_RUNNER_WORK_DIR:-}"; do
  if [ -n "$dir" ]; then mkdir -p "$dir"; fi
done

sync_dir=${RELEVO_SYNC_DIR:-}
if [ -n "$sync_dir" ]; then
  url=${RELEVO_SYNC_URL:?RELEVO_SYNC_URL must name the repo to clone}
  # Every branch, named here and not read from the clone's config: a lease
  # or repro branch the judge reads must arrive even if that config is bad.
  heads='+refs/heads/*:refs/remotes/origin/*'
  fetch() {
    timeout "${RELEVO_SYNC_TIMEOUT:-120}" \
      git -C "$sync_dir" fetch --quiet --prune origin "$heads"
  }
  # The repo is made in place and never replaced: nothing in RELEVO_SYNC_DIR
  # is deleted or moved, so a mount point, a trailing slash or other files
  # there are fine. Until a fetch has brought a branch, every start fetches
  # before the command runs, under the same time limit, and stops the
  # container if it fails: a first clone cut halfway is finished on the next.
  mkdir -p "$sync_dir"
  if [ ! -d "$sync_dir/.git" ]; then
    git init --quiet "$sync_dir"
  fi
  git -C "$sync_dir" config remote.origin.url "$url"
  if [ -z "$(git -C "$sync_dir" for-each-ref --count=1 refs/remotes/origin)" ]
  then
    fetch || {
      status=$?
      # A closed or broken stderr must not change the exit status: `|| :`
      # covers a failed write, ignoring PIPE covers a reader that is gone.
      trap '' PIPE
      echo "relevo-entrypoint: first git fetch failed or timed out" \
        "(exit $status); stopping" >&2 || :
      exit "$status"
    }
  fi
  # shortcut(until 2027-03-31 T-RELE-59): a fetch every 60 s, not on
  # demand; a commit pushed just now can take a minute to be seen. Upgrade
  # when the judge fetches the commit it is about to read.
  (
    while sleep "${RELEVO_SYNC_SECONDS:-60}"; do
      # A remote that stops answering must not stop the loop for good.
      fetch || echo "relevo-entrypoint: git fetch failed or timed out" >&2
    done
  ) &
fi

exec "$@"
