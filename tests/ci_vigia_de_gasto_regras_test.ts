// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e de refs/dias montados no próprio arquivo, nunca de entrada externa. */
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T1: as REGRAS de alarme, em
 * função pura (`scripts/ci/vigia-de-gasto/regras.mjs`). O desenho está em
 * DESENHO-VIGIA-DE-GASTO-SUPABASE-02-12.md (seções 2 e 4).
 *
 * O dono desligou o teto de gasto (Spend Cap) da org "IKCOUS Lojas"; este vigia
 * é a rede de segurança. Estes testes medem as quatro regras SEM rede:
 *   1. dinheiro: extra estimado da org no ciclo > US$ 2 x N lojas = VERMELHO;
 *      > US$ 1 x N = AMARELO (as duas comparações são ESTRITAS, em centavos);
 *   2. ritmo: saída de ontem > o maior entre 3 x a mediana dos 14 dias
 *      anteriores e 10 GB = VERMELHO; ou a projeção do ciclo passa do limite;
 *   3. adicional pago inesperado (qualquer coisa fora da computação esperada);
 *   4. vigia cego (401/403/429/5xx, dia sem dado, projeto sem registro...):
 *      silêncio nunca vale como "tudo bem".
 *
 * ESTRUTURA: cada comportamento é um CASO nomeado, que recebe o módulo. O módulo
 * de verdade roda todos como testes. Os MUTANTES (cópia do módulo com um defeito
 * plantado em cada limite) rodam os mesmos casos, e o caso CERTO tem de falhar:
 * um mutante que só cai em outro caso não prova que ESTE limite é testado.
 */
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const MODULO = join(RAIZ, "scripts/ci/vigia-de-gasto/regras.mjs");
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };

const GB = 1e9;
// Refs INVENTADOS (20 letras, o formato de um ref do Supabase).
const A = "aaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbb";
const C = "cccccccccccccccccccc";
const D = "dddddddddddddddddddd";
const E = "eeeeeeeeeeeeeeeeeeee";

const reg = (semCache = 0, comCache = 0, funcoes = 0) => ({
  bytesSemCache: semCache,
  bytesComCache: comCache,
  funcoes,
});
const MICRO = {
  tipo: "compute_instance",
  id: "ci_micro",
  nome: "Micro",
  preco: {
    tipo: "usage",
    intervalo: "hourly",
    valor: 0.01344,
    descricao: "Micro",
  },
};
const PITR = {
  tipo: "pitr",
  id: "pitr_7",
  nome: "PITR 7 dias",
  preco: {
    tipo: "fixed",
    intervalo: "monthly",
    valor: 100,
    descricao: "PITR 7 dias",
  },
};

/** Dias "AAAA-MM-DD" de `de` a `ate` (inclusive), cada um com `lojas(dia)`. */
function dias(de, ate, lojas) {
  const out = {};
  let ms = Date.parse(`${de}T00:00:00Z`);
  const fim = Date.parse(`${ate}T00:00:00Z`);
  for (; ms <= fim; ms += 86400000) {
    const d = new Date(ms).toISOString().slice(0, 10);
    out[d] = { lojas: lojas(d) };
  }
  return out;
}
const todas = (refs, fn) => Object.fromEntries(refs.map((r) => [r, fn(r)]));

/** Cenário saudável: hoje 11/12/2026, de 20/11 a 10/12 com `gbPorDia` sem cache. */
function saudavel({ refs = [A], gbPorDia = 1, desde = "2026-11-20" } = {}) {
  return {
    hoje: "2026-12-11",
    estado: {
      dias: dias("2026-11-20", "2026-12-10", () =>
        todas(refs, () => reg(gbPorDia * GB)),
      ),
    },
    projetos: refs.map((ref) => ({ ref })),
    adicionais: todas(refs, () => [MICRO]),
    falhas: [],
    desde,
  };
}
/** Fim de ciclo: hoje 01/01/2027, o ciclo de dezembro inteiro (31 dias). */
function fimDeDezembro({ funcoes = 0, refs = [A], ...resto } = {}) {
  return {
    hoje: "2027-01-01",
    estado: {
      dias: dias("2026-12-01", "2026-12-31", (d) =>
        todas(refs, (r) =>
          reg(0, 0, r === refs[0] && d === "2026-12-31" ? funcoes : 0),
        ),
      ),
    },
    projetos: refs.map((ref) => ({ ref })),
    adicionais: todas(refs, () => [MICRO]),
    falhas: [],
    ...resto,
  };
}
/** Chamadas de função que custam `usd` acima da cota (US$ 2 por milhão, cota de 2 milhões). */
const funcoesParaUsd = (usd) => 2_000_000 + Math.round((usd / 2) * 1_000_000);
/** Novembro (30 dias), hoje 11/11: `funcoesPorDia` nos 10 dias fechados. */
function meioDeNovembro(funcoesPorDia, refs = [A]) {
  return {
    hoje: "2026-11-11",
    estado: {
      dias: dias("2026-11-01", "2026-11-10", () =>
        todas(refs, (r) => reg(0, 0, r === refs[0] ? funcoesPorDia : 0)),
      ),
    },
    projetos: refs.map((ref) => ({ ref })),
    adicionais: todas(refs, () => [MICRO]),
    falhas: [],
  };
}
const regra = (r, nome) => r.alarmes.filter((a) => a.regra === nome);
const temPico = (r) =>
  r.alarmes.some((a) => a.regra === "ritmo" && a.motivo === "pico");
const nomes = (r) =>
  r.alarmes.map((a) => `${a.regra}/${a.motivo ?? a.nivel}`).join();

// ---------- os casos ----------

const CASOS = [];
const caso = (nome, fn) => CASOS.push([nome, fn]);

const SEM_USO = {
  saidaSemCacheBytes: 0,
  saidaComCacheBytes: 0,
  funcoes: 0,
  usuariosAtivos: 0,
  storageBytes: 0,
  discoGbPorLoja: [8],
};

