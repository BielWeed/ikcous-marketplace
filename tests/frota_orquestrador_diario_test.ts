// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves são refs de constantes do próprio arquivo e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/diario.mjs — o diário em disco da execução do
 * orquestrador e a trava local por PID (29/11/2026, tarefa 9 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o disparo é anotado no disco ANTES de ir à API (DISPARANDO), o id do
 *    run depois (EM_VOO) e o fim por último (TERMINOU); o PC que cai no meio
 *    deixa o diário dizendo o que estava em voo: com id = esperar de novo,
 *    sem id = INCERTO (um run pode ter nascido);
 *  - a trava: dois orquestradores na mesma máquina não rodam juntos; PID
 *    morto = trava velha, retomada com aviso; outra máquina ou trava ilegível
 *    = recusa; duas retomadas AO MESMO TEMPO da mesma trava velha = só uma
 *    pega;
 *  - escrita atômica (temporário + rename): a queda no meio da escrita deixa
 *    o último diário inteiro, e a sobra é limpa na reabertura com aviso;
 *  - diário ilegível ou de outra release recusa sem sobrescrever;
 *  - nada com cara de segredo entra no diário (recusa antes de gravar);
 *  - rodar duas vezes: o mesmo disparo pendente não é anotado de novo, e o
 *    fim não se anota duas vezes.
 *
 * Disco de verdade numa pasta temporária; PIDs e relógio são dublês.
 */
import * as fsReal from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARQUIVO_DA_TRAVA,
  ARQUIVO_DO_DIARIO,
  abrirDiario,
  pedeResolver,
  processoVivoReal,
  semEfeito,
} from "../scripts/frota/orquestrador/diario.mjs";

const SHA = "a".repeat(40);
const REF = "gnjsrucsmjkajijrakzr";
const REF2 = "cafkrminfnokvgjqtkle";
const HOST = "PC-DO-DONO";
const T0 = Date.parse("2026-11-29T18:00:00Z");

const APLICAR = {
  workflow: "aplicar-migrations.yml",
  ref: "claude/app-major-upgrade-wmc8x2",
  inputs: {
    projeto: "savy",
    expected_sha: SHA,
    migracoes: "20261682000000_x.sql",
  },
};
const CONFERIR = {
  workflow: "conferir-banco-da-loja.yml",
  ref: "claude/app-major-upgrade-wmc8x2",
  inputs: { consulta: "235a-x", projeto: "savy", expected_sha: SHA },
};

const PASTAS = [];
function pasta() {
  const p = Deno.makeTempDirSync({ prefix: "orq-diario-" });
  PASTAS.push(p);
  return p;
}
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});

/** Os PIDs vivos são os do conjunto; o relógio é parado em T0. */
function deps(vivos, extra = {}) {
  return {
    host: HOST,
    processoVivo: (pid) => vivos.has(pid),
    relogio: { agora: () => T0 },
    ...extra,
  };
}

function abrir(dir, pid, vivos, extra = {}) {
  vivos.add(pid);
  return abrirDiario({ pasta: dir, sha: SHA, pid, ...deps(vivos, extra) });
}

const lerJson = (dir, nome) =>
  JSON.parse(Deno.readTextFileSync(path.join(dir, nome)));
const existe = (dir, nome) => fsReal.existsSync(path.join(dir, nome));

function codigoDe(fn) {
  try {
    fn();
  } catch (e) {
    return e.codigo ?? `sem código: ${e.message}`;
  }
  return "não lançou";
}

// ------------------------------------------------------------ o caminho

Deno.test("abrir: diário novo e trava com o PID e a máquina", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario, retomada, avisos } = abrir(dir, 100, vivos);
  assertEquals(retomada, false);
  assertEquals(avisos, []);
  const trava = lerJson(dir, ARQUIVO_DA_TRAVA);
  assertEquals(trava.pid, 100);
  assertEquals(trava.host, HOST);
  const d = lerJson(dir, ARQUIVO_DO_DIARIO);
  assertEquals(d.sha, SHA);
  assertEquals(d.lojas, {});
  diario.fechar();
  assertEquals(existe(dir, ARQUIVO_DA_TRAVA), false);
});

Deno.test("disparo → run → fim: cada passo está no DISCO antes de voltar", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  let noDisco = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(noDisco.situacao, "DISPARANDO");
  assertEquals(noDisco.runId, null);
  assertEquals(noDisco.workflow, "aplicar-migrations.yml");
  assertEquals(noDisco.inputs, APLICAR.inputs);

  diario.anotarRun(id, 46293016478);
  noDisco = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(noDisco.situacao, "EM_VOO");
  assertEquals(noDisco.runId, 46293016478);

  diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  noDisco = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(noDisco.situacao, "TERMINOU");
  assertEquals(noDisco.resultado, {
    estado: "SUCESSO",
    motivo: null,
    conclusao: "success",
  });
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("emVoo: runs pendentes por loja e etapa", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const a = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarRun(a, 1);
  diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  const voo = diario.emVoo();
  assertEquals(Object.keys(voo).sort(), [REF2, REF].sort());
  assertEquals(voo[REF][0].etapa, "aplicar");
  assertEquals(voo[REF][0].runId, 1);
  assertEquals(voo[REF2][0].situacao, "DISPARANDO");
  diario.fechar();
});

// --------------------------------------------------- retomada após queda

Deno.test("queda do PC: a reabertura (PID antigo morto) retoma com aviso e diz o que estava em voo", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos);
  const a = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarRun(a, 777);
  diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  // o PC caiu: ninguém chamou fechar(); o PID 100 morreu
  vivos.delete(100);
  const depois = abrir(dir, 200, vivos);
  assertEquals(depois.retomada, true);
  assert(
    depois.avisos.some((x) => x.includes("100")),
    `aviso cita o PID antigo: ${depois.avisos}`,
  );
  assertEquals(lerJson(dir, ARQUIVO_DA_TRAVA).pid, 200);
  const p = depois.diario.pendentes();
  assertEquals(p.length, 2);
  const doApply = p.find((x) => x.loja === REF);
  assertEquals(doApply.runId, 777);
  assertEquals(doApply.oQueFazer, "ESPERAR");
  const semId = p.find((x) => x.loja === REF2);
  assertEquals(semId.runId, null);
  assertEquals(semId.oQueFazer, "INCERTO_SEM_ID");
  depois.diario.fechar();
});

// ----------------------------------------------------------------- trava

Deno.test("trava: o segundo orquestrador (PID vivo) é recusado e o diário fica intacto", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos);
  diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  let erro = null;
  try {
    abrir(dir, 200, vivos);
  } catch (e) {
    erro = e;
  }
  assert(erro);
  assertEquals(erro.codigo, "TRAVADO");
  assertStringIncludes(erro.message, "100");
  assertEquals(Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)), antes);
  assertEquals(lerJson(dir, ARQUIVO_DA_TRAVA).pid, 100);
  diario.fechar();
});

Deno.test("trava de OUTRA máquina é recusada (o PID de lá não se confere daqui)", () => {
  const dir = pasta();
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DA_TRAVA),
    JSON.stringify({ pid: 100, host: "OUTRO-PC", desde: "x" }),
  );
  assertEquals(
    codigoDe(() => abrir(dir, 200, new Set())),
    "TRAVADO",
  );
});

