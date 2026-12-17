#!/usr/bin/env bash
# Run with sudo on Hostinger. Optional DB name argument; defaults to zupify.
set -euo pipefail
umask 077
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
db="${1:-zupify}"
[[ "$db" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]] || { echo "Invalid database name" >&2; exit 1; }
dir=/var/backups/zupify-hostinger
[[ ! -L "$dir" ]] || { echo "Backup directory must not be a symlink" >&2; exit 1; }
install -d -m 700 -o root -g root "$dir"
exec 9>"$dir/.backup.lock"
flock -n 9 || { echo "Backup already running" >&2; exit 1; }
stamp=$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp "$dir/.backup.XXXXXXXX")
testdb=""
cleanup() {
    if [[ -n "$testdb" ]]; then
        sudo -u postgres dropdb --if-exists "$testdb" || echo "Restore drill cleanup failed: $testdb" >&2
    fi
    rm -f "$tmp"
}
trap cleanup EXIT
sudo -u postgres pg_dump --format=custom --no-owner --no-privileges --dbname="$db" >"$tmp"
pg_restore --list "$tmp" >/dev/null
# Read the complete archive, not just its table of contents.
pg_restore --file=/dev/null "$tmp"
dest="$dir/${db}_${stamp}.dump"
[[ ! -e "$dest" ]] || { echo "Backup filename already exists" >&2; exit 1; }
mv "$tmp" "$dest"
(cd "$dir"; sha256sum "$(basename "$dest")" >"$(basename "$dest").sha256"; sha256sum -c "$(basename "$dest").sha256")
printf 'Verified backup: %s\n' "$dest"
# Opt-in: restore the new archive into an isolated, randomly named PostgreSQL
# database. Never restore over the source or any pre-existing database.
if [[ "${VERIFY_RESTORE:-0}" == 1 ]]; then
    candidate="zupify_verify_$(date +%s)_$$_${RANDOM}"
    sudo -u postgres createdb --template=template0 "$candidate"
    testdb="$candidate"
    sudo -u postgres pg_restore --dbname="$testdb" --no-owner --no-privileges --exit-on-error --single-transaction <"$dest"
    sudo -u postgres psql --dbname="$testdb" -X -v ON_ERROR_STOP=1 -c "SELECT count(*) AS restored_tables FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"
    printf 'Restore drill succeeded: %s\n' "$dest"
fi
