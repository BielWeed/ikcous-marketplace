// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/publicar-release.mjs — a lista de runs do GitHub é lida UMA vez
 * por rodada, não uma vez por loja (caça da frota de 300 lojas, 02/12/2026, A1).
 *
 * O robô relê, a cada volta de cada loja, a lista de conferências e a de applies
 * (65 dias). A chave do cache levava o `agora` da volta, que muda toda vez: o
 * cache nunca acertava, e a cota de ~5.000 chamadas/hora do GitHub acabava com
 * ~20 lojas. O conserto guarda a lista por workflow, com validade curta (no
 * relógio de quem pergunta) e INVALIDAÇÃO por workflow e projeto sempre que o
 * próprio robô dispara ou termina um run.
 *
 * O ponto de segurança: um cache velho nunca pode esconder um apply (ou uma
 * conferência) posterior à evidência. Os testes abaixo cobrem: o run que o robô
 * acabou de criar aparece; o apply do robô é visto mesmo com a lista em cache;
 * o apply de OUTRA loja não derruba o cache (senão não haveria ganho); o apply
 * de um projeto que divide o banco derruba; e passada a validade o apply de
 * fora (humano) é visto.
 *
 * Dublê do `gh run list`: obedece `--created`, `--status` e `--limit` (teto de
 * 1000), CONTA as invocações e as requisições à API (o `gh` pagina de 100 em
 * 100: 1 requisição por 100 runs devolvidos, no mínimo 1). Dados inventados:
 * nenhuma rede, nenhum token.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  VALIDADE_DA_LISTA_DE_RUNS_MS,
  criarLeitorDeRuns,
  dependenciasReais,
  evidenciaDaProva,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "1".repeat(40);
const OUTRO = "3".repeat(40);
const TOPO = "4".repeat(40);
const AGORA = Date.parse("2026-12-02T12:00:00Z");
const PROVA = "9a-fixture-aplicado";
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const TETO_DO_GITHUB = 1000;
const DIA = 24 * 3600 * 1000;
const MIN = 60_000;

const valorDe = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const segundo = (ms) => Math.floor(ms / 1000) * 1000;
const nomeDaLoja = (i) => `loja-${String(i).padStart(3, "0")}`;
const refDaLoja = (i) =>
  Array.from({ length: 20 }, (_, k) =>
    String.fromCharCode(97 + ((i + k * 7) % 26)),
  ).join("");

/** Cada lista fica ordenada do mais novo ao mais antigo, com o segundo de cada run ao lado. */
function prepararLista(runs) {
  const ordenados = [...runs].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  const segs = ordenados.map((r) => segundo(Date.parse(r.createdAt)));
  const porStatus = new Map();
  for (const r of ordenados) {
    if (!porStatus.has(r.status)) porStatus.set(r.status, []);
    porStatus.get(r.status).push(r);
  }
  return { ordenados, segs, porStatus };
}

/** Índice do 1º elemento (da lista decrescente) com seg <= limite. */
function primeiroAte(segs, limite) {
  let lo = 0;
  let hi = segs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (segs[m] <= limite) hi = m;
    else lo = m + 1;
  }
  return lo;
}

/**
 * O GitHub de mentira. `adicionar(workflow, run)` põe um run NOVO na lista (o
 * que o robô, ou um humano, criou). `conta` soma invocações do `gh` e
 * requisições à API.
 */