caso("extra: nada acima da cota custa zero", ({ calcularExtra }) => {
  assertEquals(calcularExtra(SEM_USO).totalUsd, 0);
});
caso(
  "extra: saída sem cache, 250 GB de cota e US$ 0,09 por GB",
  ({ calcularExtra }) => {
    const so = (n) =>
      calcularExtra({ ...SEM_USO, saidaSemCacheBytes: n }).totalUsd;
    assertEquals(so(250 * GB), 0, "exatamente na cota não cobra");
    assertEquals(so(300 * GB), 4.5);
  },
);
caso(
  "extra: saída com cache, 250 GB de cota e US$ 0,03 por GB",
  ({ calcularExtra }) => {
    assertEquals(
      calcularExtra({ ...SEM_USO, saidaComCacheBytes: 300 * GB }).totalUsd,
      1.5,
    );
    assertEquals(
      calcularExtra({ ...SEM_USO, saidaComCacheBytes: 250 * GB }).totalUsd,
      0,
    );
  },
);
caso(
  "extra: a cota de cache e a de sem cache são separadas",
  ({ calcularExtra }) => {
    const r = calcularExtra({
      ...SEM_USO,
      saidaSemCacheBytes: 200 * GB,
      saidaComCacheBytes: 200 * GB,
    });
    assertEquals(
      r.totalUsd,
      0,
      "200 + 200 não passa de nenhuma das duas cotas de 250",
    );
  },
);
caso(
  "extra: funções, 2 milhões de cota e US$ 2 por milhão",
  ({ calcularExtra }) => {
    assertEquals(calcularExtra({ ...SEM_USO, funcoes: 3_000_000 }).totalUsd, 2);
    assertEquals(calcularExtra({ ...SEM_USO, funcoes: 2_000_000 }).totalUsd, 0);
  },
);
caso(
  "extra: usuários ativos, 100 mil de cota e US$ 0,00325 cada",
  ({ calcularExtra }) => {
    assertEquals(
      calcularExtra({ ...SEM_USO, usuariosAtivos: 110_000 }).totalUsd,
      32.5,
    );
    assertEquals(
      calcularExtra({ ...SEM_USO, usuariosAtivos: 100_000 }).totalUsd,
      0,
    );
  },
);
caso(
  "extra: armazenamento, 100 GB de cota e US$ 0,0213 por GB",
  ({ calcularExtra }) => {
    assertEquals(
      calcularExtra({ ...SEM_USO, storageBytes: 150 * GB }).totalUsd,
      1.065,
    );
  },
);
caso(
  "extra: disco só além de 8 GB POR LOJA, US$ 0,125 por GB",
  ({ calcularExtra }) => {
    assertEquals(
      calcularExtra({ ...SEM_USO, discoGbPorLoja: [10, 8, 5] }).totalUsd,
      0.25,
    );
    assertEquals(
      calcularExtra({ ...SEM_USO, discoGbPorLoja: [4, 4, 4] }).totalUsd,
      0,
      "12 GB somados em 3 lojas de 4 GB não passam de nenhuma cota por loja",
    );
  },
);
caso("extra: o fator de calibração multiplica o total", ({ calcularExtra }) => {
  const r = calcularExtra({ ...SEM_USO, funcoes: 3_000_000 }, { fator: 1.5 });
  assertEquals(r.totalUsd, 3);
});
caso(
  "extra: item sem medida é listado e não entra na conta",
  ({ calcularExtra }) => {
    const r = calcularExtra({
      ...SEM_USO,
      usuariosAtivos: null,
      storageBytes: null,
      discoGbPorLoja: null,
    });
    assertEquals(r.totalUsd, 0);
    for (const item of ["usuariosAtivos", "storage", "disco"]) {
      assert(
        r.naoMedidos.includes(item),
        `faltou listar ${item}: ${JSON.stringify(r.naoMedidos)}`,
      );
    }
  },
);
caso(
  "datas: somar dias, virar o mês e o ano, e o ciclo do mês",
  ({ somarDias, cicloDoMes }) => {
    assertEquals(somarDias("2026-12-31", 1), "2027-01-01");
    assertEquals(somarDias("2027-03-01", -1), "2027-02-28");
    assertEquals(cicloDoMes("2026-12-15"), {
      inicio: "2026-12-01",
      fim: "2027-01-01",
    });
    assertEquals(cicloDoMes("2026-11-30"), {
      inicio: "2026-11-01",
      fim: "2026-12-01",
    });
  },
);
caso("mediana: ímpar, par e vazio", ({ mediana }) => {
  assertEquals(mediana([5, 1, 3]), 3);
  assertEquals(mediana([4, 1, 3, 2]), 2.5);
  assertEquals(mediana([]), 0);
});

// --- regra 1: dinheiro (N = 1: amarelo acima de US$ 1, vermelho acima de US$ 2) ---

const dinheiro = (usd, extra) =>
  fimDeDezembro({ funcoes: funcoesParaUsd(usd), ...extra });

caso("dinheiro: cota nunca atingida é verde", ({ avaliar }) => {
  const r = avaliar(dinheiro(0));
  assertEquals(r.veredito, "verde");
  assertEquals(r.alarmes.length, 0);
});
caso("dinheiro: US$ 1,00 exato é verde e US$ 1,01 é amarelo", ({ avaliar }) => {
  assertEquals(avaliar(dinheiro(1)).veredito, "verde");
  assertEquals(avaliar(dinheiro(1.01)).veredito, "amarelo");
});
caso(
  "dinheiro: US$ 2,00 exato NÃO é vermelho (o limite é estrito)",
  ({ avaliar }) => {
    const r = avaliar(dinheiro(2));
    assertEquals(r.veredito, "amarelo");
    assertEquals(nomes(r), "dinheiro/amarelo");
  },
);
caso(
  "dinheiro: US$ 2,01 é vermelho e diz o extra e o limite",
  ({ avaliar }) => {
    const r = avaliar(dinheiro(2.01));
    assertEquals(r.veredito, "vermelho");
    const [a] = regra(r, "dinheiro");
    assertEquals(a.nivel, "vermelho");
    assertEquals(a.limiteUsd, 2);
    assertEquals(a.extraUsd, 2.01);
    assertEquals(a.nLojas, 1);
  },
);
caso(
  "dinheiro: o limite escala com as lojas (2 lojas = US$ 4 e US$ 2)",
  ({ avaliar }) => {
    const duas = (usd) => avaliar(dinheiro(usd, { refs: [A, B] }));
    assertEquals(duas(1.99).veredito, "verde");
    assertEquals(
      duas(2.01).veredito,
      "amarelo",
      "US$ 2,01 com 2 lojas ainda não passa de US$ 4",
    );
    assertEquals(duas(4).veredito, "amarelo");
    assertEquals(duas(4.01).veredito, "vermelho");
  },
);
caso(
  "dinheiro: o limite por loja pode ser informado (teste do alarme)",
  ({ avaliar }) => {
    assertEquals(
      avaliar(dinheiro(2.01, { limiteUsdPorLoja: 5 })).veredito,
      "verde",
    );
    assertEquals(
      avaliar(dinheiro(0, { limiteUsdPorLoja: -1 })).veredito,
      "vermelho",
      "limite negativo força o vermelho para provar que o aviso chega",
    );
  },
);
caso("dinheiro: o fator de calibração entra na estimativa", ({ avaliar }) => {
  const r = avaliar({ ...dinheiro(1.2), fatorDeCalibracao: 2 });
  assertEquals(r.veredito, "vermelho", "US$ 1,20 x 2 = US$ 2,40");
  assertEquals(
    avaliar({ ...dinheiro(1.2), fatorDeCalibracao: 1 }).veredito,
    "amarelo",
  );
});
caso(
  "dinheiro: a saída do ciclo soma com e sem cache e conta o dólar por item",
  ({ avaliar }) => {
    const e = fimDeDezembro();
    e.estado.dias["2026-12-31"] = {
      lojas: { [A]: reg(280 * GB, 280 * GB, 0) },
    };
    const r = avaliar(e);
    // (280-250) x 0,09 + (280-250) x 0,03 = 3,60
    assertEquals(r.extra.totalUsd, 3.6);
    assertEquals(r.veredito, "vermelho");
  },
);
caso(
  "dinheiro: aponta as 3 lojas que mais puxaram saída, da maior para a menor",
  ({ avaliar }) => {
    const e = fimDeDezembro({
      refs: [A, B, C, D, E],
      funcoes: funcoesParaUsd(10),
    });
    e.estado.dias["2026-12-31"].lojas[A] = reg(5 * GB, 0, funcoesParaUsd(10));
    e.estado.dias["2026-12-31"].lojas[B] = reg(9 * GB, 0, 0);
    e.estado.dias["2026-12-31"].lojas[C] = reg(1 * GB, 1 * GB, 0);
    e.estado.dias["2026-12-31"].lojas[D] = reg(7 * GB, 0, 0);
    const [a] = regra(avaliar(e), "dinheiro");
    assertEquals(
      a.culpadas.map((c) => c.ref),
      [B, D, A],
    );
    assertEquals(a.culpadas[0].bytes, 9 * GB);
  },
);

