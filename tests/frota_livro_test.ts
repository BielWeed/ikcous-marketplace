// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes do próprio arquivo e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/livro.mjs — o livro de runs VIRTUAIS da frota
 * (E2 T2, PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o run virtual nasce `in_progress` (A3), com o headSha recebido (vazio ou
 *    fora do formato = recusa, nada gravado);
 *  - nada com cara de segredo entra no livro: log com sbp_/eyJ/ghs_ (e título
 *    ou input) recusa ANTES da escrita — o arquivo fica byte a byte igual;
 *  - listarRuns devolve o MESMO que a leitura real (dependenciasReais com um
 *    dublê do `gh run list` que obedece --created/--status/--limit) para o
 *    mesmo conjunto de runs, numa tabela de janelas desde/ate/emAndamento,
 *    inclusive o JANELA_ESTOUROU;
 *  - o id virtual mora num espaço que nenhum id do GitHub alcança e é um
 *    inteiro positivo seguro (o que esperarRun e o diário aceitam);
 *  - livro ausente = vazio (e nada é criado só por ler); livro corrompido =
 *    erro alto, nunca livro vazio, e nada é sobrescrito;
 *  - escrita atômica: a queda no meio deixa o livro anterior inteiro e a
 *    memória igual ao disco.
 *
 * Disco de verdade numa pasta temporária; relógio e `gh` são dublês; nenhuma
 * rede, nenhum token. Os "segredos" daqui são inventados.
 */
import * as fsReal from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARQUIVO_DO_LIVRO,
  ID_BASE_DO_LIVRO,
  criarLivro,
  ehIdDoLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import { dependenciasReais } from "../scripts/frota/publicar-release.mjs";

const SHA = "a".repeat(40);
const SHA2 = "b".repeat(40);
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const CAMPOS_DA_LISTA = [
  "conclusion",
  "createdAt",
  "databaseId",
  "displayTitle",
  "headSha",
  "status",
  "updatedAt",
];
/** Ids reais de runs do repositório da frota (dez/2026: ~4,6e10). */
const IDS_DO_GITHUB = [1, 9753949763, 46254443286, 99_999_999_999_999];

const pasta = () => Deno.makeTempDirSync({ prefix: "livro-" });
const relogioEm = (t) => {
  const r = { t, agora: () => r.t };
  return r;
};
const abrir = (dir, relogio = relogioEm(T0), extra = {}) =>
  criarLivro({
    caminho: path.join(dir, ARQUIVO_DO_LIVRO),
    relogio,
    ...extra,
  });
const conferir = (titulo = "conferir 235a-x em loja-a", headSha = SHA) => ({
  workflow: CONFERIR,
  displayTitle: titulo,
  headSha,
  inputs: { consulta: "235a-x", projeto: "loja-a", expected_sha: headSha },
});
const lerDisco = (dir) =>
  Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO));

// Segredos INVENTADOS, no formato que o varredor reconhece.
const SEGREDOS = {
  sbp: `sbp_${"0123456789abcdef".repeat(3)}`,
  // montado em pedaços: o secretlint do pre-commit não pode ver um JWT inteiro
  jwt: `${"eyJ"}hbGciOiJIUzI1NiJ9.${"eyJ"}yb2xlIjoic2VydmljZSJ9.c2lnbmF0dXJh`,
  ghs: `ghs_${"A1b2C3d4E5".repeat(4)}`,
};

// ------------------------------------------------------------ nascimento

Deno.test("livro: o run virtual nasce in_progress, com o headSha recebido, e vai ao disco", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  assertEquals(run.status, "in_progress");
  assertEquals(
    run.conclusion,
    "",
    "como o gh: run em andamento tem conclusion vazia",
  );
  assertEquals(run.headSha, SHA);
  assertEquals(run.createdAt, new Date(T0).toISOString());
  assertEquals(run.updatedAt, run.createdAt);
  assert(ehIdDoLivro(run.databaseId));
  const lista = await livro.listarRuns(CONFERIR);
  assertEquals(lista.length, 1);
  assertEquals(Object.keys(lista[0]).sort(), CAMPOS_DA_LISTA);
  assertEquals(lista[0].status, "in_progress");
  const disco = JSON.parse(lerDisco(dir));
  assertEquals(disco.runs.length, 1);
  assertEquals(disco.runs[0].status, "in_progress");
  assertEquals(disco.runs[0].log, null);
});