Deno.test("trava ilegível (vazia, lixo, sem pid) é recusada, nunca tomada", () => {
  for (const lixo of ["", "{", JSON.stringify({ host: HOST })]) {
    const dir = pasta();
    Deno.writeTextFileSync(path.join(dir, ARQUIVO_DA_TRAVA), lixo);
    assertEquals(
      codigoDe(() => abrir(dir, 200, new Set())),
      "TRAVA_ILEGIVEL",
    );
    assertEquals(Deno.readTextFileSync(path.join(dir, ARQUIVO_DA_TRAVA)), lixo);
  }
});

Deno.test("trava velha: duas retomadas AO MESMO TEMPO — só uma pega, a outra é recusada", () => {
  const dir = pasta();
  const vivos = new Set([300]);
  // trava velha do PID 1 (morto)
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DA_TRAVA),
    JSON.stringify({ pid: 1, host: HOST, desde: "x" }),
  );
  let deB = null;
  let erroDeB = null;
  let leituras = 0;
  // A lê a trava velha; nesse instante B faz a retomada inteira
  const fsDeA = {
    ...fsReal,
    readFileSync: (p, ...r) => {
      const texto = fsReal.readFileSync(p, ...r);
      if (String(p).endsWith(ARQUIVO_DA_TRAVA) && leituras++ === 0) {
        try {
          deB = abrir(dir, 300, vivos);
        } catch (e) {
          erroDeB = e;
        }
      }
      return texto;
    },
  };
  const codigoDeA = codigoDe(() => abrir(dir, 200, vivos, { fs: fsDeA }));
  assertEquals(erroDeB, null, `B pegou a trava: ${erroDeB?.message}`);
  assert(deB);
  assertEquals(codigoDeA, "TRAVADO", "A não toma a trava viva de B");
  assertEquals(lerJson(dir, ARQUIVO_DA_TRAVA).pid, 300);
  deB.diario.fechar();
});

Deno.test("trava velha: a sobra de uma retomada que caiu no meio (PID morto) não trava para sempre", () => {
  const dir = pasta();
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DA_TRAVA),
    JSON.stringify({ pid: 1, host: HOST, desde: "x" }),
  );
  Deno.writeTextFileSync(
    path.join(dir, `${ARQUIVO_DA_TRAVA}.retomada`),
    JSON.stringify({ pid: 2, host: HOST, desde: "x" }),
  );
  const r = abrir(dir, 200, new Set());
  assertEquals(lerJson(dir, ARQUIVO_DA_TRAVA).pid, 200);
  assertEquals(existe(dir, `${ARQUIVO_DA_TRAVA}.retomada`), false);
  r.diario.fechar();

  // retomada em andamento por um PID VIVO: recusa
  const dir2 = pasta();
  Deno.writeTextFileSync(
    path.join(dir2, ARQUIVO_DA_TRAVA),
    JSON.stringify({ pid: 1, host: HOST, desde: "x" }),
  );
  Deno.writeTextFileSync(
    path.join(dir2, `${ARQUIVO_DA_TRAVA}.retomada`),
    JSON.stringify({ pid: 2, host: HOST, desde: "x" }),
  );
  assertEquals(
    codigoDe(() => abrir(dir2, 200, new Set([2]))),
    "TRAVADO",
  );
});

Deno.test("fechar: solta só a trava que é sua; depois de fechado, nada se anota", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos);
  // alguém (à mão) trocou a trava
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DA_TRAVA),
    JSON.stringify({ pid: 999, host: HOST, desde: "x" }),
  );
  diario.fechar();
  assertEquals(lerJson(dir, ARQUIVO_DA_TRAVA).pid, 999, "não apagou a alheia");
  assertThrows(() =>
    diario.anotarDisparo(REF, {
      etapa: "conferir",
      consulta: "x",
      disparo: CONFERIR,
    }),
  );
});

// -------------------------------------------------------- escrita atômica

Deno.test("escrita atômica: a queda entre gravar o temporário e o rename deixa o diário anterior inteiro", () => {
  const dir = pasta();
  const vivos = new Set();
  let cair = false;
  const fsQueCai = {
    ...fsReal,
    renameSync: (de, para) => {
      if (cair && String(para).endsWith(ARQUIVO_DO_DIARIO))
        throw Object.assign(new Error("energia acabou"), { code: "EIO" });
      return fsReal.renameSync(de, para);
    },
  };
  const { diario } = abrir(dir, 100, vivos, { fs: fsQueCai });
  const a = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  cair = true;
  assertThrows(() => diario.anotarRun(a, 5), Error, "energia");
  assertEquals(
    Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
    antes,
    "o diário no disco é o último inteiro",
  );
  JSON.parse(antes);
});

Deno.test("sobra de escrita interrompida (temporário) é limpa na reabertura, com aviso", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos);
  diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  const sobra = path.join(dir, `${ARQUIVO_DO_DIARIO}.tmp-100-9`);
  Deno.writeTextFileSync(sobra, '{"pela met');
  vivos.delete(100);
  const r = abrir(dir, 200, vivos);
  assertEquals(fsReal.existsSync(sobra), false);
  assert(
    r.avisos.some((x) => x.includes("tmp-100-9")),
    String(r.avisos),
  );
  assertEquals(r.diario.pendentes().length, 1, "o diário inteiro foi lido");
  r.diario.fechar();
});

// ------------------------------------------------ o que recusa de cara

Deno.test("diário ilegível ou de outra release: recusa SEM sobrescrever", () => {
  const dir = pasta();
  Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO), "{ lixo");
  assertEquals(
    codigoDe(() => abrir(dir, 100, new Set())),
    "DIARIO_ILEGIVEL",
  );
  assertEquals(
    Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
    "{ lixo",
  );
  assertEquals(
    existe(dir, ARQUIVO_DA_TRAVA),
    false,
    "solta a trava ao recusar",
  );

  const dir2 = pasta();
  const vivos = new Set();
  abrir(dir2, 100, vivos).diario.fechar();
  vivos.delete(100);
  let erro = null;
  try {
    abrirDiario({
      pasta: dir2,
      sha: "b".repeat(40),
      pid: 200,
      ...deps(vivos),
    });
  } catch (e) {
    erro = e;
  }
  assertEquals(erro?.codigo, "OUTRA_RELEASE");
  assertEquals(lerJson(dir2, ARQUIVO_DO_DIARIO).sha, SHA);
});

Deno.test("sem segredo no diário: input com nome ou valor de segredo recusa antes de gravar", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  const comSegredo = [
    { token: "abc" },
    { SUPABASE_ACCESS_TOKEN: "x" },
    { senha: "x" },
    { service_role: "x" },
    // montados aqui, nunca literais: o secretlint do commit barra o literal
    { consulta: `${"eyJ"}hbGciOiJIUzI1NiJ9.${"eyJ"}yb2xlIjoiYW5vbiJ9.x` },
    { consulta: `sbp_${"0".repeat(40)}` },
    { consulta: `sb_${"secret"}_abcdefghijklmnop` },
    { consulta: `ghp_${"A".repeat(36)}` },
    { consulta: `github_pat_${"A".repeat(30)}` },
    { consulta: "APP_USR-1234567890-abcdef" },
  ];
  for (const inputs of comSegredo) {
    assertThrows(
      () =>
        diario.anotarDisparo(REF, {
          etapa: "conferir",
          consulta: "x",
          disparo: { ...CONFERIR, inputs },
        }),
      Error,
      "segredo",
      JSON.stringify(inputs),
    );
  }
  assertEquals(Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)), antes);
  // o SHA (40 hex) e os nomes de migration NÃO são segredo
  diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "x",
    disparo: APLICAR,
  });
  diario.fechar();
});

