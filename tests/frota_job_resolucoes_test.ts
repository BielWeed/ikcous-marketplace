// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/job/resolucoes.mjs — as resoluções MANUAIS que o
 * dono passa no disparo do job da frota (input `resolucoes`), aplicadas ao
 * diário RESTAURADO (T6o da SPEC-T6-FROTA-NO-JOB-01-12, §1.1, D11 e D12).
 *
 * O QUE ESTES TESTES MEDEM (a borda, não só o caminho feliz):
 *  - o que se grava: `quem` = `github:<actor>@run <id>` (usuário e máquina
 *    do diário vêm do ambiente do GitHub, validados), a prova da ficha "a"
 *    só para o apply, a trava solta no fim (inclusive depois de recusa);
 *  - tudo ou nada: UM item recusado (id fora do diário, apply sem prova,
 *    "rodou" em function, segredo no motivo) e NADA é gravado — o arquivo do
 *    diário fica byte a byte igual, mesmo com itens bons antes do ruim;
 *  - sem diário restaurado, lista não vazia = recusa, e o diário NÃO é criado
 *    (abrirDiario criaria um vazio e o id "existiria" em lugar nenhum);
 *  - lista vazia não abre nada; 21 itens, chave a mais ou a menos, `como`
 *    fora da lista, motivo vazio/501/com caractere de controle ou quebra de
 *    linha = a entrada torta lança;
 *  - rodar duas vezes: a segunda recusa (já resolvido) e não muda nada;
 *  - disco que falha NO MEIO da gravação de verdade: o erro diz quantas e
 *    quais foram gravadas (a única janela não atômica, medida aqui).
 *
 * Disco de verdade numa pasta temporária; relógio e prova da ficha são dublês.
 */
import * as fsReal from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  abrirDiario,
  pedeResolver,
} from "../scripts/frota/orquestrador/diario.mjs";
import {
  ResolucaoRecusada,
  aplicarResolucoes,
  identidadeDoJob,
} from "../scripts/frota/orquestrador/job/resolucoes.mjs";

const SHA = "a".repeat(40);
const REF = "gnjsrucsmjkajijrakzr";
const REF2 = "cafkrminfnokvgjqtkle";
const RAMO = "claude/app-major-upgrade-wmc8x2";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const ENV = { GITHUB_ACTOR: "gabriel-dono", GITHUB_RUN_ID: "4242" };

const APLICAR = {
  workflow: "aplicar-migrations.yml",
  ref: RAMO,
  inputs: {
    projeto: "savy",
    expected_sha: SHA,
    migracoes: "20261682000000_x.sql",
  },
};
const FUNCTIONS = {
  workflow: "publicar-functions.yml",
  ref: RAMO,
  inputs: { functions: "send-otp-email", expected_sha: SHA },
};
const conferir = (n) => ({
  workflow: "conferir-banco-da-loja.yml",
  ref: RAMO,
  inputs: { consulta: `235a-${n}`, projeto: "savy", expected_sha: SHA },
});

const PASTAS = [];
function pasta() {
  const p = Deno.makeTempDirSync({ prefix: "frota-job-resolucoes-" });
  PASTAS.push(p);
  return p;
}
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});

const caminho = (dir, nome = "diario.json") => path.join(dir, nome);
const lerBytes = (dir) => Deno.readTextFileSync(caminho(dir));
const lerJson = (dir) => JSON.parse(lerBytes(dir));
const existe = (dir, nome) => fsReal.existsSync(caminho(dir, nome));
const disparoDe = (diario, id) =>
  diario.lojas[id.split("#")[0]].disparos.find((x) => x.id === id);

/**
 * O diário como o artefato o deixa na pasta (o que a restauração T6j copia):
 * um apply INCERTO e uma function FALHOU na loja REF; dois conferir INCERTO,
 * um SUCESSO e um EM_VOO na REF2 — mais `extras` conferir INCERTO na REF2.
 */
