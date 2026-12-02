// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: os caminhos são pastas temporárias criadas aqui, e as chaves indexadas são refs e ids constantes do próprio teste. */
/**
 * ANTES DE CRESCER, limite 2 (01/12/2026): "FALHOU parado dispara 1 conferir por
 * job, sem teto" (resolver-incertos.mjs, fase 2 da D11). Com 300 lojas paradas
 * eram 300 conferir em série, a cada job, sempre os mesmos. Nada de rede: o
 * transporte, o livro v2 e o diário v1 são os do teste do T6m
 * (tests/frota_job_resolver_incertos_test.ts), com o portão de verdade.
 *
 * O QUE ESTES TESTES MEDEM (a borda, e cada um tem o mutante que o derruba):
 *  - TETO: no máximo `tetoDeConferir` conferir novos por job; o resto PARA com
 *    o motivo TETO_DE_CONFERIR_DO_JOB (nunca erro calado, nunca "resolvido");
 *    a tentativa que o gh recusa também gasta o teto;
 *  - MEMÓRIA: o conferir já feito neste SHA para a mesma loja e consulta (está no
 *    LIVRO, que o artefato leva de um job ao outro) é reaproveitado no re-run,
 *    com o mesmo desfecho, SEM disparar outro; o job seguinte avança para as
 *    lojas que o teto deixou de fora;
 *  - a memória nunca afrouxa: só vale para o FALHOU (o único desfecho dele, o
 *    "rodou", um commit não desfaz); o INCERTO reconfere com a trava de agora
 *    (o "nao-rodou" depende dela); conferir velho (> 3 h) ou anterior ao fim do
 *    apply não vale; livro que não se lê = sem memória, e o teto continua valendo.
 */
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { criarRitmo } from "../scripts/frota/orquestrador/disparar.mjs";
import { criarEvidenciaCombinada } from "../scripts/frota/orquestrador/evidencia-combinada.mjs";
import {
  WORKFLOW_DO_APPLY,
  fecharRestaurados,
  lerAppliesEmAndamentoDoLivro,
} from "../scripts/frota/orquestrador/job/fechar-restaurados.mjs";
import { JANELA_DO_JOB_MS } from "../scripts/frota/orquestrador/job/janela.mjs";
import { IDADE_MAXIMA_DA_FICHA_MS } from "../scripts/frota/orquestrador/job/refresco.mjs";
import {
  IDADE_MAXIMA_DO_CONFERIR_REAPROVEITADO_MS,
  TETO_DE_CONFERIR_POR_JOB,
  resolverAppliesIncertos,
} from "../scripts/frota/orquestrador/job/resolver-incertos.mjs";
import { criarLivro } from "../scripts/frota/orquestrador/livro.mjs";
import { tituloDoRun } from "../scripts/frota/orquestrador/transporte-local.mjs";

const SHA = "a".repeat(40);
const RAMO = "claude/app-major-upgrade-wmc8x2";
const REF = "nnnnnnnnnnnnnnnnnnnn"; // loja-norte
const REF_B = "ssssssssssssssssssss"; // loja-sul
const REF_C = "llllllllllllllllllll"; // loja-leste
const REF_D = "oooooooooooooooooooo"; // loja-oeste
const PROJETO = {
  [REF]: "loja-norte",
  [REF_B]: "loja-sul",
  [REF_C]: "loja-leste",
  [REF_D]: "loja-oeste",
};
const CONSULTA = "9a-fixture-aplicado";
const V1 = "20261201000000";
const CONFERIR = "conferir-banco-da-loja.yml";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const HORA = 3_600_000;
const MARCA = "ESTADO DESCONHECIDO: a transação pode ter comitado";

const PASTAS = [];
const LIVROS = [];
function pasta(prefixo) {
  const p = Deno.makeTempDirSync({ prefix: `frota-antes-${prefixo}-` });
  PASTAS.push(p);
  return p;
}
globalThis.addEventListener("unload", () => {
  for (const l of LIVROS) l.encerrar();
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});

/** Relógio que anda 1 s a cada leitura (o fim de um passo é sempre depois do começo). */
function relogioDe(t0) {
  const r = {
    t: t0,
    agora: () => {
      r.t += 1000;
      return r.t;
    },
    dormir: async (ms) => {
      r.t += ms;
    },
  };
  return r;
}

