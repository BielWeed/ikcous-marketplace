// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes e mapas fechados do próprio arquivo. */
/**
 * scripts/frota/orquestrar-release.mjs com o frota.yml (E2, T10, PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * O desenho: o canário (IKCOUS) e as lojas fora da org seguem pelo caminho
 * ANTIGO (atualizarFrota); só quando isso termina PRONTA, sem pausa do login,
 * e há lojas da org, sai UM frota.yml. Nada de rede: o portão, a frota, o gh, a
 * API de dispatch e o leitor do artefato (T9) são dublês; o diário e o
 * resumo são os de verdade, numa pasta temporária fora do repositório.
 *
 * O QUE ESTES TESTES MEDEM (cada um com o mutante que o derruba):
 *  - com 1, 3 e 300 lojas da org = EXATAMENTE 1 dispatch; o promover é espião
 *    e nunca é chamado; o caminho antigo recebe só o canário e as de fora;
 *  - `--sem-job` = o caminho antigo inteiro: nenhum dispatch, nem a leitura da org;
 *  - canário não PRONTA, pausa do login, ensaio vermelho = nenhum dispatch;
 *  - IKCOUS, Savy e o canário nunca vão ao job, mesmo que a lista diga;
 *  - o ensaio não barra a frota por causa da prontidão das lojas do job (elas
 *    ainda não receberam a release: é o que o frota.yml vai fazer), mas barra
 *    qualquer outro bloqueio delas;
 *  - código de saída: só `success` + artefato validado = 0; o resto 1/2/3/4/5;
 *  - `resolucoes` só da flag do dono, sem eco; `login_conferido=sim` só com a flag;
 *  - o portão da montagem real recebe `frota: { sha }`.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { ARQUIVO_DO_DIARIO } from "../scripts/frota/orquestrador/diario.mjs";
import { WORKFLOWS_DISPARAVEIS } from "../scripts/frota/orquestrador/disparar.mjs";
import {
  PASSO_DA_FROTA,
  PASSO_DA_VARREDURA,
} from "../scripts/frota/orquestrador/disparo-da-frota.mjs";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import {
  REFS_NUNCA_TOCADAS,
  WORKFLOWS_DO_TRANSPORTE,
} from "../scripts/frota/orquestrador/transporte-local.mjs";
import {
  CODIGO,
  USO,
  dependenciasDaFrota,
  lerArgumentos,
  linhaDeRetomada,
  lojasComTrabalhoNoJob,
  main,
  orquestrarRelease,
} from "../scripts/frota/orquestrar-release.mjs";

const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const OUTRO = "4".repeat(40);
const RAMO = "claude/release-teste";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const C = "canariocanariocanari";
const SAVY = "gnjsrucsmjkajijrakzr";
const DPL = "dpl_Teste123";
const RUN = 46_400_000_001;
const PROVA = 46_300_000_005;
const SENTINELA = "SENTINELA-DO-MOTIVO-DO-DONO";

const PASTAS = [];
function pastaFora() {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), "orq-job-"));
  PASTAS.push(p);
  return path.join(p, "saida");
}
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) fs.rmSync(p, { recursive: true, force: true });
});

/** Um ref de 20 letras para a loja `i` (só a-j: letras, nunca dígitos). */
const refN = (i) =>
  `loja${[...String(i).padStart(16, "0")].map((d) => "abcdefghij"[Number(d)]).join("")}`;

/** O diário do job: cada uma das `n` lojas da org com o passo que a provou. */
const diarioDoJobDe = (n, extra = {}) => ({
  versao: 1,
  sha: SHA,
  lojas: Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      refN(i),
      {
        disparos: [
          {
            id: `${refN(i)}#1`,
            etapa: "conferir",
            consulta: "9a-x",
            workflow: "conferir-banco-da-loja.yml",
            ref: RAMO,
            inputs: { projeto: `loja-${i}` },
            situacao: "TERMINOU",
            runId: 46_400_000_100 + i,
            resultado: { estado: "SUCESSO" },
          },
        ],
      },
    ]),
  ),
  ...extra,
});

function inventarioCom(n) {
  return {
    lojas: [
      { ref: C, projeto: "ikcous-publicada", titulo: "Canario", canario: true },
      { ref: SAVY, projeto: "savy", titulo: "Savy", canario: false },
      ...Array.from({ length: n }, (_, i) => ({
        ref: refN(i),
        projeto: `loja-${i}`,
        titulo: `Loja ${i}`,
        canario: false,
      })),
    ],
    canario: C,
    recusadas: [],
    problemas: [],
  };
}

/** O ensaio do portão: a prontidão do canário e a de cada loja da org ainda pedem a release. */
function ensaioDe(n, over = {}) {
  const prontidao = (ref, titulo) => ({
    alvo: titulo,
    motivo: "falta a release",
    ref,
    origem: "prontidao",
  });
  return {
    codigo: 1,
    bloqueios: [
      prontidao(C, "Canario"),
      ...Array.from({ length: n }, (_, i) => prontidao(refN(i), `Loja ${i}`)),
    ],
    lojas: [
      { ref: C, titulo: "Canario", shasServidos: [BASE] },
      { ref: SAVY, titulo: "Savy", shasServidos: [BASE] },
      ...Array.from({ length: n }, (_, i) => ({
        ref: refN(i),
        titulo: `Loja ${i}`,
        shasServidos: [BASE],
      })),
    ],
    lojasForaDoAr: [],
    ...over,
  };
}

function leitorPadrao(funcoesQueMudam = []) {
  return (sha, c) => {
    if (c === "supabase/config.toml") return sha === OUTRO ? null : "";
    const m = /^supabase\/functions\/([a-z0-9-]+)\/index\.ts$/.exec(c);
    if (!m) return null;
    return funcoesQueMudam.includes(m[1]) && sha === SHA
      ? `export const versao = "nova";\n`
      : `export const versao = "velha";\n`;
  };
}

const resp = (status, corpo = null, headers = {}) => ({
  status,
  headers: new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  ),
  corpo,
});

const linhaDoLog = (passo, texto) =>
  `frota\t${passo}\t2026-12-01T15:00:00.0000000Z ${texto}`;
const codigoDoPasso = (passo, codigo) =>
  linhaDoLog(passo, `##[error]Process completed with exit code ${codigo}.`);

/**
 * As dependências de mentira. `o`: n (lojas da org), refsDoJob, semLojasDoJob,
 * resultado (estado da frota antiga), funcoes/mudam (login), ensaio, topo,
 * fases (do run do frota.yml), api, gh, carregar, frotas (já em andamento).
 */
