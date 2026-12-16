#!/bin/sh
# The deploy key's forced command on the server (docs/DEPLOY.md, "Install the gate and restrict the
# key"). sshd runs it for every connection the key makes, whatever command the client asked for, with
# that command in SSH_ORIGINAL_COMMAND. It runs only the operations below, on the release folders under the root it
# is given, and refuses anything else, so the key can do nothing on the account but deploy:
#
#   restrict,from="<addresses>",command="/bin/sh <root>/deploy-gate.sh <root> [php]" ssh-ed25519 <key> <name>
#
# The layout under the root, for each target (site, backend):
#
#   <target>/releases/<id>/  a release, uploaded once into a new folder
#   <target>/sealed/<id>     written once the release's checksums matched the deploy's own
#   <target>/current         a link to releases/<id>: what the web server serves
#   <target>/previous        a link to the release current pointed at before the last switch
#   backend/shared/          .env, storage/ and public/uploads, linked into every backend release
#
# A token of the command may hold only letters, digits and ._,=/- and each is checked again here
# against the patterns the deploy uses (scripts/deploy/validate.ts), so nothing the client sends is
# read by a shell. It needs GNU coreutils (mv -T, sha256sum, readlink), as Linux hosts have.
set -eu
umask 022
# Blanks split the command: a space, a tab and a newline (the x keeps the newline from $()).
IFS=$(printf ' \t\nx')
IFS=${IFS%x}

refuse() {
  printf 'deploy-gate: %s\n' "$1" >&2
  exit 64
}

