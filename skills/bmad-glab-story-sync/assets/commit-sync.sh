#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "usage: commit-sync.sh <project-root> [sync-report.json]" >&2
  exit 2
fi

root=$1
report=${2:-"$root/.bmad-glab-output/sync.json"}

if ! git -C "$root" rev-parse --git-dir >/dev/null 2>&1; then
  echo "commit-sync.sh requires a Git worktree: $root" >&2
  exit 2
fi
if [[ ! -f "$report" ]]; then
  echo "sync report not found: $report" >&2
  exit 2
fi

file_list=$(mktemp)
askpass_file=""
cleanup() {
  rm -f "$file_list"
  if [[ -n "$askpass_file" ]]; then
    rm -f "$askpass_file"
  fi
}
trap cleanup EXIT

node - "$report" "$file_list" <<'NODE'
const fs = require('node:fs');
const [reportPath, outputPath] = process.argv.slice(2);
let report;
try {
  report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
} catch (error) {
  process.stderr.write(`invalid sync report: ${error.message}\n`);
  process.exit(2);
}
if (report.ok !== true) {
  process.stderr.write('refusing to commit a failed sync report\n');
  process.exit(2);
}
const changed = Array.isArray(report.changed_files) ? report.changed_files : [];
const files = [];
for (const file of changed) {
  if (
    typeof file !== 'string' ||
    !file ||
    file.startsWith('/') ||
    file.includes('\\') ||
    file.split('/').includes('..') ||
    !file.startsWith('_bmad-output/')
  ) {
    process.stderr.write(`unsafe changed file in sync report: ${String(file)}\n`);
    process.exit(2);
  }
  files.push(file);
}
fs.writeFileSync(outputPath, files.length ? `${[...new Set(files)].join('\n')}\n` : '', 'utf8');
NODE

if [[ ! -s "$file_list" ]]; then
  echo "bmad-glab sync: no ticket files changed"
  exit 0
fi

while IFS= read -r file; do
  [[ -n "$file" ]] || continue
  git -C "$root" add -- "$file"
done < "$file_list"

branch=${BMAD_GLAB_SYNC_BRANCH:-${CI_COMMIT_BRANCH:-}}
if [[ -z "$branch" ]]; then
  branch=$(git -C "$root" branch --show-current)
fi
if [[ -z "$branch" ]]; then
  echo "detached HEAD requires BMAD_GLAB_SYNC_BRANCH or CI_COMMIT_BRANCH" >&2
  exit 2
fi

export GIT_AUTHOR_NAME=${BMAD_GLAB_SYNC_GIT_NAME:-bmad-glab-sync}
export GIT_AUTHOR_EMAIL=${BMAD_GLAB_SYNC_GIT_EMAIL:-bmad-glab-sync@noreply.local}
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME
export GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

if [[ -n "${BMAD_GLAB_EVENT_ISSUE_IID:-}" ]]; then
  subject="chore(sync): mirror GitLab issue #${BMAD_GLAB_EVENT_ISSUE_IID} into ticket tree"
else
  subject="chore(sync): mirror GitLab ticket status"
fi
if git -C "$root" diff --cached --quiet; then
  echo "bmad-glab sync: ticket changes are already committed"
else
  git -C "$root" commit -m "$subject"
fi

if [[ "${BMAD_GLAB_SYNC_SKIP_PUSH:-false}" == "true" ]]; then
  echo "bmad-glab sync: committed $subject (push skipped)"
  exit 0
fi

target=origin
git_auth_opts=()
token=${BMAD_GLAB_SYNC_TOKEN:-}
if [[ -n "$token" && -n "${CI_SERVER_HOST:-}" && -n "${CI_PROJECT_PATH:-}" ]]; then
  server_base=${CI_SERVER_URL:-"https://${CI_SERVER_HOST}"}
  server_base=${server_base%/}
  if [[ "$server_base" == *"://"* ]]; then
    target="${server_base%%://*}://oauth2@${server_base#*://}/${CI_PROJECT_PATH}.git"
  else
    target="https://oauth2@${server_base#//}/${CI_PROJECT_PATH}.git"
  fi
  askpass_file=$(mktemp)
  cat > "$askpass_file" <<'EOF'
#!/bin/sh
case "$1" in
  *Username*) printf '%s\n' "oauth2" ;;
  *Password*) printf '%s\n' "$BMAD_GLAB_GIT_PASSWORD" ;;
esac
EOF
  chmod 700 "$askpass_file"
  export BMAD_GLAB_GIT_PASSWORD="$token"
  export GIT_ASKPASS="$askpass_file"
  export GIT_TERMINAL_PROMPT=0
  git_auth_opts=(-c 'http.extraheader=' -c 'credential.helper=' -c "core.askPass=$askpass_file")
fi

set +e
fetch_output=$(git -C "$root" "${git_auth_opts[@]}" fetch "$target" "refs/heads/$branch" 2>&1)
fetch_status=$?
if [[ $fetch_status -eq 0 ]]; then
  rebase_output=$(git -C "$root" rebase --autostash FETCH_HEAD 2>&1)
  rebase_status=$?
else
  rebase_output=""
  rebase_status=$fetch_status
fi
if [[ $rebase_status -ne 0 ]]; then
  sync_output="${fetch_output}${rebase_output}"
  if [[ -n "$token" ]]; then
    sync_output=${sync_output//"$token"/[REDACTED]}
  fi
  echo "bmad-glab sync fetch/rebase failed: $sync_output" >&2
  exit 1
fi
push_output=$(git -C "$root" "${git_auth_opts[@]}" push -o ci.skip "$target" "HEAD:refs/heads/$branch" 2>&1)
push_status=$?
set -e
if [[ $push_status -ne 0 ]]; then
  if [[ -n "$token" ]]; then
    push_output=${push_output//"$token"/[REDACTED]}
  fi
  echo "bmad-glab sync push failed: $push_output" >&2
  exit 1
fi

echo "bmad-glab sync: pushed $subject"