const veredito = (ref, okFalse = 0) =>
  `passo 1\nVEREDITO-CONSULTA consulta=${CONSULTA} ref=${ref} sha=${SHA} linhas=5 ok_false=${okFalse} ok_nao_booleano=0 rol=ok\nfim\n`;

const ghVazio = async (args) => {
  if (args[0] === "run" && args[1] === "list") return "[]";
  throw new Error("HTTP 404");
};

const inputsDoApply = (ref) => ({
  projeto: PROJETO[ref],
  expected_sha: SHA,
  migracoes: `${V1}_x.sql`,
});

/** O ledger de uma loja real nunca é vazio: tem as migrations antigas. */
const ANTIGA = "20260101000000";
const textoDoLedger = (versoes) =>
  `Local | Remote | Time (UTC)\n${[ANTIGA, ...versoes].map((v) => ` ${v} | ${v} | 2026-12-01`).join("\n")}\n`;

// ----------------------------------------------------------- a run 1 (o morto)

/**
 * A execução ANTERIOR, que morreu: cada item de `applies` = { ref, como:
 * "em-andamento" | "failure", conferirAntes? }. `failure` termina com a marca
 * ESTADO DESCONHECIDO (o FALHOU parado da D11). `conferirAntes` põe no livro um
 * conferir que terminou ANTES de o apply acabar.
 */
function run1(applies) {
  const dirDiario = pasta("diario");
  const dirLivro = pasta("livro");
  const rel = relogioDe(T0);
  const caminho = path.join(dirLivro, "livro.json");
  const livro = criarLivro({ caminho, relogio: rel });
  const { diario } = abrirDiario({
    pasta: dirDiario,
    sha: SHA,
    pid: 100,
    host: "run 1",
    usuario: "job-anterior",
    processoVivo: () => false,
    relogio: rel,
  });
  const ids = [];
  for (const a of applies) {
    const inputs = inputsDoApply(a.ref);
    const run = livro.registrar({
      workflow: WORKFLOW_DO_APPLY,
      displayTitle: tituloDoRun(WORKFLOW_DO_APPLY, inputs),
      headSha: SHA,
      inputs,
    });
    const id = diario.anotarDisparo(a.ref, {
      etapa: "aplicar",
      consulta: CONSULTA,
      disparo: { workflow: WORKFLOW_DO_APPLY, ref: RAMO, inputs },
    });
    diario.anotarRun(id, run.databaseId);
    if (a.conferirAntes) {
      const ci = {
        consulta: CONSULTA,
        projeto: PROJETO[a.ref],
        expected_sha: SHA,
      };
      const c = livro.registrar({
        workflow: CONFERIR,
        displayTitle: tituloDoRun(CONFERIR, ci),
        headSha: SHA,
        inputs: ci,
      });
      livro.concluir(c.databaseId, {
        conclusion: "success",
        log: veredito(a.ref, 0),
      });
      rel.t += 60_000;
    }
    if (a.como === "failure")
      livro.concluir(run.databaseId, {
        conclusion: "failure",
        log: `FALHOU: FALHOU no apply de x.sql | ${MARCA}\n`,
      });
    ids.push({ id, runId: run.databaseId, ref: a.ref });
  }
  livro.encerrar(); // o processo morreu
  diario.fechar();
  return { dirDiario, dirLivro, caminho, rel, ids };
}

// ----------------------------------------------------------- a run 2 (o novo)

const inventarioDe = (refs) => () => ({
  lojas: refs.map((ref) => ({
    ref,
    canal: { migrations: PROJETO[ref], projetosNoMesmoBanco: [] },
  })),
});