Deno.test("livro: headSha vazio, ausente ou fora do formato é recusado e NADA é gravado", () => {
  const dir = pasta();
  const livro = abrir(dir);
  for (const headSha of [
    "",
    undefined,
    null,
    "abc",
    SHA.toUpperCase(),
    ` ${SHA}`,
  ])
    assertThrows(
      () => livro.registrar({ ...conferir(), headSha }),
      Error,
      "headSha",
    );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

Deno.test("livro: workflow e título inválidos são recusados antes de gravar", () => {
  const dir = pasta();
  const livro = abrir(dir);
  assertThrows(() => livro.registrar({ ...conferir(), workflow: "" }));
  assertThrows(() => livro.registrar({ ...conferir(), workflow: "../x.yml" }));
  assertThrows(() => livro.registrar({ ...conferir(), displayTitle: "" }));
  assertThrows(() =>
    livro.registrar({ ...conferir(), inputs: { consulta: 5 } }),
  );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

// ------------------------------------------------------------ sem segredo

for (const [nome, segredo] of Object.entries(SEGREDOS)) {
  Deno.test(`livro: log com ${nome} é recusado e o livro no disco fica byte a byte igual`, async () => {
    const dir = pasta();
    const relogio = relogioEm(T0);
    const livro = abrir(dir, relogio);
    const run = livro.registrar(conferir());
    const antes = lerDisco(dir);
    relogio.t += 30_000;
    assertThrows(
      () =>
        livro.concluir(run.databaseId, {
          conclusion: "success",
          log: `linha 1\nchave=${segredo}\nVEREDITO-CONSULTA ok\n`,
        }),
      Error,
      "segredo",
    );
    assertEquals(lerDisco(dir), antes, "nada gravado");
    // nem em memória: o run continua em andamento e sem log
    const [lido] = await livro.listarRuns(CONFERIR);
    assertEquals(lido.status, "in_progress");
    await assertRejects(() => livro.logDoRun(run.databaseId));
    // e quem reabre o livro vê o mesmo
    const [relido] = await abrir(dir, relogio).listarRuns(CONFERIR);
    assertEquals(relido.status, "in_progress");
  });
}

Deno.test("livro: segredo no título ou nos inputs do run é recusado e nada é gravado", () => {
  const dir = pasta();
  const livro = abrir(dir);
  assertThrows(
    () => livro.registrar(conferir(`conferir x em ${SEGREDOS.ghs}`)),
    Error,
    "segredo",
  );
  assertThrows(
    () =>
      livro.registrar({ ...conferir(), inputs: { consulta: SEGREDOS.sbp } }),
    Error,
    "segredo",
  );
  assertThrows(
    () => livro.registrar({ ...conferir(), inputs: { token: "x" } }),
    Error,
    "segredo",
  );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

// ------------------------------------------------------------ conclusão e log

Deno.test("livro: concluir grava status/conclusion/updatedAt e o log; logDoRun devolve o log", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const run = livro.registrar(conferir());
  relogio.t += 45_000;
  const fim = livro.concluir(run.databaseId, {
    conclusion: "success",
    log: "VEREDITO-CONSULTA consulta=235a-x\n",
  });
  assertEquals(fim.status, "completed");
  assertEquals(fim.conclusion, "success");
  assertEquals(fim.updatedAt, new Date(T0 + 45_000).toISOString());
  assertEquals(fim.createdAt, new Date(T0).toISOString());
  assertEquals(
    await livro.logDoRun(run.databaseId),
    "VEREDITO-CONSULTA consulta=235a-x\n",
  );
  // o mesmo id como texto (o real faz String(Number(id)))
  assertEquals(
    await livro.logDoRun(String(run.databaseId)),
    "VEREDITO-CONSULTA consulta=235a-x\n",
  );
  // outra instância lê o mesmo do disco (a retomada)
  const outro = abrir(dir, relogio);
  const [lido] = await outro.listarRuns(CONFERIR);
  assertEquals(lido, {
    databaseId: run.databaseId,
    displayTitle: "conferir 235a-x em loja-a",
    headSha: SHA,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0 + 45_000).toISOString(),
    conclusion: "success",
    status: "completed",
  });
});

Deno.test("livro: concluir duas vezes, run desconhecido ou conclusão fora do GitHub são recusados", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  assertThrows(() =>
    livro.concluir(run.databaseId, { conclusion: "deu certo", log: "" }),
  );
  assertThrows(() => livro.concluir(run.databaseId, { conclusion: "success" }));
  livro.concluir(run.databaseId, { conclusion: "failure", log: "erro\n" });
  const antes = lerDisco(dir);
  const e = assertThrows(() =>
    livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" }),
  );
  assertEquals(e.codigo, "RUN_JA_CONCLUIDO");
  assertEquals(lerDisco(dir), antes, "a conclusão não se troca");
  assertEquals(
    assertThrows(() =>
      livro.concluir(run.databaseId + 1, { conclusion: "success", log: "" }),
    ).codigo,
    "RUN_DESCONHECIDO",
  );
  assertEquals(
    (await assertRejects(() => livro.logDoRun(46254443286))).codigo,
    "RUN_DESCONHECIDO",
  );
  const emVoo = livro.registrar(conferir());
  assertEquals(
    (await assertRejects(() => livro.logDoRun(emVoo.databaseId))).codigo,
    "RUN_EM_ANDAMENTO",
    "como o gh: run em andamento não tem log",
  );
});

Deno.test("livro: o objeto devolvido é cópia — mexer nele não muda o livro", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  run.status = "completed";
  run.conclusion = "success";
  const [lido] = await livro.listarRuns(CONFERIR);
  lido.headSha = SHA2;
  const [relido] = await livro.listarRuns(CONFERIR);
  assertEquals(relido.status, "in_progress");
  assertEquals(relido.headSha, SHA);
});

// ------------------------------------------------------------ id virtual

Deno.test("livro: id virtual é inteiro positivo seguro, acima de qualquer id do GitHub, e nunca se repete", () => {
  assertEquals(ID_BASE_DO_LIVRO, 2 ** 52);
  for (const id of IDS_DO_GITHUB)
    assertEquals(ehIdDoLivro(id), false, String(id));
  assertEquals(ehIdDoLivro(-5), false);
  assertEquals(ehIdDoLivro(`${ID_BASE_DO_LIVRO + 1}`), false, "texto não é id");
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const ids = [];
  // vários no mesmo milissegundo, e o relógio andando para TRÁS
  for (let i = 0; i < 5; i++) ids.push(livro.registrar(conferir()).databaseId);
  relogio.t -= 3600_000;
  for (let i = 0; i < 3; i++) ids.push(livro.registrar(conferir()).databaseId);
  relogio.t = Date.parse("2099-12-31T23:59:59Z");
  ids.push(livro.registrar(conferir()).databaseId);
  for (const id of ids) {
    assert(
      Number.isSafeInteger(id) && id > 0,
      `${id}: esperarRun/diário aceitam`,
    );
    assert(ehIdDoLivro(id));
    for (const real of IDS_DO_GITHUB) assertNotEquals(id, real);
    assert(id > Math.max(...IDS_DO_GITHUB));
  }
  assertEquals(new Set(ids).size, ids.length, "nenhum repetido");
  for (let i = 1; i < ids.length; i++)
    assert(ids[i] > ids[i - 1], "crescente, mesmo com o relógio voltando");
  // a retomada (outra instância, relógio atrasado) continua acima do maior
  const retomado = abrir(dir, relogioEm(T0 - 86_400_000));
  const novo = retomado.registrar(conferir()).databaseId;
  assert(novo > Math.max(...ids));
});

Deno.test("livro: dois livros em milissegundos diferentes não repetem id (juntar livros de execuções distintas)", () => {
  const a = abrir(pasta(), relogioEm(T0)).registrar(conferir()).databaseId;
  const b = abrir(pasta(), relogioEm(T0 + 1)).registrar(conferir()).databaseId;
  assertNotEquals(a, b);
});

// ------------------------------------------------------------ disco

Deno.test("livro: ausente = livro vazio, e ler não cria arquivo", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  assertEquals(await livro.listarRuns(CONFERIR), []);
  assertEquals(
    await livro.listarRuns(APLICAR, {
      desde: T0 - 1000,
      ate: T0,
      emAndamento: true,
    }),
    [],
  );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
  // pasta que ainda não existe: a primeira escrita a cria
  const funda = path.join(dir, "a", "b");
  const l2 = criarLivro({
    caminho: path.join(funda, ARQUIVO_DO_LIVRO),
    relogio: relogioEm(T0),
  });
  l2.registrar(conferir());
  assert(fsReal.existsSync(path.join(funda, ARQUIVO_DO_LIVRO)));
});

Deno.test("livro: corrompido ou fora do formato = erro alto LIVRO_ILEGIVEL, nunca livro vazio, e nada sobrescrito", () => {
  const casos = [
    '{"versao":1,"runs":[{"databaseId"',
    "",
    "null",
    '{"versao":2,"runs":[]}',
    '{"versao":1}',
    '{"versao":1,"runs":{}}',
    // id fora do espaço do livro (um id do GitHub)
    JSON.stringify({
      versao: 1,
      runs: [
        {
          databaseId: 46254443286,
          workflow: CONFERIR,
          displayTitle: "x",
          headSha: SHA,
          inputs: {},
          status: "completed",
          conclusion: "success",
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          log: "",
        },
      ],
    }),
    // headSha vazio
    JSON.stringify({
      versao: 1,
      runs: [
        {
          databaseId: ID_BASE_DO_LIVRO + 1,
          workflow: CONFERIR,
          displayTitle: "x",
          headSha: "",
          inputs: {},
          status: "in_progress",
          conclusion: "",
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          log: null,
        },
      ],
    }),
    // segredo gravado por fora
    JSON.stringify({
      versao: 1,
      runs: [
        {
          databaseId: ID_BASE_DO_LIVRO + 1,
          workflow: CONFERIR,
          displayTitle: "x",
          headSha: SHA,
          inputs: {},
          status: "completed",
          conclusion: "success",
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          log: `x ${SEGREDOS.sbp}`,
        },
      ],
    }),
  ];
  for (const texto of casos) {
    const dir = pasta();
    const arquivo = path.join(dir, ARQUIVO_DO_LIVRO);
    Deno.writeTextFileSync(arquivo, texto);
    const e = assertThrows(() => abrir(dir));
    assertEquals(
      e.codigo,
      "LIVRO_ILEGIVEL",
      `${texto.slice(0, 60)}: ${e.message}`,
    );
    assertEquals(Deno.readTextFileSync(arquivo), texto, "nada sobrescrito");
  }
});

Deno.test("livro: id repetido no arquivo = LIVRO_ILEGIVEL", () => {
  const dir = pasta();
  const run = {
    databaseId: ID_BASE_DO_LIVRO + 7,
    workflow: CONFERIR,
    displayTitle: "x",
    headSha: SHA,
    inputs: {},
    status: "completed",
    conclusion: "success",
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
    log: "",
  };
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 1, runs: [run, run] }),
  );
  assertEquals(assertThrows(() => abrir(dir)).codigo, "LIVRO_ILEGIVEL");
});