function depsDe(o = {}) {
  const n = o.n ?? 3;
  const reg = {
    ensaios: [],
    frotas: [],
    promover: 0,
    lojasDoJob: 0,
    posts: [],
    gets: [],
    carregamentos: 0,
    log: [],
    ordem: [],
  };
  const inventario = inventarioCom(n);
  const refsDoJob = Object.hasOwn(o, "refsDoJob")
    ? o.refsDoJob
    : Array.from({ length: n }, (_, i) => refN(i));
  const portao = {
    politica: { migrationsForaDaRelease: [], ...(o.politica ?? {}) },
    canais: { ramoDaRelease: RAMO, canais: {}, provasDeObjetos: [] },
    topoDoRamo: async () => o.topo ?? SHA,
    listarMigrationsNoSha: async () => [],
    listarFuncoesNoSha: async () => o.funcoes ?? ["criar-pagamento"],
    lerArquivoNoSha: leitorPadrao(o.mudam ?? []),
    arvoreIgual: async () => true,
    promover: async () => {
      reg.promover++;
    },
  };
  const fases = [
    ...(o.fases ?? [
      { status: "queued" },
      { status: "in_progress" },
      { status: "completed", conclusion: "success" },
    ]),
  ];
  const deps = {
    portao,
    publicarRelease: async (opcoes, d) => {
      reg.ensaios.push({ opcoes, d });
      return o.ensaio ?? ensaioDe(n);
    },
    conferirFerramentas: async () => [],
    inventario: () => inventario,
    provaDeBoot: {
      chamar: async () => {
        throw new Error("rede");
      },
    },
    relogio: {
      agora: (() => {
        const t = T0;
        return () => t;
      })(),
      dormir: async () => {},
    },
    atualizarFrota: async (args) => {
      reg.ordem.push("atualizarFrota");
      reg.frotas.push(args);
      reg.ensaioVisto = await args.ensaiar();
      // o canário foi publicado nesta execução: o diário guarda o run que o provou
      const id = args.diario.anotarDisparo(C, {
        etapa: "conferir",
        consulta: "9a-x",
        disparo: {
          workflow: "conferir-banco-da-loja.yml",
          ref: RAMO,
          inputs: {
            consulta: "9a-x",
            projeto: "ikcous-publicada",
            expected_sha: SHA,
          },
        },
      });
      args.diario.anotarRun(id, PROVA);
      args.diario.anotarFim(id, { estado: "SUCESSO" });
      const estado = o.resultado ?? "PRONTA";
      return {
        estado,
        sha: SHA,
        emVoo: args.emVoo,
        canario: C,
        ensaio: { verde: true, problemas: [] },
        parada:
          estado === "PRONTA"
            ? null
            : {
                ref: C,
                estado: estado === "PAUSA_POS_CANARIO" ? estado : "PARADA",
                motivo: "X",
                detalhe: "y",
                comandos: ["# z"],
              },
        problemas: [],
        recusadas: [],
        lojas: args.inventario.lojas.map((l) => ({
          ref: l.ref,
          titulo: l.titulo,
          canario: l.canario === true,
          estado: estado === "PRONTA" || l.canario ? "PRONTA" : "NAO_ABERTA",
          motivo: null,
          detalhe: null,
          versao: estado === "PRONTA" || l.canario ? "RELEASE" : "ANTERIOR",
          passos: [],
        })),
      };
    },
    log: (l) => reg.log.push(String(l)),
  };
  if (!o.semLojasDoJob)
    deps.lojasDoJob = async () => {
      reg.lojasDoJob++;
      if (o.lojasDoJobLanca) throw new Error("cadastro ilegível");
      return refsDoJob;
    };
  // o frota.yml: a API de dispatch, o gh e o leitor do artefato
  deps.api = async (p) => {
    reg.ordem.push(`${p.metodo} ${p.caminho}`);
    if (p.metodo === "POST") {
      reg.posts.push(structuredClone(p));
      if (o.post) return o.post;
      return resp(200, {
        workflow_run_id: RUN,
        run_url: `https://api.github.com/repos/o/r/actions/runs/${RUN}`,
        html_url: `https://github.com/o/r/actions/runs/${RUN}`,
      });
    }
    reg.gets.push(p.caminho);
    return resp(200, {
      id: RUN,
      path: ".github/workflows/frota.yml",
      head_branch: RAMO,
      event: "workflow_dispatch",
      head_sha: SHA,
      status: "queued",
    });
  };
  deps.lerRun = async (id) => {
    const f = fases.length > 1 ? fases.shift() : fases[0];
    return {
      databaseId: id,
      url: `https://github.com/o/r/actions/runs/${id}`,
      ...f,
    };
  };
  deps.rodarGh = async (args) => {
    if (args[0] === "api" && /workflows\/frota\.yml\/runs/.test(args[1])) {
      return JSON.stringify({ workflow_runs: o.frotas ?? [] });
    }
    if (args.includes("--json"))
      return JSON.stringify(
        o.jobs ?? {
          jobs: [
            {
              name: "frota",
              status: "completed",
              conclusion: "failure",
              steps: [
                {
                  name: `${PASSO_DA_FROTA} (x)`,
                  status: "completed",
                  conclusion: "failure",
                  number: 5,
                },
              ],
            },
          ],
        },
      );
    if (args.includes("--log-failed")) return o.logFalho ?? "";
    throw new Error(`gh inesperado: ${args.join(" ")}`);
  };
  deps.carregarLivroDaFrota = async (opcoes) => {
    reg.carregamentos++;
    if (o.carregar) return o.carregar(opcoes);
    return {
      valido: true,
      runId: RUN,
      runsDoLivro: [RUN],
      livro: {},
      diario: diarioDoJobDe(n),
    };
  };
  return { deps, reg };
}

const argumentos = (saida, extra = {}) => ({
  sha: SHA,
  deployment: DPL,
  emVoo: 10,
  saida,
  depoisDoCanario: false,
  semJob: false,
  resolucoes: null,
  canarioProva: null,
  emVooDoJob: null,
  ...extra,
});
const ler = (p) => fs.readFileSync(p, "utf8");

// ------------------------------------------------------------ um dispatch só

for (const n of [1, 3, 300]) {
  Deno.test(`com ${n} loja(s) da org = EXATAMENTE 1 dispatch de frota.yml; o promover é espião e NUNCA é chamado; o caminho antigo só recebe o canário e a Savy`, async () => {
    const saida = pastaFora();
    const { deps, reg } = depsDe({ n });
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, CODIGO.PRONTA, reg.log.join("\n"));
    assertEquals(reg.posts.length, 1);
    assertEquals(
      reg.posts[0].caminho,
      `repos/${REPO_DA_FROTA}/actions/workflows/frota.yml/dispatches`,
    );
    assertEquals(reg.posts[0].corpo.ref, RAMO);
    assertEquals(Object.keys(reg.posts[0].corpo.inputs).sort(), [
      "canario_prova",
      "em_voo",
      "login_conferido",
      "resolucoes",
      "sha",
      "sha_anterior",
    ]);
    assertEquals(reg.posts[0].corpo.inputs.sha, SHA);
    assertEquals(reg.posts[0].corpo.inputs.sha_anterior, BASE);
    assertEquals(reg.posts[0].corpo.inputs.canario_prova, String(PROVA));
    assertEquals(reg.posts[0].corpo.inputs.em_voo, "5");
    // a frota ANTIGA (uma chamada) só anda o canário e a Savy, nunca as da org
    assertEquals(reg.frotas.length, 1);
    assertEquals(
      reg.frotas[0].inventario.lojas.map((l) => l.ref),
      [C, SAVY],
    );
    assertEquals(reg.frotas[0].inventario.canario, C);
    // nunca promove: o ensaio vai sem --promover e o promover recebido lança
    assertEquals(reg.promover, 0);
    assertEquals(reg.ensaios.length, 1);
    assertEquals(reg.ensaios[0].opcoes.promover, false);
    await assertRejects(
      () => reg.ensaios[0].d.promover(DPL),
      Error,
      "nunca promove",
    );
    assertEquals(reg.promover, 0);
    // o dispatch vem DEPOIS da frota antiga terminar PRONTA
    assertEquals(reg.ordem[0], "atualizarFrota");
    assert(reg.ordem.some((x) => x.startsWith("POST")));
    assert(!existsSync(path.join(saida, "trava.json")));
  });
}

function existsSync(p) {
  return fs.existsSync(p);
}

Deno.test("--sem-job é o caminho antigo INTEIRO: nenhum dispatch, a org nem é lida, e a frota recebe o inventário completo", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({ n: 3 });
  const r = await orquestrarRelease(argumentos(saida, { semJob: true }), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  assertEquals(reg.posts.length, 0);
  assertEquals(reg.gets.length, 0);
  assertEquals(reg.lojasDoJob, 0);
  assertEquals(reg.frotas[0].inventario.lojas.length, 5);
  // o ensaio chega à frota INTEIRO (nenhum bloqueio de loja foi tirado)
  assertEquals(reg.ensaioVisto, ensaioDe(3));
  assertEquals(reg.promover, 0);
});

Deno.test("sem lojas da org (hoje a org nem tem slug): nenhum dispatch e o caminho antigo igual ao de sempre", async () => {
  for (const o of [{ refsDoJob: [] }, { semLojasDoJob: true }]) {
    const saida = pastaFora();
    const { deps, reg } = depsDe({ n: 3, ...o });
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, CODIGO.PRONTA);
    assertEquals(reg.posts.length, 0);
    assertEquals(reg.frotas[0].inventario.lojas.length, 5);
    assertEquals(reg.ensaioVisto, ensaioDe(3));
  }
});

Deno.test("a frota antiga que NÃO termina PRONTA (canário parou, pausa, ensaio vermelho, dividida, incerta) NÃO dispara o frota.yml, e diz isso", async () => {
  for (const resultado of [
    "CANARIO_PAROU",
    "ENSAIO_VERMELHO",
    "FROTA_DIVIDIDA",
    "INVENTARIO_INVALIDO",
    "PAUSA_POS_CANARIO",
  ]) {
    const saida = pastaFora();
    const { deps, reg } = depsDe({ resultado });
    const r = await orquestrarRelease(argumentos(saida), deps);
    assert(r.codigo !== CODIGO.PRONTA, resultado);
    assertEquals(reg.posts.length, 0, resultado);
    assertEquals(reg.gets.length, 0);
    assertStringIncludes(reg.log.join("\n"), "NÃO foi disparado");
  }
});

Deno.test("o canário pronto mas com disparo sem desfecho no diário (INCERTO 3) também não dispara o frota.yml", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe();
  const original = deps.atualizarFrota;
  deps.atualizarFrota = async (args) => {
    const r = await original(args);
    args.diario.anotarDisparo(SAVY, {
      etapa: "aplicar",
      consulta: "9a-y",
      disparo: {
        workflow: "aplicar-migrations.yml",
        ref: RAMO,
        inputs: { projeto: "savy", expected_sha: SHA, migracoes: "x.sql" },
      },
    });
    return r;
  };
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.INCERTO);
  assertEquals(reg.posts.length, 0);
});

// ------------------------------------------------------------ a pausa do login