caso(
  "extra do ciclo: usuários, armazenamento e disco entram quando há medida",
  ({ avaliar }) => {
    const e = fimDeDezembro();
    e.estado.snapshots = {
      [A]: { usuariosAtivos: 110_000, storageBytes: 150 * GB },
    };
    e.projetos = [{ ref: A, discoGb: 10 }];
    const r = avaliar(e);
    // 32,5 (usuários) + 1,065 (armazenamento) + 0,25 (disco)
    assertEquals(r.extra.totalUsd, 33.815);
    assertEquals(r.extra.naoMedidos, []);
    assertEquals(r.veredito, "vermelho");
  },
);
caso(
  "extra do ciclo: sem medida semanal os três itens ficam em naoMedidos",
  ({ avaliar }) => {
    const r = avaliar(fimDeDezembro());
    assertEquals(r.extra.naoMedidos.sort(), [
      "disco",
      "storage",
      "usuariosAtivos",
    ]);
  },
);
caso(
  "extra do ciclo: medida de só parte das lojas não vale (fica não medido)",
  ({ avaliar }) => {
    const e = fimDeDezembro({ refs: [A, B] });
    e.estado.snapshots = { [A]: { usuariosAtivos: 999_999, storageBytes: 0 } };
    const r = avaliar(e);
    assertEquals(r.extra.totalUsd, 0);
    assert(r.extra.naoMedidos.includes("usuariosAtivos"));
  },
);

caso(
  "culpadas: empate desempata pelo ref e quem não puxou nada não aparece",
  ({ avaliar }) => {
    const e = fimDeDezembro({
      refs: [A, B, C, D],
      funcoes: funcoesParaUsd(10),
    });
    e.estado.dias["2026-12-31"].lojas[A] = reg(0, 0, funcoesParaUsd(10));
    e.estado.dias["2026-12-31"].lojas[B] = reg(3 * GB);
    e.estado.dias["2026-12-31"].lojas[C] = reg(3 * GB);
    e.estado.dias["2026-12-31"].lojas[D] = reg(0);
    const [a] = regra(avaliar(e), "dinheiro");
    assertEquals(
      a.culpadas.map((c) => c.ref),
      [B, C],
    );
  },
);

// --- regra 2a: o pico de saída de ontem ---

/** Histórico de `gbHistorico` GB por dia e ontem (10/12) com `ontemBytes`. */
function comPico(gbHistorico, ontemBytes) {
  const e = saudavel({ gbPorDia: gbHistorico });
  e.estado.dias["2026-12-10"] = { lojas: { [A]: reg(ontemBytes) } };
  return e;
}
caso(
  "pico: 10 GB exatos é o piso e não passa; 1 byte acima passa",
  ({ avaliar }) => {
    assertEquals(avaliar(comPico(1, 10 * GB)).veredito, "verde");
    const r = avaliar(comPico(1, 10 * GB + 1));
    assertEquals(r.veredito, "vermelho");
    assertEquals(nomes(r), "ritmo/pico");
  },
);
caso("pico: histórico zerado vale o piso de 10 GB", ({ avaliar }) => {
  assertEquals(avaliar(comPico(0, 10 * GB)).veredito, "verde");
  assertEquals(avaliar(comPico(0, 11 * GB)).veredito, "vermelho");
});
caso(
  "pico: o piso segura quando 3 x mediana é pequena (mediana 1 GB, ontem 9 GB)",
  ({ avaliar }) => {
    assertEquals(avaliar(comPico(1, 9 * GB)).veredito, "verde");
  },
);
caso("pico: 3 x a mediana exata não passa; acima passa", ({ avaliar }) => {
  assertEquals(avaliar(comPico(5, 15 * GB)).veredito, "verde");
  assertEquals(avaliar(comPico(5, 15 * GB + 1)).veredito, "vermelho");
  assertEquals(avaliar(comPico(5, 14 * GB)).veredito, "verde");
});
caso(
  "pico: o alarme traz saída de ontem, mediana e limiar em GB",
  ({ avaliar }) => {
    const [a] = regra(avaliar(comPico(5, 20 * GB)), "ritmo");
    assertEquals(a.saidaOntemGb, 20);
    assertEquals(a.medianaGb, 5);
    assertEquals(a.limiarGb, 15);
    assertEquals(
      a.culpadas.map((c) => c.ref),
      [A],
    );
  },
);
caso("pico: saída com cache e sem cache somam", ({ avaliar }) => {
  const e = saudavel();
  e.estado.dias["2026-12-10"] = { lojas: { [A]: reg(6 * GB, 5 * GB + 1) } };
  assertEquals(avaliar(e).veredito, "vermelho");
  e.estado.dias["2026-12-10"] = { lojas: { [A]: reg(5 * GB, 5 * GB) } };
  assertEquals(avaliar(e).veredito, "verde");
});
caso("pico: soma as lojas (a org inteira é o que sobe)", ({ avaliar }) => {
  const e = saudavel({ refs: [A, B], gbPorDia: 1 });
  e.estado.dias["2026-12-10"] = {
    lojas: { [A]: reg(6 * GB), [B]: reg(5 * GB + 1) },
  };
  assertEquals(avaliar(e).veredito, "vermelho");
});
caso("pico: a mediana segura contra um dia fora da curva", ({ avaliar }) => {
  const e = comPico(5, 16 * GB);
  e.estado.dias["2026-12-05"] = { lojas: { [A]: reg(500 * GB) } };
  assert(
    temPico(avaliar(e)),
    "um dia de 500 GB no histórico não pode subir a barra (mediana, não média)",
  );
});
caso(
  "pico: a janela é de 14 dias (o 15º dia antes de ontem fica de fora)",
  ({ avaliar }) => {
    // ontem = 10/12. Janela de 14 dias = 26/11 a 09/12. O 15º dia antes é 25/11.
    const e = comPico(0, 100 * GB);
    e.estado.dias["2026-11-25"] = { lojas: { [A]: reg(50 * GB) } };
    for (let d = 3; d <= 9; d++)
      e.estado.dias[`2026-12-0${d}`] = { lojas: { [A]: reg(50 * GB) } };
    // na janela: 7 dias de 50 GB e 7 de 0, mediana 25, limiar 75 GB: 100 GB passa.
    // Com 15 dias o 25/11 entraria, a mediana iria a 50 e o limiar a 150 GB.
    assert(temPico(avaliar(e)));
  },
);
caso("pico: o 14º dia antes de ontem ainda conta na janela", ({ avaliar }) => {
  // o 14º dia antes de ontem (10/12) é 26/11
  const e = comPico(0, 60 * GB);
  e.estado.dias["2026-11-26"] = { lojas: { [A]: reg(50 * GB) } };
  for (let d = 3; d <= 8; d++)
    e.estado.dias[`2026-12-0${d}`] = { lojas: { [A]: reg(50 * GB) } };
  // 7 dias de 50 GB e 7 de 0: mediana 25, limiar 75 GB, 60 GB não passa.
  // Com janela de 13 dias o 26/11 sairia, a mediana cairia a 0 e o limiar ao piso de 10 GB.
  assert(!temPico(avaliar(e)));
});
caso(
  "pico: dia furado no histórico não é inventado, e deixa o vigia cego",
  ({ avaliar }) => {
    const e = comPico(5, 16 * GB);
    Reflect.deleteProperty(e.estado.dias, "2026-12-04");
    const r = avaliar(e);
    assertEquals(r.veredito, "vermelho");
    assertEquals(regra(r, "cego").length, 1);
    assert(temPico(r), "o pico continua avaliado com o que há");
  },
);
caso(
  "pico: com menos de 14 dias de histórico, usa os que existem",
  ({ avaliar }) => {
    const e = {
      hoje: "2026-12-04",
      estado: {
        dias: {
          "2026-12-01": { lojas: { [A]: reg(2 * GB) } },
          "2026-12-02": { lojas: { [A]: reg(2 * GB) } },
          "2026-12-03": { lojas: { [A]: reg(12 * GB) } },
        },
      },
      projetos: [{ ref: A }],
      adicionais: { [A]: [MICRO] },
      falhas: [],
    };
    const r = avaliar(e);
    assertEquals(regra(r, "ritmo")[0]?.motivo, "pico");
    assertEquals(regra(r, "ritmo")[0].medianaGb, 2);
  },
);

