#!/bin/sh
# Volumes on container platforms are often mounted owned by root. Starting as root, give the
# app user the sample folder, then drop privileges: the Node process never runs as root.
set -e
if [ "$(id -u)" = "0" ]; then
	dir="${STORAGE_DIR:-/samples}"
	mkdir -p "$dir"
	# only the top-level folder; existing sample files keep the owner they were written with
	chown node:node "$dir" 2>/dev/null || echo "entrypoint: could not chown $dir" >&2
	exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