function restaurar(dir, { extras = 0 } = {}) {
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 100,
    host: "restauracao",
    usuario: "teste",
    processoVivo: () => false,
    relogio: { agora: () => T0 },
  });
  const ids = {};
  ids.apply = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarFim(ids.apply, { estado: "INCERTO", motivo: "SEM_ID" });
  ids.functions = diario.anotarDisparo(REF, {
    etapa: "functions",
    disparo: FUNCTIONS,
  });
  diario.anotarFim(ids.functions, { estado: "FALHOU", conclusao: "failure" });
  ids.conferir1 = diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-1",
    disparo: conferir(1),
  });
  diario.anotarFim(ids.conferir1, { estado: "INCERTO", motivo: "SEM_ID" });
  ids.conferir2 = diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-2",
    disparo: conferir(2),
  });
  diario.anotarFim(ids.conferir2, { estado: "INCERTO", motivo: "SEM_ID" });
  ids.sucesso = diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-3",
    disparo: conferir(3),
  });
  diario.anotarFim(ids.sucesso, { estado: "SUCESSO", conclusao: "success" });
  ids.emVoo = diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-4",
    disparo: conferir(4),
  });
  diario.anotarRun(ids.emVoo, 77);
  ids.extras = [];
  for (let i = 0; i < extras; i++) {
    const id = diario.anotarDisparo(REF2, {
      etapa: "conferir",
      consulta: `235a-e${i}`,
      disparo: conferir(`e${i}`),
    });
    diario.anotarFim(id, { estado: "INCERTO", motivo: "SEM_ID" });
    ids.extras.push(id);
  }
  diario.fechar();
  return ids;
}

/** A ficha "a" lida: NEGATIVA com ledger lido sem o apply (libera nao-rodou). */
const fichaNegativa = (d, sobre = {}) => ({
  consulta: d.consulta,
  estado: "NEGATIVA",
  runId: 6001,
  criadoEm: new Date(T0 + 60_000).toISOString(),
  ledger: { lido: true, doApply: [] },
  ...sobre,
});

/**
 * Dependências de teste: o relógio parado depois do disparo, a prova do apply
 * (um espião que devolve `prova(d)`) e um `abrirDiario` que registra com que
 * usuário e máquina cada diário foi aberto.
 */
function depsDe({ prova = fichaNegativa, provaDoApply, abrir } = {}) {
  const lidas = [];
  const abertos = [];
  const base = abrir ?? abrirDiario;
  return {
    lidas,
    abertos,
    deps: {
      relogio: { agora: () => T0 + 3_600_000 },
      provaDoApply:
        provaDoApply ??
        (async (d) => {
          lidas.push(d.id);
          return {
            prova: prova(d),
            motivoDaFicha: "ficha dublê",
            comandoDaFicha: `gh workflow run conferir-banco-da-loja.yml -f "consulta=${d.consulta}"`,
          };
        }),
      abrirDiario: (opts) => {
        abertos.push({
          pasta: opts.pasta,
          usuario: opts.usuario,
          host: opts.host,
        });
        return base(opts);
      },
    },
  };
}

const item = (
  id,
  como = "nao-rodou",
  motivo = "Conferi o Actions: nada nasceu.",
) => ({
  id,
  como,
  motivo,
});

async function rodar(dir, resolucoes, opcoes = {}) {
  const { env = ENV, deps } = opcoes;
  return await aplicarResolucoes({
    resolucoes,
    env,
    pasta: dir,
    sha: SHA,
    // `undefined` é um valor que o teste quer passar de verdade (não o padrão)
    restaurado: Object.hasOwn(opcoes, "restaurado") ? opcoes.restaurado : true,
    deps: deps ?? depsDe().deps,
  });
}

/** Chama e devolve o erro lançado (falha o teste se não lançar). */
async function recusa(chamada) {
  try {
    await chamada();
  } catch (e) {
    return e;
  }
  throw new Error("esperava a recusa, mas a chamada terminou sem lançar");
}

function exigirRecusa(e, motivo) {
  assert(
    e instanceof ResolucaoRecusada,
    `não é ResolucaoRecusada: ${e?.stack}`,
  );
  assertEquals(e.codigo, 2, "toda recusa é código 2");
  assertEquals(e.motivo, motivo, `motivo da recusa: ${e.message}`);
}

// ------------------------------------------------------------ o caminho