Deno.test("livro: escrita atômica — a queda entre o temporário e o rename deixa o livro anterior inteiro (disco e memória)", async () => {
  const dir = pasta();
  let cair = null;
  const fsQueCai = {
    ...fsReal,
    renameSync: (de, para) => {
      if (cair === "rename")
        throw Object.assign(new Error("energia acabou"), { code: "EIO" });
      return fsReal.renameSync(de, para);
    },
    writeSync: (...args) => {
      if (cair === "write")
        throw Object.assign(new Error("disco cheio"), { code: "ENOSPC" });
      return fsReal.writeSync(...args);
    },
  };
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio, { fs: fsQueCai });
  const run = livro.registrar(conferir());
  const antes = lerDisco(dir);
  for (const modo of ["rename", "write"]) {
    cair = modo;
    assertThrows(
      () =>
        livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" }),
      Error,
    );
    assertThrows(() => livro.registrar(conferir("conferir y em loja-b")));
    assertEquals(lerDisco(dir), antes, `${modo}: o disco é o último inteiro`);
    JSON.parse(antes);
    const lista = await livro.listarRuns(CONFERIR);
    assertEquals(lista.length, 1, `${modo}: a memória não andou sem o disco`);
    assertEquals(lista[0].status, "in_progress");
    assertEquals(
      fsReal.readdirSync(dir).filter((n) => n.includes(".tmp-")),
      [],
      `${modo}: o temporário sai`,
    );
  }
  cair = null;
  livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  assertEquals(await livro.logDoRun(run.databaseId), "ok\n");
});