// ------------------------------------------------------ rodar duas vezes

Deno.test("rodar duas vezes: o mesmo disparo pendente não se anota de novo; o fim não se anota duas vezes", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const nota = { etapa: "aplicar", consulta: "235a-x", disparo: APLICAR };
  const a = diario.anotarDisparo(REF, nota);
  assertThrows(() => diario.anotarDisparo(REF, nota), Error, "pendente");
  diario.anotarRun(a, 5);
  diario.anotarRun(a, 5); // o mesmo id de novo: nada muda
  assertThrows(() => diario.anotarRun(a, 6), Error);
  diario.anotarFim(a, { estado: "FALHOU", conclusao: "failure" });
  assertThrows(() => diario.anotarFim(a, { estado: "SUCESSO" }), Error);
  assertThrows(() => diario.anotarRun(a, 5), Error);
  // terminado, o mesmo disparo pode ser anotado de novo (passo novo)
  const b = diario.anotarDisparo(REF, nota);
  assert(b !== a);
  assertThrows(() => diario.anotarRun("nao-existe", 1), Error);
  diario.fechar();
});

// ------------------------------------- INCERTO e LIMITE esperam um humano

Deno.test("disparo que TERMINA incerto ou no limite continua pendente (RESOLVER_A_MAO) e o mesmo disparo é recusado, inclusive numa nova execução", () => {
  for (const [estado, motivo, runId] of [
    ["INCERTO", "RESPOSTA_PERDIDA", null],
    ["INCERTO", "ERRO_DO_SERVIDOR", null],
    ["INCERTO", "PRAZO", 4242],
    ["LIMITE", null, null],
  ]) {
    const onde = `${estado}/${motivo}`;
    const dir = pasta();
    const vivos = new Set();
    const { diario } = abrir(dir, 100, vivos);
    const nota = { etapa: "aplicar", consulta: "235a-x", disparo: APLICAR };
    const a = diario.anotarDisparo(REF, nota);
    if (runId) diario.anotarRun(a, runId);
    diario.anotarFim(a, { estado, motivo });
    const [p] = diario.pendentes();
    assertEquals(diario.pendentes().length, 1, onde);
    assertEquals(p.id, a, onde);
    assertEquals(p.situacao, "TERMINOU", onde);
    assertEquals(p.oQueFazer, "RESOLVER_A_MAO", onde);
    assertEquals(p.resultado, { estado, motivo, conclusao: null }, onde);
    assertEquals(diario.emVoo()[REF].length, 1, onde);
    assertThrows(
      () => diario.anotarDisparo(REF, nota),
      Error,
      "resolver",
      onde,
    );
    // outra consulta, outra loja: não são "o mesmo disparo"
    diario.anotarDisparo(REF2, nota);
    // nova execução (o PC caiu, o orquestrador roda de novo): ainda pendente
    vivos.delete(100);
    const depois = abrir(dir, 200, vivos);
    assert(
      depois.diario.pendentes().some((x) => x.id === a),
      `${onde}: pendente na retomada`,
    );
    assertThrows(
      () => depois.diario.anotarDisparo(REF, nota),
      Error,
      "resolver",
      onde,
    );
    depois.diario.fechar();
  }
});

Deno.test("resolverIncerto: o humano diz como foi; grava quem, quando e o quê — e só então o mesmo disparo pode ser anotado de novo", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos, { usuario: "gabriel" });
  const nota = { etapa: "aplicar", consulta: "235a-x", disparo: APLICAR };
  const a = diario.anotarDisparo(REF, nota);
  diario.anotarFim(a, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
  diario.resolverIncerto(a, {
    comoFoi: "conferi o Actions: nenhum run nasceu do disparo das 18:00",
  });
  const noDisco = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(noDisco.resolucao, {
    comoFoi: "conferi o Actions: nenhum run nasceu do disparo das 18:00",
    quem: `gabriel@${HOST}`,
    quando: new Date(T0).toISOString(),
  });
  assertEquals(noDisco.resultado.estado, "INCERTO", "o resultado não muda");
  assertEquals(diario.pendentes(), []);
  const b = diario.anotarDisparo(REF, nota);
  assert(b !== a);
  // resolver duas vezes, resolver o que não é incerto, sem dizer como foi
  assertThrows(() => diario.resolverIncerto(a, { comoFoi: "de novo" }));
  diario.anotarRun(b, 9);
  assertThrows(
    () => diario.resolverIncerto(b, { comoFoi: "em voo" }),
    Error,
    "EM_VOO",
  );
  diario.anotarFim(b, { estado: "SUCESSO", conclusao: "success" });
  assertThrows(() => diario.resolverIncerto(b, { comoFoi: "sucesso" }));
  const c = diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  diario.anotarFim(c, { estado: "LIMITE" });
  for (const comoFoi of [undefined, "", "   ", 5, "x".repeat(501)])
    assertThrows(
      () => diario.resolverIncerto(c, { comoFoi }),
      Error,
      undefined,
      String(comoFoi),
    );
  assertThrows(() => diario.resolverIncerto("nao-existe", { comoFoi: "x" }));
  // segredo não entra nem pela resolução
  assertThrows(
    () =>
      diario.resolverIncerto(c, {
        comoFoi: "token ghp_0123456789abcdefghijABCDEF",
      }),
    Error,
    "segredo",
  );
  assertEquals(
    diario.pendentes().map((x) => x.id),
    [c],
  );
  diario.fechar();
});

Deno.test("resolverIncerto: o disparo que caiu SEM id (DISPARANDO) também se resolve à mão e vira TERMINOU incerto resolvido", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos, { usuario: "gabriel" });
  const nota = { etapa: "aplicar", consulta: "235a-x", disparo: APLICAR };
  const a = diario.anotarDisparo(REF, nota);
  vivos.delete(100);
  const depois = abrir(dir, 200, vivos, { usuario: "gabriel" });
  assertEquals(depois.diario.pendentes()[0].oQueFazer, "INCERTO_SEM_ID");
  depois.diario.resolverIncerto(a, { comoFoi: "o run 77 nasceu e falhou" });
  const d = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(d.situacao, "TERMINOU");
  assertEquals(d.resultado, {
    estado: "INCERTO",
    motivo: "SEM_ID",
    conclusao: null,
  });
  assertEquals(d.resolucao.comoFoi, "o run 77 nasceu e falhou");
  assertEquals(depois.diario.pendentes(), []);
  depois.diario.anotarDisparo(REF, nota);
  depois.diario.fechar();
});

Deno.test("uso errado: ref, estado do fim e id de run inválidos recusam sem gravar", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  assertThrows(() =>
    diario.anotarDisparo("Savy", {
      etapa: "aplicar",
      consulta: "x",
      disparo: APLICAR,
    }),
  );
  const a = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "x",
    disparo: APLICAR,
  });
  assertThrows(() => diario.anotarRun(a, 0));
  assertThrows(() => diario.anotarRun(a, "5"));
  assertThrows(() => diario.anotarFim(a, { estado: "TALVEZ" }));
  assertThrows(() =>
    abrirDiario({ pasta: dir, sha: "curto", pid: 1, ...deps(new Set()) }),
  );
  diario.fechar();
});