Deno.test("T6o: caminho feliz — grava as três com quem=github:<actor>@run <id>, a prova só no apply, e solta a trava", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const { deps, lidas, abertos } = depsDe();
  const r = await rodar(
    dir,
    [
      item(ids.apply, "nao-rodou", "  Conferi o Actions: nenhum run nasceu.  "),
      item(
        ids.functions,
        "falhou-corrigido",
        "A causa foi corrigida no commit novo.",
      ),
      item(ids.conferir1, "rodou", "O conferir terminou verde, vi no Actions."),
    ],
    { deps },
  );
  assertEquals(r.gravadas, [
    { id: ids.apply, como: "nao-rodou" },
    { id: ids.functions, como: "falhou-corrigido" },
    { id: ids.conferir1, como: "rodou" },
  ]);
  const d = lerJson(dir);
  for (const id of [ids.apply, ids.functions, ids.conferir1]) {
    assertEquals(
      disparoDe(d, id).resolucao.quem,
      "github:gabriel-dono@run 4242",
      `quem de ${id}`,
    );
  }
  assertEquals(
    disparoDe(d, ids.apply).resolucao.motivo,
    "Conferi o Actions: nenhum run nasceu.",
  );
  assertEquals(disparoDe(d, ids.apply).resolucao.prova.estado, "NEGATIVA");
  assertEquals(disparoDe(d, ids.functions).resolucao.prova, undefined);
  assertEquals(disparoDe(d, ids.conferir1).resolucao.prova, undefined);
  // a ficha "a" só é lida para o apply (mesma regra do --resolver)
  assertEquals(lidas, [ids.apply]);
  // usuário e máquina do diário real: o do ambiente do GitHub
  const real = abertos.filter((a) => a.pasta === dir);
  assertEquals(real.length, 1, "o diário real abre uma vez");
  assertEquals(real[0].usuario, "github:gabriel-dono");
  assertEquals(real[0].host, "run 4242");
  // a trava saiu, e o diário reaberto não tem mais esses três pendentes
  assertEquals(existe(dir, "trava.json"), false);
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 200,
    host: "conferencia",
    usuario: "t",
    processoVivo: () => false,
  });
  assertEquals(
    diario
      .pendentes()
      .map((p) => p.id)
      .sort(),
    [ids.conferir2, ids.emVoo].sort(),
  );
  diario.fechar();
});

Deno.test("T6o: o resultado registrado no diário não muda (só a resolução entra) e o resto do diário fica igual", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerJson(dir);
  await rodar(dir, [item(ids.conferir2, "rodou")]);
  const depois = lerJson(dir);
  assertEquals(disparoDe(depois, ids.conferir2).resolucao.como, "rodou");
  assertEquals(
    disparoDe(depois, ids.conferir2).resultado,
    disparoDe(antes, ids.conferir2).resultado,
  );
  for (const id of [
    ids.apply,
    ids.functions,
    ids.conferir1,
    ids.sucesso,
    ids.emVoo,
  ]) {
    assertEquals(disparoDe(depois, id), disparoDe(antes, id), `${id} intocado`);
  }
});

Deno.test("T6o: lista vazia não abre diário nenhum, não pede ambiente nem diário restaurado", async () => {
  const dir = pasta();
  const { deps, abertos, lidas } = depsDe();
  assertEquals(
    (await rodar(dir, [], { env: {}, restaurado: false, deps })).gravadas,
    [],
  );
  assertEquals(abertos, [], "nenhum diário aberto");
  assertEquals(lidas, []);
  assertEquals(fsReal.readdirSync(dir), [], "a pasta continua vazia");
});

// ------------------------------------------------- diário restaurado

Deno.test("T6o: sem diário restaurado e lista não vazia = código 2, e o diário NÃO é criado", async () => {
  const dir = pasta();
  const { deps, abertos, lidas } = depsDe();
  const e = await recusa(() =>
    rodar(dir, [item(`${REF}#1`)], { restaurado: false, deps }),
  );
  exigirRecusa(e, "SEM_DIARIO_RESTAURADO");
  assertEquals(abertos, [], "nem tentou abrir (abrir criaria um diário vazio)");
  assertEquals(lidas, []);
  assertEquals(fsReal.readdirSync(dir), []);
});