Deno.test("login: release que muda o login pausa no canário (4) e NÃO dispara; com --depois-do-canario dispara com login_conferido=sim; sem login na release, a flag não vira sim", async () => {
  // sem a flag: a frota antiga devolve a pausa
  const a = depsDe({
    funcoes: ["send-otp-email", "criar-pagamento"],
    mudam: ["send-otp-email"],
    resultado: "PAUSA_POS_CANARIO",
  });
  const r1 = await orquestrarRelease(argumentos(pastaFora()), a.deps);
  assertEquals(r1.codigo, CODIGO.PAUSA_POS_CANARIO);
  assertEquals(a.reg.posts.length, 0);
  assertEquals(a.reg.frotas[0].pausarDepoisDoCanario, ["send-otp-email"]);

  // com a flag (a pasta tem a pausa anotada): dispara, com o login conferido
  const saida = pastaFora();
  const primeira = depsDe({
    funcoes: ["send-otp-email", "criar-pagamento"],
    mudam: ["send-otp-email"],
    resultado: "PAUSA_POS_CANARIO",
  });
  await orquestrarRelease(argumentos(saida), primeira.deps);
  const b = depsDe({
    funcoes: ["send-otp-email", "criar-pagamento"],
    mudam: ["send-otp-email"],
  });
  const r2 = await orquestrarRelease(
    argumentos(saida, { depoisDoCanario: true }),
    b.deps,
  );
  assertEquals(r2.codigo, CODIGO.PRONTA, b.reg.log.join("\n"));
  assertEquals(b.reg.frotas[0].pausarDepoisDoCanario, null);
  assertEquals(b.reg.posts.length, 1);
  assertEquals(b.reg.posts[0].corpo.inputs.login_conferido, "sim");

  // flag sem login na release: nunca sim
  const saida3 = pastaFora();
  const semLogin = depsDe({ resultado: "PAUSA_POS_CANARIO" });
  await orquestrarRelease(argumentos(saida3), semLogin.deps);
  const c = depsDe();
  // (a flag só vale com a pausa anotada: a execução anterior pausou)
  const r3 = await orquestrarRelease(
    argumentos(saida3, { depoisDoCanario: true }),
    c.deps,
  );
  assertEquals(r3.codigo, CODIGO.PRONTA);
  assertEquals(c.reg.posts[0].corpo.inputs.login_conferido, "nao");
});

// ------------------------------------------------------------ quem vai ao job