// --- regra 2b: a projeção do ciclo ---

caso(
  "projeção: US$ 2,00 exatos projetados não passam; US$ 2,01 passam",
  ({ avaliar }) => {
    // 30 dias x 100 mil = 3 milhões de chamadas = US$ 2,00 acima da cota
    assertEquals(avaliar(meioDeNovembro(100_000)).veredito, "verde");
    const r = avaliar(meioDeNovembro(100_200));
    assertEquals(r.veredito, "vermelho");
    const [a] = regra(r, "ritmo");
    assertEquals(a.motivo, "projecao");
    assertEquals(a.diasQueFaltam, 20);
    assertEquals(a.limiteUsd, 2);
  },
);
caso("projeção: o limite escala com as lojas", ({ avaliar }) => {
  assertEquals(avaliar(meioDeNovembro(100_200, [A, B])).veredito, "verde");
});
caso(
  "projeção: usa a média dos ÚLTIMOS 3 dias, não a do ciclo",
  ({ avaliar }) => {
    const e = meioDeNovembro(0);
    // 150 mil por dia nos últimos 3 dias e 20 dias a correr: 450 mil + 3 milhões = 3,45 milhões
    // = US$ 2,90. A média de 4 dias (112,5 mil) daria 2,7 milhões = US$ 1,40 e não alarmaria.
    for (const d of ["08", "09", "10"])
      e.estado.dias[`2026-11-${d}`] = { lojas: { [A]: reg(0, 0, 150_000) } };
    assertEquals(avaliar(e).veredito, "vermelho");
    const f = meioDeNovembro(0);
    for (const d of ["08", "09", "10"])
      f.estado.dias[`2026-11-${d}`] = { lojas: { [A]: reg(0, 0, 100_000) } };
    assertEquals(
      avaliar(f).veredito,
      "verde",
      "100 mil por dia: 300 mil + 2 milhões = 2,3 milhões = US$ 0,60",
    );
  },
);
caso(
  "projeção: a saída de dados também projeta (X GB por dia por 31 dias)",
  ({ avaliar }) => {
    const e = (gbPorDia) => ({
      ...saudavel({ gbPorDia }),
      hoje: "2026-12-11",
      desde: "2026-12-01",
    });
    // 9 GB por dia x 31 dias = 279 GB: (279-250) x 0,09 = 2,61 > 2
    const r = avaliar(e(9));
    assertEquals(
      regra(r, "ritmo")
        .map((a) => a.motivo)
        .join(),
      "projecao",
    );
    assertEquals(
      avaliar(e(8)).veredito,
      "verde",
      "8 x 31 = 248 GB, abaixo da cota",
    );
  },
);
caso("projeção: dinheiro já vermelho não repete o alarme", ({ avaliar }) => {
  const e = meioDeNovembro(0);
  e.estado.dias["2026-11-10"] = { lojas: { [A]: reg(0, 0, 4_000_000) } };
  assertEquals(
    avaliar(e)
      .alarmes.map((a) => a.regra)
      .join(),
    "dinheiro",
  );
});
caso(
  "projeção: no último dia do ciclo não há o que projetar",
  ({ avaliar }) => {
    // 01/01/2027 fecha dezembro: 0 dias restantes, vale o extra real (US$ 0,00 aqui)
    const e = fimDeDezembro();
    e.estado.dias["2026-12-31"] = { lojas: { [A]: reg(0, 0, 100_000) } };
    assertEquals(avaliar(e).veredito, "verde");
  },
);

// --- virada de mês e ciclo ---

