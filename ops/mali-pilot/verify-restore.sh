#!/bin/sh
# Synthetic fixtures only. This always creates a new database, never cleans
# or replaces an existing database. Run in the disposable PostgreSQL container.
set -eu
set -o pipefail
umask 077
test "$MALI_FIXTURE_ONLY" = true
test "$PGHOST" = /var/run/postgresql
test -S "$PGHOST/.s.PGSQL.5432"
test "$POSTGRES_DB" = postqueen_qa
test "$POSTGRES_USER" = qa
test "$(id -u)" != 0
test "$#" = 1 && printf '%s\n' "$1" | grep -Eq '^restore_[a-z0-9]{4,30}_test$' || exit 2
from=mali_cutover_test
to="$1"
export PGPASSWORD="$POSTGRES_PASSWORD" PGUSER="$POSTGRES_USER" PGPORT=5432
unset PGSERVICE PGOPTIONS PGHOSTADDR
createdb --template=template0 "$to"
pg_dump --format=custom --no-owner --no-privileges "$from" |
  pg_restore --dbname="$to" --exit-on-error --single-transaction --no-owner --no-privileges
fingerprint() {
  # New PostgreSQL versions generate random \restrict identifiers in plain dumps.
  pg_dump --no-owner --no-privileges "$1" "$2" |
    sed -E '/^\\(un)?restrict [[:alnum:]]+$/d' | sha256sum
}
for part in --schema-only --data-only; do
  initial=$(fingerprint "$from" "$part")
  restored=$(fingerprint "$to" "$part")
  if test "$initial" != "$restored"; then
    echo "Different $part" >&2
    exit 1
  fi
  echo "OK $part"
done