Deno.test("T6o: 'restaurado' só vale o booleano true — 'true', 1 e objeto não bastam", async () => {
  for (const falso of ["true", 1, {}, [], "sim", null, undefined]) {
    const dir = pasta();
    const ids = restaurar(dir);
    const antes = lerBytes(dir);
    const e = await recusa(() =>
      rodar(dir, [item(ids.apply)], { restaurado: falso }),
    );
    exigirRecusa(e, "SEM_DIARIO_RESTAURADO");
    assertEquals(lerBytes(dir), antes);
  }
});

Deno.test("T6o: restaurado=true mas sem diario.json na pasta = código 2 e nada é criado", async () => {
  const dir = pasta();
  const { deps, abertos } = depsDe();
  const e = await recusa(() =>
    rodar(dir, [item(`${REF}#1`)], { restaurado: true, deps }),
  );
  exigirRecusa(e, "SEM_DIARIO_RESTAURADO");
  assertEquals(abertos, []);
  assertEquals(fsReal.readdirSync(dir), []);
});

Deno.test("T6o: id que não está no diário restaurado = código 2, mesmo com itens bons antes e depois — nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  for (const intruso of [
    `${REF}#99`, // loja conhecida, disparo que não existe
    "zzzzzzzzzzzzzzzzzzzz#1", // loja que o diário não tem
  ]) {
    const { deps, lidas } = depsDe();
    const e = await recusa(() =>
      rodar(dir, [item(ids.conferir1), item(intruso), item(ids.conferir2)], {
        deps,
      }),
    );
    exigirRecusa(e, "ID_FORA_DO_DIARIO");
    assertStringIncludes(e.message, intruso);
    assertEquals(lerBytes(dir), antes, "nenhum item foi gravado");
    assertEquals(lidas, [], "nem a ficha do apply foi lida");
    assertEquals(existe(dir, "trava.json"), false, "a trava saiu");
  }
});

Deno.test("T6o: id que existe mas não pede resolução (em voo, sucesso, já resolvido) = código 2, nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  for (const id of [ids.emVoo, ids.sucesso]) {
    const e = await recusa(() => rodar(dir, [item(ids.conferir1), item(id)]));
    exigirRecusa(e, "NAO_PEDE_RESOLUCAO");
    assertEquals(lerBytes(dir), antes);
  }
  // rodar DUAS vezes: a segunda encontra tudo já resolvido, recusa e não muda nada
  await rodar(dir, [item(ids.conferir1, "rodou")]);
  const gravado = lerBytes(dir);
  const de_novo = await recusa(() =>
    rodar(dir, [item(ids.conferir1, "nao-rodou", "Mudei de ideia.")]),
  );
  exigirRecusa(de_novo, "NAO_PEDE_RESOLUCAO");
  assertEquals(lerBytes(dir), gravado, "a resolução já gravada não é trocada");
  const d = disparoDe(lerJson(dir), ids.conferir1);
  assertEquals(d.resolucao.como, "rodou");
  assertEquals(pedeResolver(d), false);
});

Deno.test("T6o: a mesma id duas vezes na lista = recusa de entrada, nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const e = await recusa(() =>
    rodar(dir, [item(ids.conferir1), item(ids.conferir1, "rodou")]),
  );
  exigirRecusa(e, "ENTRADA");
  assertEquals(lerBytes(dir), antes);
});

// ------------------------------------------------------ a prova do apply

Deno.test("T6o: apply sem prova = a recusa do diário e NADA é gravado (nem os itens bons que vinham antes)", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const casos = [
    [
      "ficha POSITIVA para 'nao-rodou'",
      (d) => fichaNegativa(d, { estado: "POSITIVA" }),
      "nao-rodou",
    ],
    ["ficha NEGATIVA para 'rodou'", (d) => fichaNegativa(d), "rodou"],
    [
      "ledger não lido para 'nao-rodou'",
      (d) => fichaNegativa(d, { ledger: { lido: false, doApply: [] } }),
      "nao-rodou",
    ],
    [
      "ledger já com o apply para 'nao-rodou'",
      (d) =>
        fichaNegativa(d, {
          ledger: { lido: true, doApply: ["20261682000000"] },
        }),
      "nao-rodou",
    ],
    [
      "ficha de outra consulta",
      (d) => fichaNegativa(d, { consulta: "outra" }),
      "nao-rodou",
    ],
    [
      "ficha de run anterior ao disparo",
      (d) => fichaNegativa(d, { criadoEm: new Date(T0 - 1000).toISOString() }),
      "nao-rodou",
    ],
    ["ficha sem run", (d) => fichaNegativa(d, { runId: null }), "nao-rodou"],
    ["prova nula", () => null, "nao-rodou"],
  ];
  for (const [nome, prova, como] of casos) {
    const { deps } = depsDe({ prova });
    const e = await recusa(() =>
      rodar(dir, [item(ids.conferir1), item(ids.apply, como)], { deps }),
    );
    exigirRecusa(e, "RECUSADA_PELO_DIARIO");
    assertStringIncludes(e.message, ids.apply, nome);
    assertEquals(lerBytes(dir), antes, `${nome}: nada gravado`);
  }
});

