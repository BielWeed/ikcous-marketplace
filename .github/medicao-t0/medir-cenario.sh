#!/usr/bin/env bash
# Um cenário da medição T0: N lojas empacotando AO MESMO TEMPO o MESMO SHA,
# cada uma na sua pasta (o --workdir próprio que a T3 vai usar).
#
# Uso: medir-cenario.sh <nome> <N> <frio|morno>
#   frio  = apaga e recria o volume do cache do Deno antes (como num runner
#           novo: a primeira loja baixa as dependências de esm.sh/deno.land/jsr)
#   morno = cache já preenchido pelo cenário anterior (como da 2ª loja em diante)
# Grava em $RESULTADOS: meta-<nome>.txt, amostras-<nome>.txt, tempo-<nome>-<i>.txt
# (/usr/bin/time -v do processo da loja: docker CLI + brotli; o contêiner roda
# sob o dockerd e entra só na CPU do sistema, medida pelo amostrador),
# funcoes-<nome>-<i>.tsv e log-<nome>-<i>.txt.
set -u
nome="$1"; n="$2"; modo="$3"
aqui="$(cd "$(dirname "$0")" && pwd)"
: "${RESULTADOS:?}" "${IMAGEM:?}" "${PROJETO_ID:?}" "${FUNCOES:?}"
volume="supabase_edge_runtime_${PROJETO_ID}"
if [ "$modo" = "frio" ]; then
  docker volume rm -f "$volume" > /dev/null
fi
docker volume create --label "com.supabase.cli.project=$PROJETO_ID" \
  --label "com.docker.compose.project=$PROJETO_ID" "$volume" > /dev/null

# As N pastas, cópias do MESMO checkout (o mesmo SHA), fora do repositório.
base="$RUNNER_TEMP/lojas-$nome"
rm -rf "$base"
for i in $(seq 1 "$n"); do
  mkdir -p "$base/loja-$i/supabase"
  cp -r supabase/functions supabase/config.toml "$base/loja-$i/supabase/"
done

amostras="$RESULTADOS/amostras-$nome.txt"
: > "$amostras"
bash "$aqui/amostrador.sh" "$amostras" &
pid_amostrador=$!
sleep 2  # linha de base antes de começar

read -r _ u nn s i w q sq st _ < /proc/stat
cpu_antes=$((u + nn + s + q + sq + st))
inicio="$EPOCHREALTIME"
pids=()
for i in $(seq 1 "$n"); do
  # shellcheck disable=SC2086
  /usr/bin/time -v -o "$RESULTADOS/tempo-$nome-$i.txt" \
    bash "$aqui/empacotar-loja.sh" "$base/loja-$i" \
    "$RESULTADOS/funcoes-$nome-$i.tsv" "$RESULTADOS/log-$nome-$i.txt" $FUNCOES &
  pids+=("$!")
done
falhas_loja=0
for p in "${pids[@]}"; do
  wait "$p" || falhas_loja=$((falhas_loja + 1))
done
fim="$EPOCHREALTIME"
read -r _ u nn s i w q sq st _ < /proc/stat
cpu_depois=$((u + nn + s + q + sq + st))
sleep 1
kill "$pid_amostrador" 2> /dev/null
wait "$pid_amostrador" 2> /dev/null

{
  echo "nome=$nome"
  echo "n=$n"
  echo "modo=$modo"
  echo "inicio=$inicio"
  echo "fim=$fim"
  echo "cpu_antes=$cpu_antes"
  echo "cpu_depois=$cpu_depois"
  echo "falhas_loja=$falhas_loja"
  echo "funcoes=$FUNCOES"
} > "$RESULTADOS/meta-$nome.txt"
rm -rf "$base"
falhas_fn=$(cat "$RESULTADOS"/funcoes-"$nome"-*.tsv 2> /dev/null | awk -F'\t' '$2 != 0' | wc -l)
echo "cenario $nome: N=$n $modo, parede $(awk "BEGIN{print $fim - $inicio}") s, lojas com falha $falhas_loja, functions com falha $falhas_fn"