// ------------------------------------------------------------ filtros = o real

const TETO_DO_GITHUB = 1000;
const valorDe = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const segundo = (iso) => Math.floor(Date.parse(iso) / 1000) * 1000;

/** Dublê do GitHub (o mesmo de frota_publicar_release_janela_de_runs_test):
 * do mais novo ao mais antigo, --created inclusivo por segundo, --status,
 * nunca mais de 1000 por busca. */
function githubComFiltros(runsPorWorkflow) {
  const rodarGh = async (args) => {
    assertEquals(args.slice(0, 2), ["run", "list"]);
    const workflow = valorDe(args, "--workflow");
    const limite = Number(valorDe(args, "--limit"));
    const created = valorDe(args, "--created");
    const status = valorDe(args, "--status");
    let runs = [...(runsPorWorkflow[workflow] ?? [])].sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        b.databaseId - a.databaseId,
    );
    if (created !== undefined) {
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      runs = runs.filter(
        (r) => segundo(r.createdAt) >= de && segundo(r.createdAt) <= ate,
      );
    }
    if (status !== undefined) runs = runs.filter((r) => r.status === status);
    return JSON.stringify(runs.slice(0, Math.min(limite, TETO_DO_GITHUB)));
  };
  return { rodarGh };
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

/**
 * `n` runs no formato do livro.json, um a cada `passo` ms antes de T0 (o mais
 * novo primeiro), alternando os dois workflows; `emVoo(i)` marca os que ainda
 * não terminaram (alguns BEM antigos, para o emAndamento).
 */