/** O transporte falso: registra o conferir no livro de verdade, e conta TODA chamada. */
function transporteFalso(livro, { ficha = {}, recusar = false } = {}) {
  const chamadas = [];
  const estados = new Map();
  const api = async ({ metodo, caminho, corpo }) => {
    chamadas.push({ metodo, caminho, corpo });
    const d = /workflows\/([^/]+)\/dispatches$/.exec(caminho);
    if (metodo === "POST" && d) {
      if (recusar)
        return { status: 422, headers: new Map(), corpo: { message: "no" } };
      const inputs = corpo.inputs;
      const run = livro.registrar({
        workflow: d[1],
        displayTitle: tituloDoRun(d[1], inputs),
        headSha: SHA,
        inputs,
      });
      const ref = Object.keys(PROJETO).find(
        (r) => PROJETO[r] === inputs.projeto,
      );
      livro.concluir(run.databaseId, {
        conclusion: "success",
        log: veredito(ref, ficha[ref] === "NEGATIVA" ? 1 : 0),
      });
      estados.set(run.databaseId, ["completed", "success", d[1]]);
      return {
        status: 200,
        headers: new Map(),
        corpo: {
          workflow_run_id: run.databaseId,
          run_url: null,
          html_url: null,
        },
      };
    }
    const r = /runs\/(\d+)$/.exec(caminho);
    if (metodo === "GET" && r) {
      const e = estados.get(Number(r[1]));
      return {
        status: 200,
        headers: new Map(),
        corpo: {
          id: Number(r[1]),
          path: `.github/workflows/${e?.[2]}`,
          head_branch: RAMO,
          event: "workflow_dispatch",
          head_sha: SHA,
        },
      };
    }
    return { status: 404, headers: new Map(), corpo: { message: "nf" } };
  };
  const lerRun = async (id) => {
    const e = estados.get(Number(id));
    if (!e) throw Object.assign(new Error("HTTP 404"), { status: 404 });
    return { databaseId: Number(id), status: e[0], conclusion: e[1] ?? "" };
  };
  const posts = () =>
    chamadas.filter((c) => c.metodo === "POST").map((c) => c.corpo);
  return { api, lerRun, chamadas, posts };
}

/**
 * A execução NOVA: restaura (livro e diário reabertos), fecha os restaurados
 * (T6k), cria a fonte combinada da T4 e deixa tudo pronto para chamar
 * `resolverAppliesIncertos`. Chamar de novo sobre o mesmo `r1` (depois de
 * `m.livro.encerrar()`) é o JOB SEGUINTE: o livro e o diário vêm do disco.
 */
async function run2(
  r1,
  { ledger = {}, ficha = {}, trava, transporte = {}, refs } = {},
) {
  const rel = r1.rel;
  rel.t += HORA;
  const livro = criarLivro({ caminho: r1.caminho, relogio: rel });
  LIVROS.push(livro);
  const fonte = criarEvidenciaCombinada({
    livro,
    sha: SHA,
    rodarGh: ghVazio,
    relogio: rel,
    runsDoLivro: [900],
  });
  const retrato = await lerAppliesEmAndamentoDoLivro(livro, rel);
  const aberto = abrirDiario({
    pasta: r1.dirDiario,
    sha: SHA,
    pid: 101,
    host: "run 2",
    usuario: "restauracao",
    processoVivo: () => false,
    relogio: rel,
  }).diario;
  await fecharRestaurados({ diario: aberto, livro, relogio: rel });
  aberto.fechar();
  const m = {
    ...r1,
    rel,
    livro,
    fonte,
    retrato,
    ledger,
    trava,
    lerTravaChamadas: [],
  };
  m.transporte = transporteFalso(livro, { ficha, ...transporte });
  const todasAsRefs = refs ?? [...new Set(r1.ids.map((i) => i.ref))];
  m.deps = {
    inventario: inventarioDe(todasAsRefs),
    relogio: rel,
    portao: {
      canais: { ramoDaRelease: RAMO, validadeDaEvidenciaHoras: 6 },
      topoDoRamo: async () => SHA,
      arvoreIgual: async () => true,
      listarRuns: fonte.listarRuns,
      logDoRun: fonte.logDoRun,
      migrationList: async (ref) => {
        const v = m.ledger[ref];
        if (v === null || v === undefined) throw new Error("ledger ilegível");
        return textoDoLedger(v);
      },
    },
  };
  return m;
}

const chamar = (m, extra = {}) =>
  resolverAppliesIncertos({
    pasta: m.dirDiario,
    sha: SHA,
    ramo: RAMO,
    restaurado: true,
    host: "run 2",
    livro: m.livro,
    retrato: m.retrato,
    api: m.transporte.api,
    lerRun: m.transporte.lerRun,
    ritmo: criarRitmo({ relogio: m.rel }),
    relogio: m.rel,
    lerTrava:
      m.trava === undefined
        ? undefined
        : async (x) => {
            m.lerTravaChamadas.push(x);
            return m.trava;
          },
    deps: m.deps,
    ...extra,
  });