function githubContando(runsPorWorkflow) {
  const listas = new Map();
  for (const [w, runs] of Object.entries(runsPorWorkflow))
    listas.set(w, prepararLista(runs));
  const conta = { invocacoes: 0, requisicoes: 0, porWorkflow: {} };
  const rodarGh = async (args) => {
    assertEquals(args.slice(0, 2), ["run", "list"]);
    const workflow = valorDe(args, "--workflow");
    const limite = Math.min(Number(valorDe(args, "--limit")), TETO_DO_GITHUB);
    const created = valorDe(args, "--created");
    const status = valorDe(args, "--status");
    const lista = listas.get(workflow) ?? prepararLista([]);
    let runs;
    if (status !== undefined) {
      runs = lista.porStatus.get(status) ?? [];
      if (created !== undefined) {
        const [de, ate] = created.split("..").map((s) => Date.parse(s));
        runs = runs.filter((r) => {
          const t = segundo(Date.parse(r.createdAt));
          return t >= de && t <= ate;
        });
      }
    } else if (created !== undefined) {
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      const ini = primeiroAte(lista.segs, ate);
      const fim = primeiroAte(lista.segs, de - 1000);
      runs = lista.ordenados.slice(ini, fim);
    } else {
      runs = lista.ordenados;
    }
    runs = runs.slice(0, limite);
    conta.invocacoes++;
    conta.requisicoes += Math.max(1, Math.ceil(runs.length / 100));
    conta.porWorkflow[workflow] = (conta.porWorkflow[workflow] ?? 0) + 1;
    return JSON.stringify(runs);
  };
  const adicionar = (workflow, run) => {
    const antes = listas.get(workflow)?.ordenados ?? [];
    // um run com o mesmo id substitui o antigo (o mesmo run mudando de estado)
    listas.set(
      workflow,
      prepararLista([
        ...antes.filter((r) => r.databaseId !== run.databaseId),
        run,
      ]),
    );
  };
  return { conta, rodarGh, adicionar };
}

/** No Windows o resolverCliVercel só confere se `vercel.cmd` e o vc.js EXISTEM
 * no PATH (nunca os executa): arquivos vazios numa pasta temporária bastam. */
async function comDependenciasReais(corpo, opcoes) {
  if (Deno.build.os !== "windows")
    return await corpo(dependenciasReais(opcoes));
  const dir = Deno.makeTempDirSync();
  Deno.mkdirSync(`${dir}/node_modules/vercel/dist`, { recursive: true });
  Deno.writeTextFileSync(`${dir}/vercel.cmd`, "");
  Deno.writeTextFileSync(`${dir}/node_modules/vercel/dist/vc.js`, "");
  const antes = Deno.env.get("PATH") ?? "";
  Deno.env.set("PATH", `${dir};${antes}`);
  try {
    return await corpo(dependenciasReais(opcoes));
  } finally {
    Deno.env.set("PATH", antes);
    Deno.removeSync(dir, { recursive: true });
  }
}

const iso = (ms) => new Date(ms).toISOString();

const conferenciaDaLoja = (id, i, createdAt) => ({
  databaseId: id,
  displayTitle: `conferir ${PROVA} em ${nomeDaLoja(i)}`,
  headSha: OUTRO,
  createdAt: iso(createdAt),
  updatedAt: iso(createdAt + 30_000),
  conclusion: "success",
  status: "completed",
});

const applyDaLoja = (id, i, createdAt, extra = {}) => ({
  databaseId: id,
  displayTitle: `aplicar em ${nomeDaLoja(i)}: 20261190000000_fixture.sql`,
  headSha: OUTRO,
  createdAt: iso(createdAt),
  updatedAt: iso(createdAt + 60_000),
  conclusion: "success",
  status: "completed",
  ...extra,
});

/**
 * A história que a frota carrega: ~90 applies por loja nos últimos 65 dias (o
 * ESTUDO de 01/12) e uma conferência verde da ficha por loja, de 30 min antes
 * da entrada da loja na rodada (dentro da validade de 6 h).
 */
function historiaDe(lojas, entradaMs = 9_007) {
  const conferir = [];
  const aplicar = [];
  for (let i = 0; i < lojas; i++) {
    // a conferência é 30 min mais velha que a entrada da loja na rodada
    conferir.push(
      conferenciaDaLoja(1_000_000 + i, i, AGORA + i * entradaMs - 30 * MIN),
    );
    for (let k = 0; k < 90; k++) {
      const quando = AGORA - 2 * 3600_000 - ((k * 65 * DIA) / 90 + i * 1000);
      aplicar.push(applyDaLoja(2_000_000 + i * 100 + k, i, quando));
    }
  }
  return { [CONFERIR]: conferir, [APLICAR]: aplicar };
}

/** A prova de uma ficha numa loja, no relógio `agora` (uma volta da corrente). */
function provar(reais, i, agora) {
  const ref = refDaLoja(i);
  return evidenciaDaProva({
    consulta: PROVA,
    projeto: nomeDaLoja(i),
    projetosNoMesmoBanco: [],
    ref,
    sha: SHA,
    topo: TOPO,
    validadeHoras: 6,
    agora,
    deps: {
      listarRuns: reais.listarRuns,
      arvoreIgual: async () => true,
      logDoRun: async () =>
        `VEREDITO-CONSULTA consulta=${PROVA} ref=${ref} sha=${OUTRO} linhas=5 ok_false=0 ok_nao_booleano=0 rol=ok\n`,
    },
  });
}