function runsDoLivro(n, passo, emVoo = () => false) {
  const runs = [];
  for (let i = 0; i < n; i++) {
    const criado = T0 - 60_000 - i * passo;
    const andando = emVoo(i);
    runs.push({
      databaseId: ID_BASE_DO_LIVRO + 1 + (n - i),
      workflow: i % 5 === 0 ? APLICAR : CONFERIR,
      displayTitle: `conferir 1a-x em loja-${String(i % 70).padStart(2, "0")}`,
      headSha: i % 2 ? SHA : SHA2,
      inputs: {},
      status: andando ? "in_progress" : "completed",
      conclusion: andando ? "" : i % 7 ? "success" : "failure",
      createdAt: new Date(criado).toISOString(),
      updatedAt: new Date(criado + (andando ? 0 : 30_000)).toISOString(),
      log: andando ? null : `log ${i}\n`,
    });
  }
  return runs;
}

const daLista = (r) => ({
  databaseId: r.databaseId,
  displayTitle: r.displayTitle,
  headSha: r.headSha,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  conclusion: r.conclusion,
  status: r.status,
});

/**
 * Grava `runs` como livro.json e compara, janela por janela, o listarRuns do
 * livro com o de dependenciasReais (dublê do gh sobre os MESMOS runs).
 * Devolve os resultados (o `v` de cada janela, ou o `codigo` do erro).
 */
async function compararComOReal(runs, janelas) {
  const dir = pasta();
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 1, runs }),
  );
  const livro = abrir(dir);
  const porWorkflow = {};
  for (const r of runs) (porWorkflow[r.workflow] ??= []).push(daLista(r));
  const gh = githubComFiltros(porWorkflow);
  const resultados = [];
  await comDependenciasReais(
    async (reais) => {
      for (const [workflow, janela] of janelas) {
        const nome = `${workflow} ${JSON.stringify(janela)}`;
        const real = await reais.listarRuns(workflow, janela).then(
          (v) => ({ v }),
          (e) => ({ codigo: e?.code, mensagem: e?.message }),
        );
        const virtual = await livro.listarRuns(workflow, janela).then(
          (v) => ({ v }),
          (e) => ({ codigo: e?.code, mensagem: e?.message }),
        );
        // o único erro esperado é o estouro da janela: qualquer outro (dublê
        // quebrado, import errado) não pode passar como "os dois falharam igual"
        if (!real.v)
          assertEquals(real.codigo, "JANELA_ESTOUROU", real.mensagem);
        assertEquals(virtual, real, nome);
        if (real.v) {
          assert(real.v.length > 0 || workflow === "outro.yml", nome);
          for (const r of virtual.v)
            assertEquals(Object.keys(r).sort(), CAMPOS_DA_LISTA, nome);
        }
        resultados.push(virtual);
      }
    },
    { rodarGh: gh.rodarGh },
  );
  return resultados;
}

