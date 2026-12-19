#!/bin/sh
# Servidor de testes do CareClock neste Mac. Só dados fictícios.
#   sh supabase/local.sh start | stop | reset | test | status | publish <catalogo.json>
set -e
cd "$(dirname "$0")/.."
export DOCKER_HOST="unix://$HOME/.colima/careclock/docker.sock"
# Configuração própria do Docker: a do usuário pode apontar para um programa de senhas que não existe.
export DOCKER_CONFIG="${TMPDIR:-/tmp}/careclock-docker"
mkdir -p "$DOCKER_CONFIG"
[ -f "$DOCKER_CONFIG/config.json" ] || echo '{}' > "$DOCKER_CONFIG/config.json"

case "$1" in
  start)
    colima status careclock >/dev/null 2>&1 || colima start careclock --activate=false --cpu 2 --memory 3 --disk 20
    npx supabase start ;;
  stop) npx supabase stop; colima stop careclock ;;
  reset) npx supabase db reset --local ;;
  test) shift; node --test --test-concurrency=1 "${@:-supabase/tests/*.test.mjs}" ;;
  status) npx supabase status ;;
  publish) shift; node scripts/catalog/publish.mjs --local "$@" ;;
  *) sed -n '2,3p' "$0"; exit 1 ;;
esac