/**
 * A corrente de uma loja numa release com 1 lote de migration (ESTUDO): ficha
 * "a" negativa, "b", apply, ficha "a" positiva e a volta final = 5 voltas, 4
 * disparos. Cada loja anda 90 s por volta (a espera do run); a próxima loja
 * entra 9 s depois (400 disparos/h). O robô avisa o leitor (invalidarRuns) logo
 * depois de disparar e de esperar, como o loja.mjs faz.
 */
const ETAPAS = [CONFERIR, CONFERIR, APLICAR, CONFERIR];
async function simular({
  reais,
  lojasQueAndam,
  entradaMs = 9_007,
  voltaMs = 90_000,
}) {
  const eventos = [];
  for (let i = 0; i < lojasQueAndam; i++)
    for (let v = 0; v <= ETAPAS.length; v++)
      eventos.push({ t: AGORA + i * entradaMs + v * voltaMs, i, v });
  eventos.sort((a, b) => a.t - b.t || a.i - b.i);
  for (const e of eventos) {
    const r = await provar(reais, e.i, e.t);
    assertEquals(
      r.estado,
      "POSITIVA",
      `${nomeDaLoja(e.i)} v${e.v}: ${r.motivo}`,
    );
    if (e.v < ETAPAS.length) {
      const aviso = { workflow: ETAPAS[e.v], projeto: nomeDaLoja(e.i) };
      reais.invalidarRuns?.(aviso); // depois do disparo
      reais.invalidarRuns?.(aviso); // depois de esperar o run
    }
  }
  return eventos.length;
}

// ====================================================================
// 1) A MEDIÇÃO: quantas chamadas ao GitHub saem por loja
// ====================================================================

/** O ritmo real da frota: 400 disparos por hora = uma loja entra a cada ~130 s. */
const RITMO_REAL = { entradaMs: 130_000, voltaMs: 90_000 };

/**
 * Roda a corrente de `lojasQueAndam` lojas sobre a história de
 * `lojasNaHistoria` e devolve o que saiu para o GitHub (por loja e por hora).
 */
async function medir(
  rotulo,
  { lojasNaHistoria, lojasQueAndam, opcoes = {}, ritmo = {} },
) {
  const gh = githubContando(historiaDe(lojasNaHistoria, ritmo.entradaMs));
  await comDependenciasReais(
    async (reais) => {
      await simular({ reais, lojasQueAndam, ...ritmo });
    },
    { rodarGh: gh.rodarGh, ...opcoes },
  );
  const horas =
    (lojasQueAndam * (ritmo.entradaMs ?? 9_007) +
      ETAPAS.length * (ritmo.voltaMs ?? 90_000)) /
    3600_000;
  const medido = {
    invocacoes: gh.conta.invocacoes,
    requisicoes: gh.conta.requisicoes,
    porLoja: gh.conta.requisicoes / lojasQueAndam,
    porHora: gh.conta.requisicoes / horas,
  };
  console.log(
    `[medição] ${rotulo}: ${lojasQueAndam} lojas andando sobre a história de ${lojasNaHistoria} → ${medido.invocacoes} invocações do gh, ${medido.requisicoes} requisições à API (${medido.porLoja.toFixed(1)} por loja, ${medido.porHora.toFixed(0)} por hora)`,
  );
  return medido;
}

/** HOJE: o mesmo robô sem compartilhar (validade 0 = só a MESMA janela acerta, e cada volta tem a sua). */
const SEM_COMPARTILHAR = { validadeDaListaDeRunsMs: 0 };

Deno.test("medição: 20 lojas no ritmo real — a cota do GitHub (5.000 requisições/h) não acaba, e a leitura compartilhada custa menos de 1/2.5 da de antes", async () => {
  const hoje = await medir("20 lojas, ritmo real, HOJE", {
    lojasNaHistoria: 20,
    lojasQueAndam: 20,
    opcoes: SEM_COMPARTILHAR,
    ritmo: RITMO_REAL,
  });
  const novo = await medir("20 lojas, ritmo real, NOVO", {
    lojasNaHistoria: 20,
    lojasQueAndam: 20,
    ritmo: RITMO_REAL,
  });
  // o teto: metade da cota do token (as sessões do dono usam o mesmo token)
  assert(
    novo.porHora <= 2500,
    `${novo.porHora.toFixed(0)} requisições/h para 20 lojas: acima do teto de 2.500`,
  );
  assert(
    novo.requisicoes * 2.5 <= hoje.requisicoes,
    `compartilhar tem de custar no máximo 1/2.5: ${novo.requisicoes} vs ${hoje.requisicoes}`,
  );
});