Deno.test("T6o: a ficha não pôde ser lida (problema, ou lançou) = código 2 SEM_PROVA com o comando da ficha, nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const comando =
    'gh workflow run conferir-banco-da-loja.yml -f "consulta=235a-x"';
  const { deps } = depsDe({
    provaDoApply: async () => ({
      problema: "a ficha não foi lida (sem rede)",
      comandoDaFicha: comando,
    }),
  });
  const e = await recusa(() =>
    rodar(dir, [item(ids.conferir1), item(ids.apply)], { deps }),
  );
  exigirRecusa(e, "SEM_PROVA");
  assertStringIncludes(e.message, "sem rede");
  assertEquals(e.comandoDaFicha, comando);
  assertEquals(lerBytes(dir), antes);

  const { deps: lanca } = depsDe({
    provaDoApply: async () => {
      throw new Error("boom da leitura");
    },
  });
  const e2 = await recusa(() => rodar(dir, [item(ids.apply)], { deps: lanca }));
  exigirRecusa(e2, "SEM_PROVA");
  assertEquals(lerBytes(dir), antes);
});

Deno.test("T6o: sem provaDoApply injetada vale a REAL de orquestrar-release (inventário que não lê = SEM_PROVA com a mensagem dela)", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const e = await recusa(() =>
    rodar(dir, [item(ids.apply)], {
      deps: {
        relogio: { agora: () => T0 + 3_600_000 },
        inventario: () => {
          throw new Error("inventario fora do ar");
        },
        portao: {},
      },
    }),
  );
  exigirRecusa(e, "SEM_PROVA");
  assertStringIncludes(e.message, "o inventário da frota não foi lido");
  assertEquals(lerBytes(dir), antes);
});

Deno.test("T6o: 'rodou' num publicar-functions = recusa (só a ficha 'a' prova o apply), mesmo com a ficha lida, e nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const { deps, lidas } = depsDe();
  const e = await recusa(() =>
    rodar(dir, [item(ids.conferir1), item(ids.functions, "rodou")], { deps }),
  );
  exigirRecusa(e, "RODOU_EM_FUNCTION");
  assertStringIncludes(e.message, ids.functions);
  assertEquals(lerBytes(dir), antes);
  assertEquals(lidas, []);
  // as outras duas respostas para a function continuam valendo
  await rodar(dir, [
    item(ids.functions, "nao-rodou"),
    item(ids.conferir1, "falhou-corrigido"),
  ]);
  assertEquals(
    disparoDe(lerJson(dir), ids.functions).resolucao.como,
    "nao-rodou",
  );
});

// ------------------------------------------------------ a forma da entrada