Deno.test("o canário, a IKCOUS e a Savy NUNCA vão ao job, mesmo que a lista da org diga; ref que o inventário não tem é ignorado", async () => {
  const [ikcous] = Object.keys(REFS_NUNCA_TOCADAS);
  const saida = pastaFora();
  const { deps, reg } = depsDe({
    n: 2,
    refsDoJob: [C, SAVY, ikcous, refN(0), "naoexistenaoexistenaoo"],
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  assertEquals(reg.posts.length, 1);
  assertEquals(
    reg.frotas[0].inventario.lojas.map((l) => l.ref),
    [C, SAVY, refN(1)],
    "só a loja 0 saiu do caminho antigo",
  );
  assertEquals(reg.frotas[0].inventario.canario, C);
  // lista que não é lista de refs: nada vai ao job (e nada é dispatchado por engano)
  for (const lixo of [null, "abc", [1, 2], [{}]]) {
    const s = depsDe({ n: 2, refsDoJob: lixo });
    const x = await orquestrarRelease(argumentos(pastaFora()), s.deps);
    assertEquals(x.codigo, CODIGO.USO, JSON.stringify(lixo));
    assertEquals(s.reg.posts.length, 0);
    assertEquals(s.reg.frotas.length, 0);
  }
});

Deno.test("a org não se lê (cadastro ilegível) ou faltam o gh/o leitor do artefato com lojas da org: código 2, NADA disparado nem ensaiado", async () => {
  const a = depsDe({ lojasDoJobLanca: true });
  const r = await orquestrarRelease(argumentos(pastaFora()), a.deps);
  assertEquals(r.codigo, CODIGO.USO);
  assertEquals(a.reg.ensaios.length, 0);
  assertEquals(a.reg.frotas.length, 0);
  assertEquals(a.reg.posts.length, 0);
  for (const faltando of ["rodarGh", "carregarLivroDaFrota", "api", "lerRun"]) {
    const b = depsDe();
    b.deps[faltando] = undefined;
    const x = await orquestrarRelease(argumentos(pastaFora()), b.deps);
    assertEquals(x.codigo, CODIGO.USO, faltando);
    assertEquals(b.reg.frotas.length, 0, faltando);
    assertEquals(b.reg.posts.length, 0, faltando);
  }
  // sem-job não precisa deles
  const c = depsDe();
  c.deps.rodarGh = undefined;
  c.deps.carregarLivroDaFrota = undefined;
  const y = await orquestrarRelease(
    argumentos(pastaFora(), { semJob: true }),
    c.deps,
  );
  assertEquals(y.codigo, CODIGO.PRONTA);
});

// ------------------------------------------------------------ o ensaio do portão

Deno.test("o ensaio: a prontidão das lojas do JOB não barra a frota (o frota.yml é quem as leva), mas qualquer OUTRO bloqueio delas e a prontidão das lojas do caminho antigo continuam", async () => {
  // 1. só a prontidão do canário e a das lojas do job: a frota antiga vê só a do canário
  const a = depsDe({ n: 3 });
  await orquestrarRelease(argumentos(pastaFora()), a.deps);
  assertEquals(a.reg.ensaioVisto.codigo, 1);
  assertEquals(
    a.reg.ensaioVisto.bloqueios.map((b) => b.ref),
    [C],
  );
  // 2. ensaio SÓ com a prontidão das lojas do job: o código vira 0 (sem bloqueio)
  const soJob = {
    ...ensaioDe(3),
    bloqueios: ensaioDe(3).bloqueios.filter((b) => b.ref !== C),
  };
  const b = depsDe({ n: 3, ensaio: soJob });
  await orquestrarRelease(argumentos(pastaFora()), b.deps);
  assertEquals(b.reg.ensaioVisto.codigo, 0);
  assertEquals(b.reg.ensaioVisto.bloqueios, []);
  // 3. um bloqueio que NÃO é de prontidão numa loja do job fica (ensaio vermelho global)
  const estranho = {
    ...ensaioDe(3),
    bloqueios: [
      ...ensaioDe(3).bloqueios,
      { alvo: "Loja 1", motivo: "sem canal de backend", ref: refN(1) },
    ],
  };
  const c = depsDe({ n: 3, ensaio: estranho });
  await orquestrarRelease(argumentos(pastaFora()), c.deps);
  assert(
    c.reg.ensaioVisto.bloqueios.some(
      (x) => x.motivo === "sem canal de backend",
    ),
  );
  // 4. a prontidão da SAVY (caminho antigo) continua no ensaio
  const savy = {
    ...ensaioDe(3),
    bloqueios: [
      ...ensaioDe(3).bloqueios,
      {
        alvo: "Savy",
        motivo: "falta a release",
        ref: SAVY,
        origem: "prontidao",
      },
    ],
  };
  const d = depsDe({ n: 3, ensaio: savy });
  await orquestrarRelease(argumentos(pastaFora()), d.deps);
  assertEquals(
    d.reg.ensaioVisto.bloqueios.map((x) => x.ref).sort(),
    [C, SAVY].sort(),
  );
  // 5. código do ensaio que não é 0/1 não é "consertado" pelo filtro
  const torto = { ...ensaioDe(3), codigo: 2 };
  const e = depsDe({ n: 3, ensaio: torto });
  await orquestrarRelease(argumentos(pastaFora()), e.deps);
  assertEquals(e.reg.ensaioVisto.codigo, 2);
});

// ------------------------------------------------------------ os inputs do dono

Deno.test("(e) o orquestrador NUNCA digita resolucoes: sem a flag vai [] — com a flag vai o texto do dono, e o motivo não aparece em log, resumo nem arquivo", async () => {
  const sem = depsDe();
  await orquestrarRelease(argumentos(pastaFora()), sem.deps);
  assertEquals(sem.reg.posts[0].corpo.inputs.resolucoes, "[]");
  const lista = JSON.stringify([
    { id: `${C}#1`, como: "rodou", motivo: SENTINELA },
  ]);
  const saida = pastaFora();
  const com = depsDe();
  const r = await orquestrarRelease(
    argumentos(saida, { resolucoes: lista }),
    com.deps,
  );
  assertEquals(r.codigo, CODIGO.PRONTA);
  assertEquals(com.reg.posts[0].corpo.inputs.resolucoes, lista);
  // nenhum lugar do orquestrador repete o motivo
  const tudo = [com.reg.log.join("\n")];
  for (const nome of fs.readdirSync(saida))
    tudo.push(fs.readFileSync(path.join(saida, nome), "utf8"));
  for (const t of tudo) assert(!t.includes(SENTINELA));
  // a linha de rodar de novo nunca leva as resoluções
  assert(
    !linhaDeRetomada(argumentos(saida, { resolucoes: lista })).includes(
      "resolucoes",
    ),
  );
  assert(
    !linhaDeRetomada(argumentos(saida, { resolucoes: lista })).includes(
      SENTINELA,
    ),
  );
});

Deno.test("em_voo: sem --em-voo o job leva 5 (a medição da T0), com --em-voo leva o que o dono pediu; a linha de rodar de novo não escala o 5 para 10", async () => {
  const a = depsDe();
  await orquestrarRelease(
    argumentos(pastaFora(), { emVoo: 10, emVooDoJob: null }),
    a.deps,
  );
  assertEquals(a.reg.posts[0].corpo.inputs.em_voo, "5");
  assertEquals(a.reg.frotas[0].emVoo, 10, "a frota antiga segue com o dela");
  const b = depsDe();
  await orquestrarRelease(
    argumentos(pastaFora(), { emVoo: 7, emVooDoJob: 7 }),
    b.deps,
  );
  assertEquals(b.reg.posts[0].corpo.inputs.em_voo, "7");
  // a retomada de uma execução com job: sem --em-voo digitado, não se escreve --em-voo
  const sem = linhaDeRetomada(argumentos("C:/x", { emVooDoJob: null }), {
    comJob: true,
  });
  assert(!sem.includes("--em-voo"), sem);
  const com = linhaDeRetomada(argumentos("C:/x", { emVoo: 7, emVooDoJob: 7 }), {
    comJob: true,
  });
  assertStringIncludes(com, "--em-voo 7");
  // sem job a linha é a de sempre
  assertStringIncludes(linhaDeRetomada(argumentos("C:/x")), "--em-voo 10");
});

Deno.test("--canario-prova (flag do dono) vence o diário; sem prova em lugar nenhum NADA é disparado e o código é 1", async () => {
  const a = depsDe();
  await orquestrarRelease(
    argumentos(pastaFora(), { canarioProva: 777 }),
    a.deps,
  );
  assertEquals(a.reg.posts[0].corpo.inputs.canario_prova, "777");
  const b = depsDe();
  const original = b.deps.atualizarFrota;
  b.deps.atualizarFrota = async (args) => {
    // a frota antiga não deixou nenhum run do canário no diário (ele já estava pronto antes)
    const r = await original({
      ...args,
      diario: {
        ...args.diario,
        anotarDisparo: () => "x",
        anotarRun() {},
        anotarFim() {},
      },
    });
    return r;
  };
  const r = await orquestrarRelease(argumentos(pastaFora()), b.deps);
  assertEquals(r.codigo, CODIGO.PARADA);
  assertEquals(b.reg.posts.length, 0);
  assertStringIncludes(b.reg.log.join("\n"), "--canario-prova");
});

// ------------------------------------------------------------ o desfecho do job → código de saída

Deno.test("só `success` + artefato validado = 0; o resto NUNCA é 0 (1 parada, 2 uso, 3 incerto, 4 pausa, 5 vazamento) e nada é promovido", async () => {
  const PF = `${PASSO_DA_FROTA} (x)`;
  const falha = (codigo, extra = []) => ({
    fases: [{ status: "completed", conclusion: "failure" }],
    logFalho: [...extra, codigoDoPasso(PF, codigo)].join("\n"),
  });
  const casos = [
    ["success + artefato", {}, CODIGO.PRONTA],
    [
      "código 1 (janela dos 270)",
      falha(1, [linhaDoLog(PF, "FROTA_DIVIDIDA")]),
      CODIGO.PARADA,
    ],
    ["código 2", falha(2), CODIGO.USO],
    ["código 3", falha(3), CODIGO.INCERTO],
    ["código 4", falha(4), CODIGO.PAUSA_POS_CANARIO],
    [
      "código 5 da varredura",
      {
        fases: [{ status: "completed", conclusion: "failure" }],
        logFalho: codigoDoPasso(`${PASSO_DA_VARREDURA} antes de subir`, 5),
      },
      5,
    ],
    [
      "código ilegível",
      { fases: [{ status: "completed", conclusion: "failure" }], logFalho: "" },
      CODIGO.INCERTO,
    ],
    [
      "cancelado no meio",
      { fases: [{ status: "completed", conclusion: "cancelled" }] },
      CODIGO.INCERTO,
    ],
    [
      "cancelado antes de começar",
      {
        fases: [{ status: "completed", conclusion: "cancelled" }],
        jobs: { jobs: [] },
      },
      CODIGO.PARADA,
    ],
    [
      "timed_out",
      { fases: [{ status: "completed", conclusion: "timed_out" }] },
      CODIGO.INCERTO,
    ],
    [
      "success mas o leitor da T9 recusa",
      {
        carregar: async () => ({ valido: false, motivo: "MANIFESTO_NAO_BATE" }),
      },
      CODIGO.INCERTO,
    ],
    [
      "success mas o artefato é de outro run",
      {
        carregar: async () => ({
          valido: true,
          runId: RUN + 1,
          diario: diarioDoJobDe(3),
        }),
      },
      CODIGO.INCERTO,
    ],
    [
      "success mas o artefato não se lê",
      {
        carregar: async () => {
          throw new Error("gh caiu");
        },
      },
      CODIGO.INCERTO,
    ],
    [
      "prazo de 330 min",
      { fases: [{ status: "in_progress" }] },
      CODIGO.INCERTO,
    ],
    [
      "dispatch recusado",
      { post: resp(422, { message: "sem workflow_dispatch" }) },
      CODIGO.PARADA,
    ],
    [
      "dispatch com resposta perdida",
      { post: resp(502, { message: "x" }) },
      CODIGO.INCERTO,
    ],
    [
      "outro frota.yml em andamento",
      { frotas: [{ id: 5, status: "in_progress" }] },
      CODIGO.USO,
    ],
  ];
  assertEquals(CODIGO.VAZAMENTO, 5);
  for (const [nome, o, esperado] of casos) {
    const saida = pastaFora();
    const { deps, reg } = depsDe(o);
    // o relógio do teste anda 1 min por consulta, para o prazo de 330 min estourar sem esperar de verdade
    let t = T0;
    deps.relogio = {
      agora: () => t,
      dormir: async (ms) => {
        t += ms;
      },
    };
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, esperado, `${nome}: ${reg.log.join(" | ")}`);
    assertEquals(reg.promover, 0, nome);
    assertEquals(reg.posts.length <= 1, true, nome);
    if (esperado !== CODIGO.PRONTA) {
      assert(r.codigo !== 0, nome);
      assertStringIncludes(reg.log.join("\n"), "Frota");
    }
  }
});

Deno.test("sucesso: o diário do job validado e o desfecho vão para a pasta de saída; a falha escreve o desfecho e NUNCA o diário do job", async () => {
  const saida = pastaFora();
  const diarioDoJob = diarioDoJobDe(3);
  const ok = depsDe({
    carregar: async () => ({
      valido: true,
      runId: RUN,
      runsDoLivro: [RUN],
      livro: {},
      diario: diarioDoJob,
    }),
  });
  const r = await orquestrarRelease(argumentos(saida), ok.deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  const md = ler(path.join(saida, "frota-job.md"));
  assertStringIncludes(md, String(RUN));
  assertStringIncludes(md, "PRONTA");
  assertEquals(
    JSON.parse(ler(path.join(saida, "frota-job-diario.json"))),
    diarioDoJob,
  );
  // o resumo da frota antiga avisa que as lojas da org não estão na lista dele
  assertStringIncludes(ler(path.join(saida, "resumo.md")), "frota.yml");
  // falha: só o desfecho
  const saida2 = pastaFora();
  const ruim = depsDe({
    fases: [{ status: "completed", conclusion: "failure" }],
    logFalho: codigoDoPasso(`${PASSO_DA_FROTA} (x)`, 3),
  });
  const r2 = await orquestrarRelease(argumentos(saida2), ruim.deps);
  assertEquals(r2.codigo, CODIGO.INCERTO);
  assert(fs.existsSync(path.join(saida2, "frota-job.md")));
  assert(!fs.existsSync(path.join(saida2, "frota-job-diario.json")));
  // diário com cara de segredo não é gravado (e o código continua sendo o do desfecho)
  const saida3 = pastaFora();
  const sujo = depsDe({
    carregar: async () => ({
      valido: true,
      runId: RUN,
      runsDoLivro: [RUN],
      livro: {},
      diario: diarioDoJobDe(3, { nota: `sbp_${"a".repeat(30)}` }),
    }),
  });
  const r3 = await orquestrarRelease(argumentos(saida3), sujo.deps);
  assertEquals(r3.codigo, CODIGO.PRONTA);
  assert(!fs.existsSync(path.join(saida3, "frota-job-diario.json")));
  assertStringIncludes(sujo.reg.log.join("\n"), "NÃO foi gravado");
});

const PUBLICAVEL_C = ["sb", "publishable", "CanarioCanario0123456"].join("_");
const PUBLICAVEL_S = ["sb", "publishable", "SavySavySavySavy0123"].join("_");
const sondaDe = (ref, chave) => ({
  dominio: `${ref}.vercel.app`,
  ficha: { status: 200, caderneta: "hit", refs: [ref] },
  chavePublica: chave,
  versao: { codeSha: BASE },
});

Deno.test("a chave pública da vitrine só é exigida das lojas do caminho antigo: a loja do job sem chave não deixa o ensaio vermelho (o job lê a dela); com --sem-job ela volta a ser exigida", async () => {
  const montar = () => {
    const r = depsDe({ n: 2 });
    r.deps.portao.politica = {
      ...r.deps.portao.politica,
      enderecosEsperados: [],
    };
    r.deps.portao.inventariar = async () => ({
      vercel: { ok: true },
      completo: true,
      sondas: [sondaDe(C, PUBLICAVEL_C), sondaDe(SAVY, PUBLICAVEL_S)],
    });
    const publicar = r.deps.publicarRelease;
    r.deps.publicarRelease = async (opcoes, d) => {
      await d.inventariar(d.politica);
      return publicar(opcoes, d);
    };
    r.deps.chavesPublicas = new Map();
    return r;
  };
  const a = montar();
  const r1 = await orquestrarRelease(argumentos(pastaFora()), a.deps);
  assertEquals(r1.codigo, CODIGO.PRONTA, a.reg.log.join("\n"));
  assert(
    !a.reg.ensaioVisto.bloqueios.some(
      (b) => b.alvo === "chave pública da vitrine",
    ),
  );
  assertEquals(a.reg.posts.length, 1);
  // o controle: sem o job, as mesmas lojas SEM chave tornam o ensaio vermelho
  const b = montar();
  await orquestrarRelease(argumentos(pastaFora(), { semJob: true }), b.deps);
  const x = b.reg.ensaioVisto.bloqueios.find(
    (y) => y.alvo === "chave pública da vitrine",
  );
  assert(x, "o controle precisa ver a falta da chave");
  assertStringIncludes(x.motivo, refN(0));
  assertEquals(b.reg.posts.length, 0);
});

Deno.test("job que sai 4 (pausa do login): o diário anota PAUSA_POS_CANARIO, e só então o --depois-do-canario é aceito na volta", async () => {
  const saida = pastaFora();
  const a = depsDe({
    fases: [{ status: "completed", conclusion: "failure" }],
    logFalho: codigoDoPasso(`${PASSO_DA_FROTA} (x)`, 4),
  });
  const r = await orquestrarRelease(argumentos(saida), a.deps);
  assertEquals(r.codigo, CODIGO.PAUSA_POS_CANARIO);
  assertEquals(
    JSON.parse(ler(path.join(saida, ARQUIVO_DO_DIARIO))).frota.estado,
    "PAUSA_POS_CANARIO",
  );
  const b = depsDe();
  const r2 = await orquestrarRelease(
    argumentos(saida, { depoisDoCanario: true }),
    b.deps,
  );
  assertEquals(r2.codigo, CODIGO.PRONTA, b.reg.log.join("\n"));
});

Deno.test("a linha de rodar de novo da execução com job: sem --em-voo que o dono não digitou, com --sem-job e --canario-prova como foram, e NUNCA --resolucoes — no resumo e no log", async () => {
  const saida = pastaFora();
  const lista = JSON.stringify([
    { id: `${C}#1`, como: "rodou", motivo: SENTINELA },
  ]);
  const { deps, reg } = depsDe({
    fases: [{ status: "completed", conclusion: "failure" }],
    logFalho: codigoDoPasso(`${PASSO_DA_FROTA} (x)`, 1),
  });
  const r = await orquestrarRelease(
    argumentos(saida, { emVoo: 10, resolucoes: lista, canarioProva: PROVA }),
    deps,
  );
  assertEquals(r.codigo, CODIGO.PARADA);
  const linhas = reg.log.filter((l) => l.startsWith("Rodar de novo:"));
  assert(linhas.length >= 1);
  for (const l of linhas) {
    assert(!l.includes("--em-voo"), l);
    assert(!l.includes("resolucoes"), l);
    assertStringIncludes(l, `--canario-prova ${PROVA}`);
  }
  const md = ler(path.join(saida, "frota-job.md"));
  assertStringIncludes(md, `--canario-prova ${PROVA}`);
  assert(!md.includes(SENTINELA));
  // a linha de quem pediu --sem-job nunca perde a flag
  assertStringIncludes(
    linhaDeRetomada(argumentos("C:/x", { semJob: true })),
    "--sem-job",
  );
  assert(!linhaDeRetomada(argumentos("C:/x")).includes("--sem-job"));
});

Deno.test("(e) o diário do job que vai para a pasta NÃO leva o motivo que o dono digitou numa resolução (só o texto dele no run do GitHub)", async () => {
  const saida = pastaFora();
  const diarioDoJob = {
    versao: 1,
    sha: SHA,
    lojas: {
      [refN(0)]: {
        disparos: [
          {
            id: `${refN(0)}#1`,
            workflow: "conferir-banco-da-loja.yml",
            situacao: "TERMINOU",
            resultado: { estado: "SUCESSO" },
            resolucao: {
              como: "rodou",
              motivo: SENTINELA,
              quem: "x",
              quando: "y",
            },
          },
        ],
      },
    },
  };
  const { deps } = depsDe({
    n: 1,
    carregar: async () => ({
      valido: true,
      runId: RUN,
      runsDoLivro: [RUN],
      livro: {},
      diario: diarioDoJob,
    }),
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  const gravado = ler(path.join(saida, "frota-job-diario.json"));
  assert(!gravado.includes(SENTINELA));
  assertStringIncludes(gravado, "rodou");
  // o objeto recebido não é mexido (o leitor da T9 o devolve para quem mais o quiser)
  assertEquals(
    diarioDoJob.lojas[refN(0)].disparos[0].resolucao.motivo,
    SENTINELA,
  );
});

Deno.test("AJUSTAR-3: o job termina verde, o artefato vale, mas deixou de fora uma loja que o orquestrador tirou do caminho antigo — NUNCA 0: código 3, a loja nomeada, nada promovido, diário do job não gravado", async () => {
  const completo = diarioDoJobDe(3);
  const semUma = diarioDoJobDe(3);
  Reflect.deleteProperty(semUma.lojas, refN(2));
  const naoPronta = diarioDoJobDe(3);
  naoPronta.lojas[refN(1)].disparos[0].resultado = { estado: "FALHOU" };
  naoPronta.lojas[refN(1)].disparos[0].resolucao = {
    como: "rodou",
    motivo: "conferido",
    quem: "x",
    quando: "y",
  };
  const casos = [
    ["lista igual", completo, CODIGO.PRONTA, null],
    ["loja ausente do diário", semUma, CODIGO.INCERTO, refN(2)],
    ["loja com o último passo sem sucesso", naoPronta, CODIGO.INCERTO, refN(1)],
    ["diário vazio", diarioDoJobDe(0), CODIGO.INCERTO, refN(0)],
  ];
  for (const [nome, diario, esperado, ref] of casos) {
    const saida = pastaFora();
    const { deps, reg } = depsDe({
      carregar: async () => ({
        valido: true,
        runId: RUN,
        runsDoLivro: [RUN],
        livro: {},
        diario,
      }),
    });
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, esperado, `${nome}: ${reg.log.join(" | ")}`);
    assertEquals(reg.promover, 0, nome);
    assertEquals(reg.posts.length, 1, nome);
    if (ref !== null) {
      assertStringIncludes(reg.log.join("\n"), ref);
      assertStringIncludes(reg.log.join("\n"), "NÃO promova");
      assert(!fs.existsSync(path.join(saida, "frota-job-diario.json")), nome);
      assertStringIncludes(
        ler(path.join(saida, "frota-job.md")),
        "LOJAS_SEM_PROVA",
      );
    }
  }
});

// ------------------------------------------------------------ o diário só prova quem tinha trabalho (02/12/2026)

/**
 * O ensaio do portão com a org MISTURADA: `trabalho` = lojas ativas que ainda
 * pedem a release (bloqueio de prontidão); `prontas` = ativas e sem bloqueio
 * (já estão na versão: o job as devolve PRONTA com `passos: []`, sem linha no
 * diário); `fora` = adormecidas por decisão (`lojasForaDoAr`); `invisiveis` =
 * nem ativas nem adormecidas no ensaio (o portão não as viu).
 */
function ensaioMisto({
  trabalho = [],
  prontas = [],
  fora = [],
  invisiveis = [],
  bloqueiosExtras = [],
}) {
  const prontidao = (ref, titulo) => ({
    alvo: titulo,
    motivo: "falta a release",
    ref,
    origem: "prontidao",
  });
  const loja = (i) => ({
    ref: refN(i),
    titulo: `Loja ${i}`,
    shasServidos: [BASE],
  });
  return {
    codigo: 1,
    bloqueios: [
      prontidao(C, "Canario"),
      ...trabalho.map((i) => prontidao(refN(i), `Loja ${i}`)),
      ...bloqueiosExtras,
    ],
    lojas: [
      { ref: C, titulo: "Canario", shasServidos: [BASE] },
      { ref: SAVY, titulo: "Savy", shasServidos: [BASE] },
      ...[...trabalho, ...prontas].map(loja),
    ],
    lojasForaDoAr: fora.map((i) => ({
      ref: refN(i),
      estado: "ADORMECIDA",
      dominios: [`loja${i}.example.com`],
    })),
    invisiveis,
  };
}

/** A resolução do dono que tira o passo FALHOU da lista de pendências do diário. */
const RESOLVIDO = {
  como: "rodou",
  motivo: "conferido",
  quem: "x",
  quando: "y",
};

/** O diário do job com a linha só das lojas `indices` (de `n`). */
function diarioDoJobSo(n, indices) {
  const d = diarioDoJobDe(n);
  for (const i of Array.from({ length: n }, (_, k) => k))
    if (!indices.includes(i)) Reflect.deleteProperty(d.lojas, refN(i));
  return d;
}

const carregarDiario = (diario) => async () => ({
  valido: true,
  runId: RUN,
  runsDoLivro: [RUN],
  livro: {},
  diario,
});

Deno.test("(a) org de 6: 3 com trabalho provadas, 2 já na versão sem passo, 1 adormecida — o job verde com o diário que só tem as 3 vira PRONTA (0), 1 dispatch, nada promovido, diário gravado", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({
    n: 6,
    ensaio: ensaioMisto({ trabalho: [0, 1, 2], prontas: [3, 4], fora: [5] }),
    carregar: carregarDiario(diarioDoJobSo(6, [0, 1, 2])),
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PRONTA, reg.log.join("\n"));
  assertEquals(reg.posts.length, 1);
  assertEquals(reg.promover, 0);
  assert(fs.existsSync(path.join(saida, "frota-job-diario.json")));
});

Deno.test("(b) loja COM trabalho e sem prova no diário continua recusada (3): ausente, ou com o último passo sem sucesso — as que não tinham trabalho não entram na lista de faltas", async () => {
  const semUma = diarioDoJobSo(6, [0, 2]); // a loja 1 tinha trabalho e nenhum passo
  const falhou = diarioDoJobSo(6, [0, 1, 2]);
  falhou.lojas[refN(1)].disparos[0].resultado = { estado: "FALHOU" };
  // resolvido pelo dono: sem isso o diário trava antes, por PENDENCIA_NO_DIARIO
  falhou.lojas[refN(1)].disparos[0].resolucao = RESOLVIDO;
  for (const [nome, diario, culpada] of [
    ["ausente", semUma, refN(1)],
    ["último passo FALHOU", falhou, refN(1)],
  ]) {
    const saida = pastaFora();
    const { deps, reg } = depsDe({
      n: 6,
      ensaio: ensaioMisto({ trabalho: [0, 1, 2], prontas: [3, 4], fora: [5] }),
      carregar: carregarDiario(diario),
    });
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, CODIGO.INCERTO, `${nome}: ${reg.log.join(" | ")}`);
    assertEquals(reg.promover, 0, nome);
    const texto = reg.log.join("\n");
    assertStringIncludes(texto, culpada);
    assertStringIncludes(texto, "NÃO promova");
    for (const i of [0, 2, 3, 4, 5])
      assert(!texto.includes(refN(i)), `${nome}: ${refN(i)} não é falta`);
    assert(!fs.existsSync(path.join(saida, "frota-job-diario.json")), nome);
    // pelo motivo certo: a falta de prova, não uma pendência do diário
    assertStringIncludes(
      ler(path.join(saida, "frota-job.md")),
      "LOJAS_SEM_PROVA",
    );
  }
});

Deno.test("(b2) loja dispensada da prova que o job TOCOU e deixou sem sucesso continua recusada: dispensa só vale para quem não tem linha no diário", async () => {
  const diario = diarioDoJobSo(6, [0, 1, 2, 3]);
  diario.lojas[refN(3)].disparos[0].resultado = { estado: "FALHOU" };
  diario.lojas[refN(3)].disparos[0].resolucao = RESOLVIDO;
  const saida = pastaFora();
  const { deps, reg } = depsDe({
    n: 6,
    ensaio: ensaioMisto({ trabalho: [0, 1, 2], prontas: [3, 4], fora: [5] }),
    carregar: carregarDiario(diario),
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.INCERTO, reg.log.join(" | "));
  assertStringIncludes(reg.log.join("\n"), refN(3));
  assertStringIncludes(
    ler(path.join(saida, "frota-job.md")),
    "LOJAS_SEM_PROVA",
  );
});

Deno.test("(c) loja que o ensaio não viu (nem ativa, nem adormecida) e loja com bloqueio de outra origem NÃO são dispensadas", async () => {
  // a loja 5 não está em `lojas` nem em `lojasForaDoAr`: ninguém provou que está pronta
  const invisivel = depsDe({
    n: 6,
    ensaio: ensaioMisto({ trabalho: [0, 1, 2], prontas: [3, 4] }),
    carregar: carregarDiario(diarioDoJobSo(6, [0, 1, 2])),
  });
  const r1 = await orquestrarRelease(argumentos(pastaFora()), invisivel.deps);
  assertEquals(r1.codigo, CODIGO.INCERTO, invisivel.reg.log.join(" | "));
  assertStringIncludes(invisivel.reg.log.join("\n"), refN(5));
  // um bloqueio com o ref da loja (de qualquer origem) a tira da dispensa
  const comBloqueio = depsDe({
    n: 6,
    ensaio: ensaioMisto({
      trabalho: [0, 1, 2],
      prontas: [3, 4],
      fora: [5],
      bloqueiosExtras: [{ alvo: "Loja 4", motivo: "x", ref: refN(4) }],
    }),
    carregar: carregarDiario(diarioDoJobSo(6, [0, 1, 2])),
  });
  await orquestrarRelease(argumentos(pastaFora()), comBloqueio.deps);
  // o bloqueio de outra origem chega inteiro à frota antiga (que então não anda: ENSAIO_VERMELHO)
  assertEquals(comBloqueio.reg.ensaioVisto.codigo, 1);
  assert(
    comBloqueio.reg.ensaioVisto.bloqueios.some((x) => x.ref === refN(4)),
    "o bloqueio da loja 4 chega à frota antiga",
  );
});

Deno.test("(d) a regra do portão sobre loja adormecida não muda: o bloqueio global por loja que nunca dorme continua chegando inteiro à frota antiga (que então não anda e nada vai ao job)", async () => {
  const { deps, reg } = depsDe({
    n: 6,
    ensaio: ensaioMisto({
      trabalho: [0, 1, 2],
      prontas: [3, 4],
      fora: [5],
      bloqueiosExtras: [
        { alvo: "Savy", motivo: "lojasQueNuncaDormem está ADORMECIDA" },
      ],
    }),
  });
  await orquestrarRelease(argumentos(pastaFora()), deps);
  // o dublê da frota antiga não barra sozinho: o que se prova aqui é que o bloqueio global CHEGA a ela
  assertEquals(reg.ensaioVisto.codigo, 1);
  assert(
    reg.ensaioVisto.bloqueios.some((x) => x.alvo === "Savy"),
    "o bloqueio por loja que nunca dorme chega à frota antiga",
  );
  assertEquals(reg.promover, 0);
});

Deno.test("(e) org inteira já na versão (nenhuma loja com trabalho): o job sai PRONTA com o diário vazio e vale 0; o frota.yml ainda é disparado uma vez (o job é quem confere o resto)", async () => {
  const { deps, reg } = depsDe({
    n: 3,
    ensaio: ensaioMisto({ prontas: [0, 1, 2] }),
    carregar: carregarDiario(diarioDoJobDe(0)),
  });
  const r = await orquestrarRelease(argumentos(pastaFora()), deps);
  assertEquals(r.codigo, CODIGO.PRONTA, reg.log.join(" | "));
  assertEquals(reg.posts.length, 1);
  assertEquals(reg.promover, 0);
});

Deno.test("(f) loja só-front (politica.lojasSemBackendGerenciado) que o ensaio vê ativa e sem bloqueio NÃO é dispensada da prova: sem linha no diário a release sai 3 LOJAS_SEM_PROVA; com a lista vazia (controle) a mesma loja é dispensada e sai 0", async () => {
  const ensaio = ensaioMisto({
    trabalho: [0, 1, 2],
    prontas: [3, 4],
    fora: [5],
  });
  const diario = diarioDoJobSo(6, [0, 1, 2]);
  // controle: com a lista vazia (como a politica.json de hoje) a loja 3 é dispensada
  const controle = depsDe({
    n: 6,
    ensaio,
    carregar: carregarDiario(diario),
    politica: { lojasSemBackendGerenciado: [] },
  });
  const rc = await orquestrarRelease(argumentos(pastaFora()), controle.deps);
  assertEquals(rc.codigo, CODIGO.PRONTA, controle.reg.log.join(" | "));
  // a lista cita a loja 3: o ensaio não a lê, então "sem bloqueio" não prova nada
  const saida = pastaFora();
  const { deps, reg } = depsDe({
    n: 6,
    ensaio,
    carregar: carregarDiario(diario),
    politica: {
      lojasSemBackendGerenciado: [
        { ref: refN(3), nome: "só front" },
        { ref: refN(4), nome: "x" },
      ],
    },
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.INCERTO, reg.log.join(" | "));
  assertEquals(reg.promover, 0);
  const texto = reg.log.join("\n");
  assertStringIncludes(texto, refN(3));
  assertStringIncludes(texto, refN(4));
  // a 5 (adormecida, fora da lista) e as com prova continuam fora das faltas
  for (const i of [0, 1, 2, 5])
    assert(!texto.includes(refN(i)), `${refN(i)} não é falta`);
  assertStringIncludes(
    ler(path.join(saida, "frota-job.md")),
    "LOJAS_SEM_PROVA",
  );
  assert(!fs.existsSync(path.join(saida, "frota-job-diario.json")));
});

Deno.test("(g) lista de lojas só-front torta na política (não é lista): NUNCA vira 'nenhuma sem backend' — todas as lojas do job ficam obrigatórias e a release sai 3", async () => {
  for (const torta of [null, "x", {}, 42, true]) {
    const saida = pastaFora();
    const { deps, reg } = depsDe({
      n: 6,
      ensaio: ensaioMisto({
        trabalho: [0, 1, 2],
        prontas: [3, 4],
        fora: [5],
      }),
      carregar: carregarDiario(diarioDoJobSo(6, [0, 1, 2])),
      politica: { lojasSemBackendGerenciado: torta },
    });
    const r = await orquestrarRelease(argumentos(saida), deps);
    const nome = JSON.stringify(torta);
    assertEquals(r.codigo, CODIGO.INCERTO, `${nome}: ${reg.log.join(" | ")}`);
    assertEquals(reg.promover, 0, nome);
    const texto = reg.log.join("\n");
    // o diário só prova as 0, 1 e 2: as outras três entram todas na lista de faltas
    for (const i of [3, 4, 5])
      assertStringIncludes(
        texto,
        refN(i),
        `${nome}: ${refN(i)} deveria faltar`,
      );
    assertStringIncludes(
      ler(path.join(saida, "frota-job.md")),
      "LOJAS_SEM_PROVA",
    );
  }
  // lista de entradas tortas (sem ref): não derruba nada e não dispensa a loja 3 por engano
  const tortaPorDentro = depsDe({
    n: 6,
    ensaio: ensaioMisto({ trabalho: [0, 1, 2], prontas: [3], fora: [5] }),
    carregar: carregarDiario(diarioDoJobSo(6, [0, 1, 2])),
    politica: {
      lojasSemBackendGerenciado: [null, "x", { ref: refN(3) }, {}],
    },
  });
  const rt = await orquestrarRelease(
    argumentos(pastaFora()),
    tortaPorDentro.deps,
  );
  assertEquals(rt.codigo, CODIGO.INCERTO, tortaPorDentro.reg.log.join(" | "));
  assertStringIncludes(tortaPorDentro.reg.log.join("\n"), refN(3));
});

Deno.test("lojasComTrabalhoNoJob (pura): só sai da lista o que o ensaio PROVA sem trabalho; qualquer dúvida deixa a loja na lista", () => {
  const refs = [0, 1, 2, 3, 4, 5].map(refN);
  const e = ensaioMisto({ trabalho: [0, 1, 2], prontas: [3, 4], fora: [5] });
  assertEquals(lojasComTrabalhoNoJob(e, refs), [refN(0), refN(1), refN(2)]);
  // a ordem de `refsDoJob` é mantida
  assertEquals(lojasComTrabalhoNoJob(e, [refN(2), refN(4), refN(0)]), [
    refN(2),
    refN(0),
  ]);
  // nenhuma entrada é mexida
  const antes = structuredClone(e);
  lojasComTrabalhoNoJob(e, refs);
  assertEquals(e, antes);
  // org toda pronta/adormecida: lista vazia
  assertEquals(
    lojasComTrabalhoNoJob(
      ensaioMisto({ prontas: [0, 1], fora: [2] }),
      refs.slice(0, 3),
    ),
    [],
  );
  // loja que o ensaio não viu: fica
  assertEquals(
    lojasComTrabalhoNoJob(ensaioMisto({ prontas: [0] }), refs.slice(0, 2)),
    [refN(1)],
  );
  // bloqueio de QUALQUER origem que cite o ref a mantém (ativa e adormecida)
  const comBloqueio = ensaioMisto({
    prontas: [3],
    fora: [5],
    bloqueiosExtras: [
      { alvo: "x", motivo: "y", ref: refN(3) },
      { alvo: "x", motivo: "y", ref: refN(5) },
    ],
  });
  assertEquals(lojasComTrabalhoNoJob(comBloqueio, [refN(3), refN(5)]), [
    refN(3),
    refN(5),
  ]);
  // loja sem backend gerenciado (a prontidão não a lê): ativa, mas não prova nada
  assertEquals(
    lojasComTrabalhoNoJob(
      ensaioMisto({ prontas: [3, 4] }),
      [refN(3), refN(4)],
      [refN(4)],
    ),
    [refN(4)],
  );
  // ensaio torto ou sem uma das listas: TODAS ficam (e a entrada de refs não é a devolvida)
  const sem = (campo) => {
    const x = ensaioMisto({ prontas: [3], fora: [5] });
    Reflect.deleteProperty(x, campo);
    return x;
  };
  for (const torto of [
    null,
    undefined,
    "x",
    [],
    {},
    sem("lojas"),
    sem("lojasForaDoAr"),
    sem("bloqueios"),
    { ...ensaioMisto({ prontas: [3] }), lojas: "x" },
  ])
    assertEquals(
      lojasComTrabalhoNoJob(torto, [refN(3), refN(5)]),
      [refN(3), refN(5)],
      JSON.stringify(torto),
    );
  // `semBackend` que não é lista: nada é dispensado
  assertEquals(
    lojasComTrabalhoNoJob(ensaioMisto({ prontas: [3] }), [refN(3)], null),
    [refN(3)],
  );
  // `__proto__` nos refs não é "pronta" por herança
  assertEquals(lojasComTrabalhoNoJob(e, ["__proto__"]), ["__proto__"]);
});

Deno.test("rodar duas vezes: o 2º comando com o frota.yml do 1º ainda em andamento NÃO dispara outro; depois que ele terminou, dispara (1 por execução)", async () => {
  const saida = pastaFora();
  const a = depsDe({
    fases: [{ status: "completed", conclusion: "failure" }],
    logFalho: codigoDoPasso(`${PASSO_DA_FROTA} (x)`, 1),
  });
  const r1 = await orquestrarRelease(argumentos(saida), a.deps);
  assertEquals(r1.codigo, CODIGO.PARADA);
  assertEquals(a.reg.posts.length, 1);
  // o 1º ainda roda (outra máquina, ou o comando foi interrompido): o 2º recusa
  const b = depsDe({
    frotas: [{ id: RUN, status: "in_progress", head_sha: SHA }],
  });
  const r2 = await orquestrarRelease(argumentos(saida), b.deps);
  assertEquals(r2.codigo, CODIGO.USO);
  assertEquals(b.reg.posts.length, 0);
  assertStringIncludes(b.reg.log.join("\n"), String(RUN));
  // o 1º terminou: dispara outro (o job restaura o diário do anterior)
  const c = depsDe({
    frotas: [{ id: RUN, status: "completed", head_sha: SHA }],
  });
  const r3 = await orquestrarRelease(argumentos(saida), c.deps);
  assertEquals(r3.codigo, CODIGO.PRONTA);
  assertEquals(c.reg.posts.length, 1);
});

Deno.test("(d) job que sai 2 pela restauração: a mensagem do orquestrador manda para um commit novo na base e NÃO manda apagar o run", async () => {
  const PF = `${PASSO_DA_FROTA} (x)`;
  for (const token of [
    "RERUN_SEM_ARTEFATO",
    "OUTRO_FROTA_ATIVO",
    "EMPATE_DE_CRIACAO",
  ]) {
    const { deps, reg } = depsDe({
      fases: [{ status: "completed", conclusion: "failure" }],
      logFalho: [linhaDoLog(PF, token), codigoDoPasso(PF, 2)].join("\n"),
    });
    const r = await orquestrarRelease(argumentos(pastaFora()), deps);
    assertEquals(r.codigo, CODIGO.USO);
    const texto = reg.log.join("\n");
    assertStringIncludes(texto, token);
    assertStringIncludes(texto, "commit novo");
    assert(!/gh run delete/i.test(texto), texto);
  }
});

// ------------------------------------------------------------ o portão enxerga o frota.yml

Deno.test("(a) dependenciasDaFrota monta o portão COM `frota: { sha }` (sem isso ele trata prova antiga como fresca); sha ausente ou torto LANÇA", () => {
  const montagens = [];
  const portao = { canais: { canais: {} }, marca: "portao" };
  const d = dependenciasDaFrota(
    { sha: SHA },
    {
      fabricarPortao: (opcoes) => {
        montagens.push(opcoes);
        return portao;
      },
    },
  );
  assertEquals(montagens, [{ frota: { sha: SHA } }]);
  assertEquals(d.portao, portao);
  // tudo que o job precisa está nas dependências reais
  for (const nome of [
    "publicarRelease",
    "conferirFerramentas",
    "inventario",
    "lojasDoJob",
    "rodarGh",
    "carregarLivroDaFrota",
    "api",
    "lerRun",
    "atualizarFrota",
  ])
    assertEquals(typeof d[nome], "function", nome);
  assertEquals(typeof d.relogio.agora, "function");
  assertEquals(typeof d.relogio.dormir, "function");
  // a montagem real recusa sha torto: nunca monta o portão cego ao frota.yml
  for (const sha of [
    undefined,
    null,
    "abc",
    "A".repeat(40),
    `${"1".repeat(39)}g`,
  ])
    assertThrows(
      () => dependenciasDaFrota({ sha }, { fabricarPortao: () => portao }),
      Error,
      "sha",
    );
  assertThrows(
    () => dependenciasDaFrota(undefined, { fabricarPortao: () => portao }),
    Error,
    "sha",
  );
  // e o portão real (o padrão) também recusa: nunca monta cego ao frota.yml
  assertThrows(() => dependenciasDaFrota({ sha: "abc" }), Error, "sha");
});

Deno.test("(a) o main monta as dependências SÓ depois dos argumentos válidos e entrega a elas o sha da execução (o --resolver também: a ficha lida decide apply)", async () => {
  const saida = pastaFora();
  const vistos = [];
  const { deps } = depsDe();
  const codigo = await main(
    ["--sha", SHA, "--deployment", DPL, "--saida", saida],
    {
      fabricarDeps: (a) => {
        vistos.push(a);
        return deps;
      },
      log: () => {},
      erro: () => {},
    },
  );
  assertEquals(codigo, CODIGO.PRONTA);
  assertEquals(vistos.length, 1);
  assertEquals(vistos[0].sha, SHA);
  // o --resolver também recebe o sha: a ficha "a" que libera um apply sai do mesmo portão
  const vistosDoResolver = [];
  await main(
    [
      "--resolver",
      `${C}#1`,
      "--como-foi",
      "rodou",
      "--motivo",
      "x",
      "--sha",
      SHA,
      "--saida",
      saida,
    ],
    {
      fabricarDeps: (a) => {
        vistosDoResolver.push(a);
        return deps;
      },
      log: () => {},
      erro: () => {},
    },
  );
  assertEquals(vistosDoResolver.length, 1);
  assertEquals(vistosDoResolver[0].sha, SHA);
  // argumento torto: nada é montado
  let montou = 0;
  await main(["--sha", "x"], {
    fabricarDeps: () => {
      montou++;
      return deps;
    },
    log: () => {},
    erro: () => {},
  });
  assertEquals(montou, 0);
});

Deno.test("(a) a lista das lojas do job da montagem real nunca traz o canário, a IKCOUS nem a Savy", async () => {
  const portao = {
    canais: (await import("../scripts/frota/publicar-release.mjs")).lerCanais(),
  };
  const d = dependenciasDaFrota({ sha: SHA }, { fabricarPortao: () => portao });
  const refs = await d.lojasDoJob();
  assert(Array.isArray(refs));
  for (const ref of refs) {
    assertEquals(typeof ref, "string");
    assert(!Object.hasOwn(REFS_NUNCA_TOCADAS, ref), ref);
  }
});

// ------------------------------------------------------------ argumentos

Deno.test("argumentos: --sem-job, --resolucoes e --canario-prova; --resolucoes/--canario-prova sem o job e tudo isso com --resolver são recusados — sem repetir o valor", () => {
  const saida = pastaFora();
  const base = ["--sha", SHA, "--deployment", DPL, "--saida", saida];
  const a = lerArgumentos(base);
  assertEquals(a.semJob, false);
  assertEquals(a.resolucoes, null);
  assertEquals(a.canarioProva, null);
  assertEquals(a.emVooDoJob, null);
  assertEquals(lerArgumentos([...base, "--sem-job"]).semJob, true);
  assertEquals(lerArgumentos([...base, "--em-voo", "3"]).emVooDoJob, 3);
  assertEquals(
    lerArgumentos([...base, "--canario-prova", String(PROVA)]).canarioProva,
    PROVA,
  );
  const lista = JSON.stringify([
    { id: `${C}#1`, como: "rodou", motivo: "conferi" },
  ]);
  assertEquals(
    lerArgumentos([...base, "--resolucoes", lista]).resolucoes,
    lista,
  );
  for (const [argv, trecho] of [
    [[...base, "--resolucoes", SENTINELA], "--resolucoes"],
    [[...base, "--canario-prova", SENTINELA], "--canario-prova"],
    [[...base, "--sem-job", "--resolucoes", lista], "--sem-job"],
    [[...base, "--sem-job", "--canario-prova", String(PROVA)], "--sem-job"],
    [[...base, "--resolucoes"], "exige um valor"],
  ]) {
    let msg = null;
    try {
      lerArgumentos(argv);
    } catch (e) {
      msg = String(e.message);
    }
    assert(msg !== null, argv.join(" "));
    assertStringIncludes(msg, trecho);
    assert(!msg.includes(SENTINELA));
  }
  // --resolver só anota no diário: nada do job se mistura
  const resolver = [
    "--resolver",
    `${C}#1`,
    "--como-foi",
    "rodou",
    "--motivo",
    "x",
    "--sha",
    SHA,
    "--saida",
    saida,
  ];
  for (const extra of [
    ["--sem-job"],
    ["--resolucoes", lista],
    ["--canario-prova", String(PROVA)],
  ])
    assertThrows(
      () => lerArgumentos([...resolver, ...extra]),
      Error,
      "não se mistura",
    );
  for (const flag of ["--sem-job", "--resolucoes", "--canario-prova"])
    assertStringIncludes(USO, flag);
});

Deno.test("o frota.yml está na lista branca do disparador e NÃO na do transporte do job (o job nunca dispara a si mesmo)", () => {
  assert(WORKFLOWS_DISPARAVEIS.includes("frota.yml"));
  assert(!WORKFLOWS_DO_TRANSPORTE.includes("frota.yml"));
  assert(!WORKFLOWS_DO_TRANSPORTE.includes("rodar-na-nuvem.yml"));
});

Deno.test("dependenciasDaFrota: leituras CLI idempotentes (migrationList, listarFuncoes, baixarFuncao) retentam erro transitório 1x e nunca retentam erro não-transitório", async () => {
  const tentativas = { migrationList: 0, listarFuncoes: 0, baixarFuncao: 0 };
  const transitorio = (msg) =>
    Object.assign(new Error(msg), { transitorio: true });
  const d = dependenciasDaFrota(
    { sha: SHA },
    {
      esperaDeRetentativaMs: 0,
      fabricarPortao: () => ({
        canais: { canais: {} },
        migrationList: async () => {
          if (++tentativas.migrationList === 1)
            throw transitorio("supabase link falhou: ECONNRESET");
          return "[]";
        },
        listarFuncoes: async () => {
          if (++tentativas.listarFuncoes === 1)
            throw transitorio("supabase functions falhou: HTTP 502");
          return [];
        },
        baixarFuncao: async () => {
          if (++tentativas.baixarFuncao === 1)
            throw transitorio("supabase functions falhou: HTTP 429");
          return [];
        },
      }),
    },
  );
  assertEquals(await d.portao.migrationList(C), "[]");
  assertEquals(await d.portao.listarFuncoes(C), []);
  assertEquals(await d.portao.baixarFuncao(C, "send-otp-email"), []);
  assertEquals(tentativas, {
    migrationList: 2,
    listarFuncoes: 2,
    baixarFuncao: 2,
  });

  // erro não-transitório falha na 1ª tentativa sem retentar
  let chamadasErroReal = 0;
  const d2 = dependenciasDaFrota(
    { sha: SHA },
    {
      esperaDeRetentativaMs: 0,
      fabricarPortao: () => ({
        canais: { canais: {} },
        migrationList: async () => {
          chamadasErroReal++;
          throw new Error("HTTP 401: Unauthorized");
        },
      }),
    },
  );
  await assertRejects(() => d2.portao.migrationList(C), Error, "401");
  assertEquals(chamadasErroReal, 1);
});