Deno.test("medição: história de 300 lojas (27.000 applies) — com 60 lojas andando em ritmo acelerado, cada loja custa menos de 1/5 do que custava sem compartilhar", async () => {
  // sem compartilhar, o custo de uma volta NÃO depende das outras lojas: 3
  // lojas andando sobre a história de 300 dão o custo exato por loja de antes
  const hoje = await medir("história de 300, HOJE", {
    lojasNaHistoria: 300,
    lojasQueAndam: 3,
    opcoes: SEM_COMPARTILHAR,
  });
  const novo = await medir("história de 300, NOVO", {
    lojasNaHistoria: 300,
    lojasQueAndam: 60,
  });
  assert(
    novo.porLoja * 5 <= hoje.porLoja,
    `compartilhar tem de custar no máximo 1/5 por loja: ${novo.porLoja} vs ${hoje.porLoja}`,
  );
});

// ====================================================================
// 2) O run novo APARECE; o apply posterior à evidência é VISTO
// ====================================================================

/** Um cenário pequeno: a loja 0 tem a conferência verde e nada mais. */
function cenarioPequeno() {
  return githubContando({
    [CONFERIR]: [conferenciaDaLoja(10, 0, AGORA - 30 * MIN)],
    [APLICAR]: [],
  });
}

Deno.test("cache: o run que o robô acabou de criar APARECE na leitura seguinte (invalidação por workflow e projeto)", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const antes = await reais.listarRuns(CONFERIR, {
        desde: AGORA - 7 * 3600_000,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      });
      assertEquals(antes.length, 1);
      // o robô dispara uma conferência: o run nasce no GitHub e o leitor é avisado
      gh.adicionar(CONFERIR, conferenciaDaLoja(11, 0, AGORA + 10_000));
      reais.invalidarRuns({ workflow: CONFERIR, projeto: nomeDaLoja(0) });
      const depois = await reais.listarRuns(CONFERIR, {
        desde: AGORA - 7 * 3600_000 + 20_000,
        ate: AGORA + 3600_000 + 20_000,
        projetos: [nomeDaLoja(0)],
      });
      assertEquals(depois.map((r) => r.databaseId).sort(), [10, 11]);
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: sem avisar o leitor, o run novo NÃO aparece dentro da validade (é o que a invalidação existe para evitar)", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const janela = (extra = 0) => ({
        desde: AGORA - 7 * 3600_000 + extra,
        ate: AGORA + 3600_000 + extra,
        projetos: [nomeDaLoja(0)],
      });
      await reais.listarRuns(CONFERIR, janela());
      gh.adicionar(CONFERIR, conferenciaDaLoja(11, 0, AGORA + 10_000));
      // sem invalidarRuns: o cache ainda vale (a validade é de 60 s)
      const cego = await reais.listarRuns(CONFERIR, janela(20_000));
      assertEquals(cego.length, 1);
      // passada a validade, o run aparece mesmo sem aviso (apply/conferência de fora)
      const depois = await reais.listarRuns(
        CONFERIR,
        janela(VALIDADE_DA_LISTA_DE_RUNS_MS + 1),
      );
      assertEquals(depois.length, 2);
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("evidência: o apply que o robô disparou DEPOIS da conferência é visto mesmo com a lista em cache (nunca fica cego a um apply novo)", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const antes = await provar(reais, 0, AGORA);
      assertEquals(antes.estado, "POSITIVA", antes.motivo);
      // o robô aplica na loja 0 (o run nasce depois da conferência) e é avisado
      gh.adicionar(
        APLICAR,
        applyDaLoja(900, 0, AGORA + 5_000, {
          status: "in_progress",
          conclusion: null,
        }),
      );
      reais.invalidarRuns({ workflow: APLICAR, projeto: nomeDaLoja(0) });
      const durante = await provar(reais, 0, AGORA + 10_000);
      assertEquals(durante.estado, "SEM_EVIDENCIA", durante.motivo);
      assertStringIncludes(durante.motivo, "evidência vencida: apply 900");
      // o apply termina e o robô é avisado de novo: continua vencendo a evidência
      gh.adicionar(
        APLICAR,
        applyDaLoja(900, 0, AGORA + 5_000, { updatedAt: iso(AGORA + 50_000) }),
      );
      reais.invalidarRuns({ workflow: APLICAR, projeto: nomeDaLoja(0) });
      const depois = await provar(reais, 0, AGORA + 60_000);
      assertEquals(depois.estado, "SEM_EVIDENCIA", depois.motivo);
      assertStringIncludes(depois.motivo, "evidência vencida: apply 900");
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: o apply de OUTRA loja não derruba a lista da primeira (senão compartilhar não ganharia nada)", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const janela = (extra) => ({
        desde: AGORA - 7 * 3600_000 + extra,
        ate: AGORA + 3600_000 + extra,
        projetos: [nomeDaLoja(0)],
      });
      await reais.listarRuns(APLICAR, janela(0));
      const lidas = gh.conta.invocacoes;
      reais.invalidarRuns({ workflow: APLICAR, projeto: nomeDaLoja(7) });
      reais.invalidarRuns({ workflow: CONFERIR, projeto: nomeDaLoja(0) });
      await reais.listarRuns(APLICAR, janela(5_000));
      assertEquals(gh.conta.invocacoes, lidas, "releu sem precisar");
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: o apply de um projeto que DIVIDE o banco com a loja derruba a lista dela (projetosNoMesmoBanco)", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const janela = (extra) => ({
        desde: AGORA - 7 * 3600_000 + extra,
        ate: AGORA + 3600_000 + extra,
        projetos: [nomeDaLoja(0), "ikcous-publicada"],
      });
      await reais.listarRuns(APLICAR, janela(0));
      const lidas = gh.conta.invocacoes;
      gh.adicionar(
        APLICAR,
        applyDaLoja(901, 0, AGORA + 5_000, {
          displayTitle:
            "aplicar em ikcous-publicada: 20261190000000_fixture.sql",
        }),
      );
      reais.invalidarRuns({ workflow: APLICAR, projeto: "ikcous-publicada" });
      const depois = await reais.listarRuns(APLICAR, janela(5_000));
      assert(gh.conta.invocacoes > lidas, "tinha de reler");
      assertEquals(
        depois.map((r) => r.databaseId),
        [901],
      );
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: invalidação sem projeto vale para o workflow inteiro; sem workflow, para tudo", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const janela = (extra) => ({
        desde: AGORA - 7 * 3600_000 + extra,
        ate: AGORA + 3600_000 + extra,
        projetos: [nomeDaLoja(0)],
      });
      await reais.listarRuns(APLICAR, janela(0));
      await reais.listarRuns(CONFERIR, janela(0));
      const a = gh.conta.invocacoes;
      reais.invalidarRuns({ workflow: APLICAR });
      await reais.listarRuns(APLICAR, janela(1_000));
      await reais.listarRuns(CONFERIR, janela(1_000));
      assertEquals(gh.conta.invocacoes, a + 1, "só o apply foi relido");
      reais.invalidarRuns();
      await reais.listarRuns(APLICAR, janela(2_000));
      await reais.listarRuns(CONFERIR, janela(2_000));
      assertEquals(gh.conta.invocacoes, a + 3, "tudo foi relido");
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: pergunta SEM a lista de projetos vale como 'qualquer um': qualquer aviso do workflow derruba", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const janela = (extra) => ({
        desde: AGORA - 7 * 3600_000 + extra,
        ate: AGORA + 3600_000 + extra,
      });
      await reais.listarRuns(APLICAR, janela(0));
      const a = gh.conta.invocacoes;
      reais.invalidarRuns({ workflow: APLICAR, projeto: nomeDaLoja(9) });
      await reais.listarRuns(APLICAR, janela(1_000));
      assertEquals(gh.conta.invocacoes, a + 1);
    },
    { rodarGh: gh.rodarGh },
  );
});