const LIVRE = { lida: true, livre: true };
const OCUPADA = { lida: true, livre: false };
const motivos = (r) => r.parados.map((p) => p.porque);
const lojasDos = (r, porque) =>
  r.parados.filter((p) => p.porque === porque).map((p) => p.loja);
const estadoDoDisco = (m) =>
  JSON.parse(Deno.readTextFileSync(path.join(m.dirDiario, "diario.json")));
const disparoDe = (m, id) =>
  estadoDoDisco(m).lojas[id.split("#")[0]].disparos.find((d) => d.id === id);

/** Quatro lojas com o apply FALHOU (marca), ledger vazio e ficha NEGATIVA: o FALHOU parado. */
const quatroParadas = () =>
  run1([
    { ref: REF, como: "failure" },
    { ref: REF_B, como: "failure" },
    { ref: REF_C, como: "failure" },
    { ref: REF_D, como: "failure" },
  ]);
const paradas = (r1) => ({
  ledger: Object.fromEntries(r1.ids.map((i) => [i.ref, []])),
  ficha: Object.fromEntries(r1.ids.map((i) => [i.ref, "NEGATIVA"])),
  trava: LIVRE,
});

// ============================================================= o teto

Deno.test("o teto padrão cabe na janela: inteiro, positivo, e o caso típico (3 min cada) não passa de 1/6 da janela do job (45 min), e o valor é exatamente 15", () => {
  assert(Number.isSafeInteger(TETO_DE_CONFERIR_POR_JOB));
  assert(TETO_DE_CONFERIR_POR_JOB >= 1);
  assert(TETO_DE_CONFERIR_POR_JOB * 3 * 60_000 <= JANELA_DO_JOB_MS / 6);
  assertEquals(JANELA_DO_JOB_MS / 6, 45 * 60_000);
  assertEquals(TETO_DE_CONFERIR_POR_JOB, 15);
  // o mesmo limite do refresco: a memória nunca é mais velha que a ficha que ele aceita
  assertEquals(
    IDADE_MAXIMA_DO_CONFERIR_REAPROVEITADO_MS,
    IDADE_MAXIMA_DA_FICHA_MS,
  );
});

Deno.test("TETO: 4 lojas FALHOU paradas com teto 2 = 2 conferir saem; as outras 2 PARAM com TETO_DE_CONFERIR_DO_JOB (nada resolvido, nada gravado)", async () => {
  const r1 = quatroParadas();
  const m = await run2(r1, paradas(r1));
  const r = await chamar(m, { tetoDeConferir: 2 });
  assertEquals(m.transporte.posts().length, 2);
  assertEquals(lojasDos(r, "TETO_DE_CONFERIR_DO_JOB"), [REF_C, REF_D]);
  assertEquals(lojasDos(r, "SEM_DECISAO_DO_LEDGER"), [REF, REF_B]);
  assertEquals(r.resolvidos, []);
  assertEquals(r.conferirsDisparados, 2);
  assertEquals(r.conferirsReaproveitados, 0);
  // a parada diz o teto, para o dono saber que rodar de novo avança
  const teto = r.parados.find((p) => p.porque === "TETO_DE_CONFERIR_DO_JOB");
  assertStringIncludes(String(teto.detalhe), "2");
  // o diário não ganhou resolução nenhuma
  for (const i of r1.ids) assertEquals(disparoDe(m, i.id).resolucao, undefined);
});

Deno.test("TETO: o conferir de TODAS as quatro cabe no teto padrão (a conta não corta quem cabe)", async () => {
  const r1 = quatroParadas();
  const m = await run2(r1, paradas(r1));
  const r = await chamar(m);
  assertEquals(m.transporte.posts().length, 4);
  assertEquals(lojasDos(r, "TETO_DE_CONFERIR_DO_JOB"), []);
});

