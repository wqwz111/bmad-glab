#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
usage:
  colab-gitlab-helper.sh install-runner <token-file> <runner-name> <gitlab-url> <work-dir>
  colab-gitlab-helper.sh start-relay <secret-file> <trigger-token-file> <project-id> <ref> <api-url> <allowed-projects> <port> <relay-js>
  colab-gitlab-helper.sh start-tunnel <relay-port>
  colab-gitlab-helper.sh stop-relay <relay-pid-file> <tunnel-pid-file>
EOF
}

read_secret() {
  local file=$1
  if [[ ! -f "$file" ]]; then
    echo "secret file missing" >&2
    exit 2
  fi
  tr -d '\r\n' < "$file"
}

install_runner() {
  local token_file=$1
  local runner_name=$2
  local gitlab_url=$3
  local work_dir=$4
  local runner_bin=${GITLAB_RUNNER_BIN:-/usr/local/bin/gitlab-runner}
  local config_dir="/root/.gitlab-runner-${runner_name}"
  local config_file="${config_dir}/config.toml"
  local log_file="/root/gitlab-runner-${runner_name}.log"

  cleanup_token() {
    rm -f "$token_file"
  }
  trap cleanup_token EXIT

  if [[ ! -x "$runner_bin" ]]; then
    if [[ -x /opt/gitlab/embedded/bin/gitlab-runner ]]; then
      runner_bin=/opt/gitlab/embedded/bin/gitlab-runner
    else
      local arch
      arch=$(uname -m)
      case "$arch" in
        x86_64) arch=amd64 ;;
        aarch64|arm64) arch=arm64 ;;
        *) echo "unsupported runner architecture: ${arch}" >&2; exit 2 ;;
      esac
      curl -fsSL "https://gitlab-runner-downloads.s3.amazonaws.com/latest/binaries/gitlab-runner-linux-${arch}" -o "$runner_bin"
      chmod 0755 "$runner_bin"
    fi
  fi

  local runner_token
  runner_token=$(read_secret "$token_file")
  mkdir -p "$config_dir" "$work_dir" "/root/gitlab-runner-builds-${runner_name}"
  "$runner_bin" register \
    --non-interactive \
    --url "$gitlab_url" \
    --token "$runner_token" \
    --executor shell \
    --shell bash \
    --description "$runner_name" \
    --builds-dir "/root/gitlab-runner-builds-${runner_name}" \
    --config "$config_file" >/dev/null
  unset runner_token
  rm -f "$token_file"

  if [[ -f "/root/gitlab-runner-${runner_name}.pid" ]]; then
    local old_pid
    old_pid=$(cat "/root/gitlab-runner-${runner_name}.pid" 2>/dev/null || true)
    if [[ -n "$old_pid" ]] && kill -0 "$old_pid" 2>/dev/null; then
      kill "$old_pid" 2>/dev/null || true
      sleep 1
    fi
  fi
  nohup "$runner_bin" run --config "$config_file" --working-directory "$work_dir" >"$log_file" 2>&1 </dev/null &
  echo $! > "/root/gitlab-runner-${runner_name}.pid"
  echo "RUNNER_BIN=${runner_bin}"
  echo "RUNNER_PID=$(cat "/root/gitlab-runner-${runner_name}.pid")"
}

start_relay() {
  local secret_file=$1
  local trigger_file=$2
  local project_id=$3
  local ref=$4
  local api_url=$5
  local allowed_projects=$6
  local port=$7
  local relay_js=$8

  cleanup_relay_secrets() {
    rm -f "$secret_file" "$trigger_file"
  }
  trap cleanup_relay_secrets EXIT

  local relay_secret trigger_token
  relay_secret=$(read_secret "$secret_file")
  trigger_token=$(read_secret "$trigger_file")
  rm -f "$secret_file" "$trigger_file"

  if [[ -f /root/bmad-glab-relay.pid ]]; then
    local old_pid
    old_pid=$(cat /root/bmad-glab-relay.pid 2>/dev/null || true)
    if [[ -n "$old_pid" ]] && kill -0 "$old_pid" 2>/dev/null; then
      kill "$old_pid" 2>/dev/null || true
      sleep 1
    fi
  fi

  nohup env \
    BMAD_RELAY_SECRET="$relay_secret" \
    BMAD_GLAB_TRIGGER_TOKEN="$trigger_token" \
    node "$relay_js" \
      --port "$port" \
      --project-id "$project_id" \
      --ref "$ref" \
      --api-url "$api_url" \
      --allowed-projects "$allowed_projects" \
      >/root/bmad-glab-relay.log 2>&1 </dev/null &
  echo $! > /root/bmad-glab-relay.pid
  unset relay_secret trigger_token

  for _ in $(seq 1 30); do
    if node -e "fetch('http://127.0.0.1:${port}/').then(r=>process.exit(r.status===405?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
      echo "RELAY_PID=$(cat /root/bmad-glab-relay.pid)"
      return 0
    fi
    sleep 1
  done
  echo "relay did not start" >&2
  tail -50 /root/bmad-glab-relay.log >&2 || true
  exit 1
}

start_tunnel() {
  local port=$1
  local log=/root/bmad-glab-webhook-tunnel.log
  if [[ -f /root/bmad-glab-webhook-tunnel.pid ]]; then
    local old_pid
    old_pid=$(cat /root/bmad-glab-webhook-tunnel.pid 2>/dev/null || true)
    if [[ -n "$old_pid" ]] && kill -0 "$old_pid" 2>/dev/null; then
      kill "$old_pid" 2>/dev/null || true
      sleep 1
    fi
  fi
  : > "$log"
  nohup cloudflared tunnel --url "http://127.0.0.1:${port}" --no-autoupdate >"$log" 2>&1 </dev/null &
  echo $! > /root/bmad-glab-webhook-tunnel.pid
  local url=""
  for _ in $(seq 1 60); do
    url=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$log" | head -1 || true)
    [[ -n "$url" ]] && break
    sleep 1
  done
  if [[ -z "$url" ]]; then
    echo "cloudflared quick tunnel did not produce a URL" >&2
    tail -50 "$log" >&2 || true
    exit 1
  fi
  echo "TUNNEL_URL=${url}"
  echo "TUNNEL_PID=$(cat /root/bmad-glab-webhook-tunnel.pid)"
}

stop_relay() {
  local relay_pid_file=$1
  local tunnel_pid_file=$2
  for file in "$relay_pid_file" "$tunnel_pid_file"; do
    if [[ -f "$file" ]]; then
      local pid
      pid=$(cat "$file" 2>/dev/null || true)
      if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
      fi
      rm -f "$file"
    fi
  done
  echo "RELAY_STOPPED=true"
}

command=${1:-}
case "$command" in
  install-runner)
    shift
    [[ $# -eq 4 ]] || { usage >&2; exit 2; }
    install_runner "$@"
    ;;
  start-relay)
    shift
    [[ $# -eq 8 ]] || { usage >&2; exit 2; }
    start_relay "$@"
    ;;
  start-tunnel)
    shift
    [[ $# -eq 1 ]] || { usage >&2; exit 2; }
    start_tunnel "$@"
    ;;
  stop-relay)
    shift
    [[ $# -eq 2 ]] || { usage >&2; exit 2; }
    stop_relay "$@"
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