Deno.test("T6o: entrada torta lança (ENTRADA, código 2), sem abrir diário nem ler ficha", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const ok = item(ids.conferir1);
  const tortas = {
    "não é lista (objeto)": { id: ids.conferir1 },
    "não é lista (texto JSON)": JSON.stringify([ok]),
    nulo: null,
    "item nulo": [null],
    "item lista": [[ok]],
    "item texto": ["x"],
    "chave a mais": [{ ...ok, extra: "x" }],
    "chave a menos (sem motivo)": [{ id: ok.id, como: ok.como }],
    "chave a menos (sem como)": [{ id: ok.id, motivo: ok.motivo }],
    "chave de outro nome": [{ id: ok.id, como: ok.como, motivos: "x" }],
    "id sem #": [{ ...ok, id: REF }],
    "id com n zero": [{ ...ok, id: `${REF}#0` }],
    "id com zero à esquerda": [{ ...ok, id: `${REF}#01` }],
    "id de ref curto": [{ ...ok, id: "abc#1" }],
    "id de ref maiúsculo": [{ ...ok, id: `${REF.toUpperCase()}#1` }],
    "id com lixo depois": [{ ...ok, id: `${ids.conferir1}\n` }],
    "id não é texto": [{ ...ok, id: 5 }],
    "como fora da lista": [{ ...ok, como: "Rodou" }],
    "como com espaço": [{ ...ok, como: "rodou " }],
    "como vazio": [{ ...ok, como: "" }],
    "como não é texto": [{ ...ok, como: ["rodou"] }],
    "motivo vazio": [{ ...ok, motivo: "" }],
    "motivo só espaços": [{ ...ok, motivo: "   " }],
    "motivo de 501": [{ ...ok, motivo: "x".repeat(501) }],
    "motivo não é texto": [{ ...ok, motivo: 12 }],
  };
  for (const [nome, entrada] of Object.entries(tortas)) {
    const { deps, abertos, lidas } = depsDe();
    const e = await recusa(() => rodar(dir, entrada, { deps }));
    exigirRecusa(e, "ENTRADA");
    assertEquals(abertos, [], `${nome}: não abriu diário`);
    assertEquals(lidas, [], `${nome}: não leu ficha`);
    assertEquals(lerBytes(dir), antes, `${nome}: nada gravado`);
  }
});

Deno.test("T6o: limite de 20 itens — 20 entram, 21 é recusa; motivo de 500 entra, 501 não", async () => {
  const dir = pasta();
  const ids = restaurar(dir, { extras: 21 });
  const vinte = ids.extras
    .slice(0, 20)
    .map((id) => item(id, "nao-rodou", "m".repeat(500)));
  const antes = lerBytes(dir);

  const e = await recusa(() =>
    rodar(
      dir,
      ids.extras.slice(0, 21).map((id) => item(id)),
    ),
  );
  exigirRecusa(e, "ENTRADA");
  assertEquals(lerBytes(dir), antes, "21 itens: nada gravado");

  const r = await rodar(dir, vinte);
  assertEquals(r.gravadas.length, 20);
  const d = lerJson(dir);
  for (const id of ids.extras.slice(0, 20))
    assertEquals(disparoDe(d, id).resolucao.motivo.length, 500);
  assertEquals(disparoDe(d, ids.extras[20]).resolucao, undefined);
});

Deno.test("T6o: o motivo vem de gente mas vai para arquivo e resumo — caractere de controle, quebra de linha e formatação invisível são recusados, sem ecoar o texto", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const perigosos = {
    "quebra de linha": "ok\n::error::injetado",
    "retorno de carro": "ok\r::set-output name=x::1",
    tabulação: "ok\tok",
    nulo: "ok\u0000ok",
    "escape ANSI": "\u001b[31mvermelho",
    delete: "ok\u007fok",
    "NEL (C1)": "ok\u0085ok",
    "separador de linha U+2028": `ok${String.fromCodePoint(0x2028)}ok`,
    "separador de parágrafo U+2029": `ok${String.fromCodePoint(0x2029)}ok`,
    "inversão de direção U+202E": `ok${String.fromCodePoint(0x202e)}gnp.exe`,
    "largura zero U+200B": `ok${String.fromCodePoint(0x200b)}ok`,
    "marca de ordem de bytes": `${String.fromCodePoint(0xfeff)}ok`,
  };
  for (const [nome, motivo] of Object.entries(perigosos)) {
    const e = await recusa(() =>
      rodar(dir, [item(ids.conferir1, "rodou", motivo)]),
    );
    exigirRecusa(e, "ENTRADA");
    assert(
      !e.message.includes("injetado"),
      `${nome}: a mensagem ecoou o motivo`,
    );
    assert(
      !e.message.includes("vermelho"),
      `${nome}: a mensagem ecoou o motivo`,
    );
    assertEquals(lerBytes(dir), antes, `${nome}: nada gravado`);
  }
  // texto comum em português (acento, travessão, aspas, #, crase) entra
  const comum = 'Conferi no Actions — run #123: não rodou ("nada"), `ok`.';
  await rodar(dir, [item(ids.conferir1, "nao-rodou", comum)]);
  assertEquals(disparoDe(lerJson(dir), ids.conferir1).resolucao.motivo, comum);
});