Deno.test("anotarPublicacao: a versão da function no ar logo depois do run de SUCESSO vai ao DISCO, uma vez; igual de novo não muda nada; outra recusa", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos);
  const fn = {
    workflow: "publicar-functions.yml",
    ref: "claude/app-major-upgrade-wmc8x2",
    inputs: {
      projeto: "savy",
      functions: "criar-pagamento",
      expected_sha: SHA,
    },
  };
  const id = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo: fn,
  });
  // antes do fim (ou num fim que não é SUCESSO) não há publicação a anotar
  assertThrows(
    () => diario.anotarPublicacao(id, { version: 7, updatedAt: T0 }),
    Error,
    "SUCESSO",
  );
  diario.anotarRun(id, 555);
  diario.anotarFim(id, { estado: "SUCESSO" });
  diario.anotarPublicacao(id, { version: 7, updatedAt: T0 });
  const noDisco = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(noDisco.publicacao.version, 7);
  assertEquals(noDisco.publicacao.updatedAt, T0);
  assertEquals(typeof noDisco.publicacao.anotadaEm, "string");
  // a mesma de novo (retomada) não muda nada
  diario.anotarPublicacao(id, { version: 7, updatedAt: T0 });
  // outra versão não sobrescreve a âncora
  assertThrows(
    () => diario.anotarPublicacao(id, { version: 8, updatedAt: T0 + 1 }),
    Error,
    "já anotada",
  );
  assertEquals(
    lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0].publicacao.version,
    7,
  );
  // versão sem nada que a identifique é uso errado
  const id2 = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo: { ...fn, inputs: { ...fn.inputs, functions: "send-push" } },
  });
  diario.anotarRun(id2, 556);
  diario.anotarFim(id2, { estado: "SUCESSO" });
  for (const v of [
    { version: null, updatedAt: null },
    { version: -1, updatedAt: T0 },
    { version: 1.5, updatedAt: T0 },
    { version: 1, updatedAt: {} },
  ])
    assertThrows(() => diario.anotarPublicacao(id2, v), Error, "publicação");
  // run que falhou não tem publicação
  const id3 = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo: { ...fn, inputs: { ...fn.inputs, functions: "send-otp-email" } },
  });
  diario.anotarRun(id3, 557);
  diario.anotarFim(id3, { estado: "FALHOU" });
  assertThrows(
    () => diario.anotarPublicacao(id3, { version: 1, updatedAt: T0 }),
    Error,
    "SUCESSO",
  );
  diario.fechar();
});

Deno.test("NAO_SAIU (a frota parou antes do POST): fim aceito, não fica pendente e o MESMO disparo pode ser anotado de novo na próxima execução", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 700, new Set());
  const id = diario.anotarDisparo(REF, { etapa: "aplicar", disparo: APLICAR });
  diario.anotarFim(id, { estado: "NAO_SAIU", motivo: "FROTA_PAROU" });
  assertEquals(diario.pendentes(), []);
  const d = diario.estado().lojas[REF].disparos[0];
  assertEquals(d.situacao, "TERMINOU");
  assertEquals(d.resultado, {
    estado: "NAO_SAIU",
    motivo: "FROTA_PAROU",
    conclusao: null,
  });
  // não é INCERTO nem LIMITE: não se "resolve à mão"
  let erro = null;
  try {
    diario.resolverIncerto(id, { comoFoi: "x" });
  } catch (e) {
    erro = e;
  }
  assert(erro, "NAO_SAIU não se resolve à mão");
  diario.fechar();
  const { diario: d2 } = abrir(dir, 701, new Set());
  const id2 = d2.anotarDisparo(REF, { etapa: "aplicar", disparo: APLICAR });
  assertEquals(id2, `${REF}#2`);
  d2.fechar();
});

Deno.test("anotarFrota: o desfecho da execução da frota vai ao DISCO e a próxima execução o lê (é o que libera --depois-do-canario)", () => {
  const dir = pasta();
  const vivos = new Set();
  const a = abrir(dir, 800, vivos);
  assertEquals(a.diario.estado().frota, undefined);
  a.diario.anotarFrota("PAUSA_POS_CANARIO");
  assertEquals(lerJson(dir, ARQUIVO_DO_DIARIO).frota, {
    estado: "PAUSA_POS_CANARIO",
    em: new Date(T0).toISOString(),
    depoisDoCanario: false,
  });
  a.diario.fechar();
  vivos.delete(800);
  // a execução seguinte lê o desfecho da anterior, e o troca pelo dela
  const b = abrir(dir, 801, vivos);
  assertEquals(b.retomada, true);
  assertEquals(b.diario.estado().frota.estado, "PAUSA_POS_CANARIO");
  b.diario.anotarFrota("PRONTA");
  assertEquals(lerJson(dir, ARQUIVO_DO_DIARIO).frota.estado, "PRONTA");
  // a execução com --depois-do-canario fica marcada (a seguinte lê a marca)
  b.diario.anotarFrota("FROTA_DIVIDIDA", { depoisDoCanario: true });
  assertEquals(lerJson(dir, ARQUIVO_DO_DIARIO).frota.depoisDoCanario, true);
  b.diario.fechar();
});

Deno.test("anotarFrota: estado fora da lista da frota recusa sem gravar", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 810, vivos);
  const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  for (const e of ["PARADA", "pronta", "", null, undefined])
    assertThrows(() => diario.anotarFrota(e), Error, "anotarFrota");
  assertEquals(Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)), antes);
  diario.fechar();
});

Deno.test("anotarPublicacao em LOTE ('a,b,c'): uma âncora por function, cada uma uma vez — function fora do disparo, ou sem dizer qual, recusa sem gravar", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 900, vivos);
  const id = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo: {
      workflow: "publicar-functions.yml",
      ref: "claude/app-major-upgrade-wmc8x2",
      inputs: {
        projeto: "savy",
        functions: "criar-pagamento,send-push,calculate-shipping",
        expected_sha: SHA,
      },
    },
  });
  diario.anotarRun(id, 901);
  diario.anotarFim(id, { estado: "SUCESSO" });
  diario.anotarPublicacao(id, {
    funcao: "criar-pagamento",
    version: 3,
    updatedAt: T0,
  });
  diario.anotarPublicacao(id, {
    funcao: "send-push",
    version: 9,
    updatedAt: T0,
  });
  const noDisco = () => lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(noDisco().publicacoes["criar-pagamento"].version, 3);
  assertEquals(noDisco().publicacoes["send-push"].version, 9);
  assertEquals(noDisco().publicacao, undefined);
  // a mesma de novo não muda nada; outra versão da MESMA function recusa
  diario.anotarPublicacao(id, {
    funcao: "send-push",
    version: 9,
    updatedAt: T0,
  });
  assertThrows(
    () =>
      diario.anotarPublicacao(id, {
        funcao: "send-push",
        version: 10,
        updatedAt: T0 + 1,
      }),
    Error,
    "já anotada",
  );
  const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  // sem dizer qual function, ou uma que não é do disparo
  for (const funcao of [undefined, null, "webhook-mercadopago", "__proto__"])
    assertThrows(
      () => diario.anotarPublicacao(id, { funcao, version: 1, updatedAt: T0 }),
      Error,
      "anotarPublicacao",
    );
  assertEquals(Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)), antes);
  // a terceira, que ainda não tinha âncora, entra
  diario.anotarPublicacao(id, {
    funcao: "calculate-shipping",
    version: 1,
    updatedAt: T0,
  });
  assertEquals(Object.keys(noDisco().publicacoes).length, 3);
  diario.fechar();
});