caso(
  "mês virando: a rodada de 1º/01 fecha dezembro inteiro e ignora janeiro",
  ({ avaliar }) => {
    const e = fimDeDezembro({ funcoes: funcoesParaUsd(2.01) });
    e.estado.dias["2027-01-01"] = { lojas: { [A]: reg(0, 0, 9_999_999_999) } };
    const r = avaliar(e);
    assertEquals(r.ciclo, { inicio: "2026-12-01", fim: "2027-01-01" });
    assertEquals(r.ontem, "2026-12-31");
    assertEquals(
      r.extra.totalUsd,
      2.01,
      "o dia de janeiro não entra na conta de dezembro",
    );
  },
);
caso(
  "mês virando: a mediana atravessa a virada (usa dias do mês anterior)",
  ({ avaliar }) => {
    const e = {
      hoje: "2026-12-02",
      estado: {
        dias: {
          ...dias("2026-11-18", "2026-11-30", () => ({ [A]: reg(5 * GB) })),
          "2026-12-01": { lojas: { [A]: reg(16 * GB) } },
        },
      },
      projetos: [{ ref: A }],
      adicionais: { [A]: [MICRO] },
      falhas: [],
      desde: "2026-12-01",
    };
    const r = avaliar(e);
    assertEquals(regra(r, "ritmo")[0].medianaGb, 5);
    assertEquals(regra(r, "ritmo")[0].motivo, "pico");
    assertEquals(
      regra(r, "cego").length,
      0,
      "novembro antes de `desde` não é lacuna",
    );
  },
);
caso("ciclo informado (assinatura que não começa no dia 1)", ({ avaliar }) => {
  const e = fimDeDezembro({ funcoes: funcoesParaUsd(5) });
  e.hoje = "2026-12-20";
  e.ciclo = { inicio: "2026-12-15", fim: "2027-01-15" };
  e.desde = "2026-12-15";
  e.estado.dias["2026-12-19"] = { lojas: { [A]: reg(0, 0, 9_000_000) } };
  const r = avaliar(e);
  assertEquals(r.ciclo, { inicio: "2026-12-15", fim: "2027-01-15" });
  // dias 15 a 19 contam: 9 milhões de chamadas (o dia 31 está fora do que já fechou)
  assertEquals(r.extra.totalUsd, 14);
});

// --- regra 3: adicional pago inesperado ---

const comAdicionais = (lista) => ({
  ...saudavel(),
  adicionais: { [A]: lista },
});
caso("adicional: computação esperada (micro) é normal", ({ avaliar }) => {
  const r = avaliar(comAdicionais([MICRO]));
  assertEquals(r.veredito, "verde");
  assertEquals(regra(r, "adicional").length, 0);
});
caso("adicional: loja sem nenhum adicional é normal", ({ avaliar }) => {
  assertEquals(avaliar(comAdicionais([])).veredito, "verde");
});
caso(
  "adicional: PITR é vermelho na hora e traz o preço da API",
  ({ avaliar }) => {
    const r = avaliar(comAdicionais([MICRO, PITR]));
    assertEquals(r.veredito, "vermelho");
    const [a] = regra(r, "adicional");
    assertEquals(a.ref, A);
    assertEquals(a.tipo, "pitr");
    assertEquals(a.id, "pitr_7");
    assertEquals(a.preco.valor, 100);
    assertEquals(a.preco.intervalo, "monthly");
  },
);
caso(
  "adicional: computação MAIOR que a esperada também alarma",
  ({ avaliar }) => {
    const r = avaliar(
      comAdicionais([{ ...MICRO, id: "ci_small", nome: "Small" }]),
    );
    assertEquals(r.veredito, "vermelho");
    assertEquals(regra(r, "adicional")[0].id, "ci_small");
  },
);
caso(
  "adicional: tipo desconhecido (que o Supabase criar amanhã) alarma, não passa",
  ({ avaliar }) => {
    const futuro = {
      tipo: "algo_novo",
      id: "algo_novo_default",
      nome: "Novo",
      preco: { tipo: "usage", intervalo: "monthly", valor: 1, descricao: "x" },
    };
    assertEquals(avaliar(comAdicionais([futuro])).veredito, "vermelho");
  },
);
caso("adicional: o tipo conta, não só o id", ({ avaliar }) => {
  const x = { ...MICRO, tipo: "ipv4" }; // id de micro, mas tipo IPv4
  assertEquals(avaliar(comAdicionais([x])).veredito, "vermelho");
});
caso("adicional: IPv4, domínio próprio e log drain alarmam", ({ avaliar }) => {
  for (const tipo of ["ipv4", "custom_domain", "log_drain"]) {
    const x = {
      tipo,
      id: `${tipo}_default`,
      nome: tipo,
      preco: { tipo: "fixed", intervalo: "monthly", valor: 4, descricao: tipo },
    };
    assertEquals(avaliar(comAdicionais([x])).veredito, "vermelho", tipo);
  }
});
caso(
  "adicional: a lista do esperado é um dado que o chamador troca",
  ({ avaliar }) => {
    const e = comAdicionais([{ ...MICRO, id: "ci_small", nome: "Small" }]);
    assertEquals(
      avaliar({ ...e, esperado: { computacao: ["ci_micro", "ci_small"] } })
        .veredito,
      "verde",
    );
    assertEquals(
      avaliar({ ...e, esperado: { computacao: [] } }).veredito,
      "vermelho",
    );
  },
);
caso(
  "adicional: um alarme por loja e adicional, de lojas diferentes",
  ({ avaliar }) => {
    const e = saudavel({ refs: [A, B, C] });
    e.adicionais = { [A]: [MICRO], [B]: [MICRO, PITR], [C]: [PITR] };
    assertEquals(
      regra(avaliar(e), "adicional")
        .map((a) => a.ref)
        .sort(),
      [B, C],
    );
  },
);

// --- regra 4: vigia cego ---

const motivos = (r) =>
  regra(r, "cego").flatMap((a) => a.motivos.map((m) => m.tipo));
