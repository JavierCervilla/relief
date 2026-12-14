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
  # Every branch, named here and not read from the clone's config: a lease
  # or repro branch the judge reads must arrive even if that config is bad.
  heads='+refs/heads/*:refs/remotes/origin/*'
  # A clone counts only once it is complete: it is made beside the target and
  # moved into place after git succeeds, so a clone killed halfway is never
  # taken for a finished one. A directory without a readable HEAD is redone.
  if ! git -C "$sync_dir" rev-parse --verify --quiet HEAD >/dev/null 2>&1; then
    rm -rf "$sync_dir.partial"
    git clone --quiet --no-checkout "$url" "$sync_dir.partial"
    rm -rf "$sync_dir"
    mv "$sync_dir.partial" "$sync_dir"
  fi
  # shortcut(until 2027-03-31 T-RELE-59): a fetch every 60 s, not on
  # demand; a commit pushed just now can take a minute to be seen. Upgrade
  # when the judge fetches the commit it is about to read.
  (
    while sleep "${RELEVO_SYNC_SECONDS:-60}"; do
      # A remote that stops answering must not stop the loop for good.
      timeout "${RELEVO_SYNC_TIMEOUT:-120}" git -C "$sync_dir" fetch --quiet --prune origin "$heads" \
        || echo "relevo-entrypoint: git fetch failed or timed out" >&2
    done
  ) &
fi

exec "$@"