[ $# -ge 1 ] || refuse "usage: deploy-gate.sh <root> [php]"
ROOT=$1
PHP=${2:-php}
case $ROOT in
  /*) ;;
  *) refuse "the root must be an absolute path" ;;
esac
[ -d "$ROOT" ] || refuse "the root is not a folder"

set -f
# shellcheck disable=SC2086 # split into plain tokens on blanks, with globbing off
set -- ${SSH_ORIGINAL_COMMAND:-}
[ $# -gt 0 ] || refuse "no command was given"
for token do
  case $token in
    *[!A-Za-z0-9._,=/-]*) refuse "a command may hold only letters, digits and ._,=/-" ;;
  esac
done

is_id() {
  case $1 in
    [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) return 0 ;;
  esac
  return 1
}

need_id() {
  is_id "$1" || refuse "not a release id: $1"
}

need_target() {
  case $1 in
    site | backend) ;;
    *) refuse "not a target (site or backend): $1" ;;
  esac
}

need_count() {
  [ "$1" -eq "$2" ] || refuse "wrong number of arguments for $3"
}

# The release a link points at, or nothing.
link_id() {
  if [ -L "$1" ]; then
    link=$(readlink "$1")
    case $link in
      releases/*) if is_id "${link#releases/}"; then printf '%s\n' "${link#releases/}"; fi ;;
    esac
  fi
  return 0
}

need_sealed() {
  [ -d "$ROOT/$1/releases/$2" ] && [ -f "$ROOT/$1/sealed/$2" ] ||
    refuse "$1 release $2 is not uploaded and sealed"
}

need_not_live() {
  [ "$2" != "$(link_id "$ROOT/$1/current")" ] || refuse "$1 release $2 is current"
  [ "$2" != "$(link_id "$ROOT/$1/previous")" ] || refuse "$1 release $2 is previous"
}

# Points a link at a release in one rename, so a request finds the old release or the new one.
point() {
  ln -sfn "releases/$2" "$1.new"
  mv -T "$1.new" "$1"
}

verb=$1
shift
case $verb in
  status)
    need_count $# 1 status
    need_target "$1"
    current=$(link_id "$ROOT/$1/current")
    previous=$(link_id "$ROOT/$1/previous")
    [ -z "$current" ] || printf 'current %s\n' "$current"
    [ -z "$previous" ] || printf 'previous %s\n' "$previous"
    if [ -d "$ROOT/$1/releases" ]; then
      for id in $(ls -1A "$ROOT/$1/releases"); do
        is_id "$id" || continue
        if [ -f "$ROOT/$1/sealed/$id" ]; then state=sealed; else state=unsealed; fi
        printf 'release %s %s\n' "$id" "$state"
      done
    fi
    ;;
  init)
    need_count $# 1 init
    need_target "$1"
    mkdir -p "$ROOT/$1/releases" "$ROOT/$1/sealed"
    if [ "$1" = backend ]; then
      shared=$ROOT/backend/shared
      mkdir -p "$shared/storage/app/public" "$shared/storage/framework/cache/data" \
        "$shared/storage/framework/sessions" "$shared/storage/framework/views" \
        "$shared/storage/logs" "$shared/public/uploads"
    fi
    ;;
  prepare)
    need_count $# 2 prepare
    need_target "$1"
    need_id "$2"
    need_not_live "$1" "$2"
    [ -d "$ROOT/$1/releases" ] || refuse "run init $1 first"
    rm -f "$ROOT/$1/sealed/$2"
    mkdir -p "$ROOT/$1/releases/$2"
    ;;
  checksums)
    need_count $# 2 checksums
    need_target "$1"
    need_id "$2"
    [ -d "$ROOT/$1/releases/$2" ] || refuse "$1 release $2 does not exist"
    cd "$ROOT/$1/releases/$2"
    find . -type f -exec sha256sum {} +
    find . -type l -exec printf 'link %s\n' {} +
    ;;
  seal)
    need_count $# 2 seal
    need_target "$1"
    need_id "$2"
    [ -d "$ROOT/$1/releases/$2" ] || refuse "$1 release $2 does not exist"
    : >"$ROOT/$1/sealed/$2"
    ;;
  link-shared)
    need_count $# 1 link-shared
    need_id "$1"
    need_sealed backend "$1"
    shared=$ROOT/backend/shared
    [ -f "$shared/.env" ] || refuse "backend/shared/.env is missing: write the production settings there first"
    for path in .env storage public/uploads; do
      [ -e "$shared/$path" ] || refuse "backend/shared/$path is missing: run init backend"
      release_path=$ROOT/backend/releases/$1/$path
      rm -rf "$release_path"
      mkdir -p "$(dirname "$release_path")"
      ln -s "$shared/$path" "$release_path"
    done
    ;;
  artisan)
    need_count $# 2 artisan
    need_id "$1"
    need_sealed backend "$1"
    cd "$ROOT/backend/releases/$1"
    case $2 in
      deployment-check) exec "$PHP" artisan identgineer:deployment-check --no-interaction ;;
      migrations-pending) exec "$PHP" artisan migrate:status --pending=2 --no-interaction ;;
      backup-database) exec "$PHP" artisan identgineer:backup-database "$1" --no-interaction ;;
      down) exec "$PHP" artisan down --retry=60 --no-interaction ;;
      migrate) exec "$PHP" artisan migrate --force --no-interaction ;;
      optimize) exec "$PHP" artisan optimize --no-interaction ;;
      storage-link) exec "$PHP" artisan storage:link --no-interaction ;;
      up) exec "$PHP" artisan up --no-interaction ;;
      *) refuse "not an Artisan task the deploy runs: $2" ;;
    esac
    ;;
  switch)
    need_count $# 2 switch
    need_target "$1"
    need_id "$2"
    need_sealed "$1" "$2"
    current=$(link_id "$ROOT/$1/current")
    if [ "$current" != "$2" ]; then
      [ -z "$current" ] || point "$ROOT/$1/previous" "$current"
      point "$ROOT/$1/current" "$2"
    fi
    printf 'current %s\n' "$2"
    ;;
  revert)
    [ $# -eq 2 ] || [ $# -eq 3 ] || refuse "wrong number of arguments for revert"
    need_target "$1"
    need_id "$2"
    need_sealed "$1" "$2"
    if [ $# -eq 3 ]; then
      need_id "$3"
      need_sealed "$1" "$3"
      point "$ROOT/$1/previous" "$3"
    else
      rm -f "$ROOT/$1/previous"
    fi
    point "$ROOT/$1/current" "$2"
    printf 'current %s\n' "$2"
    ;;
  remove)
    need_count $# 2 remove
    need_target "$1"
    need_id "$2"
    need_not_live "$1" "$2"
    rm -rf "$ROOT/$1/releases/$2" "$ROOT/$1/sealed/$2"
    ;;
  rsync)
    # An upload into a prepared release, and nothing else: the receiving end of
    # `rsync --recursive --times`, with no option of its own and no download (--sender).
    need_count $# 4 rsync
    [ "$1" = --server ] || refuse "rsync may only receive an upload"
    case $2 in
      -*[!A-Za-z.]* | --*) refuse "rsync may not take the option $2" ;;
      -?*) ;;
      *) refuse "rsync may not take $2" ;;
    esac
    [ "$3" = . ] || refuse "rsync may not take $3"
    target=${4%%/*}
    rest=${4#*/}
    id=${rest#releases/}
    id=${id%/}
    need_target "$target"
    need_id "$id"
    [ "$4" = "$target/releases/$id/" ] || refuse "rsync may only upload into a release folder"
    [ -d "$ROOT/$target/releases/$id" ] || refuse "prepare $target $id first"
    [ ! -e "$ROOT/$target/sealed/$id" ] || refuse "$target release $id is sealed"
    if command -v rrsync >/dev/null 2>&1; then
      exec rrsync -wo -no-del "$ROOT"
    fi
    cd "$ROOT"
    exec rsync --server "$2" . "$4"
    ;;
  *)
    refuse "not an operation of the deploy: $verb"
    ;;
esac