const comFalha = (falha) => ({ ...saudavel(), falhas: [falha] });
caso(
  "cego: 401, 403, 429 e 5xx deixam o vigia cego (vermelho)",
  ({ avaliar }) => {
    for (const status of [401, 403, 429, 500, 502, 503]) {
      const r = avaliar(comFalha({ ref: A, etapa: "logs", status }));
      assertEquals(r.veredito, "vermelho", `HTTP ${status}`);
      assert(
        motivos(r).includes("falha-de-leitura"),
        `HTTP ${status}: ${motivos(r)}`,
      );
    }
  },
);
caso(
  "cego: leitura que nem chegou a responder (rede) também",
  ({ avaliar }) => {
    for (const status of [0, null, undefined]) {
      assertEquals(
        avaliar(comFalha({ ref: A, etapa: "logs", status })).veredito,
        "vermelho",
        String(status),
      );
    }
  },
);
caso("cego: qualquer status fora de 2xx conta, até 404", ({ avaliar }) => {
  assertEquals(
    avaliar(comFalha({ ref: A, etapa: "addons", status: 404 })).veredito,
    "vermelho",
  );
});
caso(
  "cego: o alarme diz qual loja, qual etapa e qual status",
  ({ avaliar }) => {
    const [a] = regra(
      avaliar(comFalha({ ref: B, etapa: "addons", status: 429 })),
      "cego",
    );
    const m = a.motivos.find((x) => x.tipo === "falha-de-leitura");
    assertEquals([m.ref, m.etapa, m.status], [B, "addons", 429]);
  },
);
caso("cego: falha sem corpo, ok = sem falhas e verde", ({ avaliar }) => {
  const r = avaliar(saudavel());
  assertEquals(r.veredito, "verde");
  assertEquals(regra(r, "cego").length, 0);
});
caso("cego: dia fechado sem dado dentro do ciclo", ({ avaliar }) => {
  const e = saudavel();
  Reflect.deleteProperty(e.estado.dias, "2026-12-10");
  const r = avaliar(e);
  assertEquals(r.veredito, "vermelho");
  const m = regra(r, "cego")[0].motivos.find((x) => x.tipo === "dia-faltando");
  assertEquals(m.dia, "2026-12-10");
});
caso(
  "cego: `desde` dispensa os dias de antes de o vigia existir",
  ({ avaliar }) => {
    const e = saudavel();
    e.estado.dias = dias("2026-12-08", "2026-12-10", () => ({
      [A]: reg(1 * GB),
    }));
    e.desde = "2026-12-08";
    assertEquals(avaliar(e).veredito, "verde");
    e.desde = "2026-12-07";
    assertEquals(
      avaliar(e).veredito,
      "vermelho",
      "07/12 passou a ser esperado e não há dado",
    );
  },
);
caso(
  "cego: `desde` depois de ontem NÃO dispensa o dado de ontem",
  ({ avaliar }) => {
    // sem nenhum dia no estado: o dia fechado é exigido e a falta é dita
    for (const desde of ["2026-12-11", "2026-12-15", "2027-02-01"]) {
      const e = { ...saudavel(), desde, estado: { dias: {} } };
      const r = avaliar(e);
      assertEquals(r.veredito, "vermelho", `desde ${desde}`);
      const m = regra(r, "cego")[0].motivos.filter(
        (x) => x.tipo === "dia-faltando",
      );
      assertEquals(
        m.map((x) => x.dia),
        ["2026-12-10"],
        `desde ${desde}: só ontem é exigido`,
      );
    }
    // com o dia de ontem no estado, `desde` no futuro não acusa nada
    assertEquals(
      avaliar({ ...saudavel(), desde: "2026-12-11" }).veredito,
      "verde",
    );
    // dias antigos, mas sem ontem: falta ontem
    const sem = saudavel();
    Reflect.deleteProperty(sem.estado.dias, "2026-12-10");
    assertEquals(avaliar({ ...sem, desde: "2026-12-15" }).veredito, "vermelho");
  },
);
caso(
  "cego: toda entrada de `falhas` é falha, até com status 2xx",
  ({ avaliar }) => {
    for (const etapa of ["addons", "logs", "funcoes"]) {
      for (const status of [200, 201, 204, 299]) {
        const r = avaliar(comFalha({ ref: A, etapa, status }));
        assertEquals(r.veredito, "vermelho", `${etapa} ${status}`);
        const m = regra(r, "cego")[0].motivos.find(
          (x) => x.tipo === "falha-de-leitura",
        );
        assertEquals([m.ref, m.etapa, m.status], [A, etapa, status]);
      }
    }
    // loja sem adicionais E com "falha" 2xx dos adicionais: nenhum dos dois some
    const e = comFalha({ ref: A, etapa: "addons", status: 200 });
    e.adicionais = {};
    const r = avaliar(e);
    assertEquals(r.veredito, "vermelho");
    assert(motivos(r).includes("falha-de-leitura"), motivos(r).join());
  },
);
caso(
  "cego: entrada de `falhas` que não é objeto também conta",
  ({ avaliar }) => {
    for (const ruim of [null, "falhou", 42, [], undefined]) {
      const r = avaliar({ ...saudavel(), falhas: [ruim] });
      assertEquals(r.veredito, "vermelho", String(ruim));
      const m = regra(r, "cego")[0].motivos.find(
        (x) => x.tipo === "falha-de-leitura",
      );
      assertEquals([m.ref, m.etapa, m.status], [null, null, null]);
    }
  },
);
caso(
  "cego: falha de outra loja ou de outra etapa não esconde o adicional que falta",
  ({ avaliar }) => {
    const e = saudavel({ refs: [A, B] });
    Reflect.deleteProperty(e.adicionais, A);
    e.falhas = [
      { ref: B, etapa: "addons", status: 503 },
      { ref: A, etapa: "logs", status: 503 },
    ];
    const sem = regra(avaliar(e), "cego")[0].motivos.filter(
      (x) => x.tipo === "sem-adicionais",
    );
    assertEquals(
      sem.map((x) => x.ref),
      [A],
    );
  },
);
caso("cego: projeto da lista sem registro no dia de ontem", ({ avaliar }) => {
  const e = saudavel({ refs: [A, B] });
  Reflect.deleteProperty(e.estado.dias["2026-12-10"].lojas, B);
  const r = avaliar(e);
  assertEquals(r.veredito, "vermelho");
  const m = regra(r, "cego")[0].motivos.find(
    (x) => x.tipo === "sem-registro-do-dia",
  );
  assertEquals(m.ref, B);
});
caso(
  "cego: loja nova no meio do ciclo não é lacuna nos dias de antes",
  ({ avaliar }) => {
    const e = saudavel({ refs: [A] });
    e.projetos.push({ ref: B });
    e.adicionais[B] = [MICRO];
    e.estado.dias["2026-12-10"].lojas[B] = reg(1 * GB);
    assertEquals(avaliar(e).veredito, "verde");
  },
);
caso("cego: projeto da lista sem leitura de adicionais", ({ avaliar }) => {
  const e = saudavel({ refs: [A, B] });
  Reflect.deleteProperty(e.adicionais, B);
  const r = avaliar(e);
  assertEquals(r.veredito, "vermelho");
  assert(motivos(r).includes("sem-adicionais"));
});
caso("cego: lista de lojas vazia não prova nada", ({ avaliar }) => {
  const e = saudavel();
  e.projetos = [];
  const r = avaliar(e);
  assertEquals(r.veredito, "vermelho");
  assert(motivos(r).includes("sem-lojas"));
});
caso(
  "cego: estado corrompido (negativo, texto, sem dias) vira cego, não exceção",
  ({ avaliar }) => {
    for (const ruim of [
      { dias: { "2026-12-10": { lojas: { [A]: reg(-1) } } } },
      {
        dias: {
          "2026-12-10": { lojas: { [A]: { ...reg(1), funcoes: "muito" } } },
        },
      },
      { dias: { "dez-10": { lojas: {} } } },
      { dias: null },
      {
        dias: {
          "2026-12-10": {
            lojas: JSON.parse(
              '{"__proto__": {"bytesSemCache": 1, "bytesComCache": 1, "funcoes": 1}}',
            ),
          },
        },
      },
      { dias: {}, snapshots: "x" },
      { dias: {}, snapshots: { [A]: { usuariosAtivos: -1, storageBytes: 0 } } },
      null,
      "{}",
    ]) {
      const r = avaliar({ ...saudavel(), estado: ruim });
      assertEquals(r.veredito, "vermelho", JSON.stringify(ruim));
      assert(motivos(r).includes("estado-ilegivel"), JSON.stringify(ruim));
    }
  },
);
caso(
  "cego: vermelho vence amarelo, e cego não esconde o dinheiro",
  ({ avaliar }) => {
    const e = fimDeDezembro({ funcoes: funcoesParaUsd(5) });
    e.falhas = [{ ref: A, etapa: "logs", status: 503 }];
    assertEquals(
      avaliar(e)
        .alarmes.map((a) => a.regra)
        .sort()
        .join(),
      "cego,dinheiro",
    );
  },
);
caso(
  "cego: mesmo cego, avalia o resto com o que tem (a estimativa é piso)",
  ({ avaliar }) => {
    const e = fimDeDezembro({ funcoes: funcoesParaUsd(1.5) });
    e.falhas = [{ ref: A, etapa: "logs", status: 503 }];
    const r = avaliar(e);
    assertEquals(r.veredito, "vermelho");
    assertEquals(r.extra.totalUsd, 1.5);
  },
);

