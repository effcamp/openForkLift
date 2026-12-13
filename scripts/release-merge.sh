#!/usr/bin/env bash
# Moves `release` forward to a commit from `main` with a merge commit (PLAN.md, "Releases").
#
#   scripts/release-merge.sh check <sha>          would the merge work, and leave exactly <sha>'s files?
#   scripts/release-merge.sh push  <sha> <tag>    make the merge commit, tag it, push both atomically
#
# `release` only ever receives merges from `main`, so the merge's files must equal <sha>'s. If they
# don't (a commit landed on `release` that `main` lacks, or a conflict), it stops: fix that on
# `main` first. The merge is built with plumbing (merge-tree + commit-tree), so no working tree
# changes and nothing to clean up. The first release, with no `release` branch yet, starts the
# branch at <sha> itself.
set -euo pipefail

mode=${1:?check or push}
src=$(git rev-parse --verify "${2:?commit to release}^{commit}")
tag=${3:-}
remote=${RELEASE_REMOTE:-origin}
branch=${RELEASE_BRANCH:-release}

if git fetch --quiet "$remote" "refs/heads/$branch" 2>/dev/null; then
  base=$(git rev-parse FETCH_HEAD)
else
  base=""
fi

if [ -n "$base" ]; then
  if git merge-base --is-ancestor "$src" "$base"; then
    echo "$branch already contains ${src::7}: nothing new to merge." >&2
    exit 1
  fi
  if ! tree=$(git merge-tree --write-tree "$base" "$src"); then
    echo "Merging ${src::7} into $branch conflicts:" >&2
    echo "$tree" >&2
    exit 1
  fi
  tree=${tree%%$'\n'*}
  want=$(git rev-parse "$src^{tree}")
  if [ "$tree" != "$want" ]; then
    echo "$branch has changes that ${src::7} doesn't (a commit on $branch that isn't on main):" >&2
    git diff --stat "$want" "$tree" >&2
    exit 1
  fi
  echo "OK: ${src::7} merges into $branch (${base::7}) cleanly, files identical to ${src::7}."
else
  echo "OK: no $branch branch yet; the first release starts it at ${src::7}."
fi

[ "$mode" = check ] && exit 0
[ "$mode" = push ] || { echo "unknown mode: $mode" >&2; exit 2; }
: "${tag:?tag to create}"

export GIT_AUTHOR_NAME=${GIT_AUTHOR_NAME:-github-actions[bot]}
export GIT_AUTHOR_EMAIL=${GIT_AUTHOR_EMAIL:-41898282+github-actions[bot]@users.noreply.github.com}
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

if [ -n "$base" ]; then
  head=$(git commit-tree "$want" -p "$base" -p "$src" -m "chore(release): $tag" -m "Merge main (${src::7}) into $branch.")
else
  head=$src
fi
git tag -a "$tag" "$head" -m "$tag"
# Atomic: both or neither. Not forced, so it fails if `release` moved since the fetch.
git push --atomic "$remote" "$head:refs/heads/$branch" "refs/tags/$tag"
echo "Pushed $branch -> ${head::7} and $tag."
