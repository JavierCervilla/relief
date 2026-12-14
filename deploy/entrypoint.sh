#!/bin/sh
# Entry point of both images (RELE-59). It makes the runner's cache and work
# directories when they are set. With RELEVO_SYNC_DIR set, it clones
# RELEVO_SYNC_URL there when the directory holds no clone yet, keeps it
# fetched in the background, and then runs the command. Without it, it only
# runs the command.
set -eu

# The runner makes each run's directory inside these and never makes them:
# on a fresh host volume they do not exist yet.
for dir in "${RELEVO_RUNNER_CACHE_DIR:-}" "${RELEVO_RUNNER_WORK_DIR:-}"; do
  if [ -n "$dir" ]; then mkdir -p "$dir"; fi
done

sync_dir=${RELEVO_SYNC_DIR:-}
if [ -n "$sync_dir" ]; then
  url=${RELEVO_SYNC_URL:?RELEVO_SYNC_URL must name the repo to clone}
  if [ ! -d "$sync_dir/.git" ]; then
    git clone --quiet --no-checkout "$url" "$sync_dir"
  fi
  # shortcut(until 2027-03-31 T-RELE-59): a fetch every 60 s, not on
  # demand; a commit pushed just now can take a minute to be seen. Upgrade
  # when the judge fetches the commit it is about to read.
  (
    while sleep "${RELEVO_SYNC_SECONDS:-60}"; do
      git -C "$sync_dir" fetch --quiet --prune origin \
        || echo "relevo-entrypoint: git fetch failed" >&2
    done
  ) &
fi

exec "$@"
