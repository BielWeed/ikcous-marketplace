"""Resumo da medição T0: uma linha por cenário, em Markdown e em JSON.

Uso: python3 resumo.py <pasta de resultados> <ncpu> <clk_tck>
Só lê os arquivos que medir-cenario.sh gravou; nada de rede.
"""
import glob
import json
import os
import re
import statistics
import sys

pasta, ncpu, clk = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])


def meta(nome):
    d = {}
    with open(os.path.join(pasta, f"meta-{nome}.txt"), encoding="utf-8") as f:
        for linha in f:
            k, _, v = linha.rstrip("\n").partition("=")
            d[k] = v
    return d


def amostras(nome):
    linhas = []
    with open(os.path.join(pasta, f"amostras-{nome}.txt"), encoding="utf-8") as f:
        for linha in f:
            p = linha.split()
            if len(p) != 8:
                continue
            linhas.append([float(p[0].replace(",", "."))] + [int(x) for x in p[1:]])
    return linhas


def tempo_v(arq):
    d = {}
    with open(arq, encoding="utf-8") as f:
        for linha in f:
            linha = linha.strip()
            if ":" not in linha:
                continue
            k, _, v = linha.rpartition(": ")
            d[k] = v
    return d


def pct(xs, p):
    if not xs:
        return None
    s = sorted(xs)
    k = max(0, min(len(s) - 1, round(p / 100 * (len(s) - 1))))
    return s[k]


cenarios = []
for arq in sorted(glob.glob(os.path.join(pasta, "meta-*.txt")), key=os.path.getmtime):
    nome = re.match(r"meta-(.+)\.txt$", os.path.basename(arq)).group(1)
    m = meta(nome)
    ini, fim = float(m["inicio"].replace(",", ".")), float(m["fim"].replace(",", "."))
    parede = fim - ini
    cpu_s = (int(m["cpu_depois"]) - int(m["cpu_antes"])) / clk
    a = amostras(nome)
    base = [x for x in a if x[0] < ini]
    durante = [x for x in a if ini <= x[0] <= fim]
    mem_base = base[-1][3] if base else (a[0][3] if a else 0)
    mem_min = min((x[3] for x in durante), default=mem_base)
    sys_max = max((x[4] for x in durante), default=0)
    sys_base = base[-1][4] if base else 0
    psi_ini = base[-1][5] if base else (durante[0][5] if durante else 0)
    psi_fim = durante[-1][5] if durante else psi_ini
    vivos_max = max((x[6] for x in durante), default=0)
    memc_max = max((x[7] for x in durante), default=0)
    # CPU ocupada por intervalo de amostra (para o pico de uso)
    util = []
    for x0, x1 in zip(durante, durante[1:]):
        dt = x1[2] - x0[2]
        if dt > 0:
            util.append(100.0 * (x1[1] - x0[1]) / dt)
    fns = []
    for tsv in glob.glob(os.path.join(pasta, f"funcoes-{nome}-*.tsv")):
        with open(tsv, encoding="utf-8") as f:
            for linha in f:
                p = linha.rstrip("\n").split("\t")
                if len(p) == 6:
                    fns.append({"slug": p[0], "rc": int(p[1]), "ms": int(p[2]),
                                "ms_run": int(p[3]), "eszip": int(p[4]), "br": int(p[5])})
    lojas = []
    host_cpu = 0.0
    rss_max = 0
    for t in sorted(glob.glob(os.path.join(pasta, f"tempo-{nome}-*.txt"))):
        d = tempo_v(t)
        u = float(d.get("User time (seconds)", 0))
        s = float(d.get("System time (seconds)", 0))
        host_cpu += u + s
        rss_max = max(rss_max, int(d.get("Maximum resident set size (kbytes)", 0)))
        el = d.get("Elapsed (wall clock) time (h:mm:ss or m:ss)", "0:0")
        partes = [float(x) for x in el.split(":")]
        seg = 0.0
        for x in partes:
            seg = seg * 60 + x
        lojas.append(seg)
    ok = [f["ms"] for f in fns if f["rc"] == 0]
    cen = {
        "nome": nome,
        "n": int(m["n"]),
        "modo": m["modo"],
        "parede_s": round(parede, 1),
        "loja_s_mediana": round(statistics.median(lojas), 1) if lojas else None,
        "loja_s_max": round(max(lojas), 1) if lojas else None,
        "cpu_s_sistema": round(cpu_s, 1),
        "cpu_media_pct_de_todos_os_nucleos": round(100 * cpu_s / (parede * ncpu), 1) if parede else None,
        "cpu_pico_pct_amostra": round(max(util), 1) if util else None,
        "cpu_s_processo_da_loja": round(host_cpu, 1),
        "pressao_cpu_some_pct": round(100 * (psi_fim - psi_ini) / 1e6 / parede, 1) if parede else None,
        "mem_disponivel_base_mb": round(mem_base / 1024),
        "mem_disponivel_min_mb": round(mem_min / 1024),
        "mem_pico_extra_mb": round((mem_base - mem_min) / 1024),
        "mem_conteineres_pico_mb": round(memc_max / 1048576),
        "system_slice_pico_extra_mb": round((sys_max - sys_base) / 1048576) if sys_base else None,
        "conteineres_simultaneos_max": vivos_max,
        "rss_max_processo_loja_mb": round(rss_max / 1024),
        "functions": len(fns),
        "functions_falhas": sum(1 for f in fns if f["rc"] != 0),
        "lojas_falhas": int(m.get("falhas_loja", 0)),
        "fn_ms_mediana": round(statistics.median(ok)) if ok else None,
        "fn_ms_p90": pct(ok, 90),
        "fn_ms_max": max(ok) if ok else None,
        "codigos_de_falha": sorted({f["rc"] for f in fns if f["rc"] != 0}),
    }
    if nome.startswith("m1") or nome.startswith("c1"):
        cen["tamanhos"] = {f["slug"]: [f["eszip"], f["br"]] for f in fns}
    cenarios.append(cen)

with open(os.path.join(pasta, "resumo.json"), "w", encoding="utf-8") as f:
    json.dump(cenarios, f, ensure_ascii=False, indent=1)

cab = ("| cenário | N | cache | parede (s) | loja mediana/máx (s) | CPU sistema (s) | CPU média % (de "
       f"{ncpu} núcleos) | pico CPU % | espera por CPU % | mem. extra pico (MB) | mem. contêineres pico (MB) "
       "| contêineres juntos | fn mediana/p90/máx (ms) | falhas fn/lojas |")
print(cab)
print("|" + "---|" * (cab.count("|") - 1))
for c in cenarios:
    print(f"| {c['nome']} | {c['n']} | {c['modo']} | {c['parede_s']} | {c['loja_s_mediana']}/{c['loja_s_max']} "
          f"| {c['cpu_s_sistema']} | {c['cpu_media_pct_de_todos_os_nucleos']} | {c['cpu_pico_pct_amostra']} "
          f"| {c['pressao_cpu_some_pct']} | {c['mem_pico_extra_mb']} | {c['mem_conteineres_pico_mb']} "
          f"| {c['conteineres_simultaneos_max']} | {c['fn_ms_mediana']}/{c['fn_ms_p90']}/{c['fn_ms_max']} "
          f"| {c['functions_falhas']}/{c['lojas_falhas']} |")
for c in cenarios:
    if "tamanhos" in c:
        print(f"\nTamanhos ({c['nome']}): eszip/brotli em bytes: {json.dumps(c['tamanhos'])}")
