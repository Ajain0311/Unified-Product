#!/usr/bin/env bash
set -Eeuo pipefail

action="${1:-status}"
tag="${2:-}"
[[ "$action" =~ ^(deploy|rollback|status|list)$ ]] || exit 2
[[ -z "$tag" || "$tag" =~ ^[a-f0-9]{40}$ ]] || exit 2
# VM operator must grant this specific workflow an appropriate root/deployment account.
if [[ "$(id -u)" != 0 ]]; then
  echo 'Deployment must run with the configured privileged VM operator.' >&2
  exit 1
fi

repo=/opt/zupify/Unified-Product
state=/var/lib/zupify-deploy
service=zupify-api
backup=zupify-api-rollback
mkdir -p "$state"
chmod 700 "$state"
exec 9>"$state/lock"
flock -x 9

health() {
  for ((i=0; i<30; i++)); do
    if curl --fail --silent --max-time 3 http://127.0.0.1:8080/health >/dev/null; then return 0; fi
    sleep 3
  done
  return 1
}

case "$action" in
  status)
    docker ps -a --filter "name=^/${service}$" --format '{{.Names}} {{.Image}} {{.Status}}'
    health
    exit ;;
  list)
    docker image ls zupify-api --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.CreatedAt}}'
    exit ;;
  deploy)
    [[ -n "$tag" ]] || exit 2
    # Fetch and archive exactly the reviewed main commit, without resetting the live checkout.
    owner="$(stat -c %U "$repo/.git")"
    runuser -u "$owner" -- git -C "$repo" fetch --no-tags origin main
    runuser -u "$owner" -- git -C "$repo" merge-base --is-ancestor "$tag" FETCH_HEAD
    build_dir="$(mktemp -d)"
    trap 'rm -rf "$build_dir"' EXIT
    runuser -u "$owner" -- git -C "$repo" archive "$tag" | tar -x -C "$build_dir"
    image="zupify-api:$tag"
    docker build -t "$image" "$build_dir"
    ;;
  rollback)
    if [[ -n "$tag" ]]; then
      image="zupify-api:$tag"
    else
      [[ -s "$state/previous-image" ]] || { echo 'No previous release recorded.' >&2; exit 1; }
      read -r image < "$state/previous-image"
      [[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 2
    fi
    docker image inspect "$image" >/dev/null
    ;;
esac

[[ -r /etc/zupify/backend.env ]] || { echo 'Missing backend environment file.' >&2; exit 1; }
fcm_args=()
if [[ -f /etc/zupify/firebase-service-account.json ]]; then
  fcm_args+=(--mount type=bind,source=/etc/zupify/firebase-service-account.json,target=/run/secrets/zupify-firebase.json,readonly)
  fcm_args+=(-e FIREBASE_SERVICE_ACCOUNT_JSON=/run/secrets/zupify-firebase.json)
fi

# Treat an interrupted previous deployment as a manual recovery situation.
if docker container inspect "$backup" >/dev/null 2>&1; then
  echo 'Rollback container already exists; inspect and recover it before proceeding.' >&2
  exit 1
fi
old_image=''
if docker container inspect "$service" >/dev/null 2>&1; then
  old_image="$(docker inspect --format '{{.Image}}' "$service")"
  docker rename "$service" "$backup"
  if ! docker stop "$backup" >/dev/null; then
    docker rename "$backup" "$service"
    exit 1
  fi
fi

mkdir -p /var/lib/zupify-dp-keys
chown 1654:1654 /var/lib/zupify-dp-keys
chmod 700 /var/lib/zupify-dp-keys

if docker run -d --name "$service" --restart unless-stopped --network host \
    --env-file /etc/zupify/backend.env -e ASPNETCORE_URLS=http://0.0.0.0:8080 \
    -v /var/lib/zupify-dp-keys:/home/app/.aspnet/DataProtection-Keys \
    -e "APP_VERSION=${tag:-rollback}" "${fcm_args[@]}" "$image" >/dev/null && health; then
  if [[ -n "$old_image" ]]; then
    printf '%s\n' "$old_image" > "$state/previous-image.tmp"
    mv "$state/previous-image.tmp" "$state/previous-image"
    docker rm "$backup" >/dev/null
  fi
  echo 'Release is healthy.'
else
  echo 'New release failed health checks; restoring prior container.' >&2
  docker rm -f "$service" >/dev/null 2>&1 || true
  if [[ -n "$old_image" ]]; then
    docker rename "$backup" "$service"
    docker start "$service" >/dev/null
    health || echo 'Previous release also failed health checks; operator intervention required.' >&2
  fi
  exit 1
fi