Deno.test("anotarPublicacao num disparo de UMA function: o nome, se vier, tem de ser o dela — e a âncora continua em `publicacao`", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 910, vivos);
  const id = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo: {
      workflow: "publicar-functions.yml",
      ref: "claude/app-major-upgrade-wmc8x2",
      inputs: { projeto: "savy", functions: "send-push", expected_sha: SHA },
    },
  });
  diario.anotarRun(id, 911);
  diario.anotarFim(id, { estado: "SUCESSO" });
  assertThrows(
    () =>
      diario.anotarPublicacao(id, {
        funcao: "criar-pagamento",
        version: 1,
        updatedAt: T0,
      }),
    Error,
    "anotarPublicacao",
  );
  diario.anotarPublicacao(id, {
    funcao: "send-push",
    version: 4,
    updatedAt: T0,
  });
  const d = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
  assertEquals(d.publicacao.version, 4);
  assertEquals(d.publicacoes, undefined);
  diario.fechar();
});

// ------------- achado 1 (01/12): destravar a loja parada (--resolver)

/** A ficha "a" lida DEPOIS do disparo (T0), e o ledger sem o apply. */
const provaDoApply = (estado, extra = {}) => ({
  consulta: "235a-x",
  estado,
  runId: 4242,
  criadoEm: new Date(T0 + 60_000).toISOString(),
  ledger: { lido: true, doApply: [] },
  ...extra,
});

Deno.test("achado 1: resolverDisparo grava a decisão (como, motivo, quem, quando) e o disparo deixa de pedir alguém — o INCERTO, o LIMITE, o FALHOU, o RECUSADO e o caído sem id", () => {
  for (const [fim, como] of [
    [{ estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" }, "nao-rodou"],
    [{ estado: "LIMITE" }, "rodou"],
    [{ estado: "FALHOU", conclusao: "failure" }, "falhou-corrigido"],
    [{ estado: "RECUSADO" }, "nao-rodou"],
    [null, "nao-rodou"],
  ]) {
    const onde = `${fim?.estado ?? "DISPARANDO"}/${como}`;
    const dir = pasta();
    const { diario } = abrir(dir, 100, new Set(), { usuario: "gabriel" });
    const id = diario.anotarDisparo(REF, {
      etapa: "conferir",
      consulta: "235a-x",
      disparo: CONFERIR,
    });
    if (fim) diario.anotarFim(id, fim);
    diario.resolverDisparo(id, {
      como,
      motivo: "  conferi o Actions: nenhum run do disparo das 18:00  ",
    });
    const d = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
    assertEquals(
      d.resolucao,
      {
        como,
        motivo: "conferi o Actions: nenhum run do disparo das 18:00",
        quem: `gabriel@${HOST}`,
        quando: new Date(T0).toISOString(),
      },
      onde,
    );
    assertEquals(d.situacao, "TERMINOU", onde);
    assertEquals(
      d.resultado.estado,
      fim?.estado ?? "INCERTO",
      `${onde}: o resultado registrado não muda`,
    );
    assertEquals(diario.pendentes(), [], onde);
    assertEquals(pedeResolver(d), false, onde);
    assertEquals(semEfeito(d), como !== "rodou", onde);
    // resolver duas vezes: recusa
    assertThrows(
      () => diario.resolverDisparo(id, { como, motivo: "de novo" }),
      Error,
      "resolv",
      onde,
    );
    diario.fechar();
  }
});

Deno.test("achado 1: resolverDisparo recusa sem gravar — o EM_VOO (a frota espera), o SUCESSO, o NAO_SAIU, como-foi fora da lista, motivo vazio, longo ou com segredo, id desconhecido", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const emVoo = diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  diario.anotarRun(emVoo, 9);
  const sucesso = diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: CONFERIR,
  });
  diario.anotarRun(sucesso, 10);
  diario.anotarFim(sucesso, { estado: "SUCESSO", conclusao: "success" });
  const naoSaiu = diario.anotarDisparo(REF2, {
    etapa: "aplicar",
    disparo: APLICAR,
  });
  diario.anotarFim(naoSaiu, { estado: "NAO_SAIU", motivo: "FROTA_PAROU" });
  const incerto = diario.anotarDisparo(REF2, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: { ...CONFERIR, inputs: { ...CONFERIR.inputs, consulta: "9a" } },
  });
  diario.anotarFim(incerto, { estado: "INCERTO", motivo: "SEM_ID" });
  const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  const casos = [
    [emVoo, { como: "rodou", motivo: "x" }, "EM_VOO"],
    [sucesso, { como: "rodou", motivo: "x" }, "SUCESSO"],
    [naoSaiu, { como: "nao-rodou", motivo: "x" }, "NAO_SAIU"],
    [incerto, { como: "talvez", motivo: "x" }, "como"],
    [incerto, { como: undefined, motivo: "x" }, "como"],
    [incerto, { como: "rodou", motivo: "" }, "motivo"],
    [incerto, { como: "rodou", motivo: "   " }, "motivo"],
    [incerto, { como: "rodou", motivo: "x".repeat(501) }, "motivo"],
    [incerto, { como: "rodou", motivo: 5 }, "motivo"],
    [
      incerto,
      { como: "rodou", motivo: "token ghp_0123456789abcdefghijABCDEF" },
      "segredo",
    ],
    ["nao-existe", { como: "rodou", motivo: "x" }, "desconhecido"],
  ];
  for (const [id, args, trecho] of casos)
    assertThrows(
      () => diario.resolverDisparo(id, args),
      Error,
      trecho,
      `${id} ${JSON.stringify(args).slice(0, 60)}`,
    );
  assertEquals(
    Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
    antes,
    "nada gravado",
  );
  diario.fechar();
});

