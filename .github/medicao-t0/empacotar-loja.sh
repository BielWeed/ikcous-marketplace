#!/usr/bin/env bash
# Empacota as functions de UMA loja como o `supabase functions deploy <nome>`
# da CLI 3.0.0 faz no caminho Docker (o padrão; --use-docker=true), SEM a
# parte que fala com a Supabase (listar o que está no ar e subir o bundle).
#
# Fonte de cada passo (supabase/cli @ v3.0.0):
#   apps/cli/src/shared/functions/deploy.ts  bundleFunctionWithDocker
#     - pasta de saída temporária em <workdir>/supabase/.temp/.supabase-output-<slug>-*,
#       chmod 0777 (Linux)
#     - docker image inspect (imagem resolvida por função), docker network
#       inspect, docker volume create (ensureDockerNetwork/ensureDockerNamedVolume)
#     - docker run --rm -v <vol>:/root/.cache/deno:rw -v <functions>:<functions>:ro
#       -v <saida>:<saida>:rw --network supabase_network_<id>
#       --add-host host.docker.internal:host-gateway -e DENO_NO_PACKAGE_JSON=1
#       -w <workdir> --label ... <edge-runtime> bundle --entrypoint ... --output ...
#     - brotli qualidade 6 do eszip + sha256 no processo da CLI (Node)
#   apps/cli/src/shared/functions/functions-docker.ts  buildFunctionsDockerRunArgs
#   apps/cli/src/shared/services/Dockerfile  FROM supabase/edge-runtime:v1.77.9
# Uma function por vez, como o publicar-functions.yml (um nome por chamada).
#
# Uso: empacotar-loja.sh <workdir> <saida.tsv> <log> <slug>...
# TSV: slug  codigo_de_saida  ms_total  ms_docker_run  bytes_eszip  bytes_brotli
set -u
workdir="$1"; tsv="$2"; log="$3"; shift 3
aqui="$(cd "$(dirname "$0")" && pwd)"
: "${IMAGEM:?}" "${PROJETO_ID:?}"
rede="supabase_network_${PROJETO_ID}"
volume="supabase_edge_runtime_${PROJETO_ID}"
fdir="$workdir/supabase/functions"
temp="$workdir/supabase/.temp"
mkdir -p "$temp"
falhou=0
ms() { local us="${EPOCHREALTIME//[.,]/}"; echo $(( 10#$us / 1000 )); }
for slug in "$@"; do
  t0=$(ms)
  saida="$(mktemp -d "$temp/.supabase-output-$slug-XXXXXX")"
  chmod 0777 "$saida"
  docker image inspect "$IMAGEM" > /dev/null 2>&1
  docker network inspect "$rede" > /dev/null 2>&1
  docker volume create --label "com.supabase.cli.project=$PROJETO_ID" \
    --label "com.docker.compose.project=$PROJETO_ID" "$volume" > /dev/null 2>&1
  t1=$(ms)
  docker run --rm \
    -v "$volume:/root/.cache/deno:rw" \
    -v "$fdir:$fdir:ro" \
    -v "$saida:$saida:rw" \
    --network "$rede" \
    --add-host host.docker.internal:host-gateway \
    -e DENO_NO_PACKAGE_JSON=1 \
    -w "$workdir" \
    --label "com.supabase.cli.project=$PROJETO_ID" \
    --label "com.docker.compose.project=$PROJETO_ID" \
    "$IMAGEM" bundle --entrypoint "$fdir/$slug/index.ts" --output "$saida/output.eszip" \
    >> "$log" 2>&1
  rc=$?
  t2=$(ms)
  be=0; bb=0
  if [ "$rc" -eq 0 ]; then
    if read -r be bb < <(node "$aqui/comprimir.cjs" "$saida/output.eszip"); then :; else rc=90; fi
  fi
  t3=$(ms)
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$slug" "$rc" "$((t3 - t0))" "$((t2 - t1))" "$be" "$bb" >> "$tsv"
  [ "$rc" -eq 0 ] || falhou=1
  rm -rf "$saida"
done
exit "$falhou"