// ====================================================================
// 3) Bordas do cache
// ====================================================================

Deno.test("cache: lojas com `agora` DIFERENTE pedindo juntas geram UMA leitura (a janela da 1ª cobre a das outras)", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const pedidos = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) =>
        reais.listarRuns(APLICAR, {
          desde: AGORA - 7 * 3600_000 + k * 1_000,
          ate: AGORA + 3600_000 + k * 1_000,
          projetos: [nomeDaLoja(k)],
        }),
      );
      await Promise.all(pedidos);
    },
    { rodarGh: gh.rodarGh },
  );
  assertEquals(gh.conta.invocacoes, 1);
});

Deno.test("cache: lojas que pedem juntas FORA DE ORDEM (a de `agora` mais velho chega depois, porque leu o ledger mais devagar) também dividem a UMA leitura", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const pedidos = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((k) =>
        reais.listarRuns(APLICAR, {
          desde: AGORA - 7 * 3600_000 + k * 5_000,
          ate: AGORA + 3600_000 + k * 5_000,
          projetos: [nomeDaLoja(k)],
        }),
      );
      await Promise.all(pedidos);
    },
    { rodarGh: gh.rodarGh },
  );
  assertEquals(gh.conta.invocacoes, 1);
});

Deno.test("cache: a validade nunca passa da folga do relógio (1 h) — é ela que dá margem às janelas", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      const janela = (extra) => ({
        desde: AGORA - 7 * 3600_000 + extra,
        ate: AGORA + 3600_000 + extra,
        projetos: [nomeDaLoja(0)],
      });
      await reais.listarRuns(APLICAR, janela(0));
      // 2 h depois: mesmo que a validade pedida fosse de 1 dia, relê
      await reais.listarRuns(APLICAR, janela(2 * 3600_000));
      assertEquals(gh.conta.invocacoes, 2);
    },
    { rodarGh: gh.rodarGh, validadeDaListaDeRunsMs: 24 * 3600_000 },
  );
});