// --- entrada do programador e imutabilidade ---

caso(
  "entrada: `hoje` inválido é erro do programador (lança)",
  ({ avaliar }) => {
    for (const hoje of [
      "2026-13-01",
      "2026-02-30",
      "ontem",
      "",
      undefined,
      20261201,
    ]) {
      assertThrows(
        () => avaliar({ ...saudavel(), hoje }),
        TypeError,
        undefined,
        String(hoje),
      );
    }
  },
);
caso(
  "entrada: sem a lista de falhas, ou com fator que zera a conta, lança (silêncio não é tudo certo)",
  ({ avaliar }) => {
    for (const falhas of [undefined, null, "nenhuma", {}]) {
      assertThrows(
        () => avaliar({ ...saudavel(), falhas }),
        TypeError,
        "`falhas` tem de ser uma lista",
      );
    }
    for (const fator of [0, -1, Number.NaN, "2"]) {
      assertThrows(
        () => avaliar({ ...saudavel(), fatorDeCalibracao: fator }),
        TypeError,
        "`fatorDeCalibracao` tem de ser",
      );
    }
    for (const lista of [null, "x", {}]) {
      assertThrows(
        () => avaliar({ ...saudavel(), projetos: lista }),
        TypeError,
        "`projetos` tem de ser uma lista",
      );
    }
  },
);
caso("entrada: não altera o que recebeu", ({ avaliar }) => {
  const funda = (o) => {
    if (o && typeof o === "object") {
      Object.freeze(o);
      for (const v of Object.values(o)) funda(v);
    }
    return o;
  };
  const e = funda(fimDeDezembro({ funcoes: funcoesParaUsd(5) }));
  avaliar(e); // lança em modo estrito se tentar escrever
});
caso(
  "entrada: rodar duas vezes dá o mesmo resultado (idempotente)",
  ({ avaliar }) => {
    const e = fimDeDezembro({ funcoes: funcoesParaUsd(5) });
    assertEquals(avaliar(e), avaliar(e));
  },
);

// ---------- o módulo de verdade ----------

const real = await import(toFileUrl(MODULO).href);

for (const [nome, fn] of CASOS) {
  Deno.test(`vigia de gasto, regras: ${nome}`, SEM_SANITIZAR, () => fn(real));
}

Deno.test("vigia de gasto, regras: as constantes são as do desenho", () => {
  assertEquals(real.LIMITES.usdPorLoja, 2);
  assertEquals(real.LIMITES.fracaoAmarelo, 0.5);
  assertEquals(real.LIMITES.fatorDoRitmo, 3);
  assertEquals(real.LIMITES.pisoDoRitmoGb, 10);
  assertEquals(real.LIMITES.diasDaMediana, 14);
  assertEquals(real.LIMITES.diasDaProjecao, 3);
  assertEquals(real.LIMITES.culpadas, 3);
  assertEquals(real.COTAS.saidaSemCacheGb, 250);
  assertEquals(real.COTAS.funcoes, 2_000_000);
  assertEquals(real.PRECOS.saidaSemCacheGb, 0.09);
});

// ---------- mutantes ----------

const fonte = () => Deno.readTextFileSync(MODULO);