Deno.test('achado 1: APPLY só se resolve com a ficha "a" — rodou = POSITIVA lida depois do disparo; nao-rodou/falhou-corrigido = NEGATIVA depois do disparo E o ledger lido sem nenhum arquivo do apply. Sem provar, recusa sem gravar', () => {
  for (const fim of [
    { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" },
    { estado: "LIMITE" },
    { estado: "FALHOU", conclusao: "failure" },
    null, // caiu sem id
  ]) {
    const onde = fim?.estado ?? "DISPARANDO";
    const dir = pasta();
    const { diario } = abrir(dir, 100, new Set(), { usuario: "gabriel" });
    const id = diario.anotarDisparo(REF, {
      etapa: "aplicar",
      consulta: "235a-x",
      disparo: APLICAR,
    });
    if (fim) diario.anotarFim(id, fim);
    const antes = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
    const recusas = [
      ["rodou", null, "ficha"],
      ["nao-rodou", null, "ficha"],
      ["falhou-corrigido", null, "ficha"],
      ["rodou", provaDoApply("NEGATIVA"), "POSITIVA"],
      ["rodou", provaDoApply("SEM_EVIDENCIA"), "POSITIVA"],
      ["nao-rodou", provaDoApply("POSITIVA"), "NEGATIVA"],
      ["nao-rodou", provaDoApply("SEM_EVIDENCIA"), "NEGATIVA"],
      ["falhou-corrigido", provaDoApply("JANELA_ESTOUROU"), "NEGATIVA"],
      // a ficha de ANTES do disparo não prova nada sobre ele
      [
        "nao-rodou",
        provaDoApply("NEGATIVA", { criadoEm: new Date(T0).toISOString() }),
        "depois",
      ],
      [
        "rodou",
        provaDoApply("POSITIVA", {
          criadoEm: new Date(T0 - 1000).toISOString(),
        }),
        "depois",
      ],
      ["rodou", provaDoApply("POSITIVA", { criadoEm: null }), "depois"],
      // a ficha de outra consulta
      ["rodou", provaDoApply("POSITIVA", { consulta: "999a-y" }), "consulta"],
      ["rodou", provaDoApply("POSITIVA", { runId: null }), "run"],
      // o ledger tem um arquivo do apply: algo gravou
      [
        "nao-rodou",
        provaDoApply("NEGATIVA", {
          ledger: { lido: true, doApply: ["20261682000000"] },
        }),
        "ledger",
      ],
      [
        "falhou-corrigido",
        provaDoApply("NEGATIVA", { ledger: { lido: false, doApply: [] } }),
        "ledger",
      ],
      ["nao-rodou", provaDoApply("NEGATIVA", { ledger: null }), "ledger"],
    ];
    for (const [como, prova, trecho] of recusas)
      assertThrows(
        () => diario.resolverDisparo(id, { como, motivo: "x", prova }),
        Error,
        trecho,
        `${onde} ${como} ${JSON.stringify(prova)}`,
      );
    assertEquals(
      Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
      antes,
      `${onde}: nada gravado`,
    );
    assertEquals(diario.pendentes().length, fim?.estado === "FALHOU" ? 0 : 1);
    // provado: grava a decisão E a prova (só nomes, números e datas)
    diario.resolverDisparo(id, {
      como: "nao-rodou",
      motivo: "a ficha a depois do disparo diz ausente e o ledger não tem",
      prova: provaDoApply("NEGATIVA"),
    });
    const d = lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0];
    assertEquals(d.resolucao.como, "nao-rodou", onde);
    assertEquals(
      d.resolucao.prova,
      {
        consulta: "235a-x",
        estado: "NEGATIVA",
        runId: 4242,
        criadoEm: new Date(T0 + 60_000).toISOString(),
        ledger: { lido: true, doApply: [] },
      },
      onde,
    );
    assertEquals(semEfeito(d), true, onde);
    diario.fechar();
  }
  // rodou com a POSITIVA depois do disparo: conta como feito (nunca reaplica)
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarFim(id, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
  diario.resolverDisparo(id, {
    como: "rodou",
    motivo: "a ficha a depois do disparo diz aplicado",
    prova: provaDoApply("POSITIVA", { ledger: { lido: false, doApply: [] } }),
  });
  const d = diario.estado().lojas[REF].disparos[0];
  assertEquals(semEfeito(d), false);
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("achado 1: o backfill do ledger (conferir com gravar_ledger) não se resolve pelo comando — é com o dono", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const id = diario.anotarDisparo(REF, {
    etapa: "backfill",
    consulta: "235a-x",
    disparo: {
      ...CONFERIR,
      inputs: { ...CONFERIR.inputs, gravar_ledger: "1-2", confirmar: "GRAVAR" },
    },
  });
  diario.anotarFim(id, { estado: "INCERTO", motivo: "SEM_ID" });
  for (const como of ["rodou", "nao-rodou", "falhou-corrigido"])
    assertThrows(
      () =>
        diario.resolverDisparo(id, {
          como,
          motivo: "x",
          prova: provaDoApply("NEGATIVA"),
        }),
      Error,
      "ledger",
    );
  diario.fechar();
});

Deno.test("achado 1: publicar-functions incerto não se resolve como 'rodou' (a function sairia sem prova de boot): nao-rodou ou falhou-corrigido republica e prova", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const disparo = {
    workflow: "publicar-functions.yml",
    ref: "claude/app-major-upgrade-wmc8x2",
    inputs: {
      projeto: "savy",
      functions: "criar-pagamento",
      expected_sha: SHA,
    },
  };
  const id = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo,
  });
  diario.anotarFim(id, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
  assertThrows(
    () => diario.resolverDisparo(id, { como: "rodou", motivo: "x" }),
    Error,
    "prova de boot",
  );
  diario.resolverDisparo(id, { como: "nao-rodou", motivo: "nenhum run" });
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("achado 1: o mesmo disparo pendente é recusado com o comando exato de destravar (o id)", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const nota = { etapa: "aplicar", consulta: "235a-x", disparo: APLICAR };
  const a = diario.anotarDisparo(REF, nota);
  diario.anotarFim(a, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
  assertThrows(() => diario.anotarDisparo(REF, nota), Error, `--resolver ${a}`);
  diario.fechar();
});

// ------------- caça de mutantes (2ª rodada, 02/12): o que o teste dono não prendia

Deno.test("semEfeito: o disparo que NÃO SAIU (NAO_SAIU: a frota parou na fila, nada foi chamado) não conta como gravação; os outros fins contam", () => {
  assertEquals(semEfeito({ resultado: { estado: "NAO_SAIU" } }), true);
  for (const estado of [
    "SUCESSO",
    "FALHOU",
    "INCERTO",
    "RECUSADO",
    "LIMITE",
    "DISPARADO",
  ])
    assertEquals(semEfeito({ resultado: { estado } }), false, estado);
  for (const d of [{}, { resultado: null }, null, undefined])
    assertEquals(semEfeito(d), false, JSON.stringify(d));
  // pelo diário de verdade: o apply parado na fila não deixou efeito; o INCERTO deixou (pode ter rodado)
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const parado = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarFim(parado, { estado: "NAO_SAIU", motivo: "FROTA_PAROU" });
  const perdido = diario.anotarDisparo(REF2, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarFim(perdido, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
  const lojas = diario.estado().lojas;
  assertEquals(semEfeito(lojas[REF].disparos[0]), true);
  assertEquals(semEfeito(lojas[REF2].disparos[0]), false);
  diario.fechar();
});

Deno.test("processoVivoReal: EPERM (o processo existe, é de outro usuário) = vivo; ESRCH = morto; o próprio PID = vivo", () => {
  const original = process.kill;
  try {
    process.kill = () => {
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    };
    assertEquals(processoVivoReal(4242), true, "EPERM: existe");
    process.kill = () => {
      throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
    };
    assertEquals(processoVivoReal(4242), false, "ESRCH: não existe");
    process.kill = () => {
      throw new Error("sem código");
    };
    assertEquals(
      processoVivoReal(4242),
      false,
      "erro sem código: não afirma vivo",
    );
  } finally {
    process.kill = original;
  }
  assertEquals(processoVivoReal(process.pid), true);
});

Deno.test("fechar: só solta a trava que é DESTE processo — mesmo PID em OUTRA máquina, ou outro PID na mesma, fica como está", () => {
  for (const outra of [
    { pid: 100, host: "OUTRO-PC", desde: "x" },
    { pid: 101, host: HOST, desde: "x" },
  ]) {
    const dir = pasta();
    const { diario } = abrir(dir, 100, new Set());
    // a trava passou a ser de outro (retomada por outra máquina / outro processo)
    Deno.writeTextFileSync(
      path.join(dir, ARQUIVO_DA_TRAVA),
      JSON.stringify(outra),
    );
    diario.fechar();
    assertEquals(
      lerJson(dir, ARQUIVO_DA_TRAVA),
      outra,
      `a trava de ${outra.host}/${outra.pid} não é nossa e não se apaga`,
    );
  }
});

Deno.test("anotarDisparo: 'o mesmo disparo pendente' é o mesmo workflow, ramo E inputs — se só o ramo ou só o workflow difere, não barra", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const base = { etapa: "b", consulta: "235a-x", disparo: CONFERIR };
  diario.anotarDisparo(REF, base);
  // o idêntico, ainda pendente, é barrado
  assertThrows(
    () => diario.anotarDisparo(REF, base),
    Error,
    "já está pendente",
  );
  // só o ramo muda
  diario.anotarDisparo(REF, {
    ...base,
    disparo: { ...CONFERIR, ref: "claude/outro-ramo" },
  });
  // só o workflow muda (mesmos inputs)
  diario.anotarDisparo(REF, {
    ...base,
    disparo: { ...CONFERIR, workflow: "publicar-functions.yml" },
  });
  assertEquals(diario.estado().lojas[REF].disparos.length, 3);
  diario.fechar();
});

Deno.test("resolverDisparo e resolverIncerto: o texto de 500 caracteres passa e o de 501 recusa (sem gravar)", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const pendente = (loja) => {
    const id = diario.anotarDisparo(loja, {
      etapa: "b",
      consulta: "235a-x",
      disparo: CONFERIR,
    });
    diario.anotarFim(id, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
    return id;
  };
  const a = pendente(REF);
  const antes = JSON.stringify(diario.estado());
  assertThrows(
    () =>
      diario.resolverDisparo(a, { como: "nao-rodou", motivo: "x".repeat(501) }),
    Error,
    "500",
  );
  assertEquals(JSON.stringify(diario.estado()), antes, "recusa não grava");
  diario.resolverDisparo(a, { como: "nao-rodou", motivo: "x".repeat(500) });
  assertEquals(
    diario.estado().lojas[REF].disparos[0].resolucao.motivo.length,
    500,
  );
  const b = pendente(REF2);
  assertThrows(
    () => diario.resolverIncerto(b, { comoFoi: "x".repeat(501) }),
    Error,
    "500",
  );
  diario.resolverIncerto(b, { comoFoi: "x".repeat(500) });
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("anotarPublicacao: version 0 vale (a primeira versão de uma function é um número seguro, não 'ausente')", () => {
  const dir = pasta();
  const { diario } = abrir(dir, 100, new Set());
  const id = diario.anotarDisparo(REF, {
    etapa: "publicar-functions",
    disparo: {
      workflow: "publicar-functions.yml",
      ref: "claude/app-major-upgrade-wmc8x2",
      inputs: {
        projeto: "savy",
        functions: "criar-pagamento",
        expected_sha: SHA,
      },
    },
  });
  diario.anotarRun(id, 555);
  diario.anotarFim(id, { estado: "SUCESSO" });
  diario.anotarPublicacao(id, { version: 0, updatedAt: T0 });
  assertEquals(
    lerJson(dir, ARQUIVO_DO_DIARIO).lojas[REF].disparos[0].publicacao.version,
    0,
  );
  diario.fechar();
});

// ------------- escala 300+ lojas (03/12): cópia estrutural rasa, delta de segredo e JSON compacto

Deno.test("escala 300+: diário grava em JSON compacto (sem pretty-print) mantendo VERSAO_DO_DIARIO=1 e retomada intacta", () => {
  const dir = pasta();
  const vivos = new Set();
  const { diario } = abrir(dir, 100, vivos);
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: "235a-x",
    disparo: APLICAR,
  });
  diario.anotarRun(id, 42);
  diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  const cru = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  assert(
    !cru.includes("\n  "),
    "o diário em disco deve ser JSON compacto (sem indentação pretty-print)",
  );
  const parsed = JSON.parse(cru);
  assertEquals(parsed.versao, 1);
  assertEquals(parsed.lojas[REF].disparos[0].runId, 42);
  diario.fechar();
  vivos.delete(100);
  const retomado = abrir(dir, 200, vivos);
  assertEquals(retomado.retomada, true);
  assertEquals(retomado.diario.estado(), parsed);
  retomado.diario.fechar();
});

Deno.test("escala 300+: abrirDiario valida segredos no arquivo existente do disco (recusa DIARIO_ILEGIVEL, solta trava e não sobrescreve)", () => {
  const casos = [
    {
      versao: 1,
      sha: SHA,
      iniciadoEm: new Date(T0).toISOString(),
      atualizadoEm: new Date(T0).toISOString(),
      lojas: {
        [REF]: {
          disparos: [
            {
              id: `${REF}#1`,
              inputs: { token: "segredo-adulterado" },
            },
          ],
        },
      },
    },
    {
      versao: 1,
      sha: SHA,
      iniciadoEm: new Date(T0).toISOString(),
      atualizadoEm: new Date(T0).toISOString(),
      lojas: {
        [REF]: {
          disparos: [
            {
              id: `${REF}#1`,
              motivo: `vazou ghp_${"A".repeat(36)}`,
            },
          ],
        },
      },
    },
  ];
  for (const adulterado of casos) {
    const dir = pasta();
    const conteudo = JSON.stringify(adulterado);
    Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO), conteudo);
    assertEquals(
      codigoDe(() => abrir(dir, 100, new Set())),
      "DIARIO_ILEGIVEL",
    );
    assertEquals(
      Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
      conteudo,
      "não sobrescreveu o arquivo",
    );
    assertEquals(
      existe(dir, ARQUIVO_DA_TRAVA),
      false,
      "soltou a trava ao recusar diário com segredo",
    );
  }
});

Deno.test("escala 300+: cópia rasa preserva imutabilidade de estado em recusa de segredo, erro de I/O e mutação externa", () => {
  const dir = pasta();
  const vivos = new Set();
  let falharRename = false;
  const fsControlado = {
    ...fsReal,
    renameSync: (de, para) => {
      if (falharRename && String(para).endsWith(ARQUIVO_DO_DIARIO))
        throw Object.assign(new Error("disco cheio"), { code: "ENOSPC" });
      return fsReal.renameSync(de, para);
    },
  };
  const { diario } = abrir(dir, 100, vivos, { fs: fsControlado });
  const inputsExternos = { ...CONFERIR.inputs };
  const id1 = diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: "235a-x",
    disparo: { ...CONFERIR, inputs: inputsExternos },
  });
  // mutar inputsExternos ou o retorno de estado() NÃO pode contaminar o diário interno
  inputsExternos.projeto = "mutado-fora";
  const copiaEstado = diario.estado();
  copiaEstado.lojas[REF].disparos[0].situacao = "CORROMPIDO";
  assertEquals(diario.estado().lojas[REF].disparos[0].inputs.projeto, "savy");
  assertEquals(diario.estado().lojas[REF].disparos[0].situacao, "DISPARANDO");

  // falha de I/O em anotarRun, anotarFim e anotarFrota deixa estado em memória E disco intactos
  const snapshotAntesIo = JSON.stringify(diario.estado());
  const discoAntesIo = Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO));
  falharRename = true;
  assertThrows(() => diario.anotarRun(id1, 55), Error, "disco cheio");
  assertEquals(JSON.stringify(diario.estado()), snapshotAntesIo);
  assertEquals(
    Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
    discoAntesIo,
  );
  assertThrows(
    () => diario.anotarFim(id1, { estado: "FALHOU" }),
    Error,
    "disco cheio",
  );
  assertEquals(JSON.stringify(diario.estado()), snapshotAntesIo);
  assertThrows(() => diario.anotarFrota("PRONTA"), Error, "disco cheio");
  assertEquals(JSON.stringify(diario.estado()), snapshotAntesIo);
  falharRename = false;

  // recusa por segredo em anotarFim (motivo com segredo) deixa estado e disco intactos
  diario.anotarRun(id1, 55);
  const snapshotAntesSeg = JSON.stringify(diario.estado());
  const discoAntesSeg = Deno.readTextFileSync(
    path.join(dir, ARQUIVO_DO_DIARIO),
  );
  assertThrows(
    () =>
      diario.anotarFim(id1, {
        estado: "FALHOU",
        motivo: `falhou com sbp_${"0".repeat(40)}`,
      }),
    Error,
    "segredo",
  );
  assertEquals(JSON.stringify(diario.estado()), snapshotAntesSeg);
  assertEquals(
    Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO)),
    discoAntesSeg,
  );
  diario.fechar();
});

