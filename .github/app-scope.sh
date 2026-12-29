#!/usr/bin/env bash
# Keep the required job names even when the app has nothing to check.
# Compare the PR merge commit to its base, or a main push to its old tip.
# Missing history (e.g. a multi-commit push) must run the full checks.
set -eu
if [[ -n "${BASE_SHA:-}" ]] && git diff --quiet --no-renames "$BASE_SHA" HEAD -- . \
  ':(exclude,top)landing/' \
  ':(exclude,top,glob)docs/**/*.md' \
  ':(exclude,top,glob)docs/images/*.png' \
  ':(exclude,top,glob)docs/images/*.gif' \
  ':(exclude,top,glob)*.md' \
  ':(exclude,top)LICENSE'
then
  echo 'Only the landing site or documentation changed.'
  echo 'skip=true' >> "$GITHUB_OUTPUT"
fi