Deno.test("TETO: a tentativa que o gh RECUSA também gasta o teto (senão o teto não segura o gh que falha)", async () => {
  const r1 = quatroParadas();
  const m = await run2(r1, { ...paradas(r1), transporte: { recusar: true } });
  const r = await chamar(m, { tetoDeConferir: 1 });
  assertEquals(m.transporte.posts().length, 1);
  assertEquals(lojasDos(r, "CONFERIR_NAO_SAIU"), [REF]);
  assertEquals(lojasDos(r, "TETO_DE_CONFERIR_DO_JOB"), [REF_B, REF_C, REF_D]);
});

Deno.test("TETO: `tetoDeConferir` torto (0, negativo, fracionário, texto) é recusa de entrada, não teto infinito", async () => {
  const r1 = quatroParadas();
  const m = await run2(r1, paradas(r1));
  for (const torto of [0, -1, 1.5, "3", Number.NaN, Number.POSITIVE_INFINITY])
    await assertRejects(
      () => chamar(m, { tetoDeConferir: torto }),
      Error,
      "tetoDeConferir",
    );
  assertEquals(m.transporte.posts().length, 0);
});

// ============================================================= a memória

Deno.test("MEMÓRIA: o job SEGUINTE reaproveita o conferir do anterior (0 disparos), com o mesmo desfecho: parado, nada gravado", async () => {
  const r1 = run1([{ ref: REF, como: "failure" }]);
  const m1 = await run2(r1, paradas(r1));
  const a = await chamar(m1);
  assertEquals(m1.transporte.posts().length, 1);
  assertEquals(motivos(a), ["SEM_DECISAO_DO_LEDGER"]);

  m1.livro.encerrar(); // o job acabou: o livro vai no artefato
  const m2 = await run2(r1, paradas(r1));
  const b = await chamar(m2);
  assertEquals(m2.transporte.posts().length, 0, "não disparou outro conferir");
  assertEquals(b.conferirsDisparados, 0);
  assertEquals(b.conferirsReaproveitados, 1);
  assertEquals(motivos(b), ["SEM_DECISAO_DO_LEDGER"]);
  assertEquals(b.resolvidos, []);
  assertEquals(
    m2.lerTravaChamadas,
    [],
    "conferir reaproveitado não lê a trava",
  );
});

Deno.test("MEMÓRIA + TETO: o job seguinte reaproveita as 2 já conferidas e avança para as 2 que o teto deixou de fora", async () => {
  const r1 = quatroParadas();
  const m1 = await run2(r1, paradas(r1));
  await chamar(m1, { tetoDeConferir: 2 });
  m1.livro.encerrar();
  const m2 = await run2(r1, paradas(r1));
  const b = await chamar(m2, { tetoDeConferir: 2 });
  assertEquals(m2.transporte.posts().length, 2);
  assertEquals(b.conferirsReaproveitados, 2);
  assertEquals(b.conferirsDisparados, 2);
  assertEquals(lojasDos(b, "TETO_DE_CONFERIR_DO_JOB"), []);
  assertEquals(
    b.parados.map((p) => p.loja).sort(),
    [REF, REF_B, REF_C, REF_D].sort(),
  );
});

Deno.test("MEMÓRIA: a queda ENTRE o conferir e a resolução não perde o 'rodou': o job seguinte reaproveita a ficha POSITIVA e resolve, sem disparar outro", async () => {
  const r1 = run1([{ ref: REF, como: "failure" }]);
  const dados = { ledger: { [REF]: [V1] }, ficha: { [REF]: "POSITIVA" } };
  const m1 = await run2(r1, dados);
  // o job 1 cai depois do conferir, antes de decidir (a leitura da ficha lança)
  const a = await chamar(m1, {
    deps: {
      ...m1.deps,
      provaDoApply: async () => {
        throw new Error("o job morreu aqui");
      },
    },
  });
  assertEquals(motivos(a), ["SEM_PROVA"]);
  assertEquals(m1.transporte.posts().length, 1);
  m1.livro.encerrar();
  const m2 = await run2(r1, dados);
  const b = await chamar(m2);
  assertEquals(m2.transporte.posts().length, 0);
  assertEquals(b.conferirsReaproveitados, 1);
  assertEquals(
    b.resolvidos.map((x) => [x.id, x.como]),
    [[r1.ids[0].id, "rodou"]],
  );
  assertEquals(disparoDe(m2, r1.ids[0].id).resolucao.como, "rodou");
});

