#!/usr/bin/env bash
# Dedicated Hostinger KVM 2 VPS installation/update (CloudPanel is the edge).
# Clone the private repo using a read-only deploy key, then run from the checkout.
# This script never removes volumes, updates unrelated packages, or pulls code.
set -euo pipefail
umask 077

INSTALL_DIR="${INSTALL_DIR:-/opt/aureum-call}"
REPO_URL="${REPO_URL:-}"
EXPECTED_COMMIT="${EXPECTED_COMMIT:-}"
COMPOSE_PROJECT="aureum-call"
RECORDINGS_DIR="$INSTALL_DIR/data/recordings"
BACKUPS_DIR="/var/backups/aureum-call"

log() { printf '[aureum] %s\n' "$*"; }
err() { printf '[error] %s\n' "$*" >&2; exit 1; }

[[ "$(id -u)" == 0 ]] || err 'Run as root: sudo bash infra/hostinger/install.sh'
[[ "$INSTALL_DIR" == /opt/aureum-call && "$(realpath -m "$INSTALL_DIR")" == /opt/aureum-call ]] ||
  err 'Only /opt/aureum-call is authorized for this deployment.'

# Install only missing prerequisites, only when explicitly requested.
missing=()
for cmd in git curl openssl python3 ss; do
  command -v "$cmd" >/dev/null || missing+=("$cmd")