Deno.test("T6o: motivo com cara de segredo = o diário recusa, nada é gravado e a mensagem não repete o valor", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const segredo = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9";
  const e = await recusa(() =>
    rodar(dir, [
      item(ids.conferir1),
      item(ids.conferir2, "rodou", `colei isto por engano: ${segredo}`),
    ]),
  );
  exigirRecusa(e, "RECUSADA_PELO_DIARIO");
  assert(!e.message.includes(segredo), "a mensagem repetiu o segredo");
  assert(!e.message.includes("eyJ"), "a mensagem repetiu o segredo");
  assertEquals(lerBytes(dir), antes);
});

// ----------------------------------------------------- quem e em qual máquina

Deno.test("T6o: identidadeDoJob — usuario=github:<actor>, host=run <id>; actor e run id são texto externo e são validados", () => {
  assertEquals(identidadeDoJob(ENV), {
    usuario: "github:gabriel-dono",
    host: "run 4242",
  });
  for (const actor of [
    "github-actions[bot]",
    "user_acme",
    "A1",
    "a".repeat(39),
  ])
    assertEquals(
      identidadeDoJob({ ...ENV, GITHUB_ACTOR: actor }).usuario,
      `github:${actor}`,
    );
  const ruins = [
    "",
    " ",
    "a b",
    "a\nb",
    "-a",
    "a".repeat(40),
    "a/b",
    "a:b",
    "a@b",
    "../x",
    "x[bot]y",
    "[bot]",
    "a;b",
    "evil`id`",
    `${String.fromCodePoint(0x202e)}gnp`,
    "ação",
    undefined,
    null,
    7,
    ["a"],
  ];
  for (const actor of ruins) {
    const e = (() => {
      try {
        identidadeDoJob({ ...ENV, GITHUB_ACTOR: actor });
      } catch (x) {
        return x;
      }
      return null;
    })();
    assert(
      e instanceof ResolucaoRecusada,
      `actor ${JSON.stringify(actor)} passou`,
    );
    assertEquals(e.motivo, "IDENTIDADE");
    assertEquals(e.codigo, 2);
    assert(!e.message.includes("evil"), "a mensagem ecoou o actor");
  }
  for (const id of [
    "",
    "0",
    "01",
    "-5",
    "4242 ",
    " 4242",
    "4.2",
    "1e3",
    "abc",
    "9007199254740993",
    4242,
    undefined,
    null,
  ]) {
    const e = (() => {
      try {
        identidadeDoJob({ ...ENV, GITHUB_RUN_ID: id });
      } catch (x) {
        return x;
      }
      return null;
    })();
    assert(
      e instanceof ResolucaoRecusada,
      `run id ${JSON.stringify(id)} passou`,
    );
    assertEquals(e.motivo, "IDENTIDADE");
  }
});

Deno.test("T6o: actor ou run id ruim com lista não vazia = código 2 antes de abrir qualquer diário, nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  for (const env of [
    { ...ENV, GITHUB_ACTOR: "a b" },
    { ...ENV, GITHUB_RUN_ID: "0" },
    {},
  ]) {
    const { deps, abertos } = depsDe();
    const e = await recusa(() =>
      rodar(dir, [item(ids.conferir1)], { env, deps }),
    );
    exigirRecusa(e, "IDENTIDADE");
    assertEquals(abertos, []);
    assertEquals(lerBytes(dir), antes);
  }
});

// ------------------------------------------------- tudo ou nada, e a trava