Deno.test("escala 300+: 320 lojas em sequência (960 mutações) sem degradação quadrática e recusa de segredo na última preserva as 320 anteriores", () => {
  // fs em memória para isolar o custo de CPU/memória do diario.mjs do I/O do disco
  const arquivos = new Map();
  let proximoFd = 1;
  const fds = new Map();
  const fsMem = {
    mkdirSync: () => {},
    readdirSync: (p) => {
      const prefixo = `${p}${path.sep}`;
      return [...arquivos.keys()]
        .filter((k) => k.startsWith(prefixo))
        .map((k) => k.slice(prefixo.length));
    },
    existsSync: (p) => arquivos.has(p),
    readFileSync: (p) => {
      if (!arquivos.has(p))
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return arquivos.get(p);
    },
    openSync: (p) => {
      const fd = proximoFd++;
      fds.set(fd, { caminho: p, pedacos: [] });
      return fd;
    },
    writeSync: (fd, texto) => {
      fds.get(fd).pedacos.push(String(texto));
    },
    fsyncSync: () => {},
    closeSync: (fd) => {
      const reg = fds.get(fd);
      arquivos.set(reg.caminho, reg.pedacos.join(""));
      fds.delete(fd);
    },
    linkSync: (de, para) => {
      if (arquivos.has(para))
        throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
      arquivos.set(para, arquivos.get(de));
    },
    renameSync: (de, para) => {
      arquivos.set(para, arquivos.get(de));
      arquivos.delete(de);
    },
    unlinkSync: (p) => {
      arquivos.delete(p);
    },
  };

  const refDe = (i) =>
    `${"a".repeat(17)}${String.fromCharCode(97 + Math.floor(i / 676))}${String.fromCharCode(97 + Math.floor((i % 676) / 26))}${String.fromCharCode(97 + (i % 26))}`;

  const dir = path.join("/virtual", "diario-escala-320-mem");
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 100,
    host: HOST,
    processoVivo: () => false,
    relogio: { agora: () => T0 },
    fs: fsMem,
  });

  const inicio = performance.now();
  for (let i = 0; i < 320; i++) {
    const ref = refDe(i);
    const id = diario.anotarDisparo(ref, {
      etapa: "aplicar",
      consulta: "235a-x",
      disparo: {
        ...APLICAR,
        inputs: { ...APLICAR.inputs, projeto: `loja-${i}` },
      },
    });
    diario.anotarRun(id, 10_000 + i);
    diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  }
  const duracaoMs = performance.now() - inicio;
  // 960 escritas em 320 lojas sem structuredClone/exigirSemSegredo/stringify O(N²)
  assert(
    duracaoMs < 2000,
    `960 mutações em 320 lojas levaram ${Math.round(duracaoMs)}ms (limite 2000ms)`,
  );

  const antesRecusa = arquivos.get(path.join(dir, ARQUIVO_DO_DIARIO));
  const refExtra = refDe(321);
  assertThrows(
    () =>
      diario.anotarDisparo(refExtra, {
        etapa: "aplicar",
        consulta: "235a-x",
        disparo: {
          ...APLICAR,
          inputs: { ...APLICAR.inputs, token: "nao-entra" },
        },
      }),
    Error,
    "segredo",
  );
  assertEquals(
    arquivos.get(path.join(dir, ARQUIVO_DO_DIARIO)),
    antesRecusa,
    "recusa de segredo na loja 321 não alterou o arquivo",
  );
  assertEquals(Object.keys(diario.estado().lojas).length, 320);
  const parsed = JSON.parse(antesRecusa);
  assertEquals(Object.keys(parsed.lojas).length, 320);
  assertEquals(parsed.lojas[refDe(319)].disparos[0].runId, 10_319);
  diario.fechar();
});