Deno.test("MEMÓRIA é só do FALHOU: o INCERTO reconfere com a trava de agora (e o nao-rodou volta a sair); o teto vale para ele", async () => {
  const dados = {
    ledger: { [REF]: [] },
    ficha: { [REF]: "NEGATIVA" },
    trava: OCUPADA,
  };
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m1 = await run2(r1, dados);
  const a = await chamar(m1);
  assertEquals(a.resolvidos, [], "trava ocupada: nada se resolve");
  assertEquals(m1.transporte.posts().length, 1);
  m1.livro.encerrar();
  // o job seguinte: a trava soltou. O conferir do job 1 existe no livro, mas NÃO vale
  const m2 = await run2(r1, { ...dados, trava: LIVRE });
  const b = await chamar(m2);
  assertEquals(m2.transporte.posts().length, 1, "reconferiu");
  assertEquals(b.conferirsReaproveitados, 0);
  assertEquals(
    b.resolvidos.map((x) => x.como),
    ["nao-rodou"],
  );
  // e o teto vale para o INCERTO também
  const r3 = run1([
    { ref: REF, como: "em-andamento" },
    { ref: REF_B, como: "em-andamento" },
  ]);
  const m3 = await run2(r3, {
    ledger: { [REF]: [], [REF_B]: [] },
    ficha: { [REF]: "NEGATIVA", [REF_B]: "NEGATIVA" },
    trava: LIVRE,
  });
  const c = await chamar(m3, { tetoDeConferir: 1 });
  assertEquals(m3.transporte.posts().length, 1);
  assertEquals(lojasDos(c, "TETO_DE_CONFERIR_DO_JOB"), [REF_B]);
});

Deno.test("MEMÓRIA: conferir com MAIS de 3 h não se reaproveita: dispara outro", async () => {
  const r1 = run1([{ ref: REF, como: "failure" }]);
  const m1 = await run2(r1, paradas(r1));
  await chamar(m1);
  m1.livro.encerrar();
  r1.rel.t += 4 * HORA;
  const m2 = await run2(r1, paradas(r1));
  const b = await chamar(m2);
  assertEquals(m2.transporte.posts().length, 1);
  assertEquals(b.conferirsReaproveitados, 0);
  assertEquals(b.conferirsDisparados, 1);
});

Deno.test("MEMÓRIA: conferir anterior ao FIM do apply não vale como ficha dele: dispara outro", async () => {
  const r1 = run1([{ ref: REF, como: "failure", conferirAntes: true }]);
  const m = await run2(r1, paradas(r1));
  const r = await chamar(m);
  assertEquals(m.transporte.posts().length, 1);
  assertEquals(r.conferirsReaproveitados, 0);
});

Deno.test("MEMÓRIA: livro que não se lê para a memória = sem memória (dispara), e o TETO continua valendo", async () => {
  const r1 = quatroParadas();
  const m = await run2(r1, paradas(r1));
  const cego = {
    listarRuns: async (workflow, o) => {
      if (workflow === CONFERIR) throw new Error("JANELA_ESTOUROU");
      return m.livro.listarRuns(workflow, o);
    },
    logDoRun: (id) => m.livro.logDoRun(id),
    concluir: (id, o) => m.livro.concluir(id, o),
  };
  const r = await chamar(m, { livro: cego, tetoDeConferir: 2 });
  assertEquals(m.transporte.posts().length, 2);
  assertEquals(lojasDos(r, "TETO_DE_CONFERIR_DO_JOB"), [REF_C, REF_D]);
});

Deno.test("MEMÓRIA: o conferir de OUTRA loja não vale para esta (o título é o da loja e da consulta)", async () => {
  const r1 = run1([
    { ref: REF, como: "failure" },
    { ref: REF_B, como: "failure" },
  ]);
  const m1 = await run2(r1, paradas(r1));
  await chamar(m1, { tetoDeConferir: 1 }); // só a loja-norte foi conferida
  m1.livro.encerrar();
  const m2 = await run2(r1, paradas(r1));
  const b = await chamar(m2);
  const projetos = m2.transporte.posts().map((p) => p.inputs.projeto);
  assertEquals(projetos, ["loja-sul"], "só a loja-sul precisava de conferir");
  assertEquals(b.conferirsReaproveitados, 1);
});