done
if (( ${#missing[@]} )); then
  [[ "${INSTALL_SYSTEM_DEPS:-0}" == 1 ]] ||
    err "Missing prerequisites: ${missing[*]}. Install prerequisites explicitly or use INSTALL_SYSTEM_DEPS=1."
  apt-get update -qq
  apt-get install -y -qq git curl openssl python3 iproute2
fi
command -v docker >/dev/null || err 'Docker Engine is required. Install from the official Docker instructions first.'
docker() { command docker --host unix:///var/run/docker.sock "$@"; }
docker info >/dev/null 2>&1 || err 'Local Docker Engine is not available.'
compose_version="$(docker compose version --short 2>/dev/null)" ||
  err 'Docker Compose v2 plugin is required.'
python3 - "$compose_version" <<'PY' || err 'Docker Compose 2.24.4+ is required for safe port/volume overrides.'
import re, sys
m = re.match(r"^v?(\d+)\.(\d+)\.(\d+)", sys.argv[1])
sys.exit(0 if m and tuple(map(int, m.groups())) >= (2,24,4) else 1)
PY

# A private GitHub repository must be accessed by an existing credential helper
# or read-only SSH deploy key. Never put a token/password in the repository URL.
repo_identity() {
  local remote="$1"
  if [[ "$remote" =~ ^git@github\.com:([A-Za-z0-9_.-]+)/aureum-call-intelligence(\.git)?$ ]]; then
    printf '%s/aureum-call-intelligence\n' "${BASH_REMATCH[1],,}"
  elif [[ "$remote" =~ ^https://github\.com/([A-Za-z0-9_.-]+)/aureum-call-intelligence(\.git)?$ ]]; then
    printf '%s/aureum-call-intelligence\n' "${BASH_REMATCH[1],,}"
  else
    return 1
  fi
}
if [[ ! -d "$INSTALL_DIR/.git" ]]; then
  [[ ! -e "$INSTALL_DIR" ]] || err 'Install directory exists but is not a Git checkout; refusing to overwrite.'
  [[ -n "$REPO_URL" ]] || err 'Set REPO_URL to the verified PRIVATE GitHub clone URL for aureum-call-intelligence.'
  repo_identity "$REPO_URL" >/dev/null || err 'Unsupported GitHub repository URL (do not include credentials).'
  log 'Cloning verified private repository...'
  GIT_TERMINAL_PROMPT=0 git clone --branch main "$REPO_URL" "$INSTALL_DIR" ||
    err 'Clone failed; configure the private repository deploy key or credential helper, then retry.'
fi
cd "$INSTALL_DIR"
origin="$(git remote get-url origin 2>/dev/null)" || err 'No Git origin configured.'
origin_identity="$(repo_identity "$origin")" || err 'Repository is not the authorized private Aureum Call Intelligence repo.'
if [[ -n "$REPO_URL" ]]; then
  requested_identity="$(repo_identity "$REPO_URL")" || err 'Invalid REPO_URL.'
  [[ "$requested_identity" == "$origin_identity" ]] || err 'Existing checkout origin differs from REPO_URL.'
fi
[[ -z "$(git status --porcelain)" ]] ||
  err 'Checkout has uncommitted or untracked files; commit/review them before deploying.'
commit="$(git rev-parse HEAD)"
if [[ -n "$EXPECTED_COMMIT" ]]; then
  [[ "$EXPECTED_COMMIT" =~ ^[0-9a-fA-F]{7,40}$ ]] || err 'EXPECTED_COMMIT must be a Git commit hash.'
  [[ "$(git rev-parse --verify "$EXPECTED_COMMIT^{commit}" 2>/dev/null)" == "$commit" ]] ||
    err 'Checkout is not at the QA-approved EXPECTED_COMMIT.'
fi
[[ -f docker-compose.yml && -f docker-compose.hostinger.yml && -f .env.example ]] ||
  err 'Required deployment files missing from checkout.'
log "Deploying commit $commit (Compose $compose_version)."

# Check project-specific names, network, volumes and all occupied ports. A
# rerun is allowed only if the listener belongs to this same Compose project.
for service in postgres redis migrate api admin backup transcription-worker; do
  name="aureum-call-$service"
  if docker container inspect "$name" >/dev/null 2>&1; then
    [[ "$service" != backup ]] || service=db-backup
    project="$(docker container inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$name")"
    owner_service="$(docker container inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$name")"
    [[ "$project" == "$COMPOSE_PROJECT" && "$owner_service" == "$service" ]] ||
      err "Container name $name is used by another project."
  fi
done
if [[ "$(docker container inspect -f '{{.State.Running}}' aureum-call-transcription-worker 2>/dev/null || true)" == true ]]; then
  err 'Pause transcription and reconcile in-flight jobs before updating the application.'
fi
if docker network inspect aureum-call-net >/dev/null 2>&1; then
  [[ "$(docker network inspect -f '{{index .Labels "com.docker.compose.project"}}' aureum-call-net)" == "$COMPOSE_PROJECT" ]] ||
    err 'Network aureum-call-net belongs to another project.'
fi
for volume in "${COMPOSE_PROJECT}_pgdata" "${COMPOSE_PROJECT}_redisdata"; do
  if docker volume inspect "$volume" >/dev/null 2>&1; then
    [[ "$(docker volume inspect -f '{{index .Labels "com.docker.compose.project"}}' "$volume")" == "$COMPOSE_PROJECT" ]] ||
      err "Volume $volume belongs to another project."
  fi
done

mapfile -t active_ids < <(docker ps -q)
if (( ${#active_ids[@]} )); then
  docker inspect "${active_ids[@]}" | python3 -c '
import json, sys
expected = {"3100": "api", "5273": "admin", "5533": "postgres", "6479": "redis"}
for c in json.load(sys.stdin):
    labels = (c.get("Config") or {}).get("Labels") or {}
    for bindings in ((c.get("NetworkSettings") or {}).get("Ports") or {}).values():
        for b in bindings or []:
            port = str(b.get("HostPort"))
            if port in expected and not (
                labels.get("com.docker.compose.project") == "aureum-call"
                and labels.get("com.docker.compose.service") == expected[port]
                and b.get("HostIp") == "127.0.0.1"
            ):
                sys.exit("Conflicting published Docker port " + port + " in " + c.get("Name", "unknown"))
' || err 'Docker port pre-flight failed; no containers have been changed.'
fi
for mapping in '3100:api:3000' '5273:admin:80' '5533:postgres:5432' '6479:redis:6379'; do
  IFS=: read -r port service target <<<"$mapping"
  listeners="$(ss -H -ltnp "sport = :$port")"
  [[ -z "$listeners" ]] && continue
  owned="$(docker port "aureum-call-$service" "$target/tcp" 2>/dev/null || true)"
  [[ "$owned" == "127.0.0.1:$port" ]] ||
    err "Port $port is already in use; refusing to touch existing services."
  awk -v endpoint="127.0.0.1:$port" '$4 != endpoint || $0 !~ /(docker-proxy|dockerd)/ { exit 1 }' <<<"$listeners" ||
    err "Port $port has a non-project or non-loopback listener."
done
log 'Project names, network, volumes and host ports are isolated.'

# Create an atomic private .env on first deploy; never rotate existing
# database/JWT/encryption credentials or overwrite an existing .env.
[[ ! -L .env ]] || err '.env must not be a symbolic link.'
if [[ ! -e .env ]]; then
  log 'Generating first-install secrets (not printed).'
  newenv="$(mktemp "$INSTALL_DIR/.env.new.XXXXXX")"
  trap '[[ -z "${newenv:-}" ]] || rm -f -- "$newenv"' EXIT
  cp .env.example "$newenv"
  set_env() {
    local key="$1" value="$2"
    if grep -q "^$key=" "$newenv"; then
      sed -i "s|^$key=.*|$key=$value|" "$newenv"
    else
      printf '%s=%s\n' "$key" "$value" >>"$newenv"
    fi
  }
  # Hex passwords are strong and URL-safe (Compose constructs DB/Redis URLs).
  set_env POSTGRES_PASSWORD "$(openssl rand -hex 24)"
  set_env POSTGRES_RUNTIME_PASSWORD "$(openssl rand -hex 24)"
  set_env REDIS_PASSWORD "$(openssl rand -hex 24)"
  set_env JWT_SECRET "$(openssl rand -hex 48)"
  set_env ENCRYPTION_MASTER_KEY "$(openssl rand -hex 32)"
  set_env PHONE_ENCRYPTION_KEY_B64 "$(openssl rand -base64 32)"
  set_env PHONE_MATCH_KEY_B64 "$(openssl rand -base64 32)"
  set_env NODE_ENV production
  set_env PUBLIC_SIGNUP_ENABLED false
  set_env API_BASE_URL https://api.aureummall.info
  set_env APP_URL https://app.aureummall.info
  set_env CORS_ORIGINS https://app.aureummall.info
  set_env COOKIE_DOMAIN .aureummall.info
  set_env STORAGE_BACKEND local
  set_env HOST_RECORDINGS_PATH "$RECORDINGS_DIR"
  set_env RECORDING_STORAGE_PATH /data/recordings
  set_env SWAGGER_ENABLED true
  set_env SWAGGER_USERNAME docs
  set_env SWAGGER_PASSWORD "$(openssl rand -hex 24)"
  chmod 0600 "$newenv"
  ln -- "$newenv" .env || err 'Could not exclusively create .env.'
  rm -f -- "$newenv"
  newenv=''
  trap - EXIT
else
  [[ -f .env ]] || err '.env is not a regular file.'
  log 'Keeping existing .env unchanged.'
  chmod 0600 .env
fi

# Use the local Docker socket and an explicit env file; shell-exported values
# or COMPOSE_PROFILES must not silently override the production settings.
compose() {
  env -i PATH="$PATH" HOME="${HOME:-/root}" COMPOSE_PARALLEL_LIMIT=1 docker --host unix:///var/run/docker.sock compose \
    --env-file "$INSTALL_DIR/.env" -p "$COMPOSE_PROJECT" \
    -f docker-compose.yml -f docker-compose.hostinger.yml "$@"
}

log 'Validating merged Compose configuration without printing secrets.'
compose --profile transcription config --format json | python3 -c '
import base64, json, pathlib, re, sys
from urllib.parse import urlsplit
c = json.load(sys.stdin)
s = c["services"]
expected = {"postgres": ("5533", 5432), "redis": ("6479", 6379),
            "api": ("3100", 3000), "admin": ("5273", 80)}
def check(ok, message):
    if not ok:
        sys.exit(message)
check(c.get("name") == "aureum-call", "Invalid project name")
for name, (host_port, target) in expected.items():
    ports = s[name].get("ports", [])
    check(len(ports) == 1 and str(ports[0].get("published")) == host_port
          and int(ports[0]["target"]) == target and ports[0].get("host_ip") == "127.0.0.1",
          name + ": unsafe port binding")
for name, service in s.items():
    if name not in expected:
        check(not service.get("ports"), name + ": unexpected published port")
    check("aureum-call-net" in service.get("networks", {}), name + ": missing isolated network")
check(not any(v.get("target") == "/docker-entrypoint-initdb.d" for v in s["postgres"].get("volumes", [])),
      "Migration directory must not be mounted on PostgreSQL")
a, m, p = (s[n].get("environment", {}) for n in ("api", "migrate", "postgres"))
check("MIGRATION_DATABASE_URL" not in a and "POSTGRES_PASSWORD" not in a,
      "API must not receive privileged DB credentials")
check(a.get("MIGRATIONS_EXTERNAL") == "true", "API must not execute migrations")
check(a.get("PUBLIC_SIGNUP_ENABLED") in ("true", "false"),
      "PUBLIC_SIGNUP_ENABLED must be an explicit boolean")
check(a.get("RECORDING_RETENTION_ENABLED") == "false",
      "Disable destructive recording retention before running the installer; approve the policy separately")
check(s["api"].get("depends_on", {}).get("migrate", {}).get("condition") == "service_completed_successfully",
      "API must depend on successful migrations")
owner, runtime = urlsplit(m["MIGRATION_DATABASE_URL"]), urlsplit(a["DATABASE_URL"])
redis = urlsplit(a["REDIS_URL"])
check(owner.hostname == runtime.hostname == "postgres" and owner.path == runtime.path
      and owner.username == p.get("POSTGRES_USER")
      and runtime.username == m.get("POSTGRES_RUNTIME_USER")
      and owner.username != runtime.username, "Invalid DB role separation")
safe_secret = lambda value: bool(value and len(value) >= 24 and re.fullmatch(r"[A-Za-z0-9_-]+", value)
                                and not value.upper().startswith("CHANGE_ME"))
check(safe_secret(owner.password) and safe_secret(runtime.password) and safe_secret(redis.password)
      and owner.password != runtime.password and redis.hostname == "redis", "Invalid DB/Redis credentials")
check(len(a.get("JWT_SECRET", "")) >= 32 and not a["JWT_SECRET"].upper().startswith("CHANGE_ME"),
      "JWT_SECRET is missing or a placeholder")
check(bool(re.fullmatch(r"[0-9a-fA-F]{64}", a.get("ENCRYPTION_MASTER_KEY", ""))), "Invalid encryption master key")
for key in ("PHONE_ENCRYPTION_KEY_B64", "PHONE_MATCH_KEY_B64"):
    try:
        valid = len(base64.b64decode(a.get(key, ""), validate=True)) == 32
    except Exception:
        valid = False
    check(valid, "Invalid " + key)
check(a["PHONE_ENCRYPTION_KEY_B64"] != a["PHONE_MATCH_KEY_B64"], "Phone keys must be distinct")
check(a.get("NODE_ENV") == "production" and a.get("STORAGE_BACKEND") == "local"
      and a.get("API_BASE_URL") == "https://api.aureummall.info"
      and a.get("APP_URL") == a.get("CORS_ORIGINS") == "https://app.aureummall.info"
      and a.get("COOKIE_DOMAIN") == ".aureummall.info", "Invalid production URL, CORS or storage configuration")
if a.get("SWAGGER_ENABLED") == "true":
    check(a.get("SWAGGER_USERNAME") and safe_secret(a.get("SWAGGER_PASSWORD")), "Swagger requires strong basic auth")
v = s["api"].get("volumes", [])
check(len(v) == 1 and v[0].get("type") == "bind" and v[0].get("target") == "/data/recordings"
      and pathlib.Path(v[0]["source"]).resolve() == pathlib.Path(sys.argv[1]), "Unsafe recording bind source")
w = s.get("transcription-worker", {})
we = w.get("environment", {})
wv = w.get("volumes", [])
check(w.get("profiles") == ["transcription"] and not w.get("ports") and w.get("read_only") is True,
      "Transcription worker must be explicitly profiled, private and read-only")
check(we.get("DATABASE_URL") == a["DATABASE_URL"] and we.get("REDIS_URL") == a["REDIS_URL"]
      and "MIGRATION_DATABASE_URL" not in we and "POSTGRES_PASSWORD" not in we
      and we.get("ENCRYPTION_MASTER_KEY") == a["ENCRYPTION_MASTER_KEY"], "Unsafe worker credentials")
check(we.get("TRANSCRIPTION_ENABLED") == a.get("TRANSCRIPTION_ENABLED") == "false"
      and we.get("TRANSCRIPTION_WORKER_ENABLED") == a.get("TRANSCRIPTION_WORKER_ENABLED") == "false",
      "Disable transcription flags before initial install/update; activate after reviewed pilot")
check(w.get("depends_on", {}).get("migrate", {}).get("condition") == "service_completed_successfully",
      "Worker must depend on successful migrations")
check(len(wv) == 1 and wv[0].get("type") == "bind" and wv[0].get("target") == "/data/recordings"
      and wv[0].get("read_only") is True and pathlib.Path(wv[0]["source"]).resolve() == pathlib.Path(sys.argv[1]),
      "Worker must read the same recording mount without write access")
' "$RECORDINGS_DIR" || err 'Compose pre-flight failed. Fix the configuration before running containers.'

# Bind only this project's own recordings and backups, without recursively
# changing permissions or following existing symbolic links.
[[ "$(realpath -m "$RECORDINGS_DIR")" == "$RECORDINGS_DIR" && "$(realpath -m "$BACKUPS_DIR")" == "$BACKUPS_DIR" ]] ||
  err 'Unsafe symlink in recordings or backup path.'
install -d -m 0700 -o 1000 -g 1000 "$RECORDINGS_DIR"
install -d -m 0700 -o root -g root "$BACKUPS_DIR"

# Existing CloudPanel/SSH/firewall policy stays unchanged by default. If the
# operator explicitly approves these additive UFW rules, keep UFW state intact.
if [[ "${CONFIGURE_UFW:-0}" == 1 ]]; then
  command -v ufw >/dev/null || err 'UFW is not installed; do not enable it automatically.'
  for port in 22 80 443 8443; do
    ufw allow "$port/tcp" >/dev/null || err "UFW failed adding approved port $port."
  done
fi

show_logs() { compose logs --tail=100 api migrate postgres redis admin || true; }
log 'Building application images (other Docker services are not updated).'
compose build api admin || { show_logs; err 'Image build failed.'; }

log 'Starting dedicated PostgreSQL and Redis only.'
compose up -d --no-build --wait --wait-timeout 120 postgres redis ||
  { show_logs; err 'Database or Redis startup failed.'; }

log 'Running the sole migration/provisioning service; waiting for success.'
# --no-deps prevents --abort-on-container-exit from stopping the databases.
compose up --no-build --no-deps --force-recreate --abort-on-container-exit --exit-code-from migrate migrate ||
  { show_logs; err 'Migration service failed; API remains unreleased.'; }

log 'Starting/recreating API and admin; waiting for health checks.'
# --no-deps here is deliberate: both data services and the migration exited
# successfully above. The same image and env are already validated.
compose up -d --no-build --no-deps --wait --wait-timeout 180 api admin ||
  { show_logs; err 'Application startup failed.'; }
compose exec -T api node -e 'const fs=require("fs");fs.accessSync(process.env.RECORDING_STORAGE_PATH,fs.constants.R_OK|fs.constants.W_OK)' ||
  { show_logs; err 'Recording storage is not writable by the API runtime user.'; }
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:3100/v1/health >/dev/null ||
  { show_logs; err 'API loopback health check failed.'; }
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:5273/ >/dev/null ||
  { show_logs; err 'Admin HTML loopback check failed.'; }
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:5273/v1/health >/dev/null ||
  { show_logs; err 'Admin-to-API proxy health check failed.'; }

cat <<EOF

Aureum Call Intelligence installed and locally healthy:
  API       http://127.0.0.1:3100
  Admin     http://127.0.0.1:5273
  PostgreSQL  127.0.0.1:5533
  Redis       127.0.0.1:6479
  Project: $COMPOSE_PROJECT, commit: $commit

Use CloudPanel to configure ONLY:
  api.aureummall.info -> http://127.0.0.1:3100
  app.aureummall.info -> http://127.0.0.1:5273
Issue Let's Encrypt certificates and configure API WebSocket upgrade.
No CloudPanel, existing app or database ports have been changed by this script.

Secrets remain in $INSTALL_DIR/.env (0600).
Use both Compose files and the dedicated project for every command:
  docker compose -p $COMPOSE_PROJECT -f docker-compose.yml -f docker-compose.hostinger.yml ps
  docker compose -p $COMPOSE_PROJECT -f docker-compose.yml -f docker-compose.hostinger.yml logs --tail=100 api
After .env changes, recreate API (restart does not reload env).
EOF
