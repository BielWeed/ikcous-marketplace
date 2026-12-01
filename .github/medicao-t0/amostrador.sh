#!/usr/bin/env bash
# Amostrador da medição T0 (01/12/2026): a cada 0,5 s grava UMA linha com
#   epoch_s  cpu_ocupada_jiffies  cpu_total_jiffies  MemAvailable_kB
#   system.slice_memory.current_B  pressao_cpu_some_total_us
#   conteineres_vivos  memoria_dos_conteineres_B
# Só builtins do bash (read, glob) no laço, para o próprio instrumento não
# pesar na CPU que ele mede. Roda até levar SIGTERM.
set -u
saida="$1"
shopt -s nullglob
cg=/sys/fs/cgroup/system.slice
while :; do
  read -r _ u n s i w q sq st _ < /proc/stat
  ocupada=$((u + n + s + q + sq + st))
  total=$((ocupada + i + w))
  mem=0
  while read -r k v _; do
    if [ "$k" = "MemAvailable:" ]; then mem=$v; break; fi
  done < /proc/meminfo
  sys=0
  [ -r "$cg/memory.current" ] && read -r sys < "$cg/memory.current"
  psi=0
  if [ -r /proc/pressure/cpu ]; then
    read -r _ _ _ _ tot < /proc/pressure/cpu
    psi=${tot#total=}
  fi
  vivos=0
  memc=0
  for d in "$cg"/docker-*.scope; do
    vivos=$((vivos + 1))
    if [ -r "$d/memory.current" ]; then
      read -r m < "$d/memory.current" || m=0
      memc=$((memc + m))
    fi
  done
  printf '%s %s %s %s %s %s %s %s\n' "$EPOCHREALTIME" "$ocupada" "$total" "$mem" "$sys" "$psi" "$vivos" "$memc" >> "$saida"
  sleep 0.5
done