Deno.test("cache: uma leitura que COMEÇOU antes do aviso não vale para quem foi avisado (o run novo pode ter ficado de fora)", async () => {
  // o gh só responde quando o teste deixa: o aviso chega com a leitura em voo
  let liberar;
  const portao = new Promise((r) => (liberar = r));
  const chamadas = [];
  const rodarGh = async (args) => {
    chamadas.push(args);
    if (chamadas.length === 1) await portao;
    return JSON.stringify([]);
  };
  await comDependenciasReais(
    async (reais) => {
      const janela = {
        desde: AGORA - 7 * 3600_000,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      };
      const primeira = reais.listarRuns(APLICAR, janela);
      reais.invalidarRuns({ workflow: APLICAR, projeto: nomeDaLoja(0) });
      const segunda = reais.listarRuns(APLICAR, {
        ...janela,
        ate: janela.ate + 1_000,
      });
      liberar();
      await Promise.all([primeira, segunda]);
      assertEquals(chamadas.length, 2, "a 2ª pergunta tinha de ler por conta");
    },
    { rodarGh },
  );
});

Deno.test("cache: a janela da leitura guardada tem de COBRIR a pedida — janela que começa mais cedo que a guardada lê de novo", async () => {
  const gh = cenarioPequeno();
  await comDependenciasReais(
    async (reais) => {
      await reais.listarRuns(APLICAR, {
        desde: AGORA - 3600_000,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      });
      const a = gh.conta.invocacoes;
      await reais.listarRuns(APLICAR, {
        desde: AGORA - 2 * 3600_000,
        ate: AGORA + 3600_000 + 1_000,
        projetos: [nomeDaLoja(0)],
      });
      assertEquals(gh.conta.invocacoes, a + 1);
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: falha de REDE não fica guardada, mesmo com a leitura compartilhada (a próxima tenta de novo)", async () => {
  let n = 0;
  const rodarGh = async () => {
    n++;
    if (n === 1) throw new Error("HTTP 502");
    return JSON.stringify([]);
  };
  await comDependenciasReais(
    async (reais) => {
      const janela = {
        desde: AGORA - 7 * 3600_000,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      };
      let caiu = false;
      try {
        await reais.listarRuns(APLICAR, janela);
      } catch {
        caiu = true;
      }
      assert(caiu);
      assertEquals(await reais.listarRuns(APLICAR, janela), []);
    },
    { rodarGh },
  );
  assertEquals(n, 2);
});

Deno.test("criarLeitorDeRuns: validade negativa ou inválida volta ao comportamento de antes (só a MESMA janela acerta)", async () => {
  const gh = cenarioPequeno();
  const leitor = criarLeitorDeRuns({
    executarGh: gh.rodarGh,
    repo: "x/y",
    validadeMs: Number.NaN,
  });
  const janela = (extra) => ({
    desde: AGORA - 7 * 3600_000 + extra,
    ate: AGORA + 3600_000 + extra,
  });
  await leitor.listarRuns(APLICAR, janela(0));
  await leitor.listarRuns(APLICAR, janela(0));
  assertEquals(gh.conta.invocacoes, 1, "a mesma janela acerta");
  await leitor.listarRuns(APLICAR, janela(1));
  assertEquals(gh.conta.invocacoes, 2, "janela nova relê");
});

/** `n` applies criados no MESMO segundo, `quando` ms (a faixa não divide mais). */
const applysNoMesmoSegundo = (n, quando) =>
  Array.from({ length: n }, (_, k) =>
    applyDaLoja(700_000 + k, k % 5, segundo(quando)),
  );

Deno.test("cache: o estouro da janela vale só para a MESMA janela — uma janela menor, que não pega os 1200 runs do mesmo segundo, lê por conta e CABE", async () => {
  const gh = githubContando({
    [CONFERIR]: [],
    [APLICAR]: applysNoMesmoSegundo(1200, AGORA - 3 * DIA),
  });
  await comDependenciasReais(
    async (reais) => {
      const larga = {
        desde: AGORA - 10 * DIA,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      };
      let estouro = null;
      try {
        await reais.listarRuns(APLICAR, larga);
      } catch (e) {
        estouro = e;
      }
      assertEquals(estouro?.code, "JANELA_ESTOUROU");
      // a mesma janela estoura igual, sem reler o GitHub
      const lidas = gh.conta.invocacoes;
      let denovo = null;
      try {
        await reais.listarRuns(APLICAR, larga);
      } catch (e) {
        denovo = e;
      }
      assertEquals(denovo?.code, "JANELA_ESTOUROU");
      assertEquals(gh.conta.invocacoes, lidas);
      // a janela menor não tem os 1200: lê por conta própria e devolve
      const estreita = await reais.listarRuns(APLICAR, {
        desde: AGORA - 3600_000,
        ate: AGORA + 3600_000 + 1_000,
        projetos: [nomeDaLoja(0)],
      });
      assert(Array.isArray(estreita), "a janela menor lê e devolve a lista");
      assert(gh.conta.invocacoes > lidas, "a janela menor tinha de ler");
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: janela INVERTIDA (desde depois de ate) nunca é servida pela lista guardada — com 1000+ runs lê por conta e estoura, como sempre", async () => {
  // 1200 applies, um por minuto, ANTES de AGORA: passa do teto de 1000 do GitHub
  const runs = Array.from({ length: 1200 }, (_, i) =>
    applyDaLoja(3_000_000 + i, 0, AGORA - 10 * MIN - i * MIN),
  );
  const gh = githubContando({ [CONFERIR]: [], [APLICAR]: runs });
  await comDependenciasReais(
    async (reais) => {
      // uma leitura boa fica guardada: a janela dela é larga
      const boa = await reais.listarRuns(APLICAR, {
        desde: AGORA - 3 * 3600_000,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      });
      assert(boa.length > 0 && boa.length < 1200, "a janela larga filtra");
      const lidas = gh.conta.invocacoes;
      // pedido sem sentido: o fim é ANTES do começo. Cabe "dentro" da janela
      // guardada em números soltos, mas não é janela: tem de ler e estourar.
      let erro = null;
      try {
        await reais.listarRuns(APLICAR, {
          desde: AGORA,
          ate: AGORA - 3600_000,
          projetos: [nomeDaLoja(0)],
        });
      } catch (e) {
        erro = e;
      }
      assertEquals(erro?.code, "JANELA_ESTOUROU");
      assert(gh.conta.invocacoes > lidas, "a janela invertida tinha de ler");
    },
    { rodarGh: gh.rodarGh },
  );
});

Deno.test("cache: quem pegou uma leitura em voo de janela MAIOR que estourou lê por conta própria, se a janela dele é outra", async () => {
  const gh = githubContando({
    [CONFERIR]: [],
    [APLICAR]: applysNoMesmoSegundo(1200, AGORA - 3 * DIA),
  });
  await comDependenciasReais(
    async (reais) => {
      const larga = reais.listarRuns(APLICAR, {
        desde: AGORA - 10 * DIA,
        ate: AGORA + 3600_000,
        projetos: [nomeDaLoja(0)],
      });
      // a leitura larga ainda está em voo quando a estreita chega
      const estreita = reais.listarRuns(APLICAR, {
        desde: AGORA - 3600_000,
        ate: AGORA + 3600_000 + 1_000,
        projetos: [nomeDaLoja(1)],
      });
      const [a, b] = await Promise.allSettled([larga, estreita]);
      assertEquals(a.status, "rejected");
      assertEquals(a.reason?.code, "JANELA_ESTOUROU");
      assertEquals(b.status, "fulfilled");
      assert(Array.isArray(b.value));
    },
    { rodarGh: gh.rodarGh },
  );
});

// ====================================================================
// 4) Diferencial: a decisão com a lista compartilhada é a MESMA da leitura de antes
// ====================================================================

Deno.test("diferencial: 400 passos de 12 lojas (disparo, apply em voo, fim do run, leituras) — a decisão com a lista compartilhada é idêntica à de ler tudo de novo a cada volta", async () => {
  // gerador pseudoaleatório fixo: o teste repete igual
  let semente = 20261202;
  const sorteio = (n) => {
    semente = (semente * 1664525 + 1013904223) % 4294967296;
    return Math.floor(semente / 65536) % n;
  };
  const LOJAS = 12;
  const gh = githubContando(historiaDe(LOJAS));
  let proximoId = 3_000_000;
  const resumo = (r) => ({
    estado: r.estado,
    motivo: r.motivo,
    run: r.run?.databaseId ?? null,
  });
  const decisoes = new Set();
  await comDependenciasReais(
    async (novo) => {
      // a leitura de ANTES: cada volta com o seu `agora` não acerta a lista
      const antes = dependenciasReais({
        rodarGh: gh.rodarGh,
        validadeDaListaDeRunsMs: 0,
      });
      const avisar = (workflow, loja) =>
        novo.invalidarRuns({ workflow, projeto: nomeDaLoja(loja) });
      let t = AGORA + 60_000;
      const emVoo = new Map(); // id do run → { run, loja }
      for (let passo = 0; passo < 400; passo++) {
        t += (1 + sorteio(20)) * 1000;
        const i = sorteio(LOJAS);
        const sorte = sorteio(10);
        if (sorte < 3) {
          // o robô dispara uma conferência (verde na hora) e avisa
          gh.adicionar(CONFERIR, conferenciaDaLoja(proximoId++, i, t));
          avisar(CONFERIR, i);
        } else if (sorte < 5) {
          // o robô dispara um apply (em voo) e avisa
          const run = applyDaLoja(proximoId++, i, t, {
            status: "in_progress",
            conclusion: null,
            updatedAt: iso(t),
          });
          gh.adicionar(APLICAR, run);
          emVoo.set(run.databaseId, { run, loja: i });
          avisar(APLICAR, i);
        } else if (sorte < 7 && emVoo.size) {
          // um apply em voo termina e o robô avisa
          const [id, { run, loja }] = [...emVoo][sorteio(emVoo.size)];
          emVoo.delete(id);
          gh.adicionar(APLICAR, {
            ...run,
            status: "completed",
            conclusion: "success",
            updatedAt: iso(t),
          });
          avisar(APLICAR, loja);
        }
        // duas lojas leem a prova nos dois leitores
        for (const j of [i, sorteio(LOJAS)]) {
          const a = resumo(await provar(antes, j, t));
          const b = resumo(await provar(novo, j, t));
          assertEquals(
            b,
            a,
            `passo ${passo}, loja ${j}: ${JSON.stringify({ a, b, i, sorte })}`,
          );
          decisoes.add(`${a.estado}|${a.run === null}`);
        }
      }
    },
    { rodarGh: gh.rodarGh },
  );
  // o teste só vale se exercitou os dois lados: prova positiva e prova vencida
  assert(decisoes.has("POSITIVA|false"), [...decisoes].join(", "));
  assert(decisoes.has("SEM_EVIDENCIA|false"), [...decisoes].join(", "));
});