Deno.test("escala 300+: diário legado em pretty-print abre normalmente, regrava compacto (menor) e recusa de segredo em anotarPublicacao/resolverDisparo preserva estado", () => {
  const dir = pasta();
  const vivos = new Set();
  const legado = {
    versao: 1,
    sha: SHA,
    iniciadoEm: new Date(T0).toISOString(),
    atualizadoEm: new Date(T0).toISOString(),
    lojas: {
      [REF]: {
        disparos: [
          {
            id: `${REF}#1`,
            etapa: "publicar-functions",
            consulta: null,
            workflow: "publicar-functions.yml",
            ref: "claude/app-major-upgrade-wmc8x2",
            inputs: {
              projeto: "savy",
              functions: "criar-pagamento,send-push",
              expected_sha: SHA,
            },
            situacao: "TERMINOU",
            runId: 123,
            disparadoEm: new Date(T0).toISOString(),
            terminouEm: new Date(T0).toISOString(),
            resultado: {
              estado: "SUCESSO",
              motivo: null,
              conclusao: "success",
            },
          },
        ],
      },
    },
  };
  const textoPretty = `${JSON.stringify(legado, null, 2)}\n`;
  Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_DIARIO), textoPretty);

  const { diario, retomada } = abrir(dir, 100, vivos);
  assertEquals(retomada, true);
  assertEquals(diario.estado().lojas[REF].disparos[0].runId, 123);

  // recusa de segredo em anotarPublicacao (updatedAt com segredo) não muta estado nem grava
  const antes = JSON.stringify(diario.estado());
  assertThrows(
    () =>
      diario.anotarPublicacao(`${REF}#1`, {
        funcao: "criar-pagamento",
        version: 2,
        updatedAt: `sbp_${"1".repeat(40)}`,
      }),
    Error,
    "segredo",
  );
  assertEquals(JSON.stringify(diario.estado()), antes);

  // gravação válida em lote converte o arquivo legado para compacto (menor que pretty-print)
  diario.anotarPublicacao(`${REF}#1`, {
    funcao: "criar-pagamento",
    version: 2,
    updatedAt: T0,
  });
  const textoCompacto = Deno.readTextFileSync(
    path.join(dir, ARQUIVO_DO_DIARIO),
  );
  assert(!textoCompacto.includes("\n  "));
  assert(
    textoCompacto.length < textoPretty.length,
    `compacto (${textoCompacto.length}B) deve ser menor que pretty-print legado (${textoPretty.length}B)`,
  );
  assertEquals(
    JSON.parse(textoCompacto).lojas[REF].disparos[0].publicacoes[
      "criar-pagamento"
    ].version,
    2,
  );
  diario.fechar();
});
