#!/bin/sh
# Container start. /data is the volume: repo cache (/data/repo), npm cache, state.json.
# The repo, npm and Codex run as the unprivileged `node` user (no access to this process's secrets).
set -e
mkdir -p /data/repo /data/npm-cache /data/tmp
rm -rf /data/tmp/codex-* /data/tmp/sbx-* /data/tmp/fix-*.patch
chown node:node /data/repo /data/npm-cache /data/tmp
chmod 711 /data
exec node src/server.js