Deno.test("T6o: tudo ou nada — o terceiro item recusado pelo diário não deixa gravar o primeiro nem o segundo", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const { deps } = depsDe({
    prova: (d) => fichaNegativa(d, { estado: "POSITIVA" }),
  });
  const e = await recusa(() =>
    rodar(
      dir,
      [
        item(ids.conferir1, "rodou"),
        item(ids.functions, "falhou-corrigido"),
        item(ids.apply, "nao-rodou"),
      ],
      { deps },
    ),
  );
  exigirRecusa(e, "RECUSADA_PELO_DIARIO");
  assertEquals(lerBytes(dir), antes, "o arquivo é o mesmo, byte a byte");
  // a pasta não ganhou nada além do diário (nem sobra do ensaio, nem trava)
  assertEquals(fsReal.readdirSync(dir).sort(), ["diario.json"]);
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 200,
    host: "conferencia",
    usuario: "t",
    processoVivo: () => false,
  });
  assertEquals(
    diario
      .pendentes()
      .map((p) => p.id)
      .sort(),
    [ids.apply, ids.conferir1, ids.conferir2, ids.emVoo].sort(),
  );
  diario.fechar();
});

Deno.test("T6o: o ensaio não deixa sobra no disco do runner (pasta temporária limpa, com sucesso e com recusa)", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const temp = pasta();
  const antes = fsReal.readdirSync(temp);
  const { deps } = depsDe();
  deps.pastaTemporaria = temp;
  await rodar(dir, [item(ids.conferir1)], { deps });
  assertEquals(fsReal.readdirSync(temp), antes);
  await recusa(() =>
    rodar(dir, [item(ids.conferir2), item(`${REF}#99`)], { deps }),
  );
  assertEquals(fsReal.readdirSync(temp), antes);
});

Deno.test("T6o: diário trancado por outro orquestrador = código 2 DIARIO_RECUSOU, nada gravado", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const { diario: outro } = abrirDiario({
    pasta: dir,
    sha: SHA,
    host: "outra-maquina",
    usuario: "t",
  });
  try {
    const e = await recusa(() => rodar(dir, [item(ids.conferir1)]));
    exigirRecusa(e, "DIARIO_RECUSOU");
    assertEquals(lerBytes(dir), antes);
    assertEquals(existe(dir, "trava.json"), true, "a trava do outro continua");
  } finally {
    outro.fechar();
  }
});

Deno.test("T6o: diário de outra release = código 2 DIARIO_RECUSOU", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  const antes = lerBytes(dir);
  const e = await recusa(() =>
    aplicarResolucoes({
      resolucoes: [item(ids.conferir1)],
      env: ENV,
      pasta: dir,
      sha: "b".repeat(40),
      restaurado: true,
      deps: depsDe().deps,
    }),
  );
  exigirRecusa(e, "DIARIO_RECUSOU");
  assertEquals(lerBytes(dir), antes);
});

Deno.test("T6o: o disco falha NO MEIO da gravação de verdade — o erro diz o que ficou gravado (a única janela não atômica) e a trava sai", async () => {
  const dir = pasta();
  const ids = restaurar(dir);
  let renomeios = 0;
  const comDefeito = {
    ...fsReal,
    renameSync(de, para) {
      if (String(para).endsWith("diario.json") && ++renomeios === 2)
        throw new Error("disco cheio simulado");
      return fsReal.renameSync(de, para);
    },
  };
  const { deps } = depsDe({
    abrir: (opts) =>
      abrirDiario(opts.pasta === dir ? { ...opts, fs: comDefeito } : opts),
  });
  const e = await recusa(() =>
    rodar(
      dir,
      [
        item(ids.conferir1, "rodou"),
        item(ids.conferir2, "rodou"),
        item(ids.functions, "nao-rodou"),
      ],
      { deps },
    ),
  );
  exigirRecusa(e, "GRAVACAO_PARCIAL");
  assertEquals(e.gravadas, [ids.conferir1]);
  assertStringIncludes(e.message, ids.conferir1);
  assertStringIncludes(e.message, ids.conferir2);
  const d = lerJson(dir);
  assertEquals(disparoDe(d, ids.conferir1).resolucao.como, "rodou");
  assertEquals(disparoDe(d, ids.conferir2).resolucao, undefined);
  assertEquals(disparoDe(d, ids.functions).resolucao, undefined);
  assertEquals(existe(dir, "trava.json"), false);
  assertEquals(
    fsReal.readdirSync(dir).filter((n) => n.includes(".tmp-")),
    [],
    "sem temporário sobrando",
  );
});