const HORA = 3600_000;

Deno.test("livro: filtros = o real — menos de 1000 runs: a história inteira, na mesma ordem, em qualquer janela", async () => {
  const runs = runsDoLivro(300, 61_000, (i) => i === 3 || i === 250);
  const r = await compararComOReal(runs, [
    [CONFERIR, {}],
    [CONFERIR, { desde: T0 - HORA, ate: T0 + HORA }],
    [APLICAR, { desde: T0 - 2 * HORA, ate: T0, emAndamento: true }],
    [APLICAR, { desde: T0 + HORA, ate: T0 + 2 * HORA }],
    ["outro.yml", { desde: T0 - HORA, ate: T0 }],
  ]);
  // como o real: abaixo do teto do GitHub não há filtro — vem tudo
  assertEquals(r[0].v.length, 240);
  assertEquals(r[1].v.length, 240);
  assertEquals(r[3].v.length, 60, "janela no futuro ainda traz a história");
  assertEquals(r[4].v, []);
});

Deno.test("livro: filtros = o real — mais de 1000 runs: faixa inclusiva por segundo, emAndamento antes do desde, e o estouro sem janela", async () => {
  // 2600 runs a cada 7,5 s (~5,4 h); 2080 do conferir, 520 do aplicar;
  // em andamento: alguns recentes e alguns ANTES de qualquer desde da tabela
  const emVoo = (i) =>
    i === 2 || i === 1801 || i === 2590 || i === 2591 || i === 2593;
  const runs = runsDoLivro(2600, 7_500, emVoo);
  // um run do conferir num segundo cheio: o limite cai EXATAMENTE nele
  const doMeio = runs[1302];
  assertEquals(doMeio.workflow, CONFERIR);
  const meio = Date.parse(doMeio.createdAt);
  assertEquals(meio % 1000, 0);
  const r = await compararComOReal(runs, [
    [CONFERIR, { desde: meio, ate: T0 + HORA }],
    [CONFERIR, { desde: meio + 1, ate: T0 + HORA }],
    [CONFERIR, { desde: meio - HORA, ate: meio }],
    [CONFERIR, { desde: meio - HORA, ate: meio, emAndamento: true }],
    [APLICAR, { desde: T0 - 2 * HORA, ate: T0 + HORA }],
    [APLICAR, { desde: T0 - 2 * HORA, ate: T0 + HORA, emAndamento: true }],
    // sem janela com 1000+ runs: o real estoura (JANELA_ESTOUROU), o livro também
    [CONFERIR, {}],
    [CONFERIR, { desde: T0, ate: T0 - HORA }],
  ]);
  const ids = (k) => new Set(r[k].v.map((x) => x.databaseId));
  const antigoEmVoo = runs[2591].databaseId; // conferir, em andamento, bem antes
  const antigoTerminado = runs[2599].databaseId; // conferir, terminado, bem antes
  assertEquals(runs[2591].workflow, CONFERIR);
  assertEquals(runs[2599].workflow, CONFERIR);
  // filtro de fato: nem tudo vem
  assert(r[0].v.length < 2080, String(r[0].v.length));
  // `desde` inclusivo no segundo: o run do limite entra; um ms depois, o segundo é o mesmo
  assert(ids(0).has(doMeio.databaseId));
  assert(
    ids(1).has(doMeio.databaseId),
    "a busca é por segundo (o desde cai no segundo)",
  );
  // emAndamento traz o antigo em andamento, nunca o antigo terminado
  assertEquals(ids(2).has(antigoEmVoo), false);
  assert(ids(3).has(antigoEmVoo));
  assertEquals(ids(3).has(antigoTerminado), false);
  assertEquals(r[6].codigo, "JANELA_ESTOUROU");
  assertEquals(r[7].codigo, "JANELA_ESTOUROU");
});