async function carregarMutante(velho: string, novo: string, nome: string) {
  const src = fonte();
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez`,
  );
  const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-mutante-" });
  const arq = join(dir, "regras.mjs");
  Deno.writeTextFileSync(arq, src.replace(velho, novo));
  return await import(toFileUrl(arq).href);
}

/** [nome, trecho original, trecho mutado, caso que TEM de reprovar] */
const MUTANTES: Array<[string, string, string, string]> = [
  [
    "vermelho de dinheiro com `>=` (US$ 2,00 exato passaria a alarmar)",
    "centavos(extraUsd) > limiteVermelho",
    "centavos(extraUsd) >= limiteVermelho",
    "dinheiro: US$ 2,00 exato NÃO é vermelho (o limite é estrito)",
  ],
  [
    "amarelo de dinheiro com `>=` (US$ 1,00 exato passaria a ser amarelo)",
    "centavos(extraUsd) > limiteAmarelo",
    "centavos(extraUsd) >= limiteAmarelo",
    "dinheiro: US$ 1,00 exato é verde e US$ 1,01 é amarelo",
  ],
  [
    "limite de dinheiro que não escala com as lojas",
    "const limiteVermelho = centavos(limiteUsdPorLoja * nLojas);",
    "const limiteVermelho = centavos(limiteUsdPorLoja);",
    "dinheiro: o limite escala com as lojas (2 lojas = US$ 4 e US$ 2)",
  ],
  [
    "pico com `>=` (exatamente o limiar passaria a alarmar)",
    "saidaOntemBytes > limiarBytes",
    "saidaOntemBytes >= limiarBytes",
    "pico: 10 GB exatos é o piso e não passa; 1 byte acima passa",
  ],
  [
    "pico sem o piso de 10 GB",
    `const limiarBytes = Math.max(
      LIMITES.fatorDoRitmo * medianaBytes,
      pisoBytes,
    );`,
    "const limiarBytes = LIMITES.fatorDoRitmo * medianaBytes;",
    "pico: o piso segura quando 3 x mediana é pequena (mediana 1 GB, ontem 9 GB)",
  ],
  [
    "pico com fator 2 em vez de 3",
    "LIMITES.fatorDoRitmo * medianaBytes,",
    "2 * medianaBytes,",
    "pico: 3 x a mediana exata não passa; acima passa",
  ],
  [
    "janela de 14 dias virou 13",
    "diasDaMediana: 14,",
    "diasDaMediana: 13,",
    "pico: o 14º dia antes de ontem ainda conta na janela",
  ],
  [
    "janela de 14 dias virou 15",
    "diasDaMediana: 14,",
    "diasDaMediana: 15,",
    "pico: a janela é de 14 dias (o 15º dia antes de ontem fica de fora)",
  ],
  [
    "mediana virou média",
    `return n % 2 === 1
    ? ordenados[meio]
    : (ordenados[meio - 1] + ordenados[meio]) / 2;`,
    "return soma(valores) / n;",
    "pico: a mediana segura contra um dia fora da curva",
  ],
  [
    "mediana de lista par pega só o elemento do meio",
    "(ordenados[meio - 1] + ordenados[meio]) / 2",
    "ordenados[meio]",
    "mediana: ímpar, par e vazio",
  ],
  [
    "projeção do ciclo desligada",
    "if (diasQueFaltam > 0 && !dinheiroVermelho && ultimos.length > 0) {",
    "if (false) {",
    "projeção: US$ 2,00 exatos projetados não passam; US$ 2,01 passam",
  ],
  [
    "projeção com `>=`",
    "centavos(extraProjetadoUsd) > limiteVermelho",
    "centavos(extraProjetadoUsd) >= limiteVermelho",
    "projeção: US$ 2,00 exatos projetados não passam; US$ 2,01 passam",
  ],
  [
    "projeção usa 4 dias em vez de 3",
    "diasDaProjecao: 3,",
    "diasDaProjecao: 4,",
    "projeção: usa a média dos ÚLTIMOS 3 dias, não a do ciclo",
  ],
  [
    "projeção repete o alarme quando o dinheiro já está vermelho",
    "if (diasQueFaltam > 0 && !dinheiroVermelho && ultimos.length > 0) {",
    "if (diasQueFaltam > 0 && ultimos.length > 0) {",
    "projeção: dinheiro já vermelho não repete o alarme",
  ],
  [
    "4xx deixa de ser falha de leitura (401 e 403 passam como ok)",
    "for (const f of falhas) {",
    "for (const f of falhas.filter((x) => !(x?.status >= 400 && x?.status < 500))) {",
    "cego: 401, 403, 429 e 5xx deixam o vigia cego (vermelho)",
  ],
  [
    "5xx deixa de ser falha de leitura",
    "for (const f of falhas) {",
    "for (const f of falhas.filter((x) => !(x?.status >= 500 && x?.status < 600))) {",
    "cego: 401, 403, 429 e 5xx deixam o vigia cego (vermelho)",
  ],
  [
    "429 deixa de ser falha de leitura",
    "for (const f of falhas) {",
    "for (const f of falhas.filter((x) => x?.status !== 429)) {",
    "cego: 401, 403, 429 e 5xx deixam o vigia cego (vermelho)",
  ],
  [
    "falha de leitura ignorada",
    "for (const f of falhas) {",
    "for (const f of []) {",
    "cego: 401, 403, 429 e 5xx deixam o vigia cego (vermelho)",
  ],
  [
    "entrada de falhas com status 2xx deixa de ser falha",
    "for (const f of falhas) {",
    "for (const f of falhas.filter((x) => !(x?.status >= 200 && x?.status < 300))) {",
    "cego: toda entrada de `falhas` é falha, até com status 2xx",
  ],
  [
    "entrada de falhas que não é objeto é ignorada",
    "for (const f of falhas) {",
    "for (const f of falhas.filter(ehObjeto)) {",
    "cego: entrada de `falhas` que não é objeto também conta",
  ],
  [
    "qualquer falha de qualquer loja esconde o adicional que falta",
    '(f) => ehObjeto(f) && f.ref === ref && f.etapa === "addons",',
    "(f) => ehObjeto(f),",
    "cego: falha de outra loja ou de outra etapa não esconde o adicional que falta",
  ],
  [
    "`desde` depois de ontem dispensa o dado de ontem",
    "primeiroEsperado > ontem ? ontem : primeiroEsperado,",
    "primeiroEsperado,",
    "cego: `desde` depois de ontem NÃO dispensa o dado de ontem",
  ],
  [
    "dia faltando ignorado",
    'motivos.push({ tipo: "dia-faltando", dia });',
    "0;",
    "cego: dia fechado sem dado dentro do ciclo",
  ],
  [
    "projeto sem registro do dia ignorado",
    'motivos.push({ tipo: "sem-registro-do-dia", ref });',
    "0;",
    "cego: projeto da lista sem registro no dia de ontem",
  ],
  [
    "projeto sem adicionais ignorado",
    'motivos.push({ tipo: "sem-adicionais", ref });',
    "",
    "cego: projeto da lista sem leitura de adicionais",
  ],
  [
    "lista de lojas vazia aceita",
    'if (nLojas === 0) motivos.push({ tipo: "sem-lojas" });',
    "",
    "cego: lista de lojas vazia não prova nada",
  ],
  [
    "adicional sempre tratado como esperado",
    `return (
    adicional?.tipo === TIPO_COMPUTACAO &&
    esperado.computacao.includes(adicional.id)
  );`,
    "return true;",
    "adicional: PITR é vermelho na hora e traz o preço da API",
  ],
  [
    "adicional: o tipo deixou de contar (só o id)",
    "adicional?.tipo === TIPO_COMPUTACAO &&",
    "true &&",
    "adicional: o tipo conta, não só o id",
  ],
  [
    "disco cobrado sobre a soma e não por loja",
    "somaDeExcessos(uso.discoGbPorLoja, COTAS.discoPorLojaGb),",
    "Math.max(0, soma(uso.discoGbPorLoja) - COTAS.discoPorLojaGb),",
    "extra: disco só além de 8 GB POR LOJA, US$ 0,125 por GB",
  ],
  [
    "cota de saída com cache trocada",
    "excesso(comCacheGb, COTAS.saidaComCacheGb),",
    "excesso(comCacheGb, COTAS.saidaSemCacheGb + 50),",
    "extra: saída com cache, 250 GB de cota e US$ 0,03 por GB",
  ],
  [
    "empate de culpadas desempata ao contrário",
    "(x[0] < y[0] ? -1 : 1)",
    "(x[0] < y[0] ? 1 : -1)",
    "culpadas: empate desempata pelo ref e quem não puxou nada não aparece",
  ],
  [
    "culpadas inclui quem não puxou nada",
    ".filter(([, bytes]) => bytes > 0)",
    ".filter(() => true)",
    "culpadas: empate desempata pelo ref e quem não puxou nada não aparece",
  ],
  [
    "fator de calibração zero aceito",
    "if (fator <= 0) {",
    "if (false) {",
    "entrada: sem a lista de falhas, ou com fator que zera a conta, lança (silêncio não é tudo certo)",
  ],
  [
    "falhas ausentes tratadas como nenhuma falha",
    "if (!Array.isArray(entrada.falhas)) {",
    "if (false) {",
    "entrada: sem a lista de falhas, ou com fator que zera a conta, lança (silêncio não é tudo certo)",
  ],
  [
    "culpadas do menor para o maior",
    "y[1] - x[1] ||",
    "x[1] - y[1] ||",
    "dinheiro: aponta as 3 lojas que mais puxaram saída, da maior para a menor",
  ],
];

for (const [nome, velho, novo, casoQueDeveCair] of MUTANTES) {
  Deno.test(
    `vigia de gasto, regras: mutante reprovado, ${nome}`,
    SEM_SANITIZAR,
    async () => {
      assert(
        CASOS.some(([n]) => n === casoQueDeveCair),
        `o caso "${casoQueDeveCair}" não existe`,
      );
      const mutante = await carregarMutante(velho, novo, nome);
      const falhou = [];
      for (const [n, fn] of CASOS) {
        try {
          fn(mutante);
        } catch {
          falhou.push(n);
        }
      }
      assert(
        falhou.includes(casoQueDeveCair),
        `o caso "${casoQueDeveCair}" deixou o mutante "${nome}" passar (caiu em: ${falhou.join(" | ") || "nenhum"})`,
      );
    },
  );
}
