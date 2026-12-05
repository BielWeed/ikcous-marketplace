// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrar-release.mjs — o comando único da release na frota
 * (01/12/2026, tarefa 15 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11; tarefa 3
 * do PLANO-E1-01-12).
 *
 * O QUE ESTES TESTES MEDEM (nenhuma rede: gh, supabase, portão e frota são
 * dublês; o diário e o resumo são os de verdade, numa pasta temporária fora
 * do repositório):
 *  - argumento errado (--sha fora de 40 hex, --em-voo 11, --saida relativa ou
 *    dentro do repositório, --promover) sai 2 ANTES de montar qualquer
 *    dependência — sem rede;
 *  - a pré-checagem (gh e supabase logados, transporte da prova de boot, topo
 *    do ramo == sha) falha = 2, nada lido nem disparado, nenhum diário;
 *  - o orquestrador NUNCA promove: o ensaio vai sem --promover e o promover
 *    que ele recebe lança (o espião do de verdade fica em zero);
 *  - códigos 0/1/3/4 = PRONTA / PARADA / INCERTO / PAUSA_POS_CANARIO;
 *  - release que muda o login pausa depois do canário; --depois-do-canario
 *    só vale com o diário em PAUSA_POS_CANARIO;
 *  - o SHA anterior da frota sai do ensaio (o que o canário serve); sem ele,
 *    o ensaio vira vermelho e nada começa;
 *  - o resumo e o desfecho no diário ficam na pasta de saída.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { JANELA_MAXIMA } from "../scripts/frota/orquestrador/frota.mjs";
import {
  CODIGO,
  USO,
  codigoDaFrota,
  lerArgumentos,
  main,
  orquestrarRelease,
  shaAnteriorDaFrota,
} from "../scripts/frota/orquestrar-release.mjs";

const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const OUTRO = "4".repeat(40);
const RAMO = "claude/release-teste";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const C = "canariocanariocanari";
const L2 = "lojadoislojadoisloja";
const DPL = "dpl_Teste123";

const PASTAS = [];
function pastaFora() {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), "orq-release-"));
  PASTAS.push(p);
  return path.join(p, "saida");
}
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) fs.rmSync(p, { recursive: true, force: true });
});

const INVENTARIO = {
  lojas: [
    { ref: C, projeto: "loja-canario", titulo: "Canario", canario: true },
    { ref: L2, projeto: "loja-dois", titulo: "Loja Dois", canario: false },
  ],
  canario: C,
  recusadas: [],
  problemas: [],
};

const ensaioDe = (shasDoCanario = [BASE]) => ({
  codigo: 1,
  bloqueios: [{ alvo: "Canario", motivo: "x", ref: C, origem: "prontidao" }],
  lojas: [
    { ref: C, titulo: "Canario", shasServidos: shasDoCanario },
    { ref: L2, titulo: "Loja Dois", shasServidos: [BASE] },
  ],
  lojasForaDoAr: [],
});

const resultadoDe = (estado) => ({
  estado,
  sha: SHA,
  emVoo: 10,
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
  lojas: [
    {
      ref: C,
      titulo: "Canario",
      canario: true,
      estado: "PRONTA",
      motivo: null,
      detalhe: null,
      versao: "RELEASE",
      passos: [],
    },
    {
      ref: L2,
      titulo: "Loja Dois",
      canario: false,
      estado: estado === "PRONTA" ? "PRONTA" : "NAO_ABERTA",
      motivo: null,
      detalhe: null,
      versao: estado === "PRONTA" ? "RELEASE" : "ANTERIOR",
      passos: [],
    },
  ],
});

/** O código de uma function em cada SHA (o login muda só na release). */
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

const PROVA = {
  chamar: async () => {
    throw new Error("rede");
  },
  lerLogs: async () => {
    throw new Error("rede");
  },
};

/**
 * As dependências de mentira. `o`: topo, topoLanca, funcoes, mudam,
 * ferramentas, provaDeBoot, ensaio, ensaioLanca, resultado, frotaLanca,
 * pendente (a frota deixa um disparo sem desfecho no diário).
 */
function depsDe(o = {}) {
  const reg = {
    ensaios: [],
    frotas: [],
    ferramentas: 0,
    promover: 0,
    topo: 0,
    log: [],
  };
  const portao = {
    politica: { migrationsForaDaRelease: [] },
    canais: { ramoDaRelease: RAMO, canais: {}, provasDeObjetos: [] },
    topoDoRamo: async (ramo) => {
      reg.topo++;
      assertEquals(ramo, RAMO);
      if (o.topoLanca) throw new Error("sem rede");
      return o.topo ?? SHA;
    },
    listarMigrationsNoSha: async () => [],
    listarFuncoesNoSha: async () => o.funcoes ?? ["criar-pagamento"],
    lerArquivoNoSha: leitorPadrao(o.mudam ?? []),
    arvoreIgual: async () => true,
    promover: async () => {
      reg.promover++;
    },
  };
  const deps = {
    portao,
    publicarRelease: async (opcoes, d) => {
      reg.ensaios.push({ opcoes, d });
      if (o.ensaioLanca) throw new Error("o portão caiu");
      return o.ensaio ?? ensaioDe();
    },
    conferirFerramentas: async () => {
      reg.ferramentas++;
      return o.ferramentas ?? [];
    },
    inventario: () => INVENTARIO,
    provaDeBoot: o.provaDeBoot === undefined ? PROVA : o.provaDeBoot,
    api: async () => {
      throw new Error("rede");
    },
    lerRun: async () => {
      throw new Error("rede");
    },
    relogio: { agora: () => T0, dormir: async () => {} },
    atualizarFrota: async (args) => {
      reg.frotas.push(args);
      reg.ensaioVisto = await args.ensaiar();
      if (o.frotaLanca) throw new Error("bug na frota");
      if (o.pendente)
        args.diario.anotarDisparo(C, {
          etapa: "conferir",
          consulta: "901a-x",
          disparo: {
            workflow: "conferir-banco-da-loja.yml",
            ref: RAMO,
            inputs: {
              consulta: "901a-x",
              projeto: "loja-canario",
              expected_sha: SHA,
            },
          },
        });
      return o.resultado ?? resultadoDe("PRONTA");
    },
    log: (l) => reg.log.push(String(l)),
  };
  return { deps, reg };
}

const argumentos = (saida, extra = {}) => ({
  sha: SHA,
  deployment: DPL,
  emVoo: 10,
  saida,
  depoisDoCanario: false,
  ...extra,
});

// ------------------------------------------------------------ argumentos

Deno.test("--sha fora de 40 hex, sem --deployment ou --saida, --saida relativa ou dentro do repositório: código 2 SEM montar nenhuma dependência (sem rede)", async () => {
  const saida = pastaFora();
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const casos = [
    ["--sha", "abc", "--deployment", DPL, "--saida", saida],
    ["--sha", "g".repeat(40), "--deployment", DPL, "--saida", saida],
    ["--sha", SHA.slice(1), "--deployment", DPL, "--saida", saida],
    ["--deployment", DPL, "--saida", saida],
    ["--sha", SHA, "--saida", saida],
    ["--sha", SHA, "--deployment", "nao-e-dpl", "--saida", saida],
    ["--sha", SHA, "--deployment", DPL],
    ["--sha", SHA, "--deployment", DPL, "--saida", "relativa"],
    ["--sha", SHA, "--deployment", DPL, "--saida", path.join(raiz, "saida")],
    ["--sha", SHA, "--deployment", DPL, "--saida", saida, "--promover"],
    ["--sha", SHA, "--deployment", DPL, "--saida", saida, "--qualquer"],
  ];
  for (const argv of casos) {
    let montou = 0;
    const erros = [];
    const codigo = await main(argv, {
      fabricarDeps: () => {
        montou++;
        throw new Error("rede!");
      },
      log: () => {},
      erro: (l) => erros.push(l),
    });
    assertEquals(codigo, CODIGO.USO, argv.join(" "));
    assertEquals(montou, 0, argv.join(" "));
    assert(erros.join("\n").includes("Uso:"), argv.join(" "));
  }
  assert(!fs.existsSync(saida));
});

Deno.test("--em-voo: 1 a 10 (o teto da frota); 11, 0 e texto são recusados", () => {
  const saida = pastaFora();
  const base = ["--sha", SHA, "--deployment", DPL, "--saida", saida];
  assertEquals(JANELA_MAXIMA, 10);
  assertEquals(lerArgumentos([...base, "--em-voo", "1"]).emVoo, 1);
  assertEquals(lerArgumentos([...base, "--em-voo", "10"]).emVoo, 10);
  for (const v of ["11", "0", "cinco", "2.5", "-1"])
    assertThrows(
      () => lerArgumentos([...base, "--em-voo", v]),
      Error,
      "--em-voo",
    );
  const a = lerArgumentos([...base, "--depois-do-canario"]);
  assertEquals(a.depoisDoCanario, true);
  assertEquals(a.emVoo, 10);
  assertEquals(
    lerArgumentos([
      "--sha",
      SHA.toUpperCase(),
      "--deployment",
      DPL,
      "--saida",
      saida,
    ]).sha,
    SHA,
  );
  assertThrows(
    () => lerArgumentos([...base, "--promover"]),
    Error,
    "nunca promove",
  );
});

// ------------------------------------------------------------ pré-checagem

Deno.test("pré-checagem: gh/supabase sem login, sem transporte da prova de boot, topo do ramo diferente do sha ou não lido = código 2, nada lido nem disparado, nenhum diário", async () => {
  const casos = [
    [{ ferramentas: ["gh: sem login (gh auth status)"] }, "gh"],
    [{ provaDeBoot: null }, "prova de boot"],
    [{ topo: OUTRO }, OUTRO],
    [{ topoLanca: true }, "topo"],
  ];
  for (const [o, trecho] of casos) {
    const saida = pastaFora();
    const { deps, reg } = depsDe(o);
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, CODIGO.USO, JSON.stringify(o));
    assertStringIncludes(reg.log.join("\n"), trecho);
    assertEquals(reg.ensaios.length, 0);
    assertEquals(reg.frotas.length, 0);
    assert(
      !fs.existsSync(saida),
      "a pré-checagem não cria a pasta nem o diário",
    );
  }
});

// ------------------------------------------------------------ nunca promove

Deno.test("NUNCA promove: o ensaio vai sem --promover, e o promover que o portão recebe lança — o espião do de verdade fica em zero", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe();
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  assertEquals(reg.ensaios.length, 1, "um ensaio só");
  const { opcoes, d } = reg.ensaios[0];
  assertEquals(opcoes, { sha: SHA, deploymentId: DPL, promover: false });
  await assertRejects(() => d.promover(DPL), Error, "nunca promove");
  assertEquals(reg.promover, 0);
  // o resto do portão é o mesmo
  assertEquals(d.topoDoRamo, deps.portao.topoDoRamo);
  // a frota recebeu o MESMO ensaio (nada de segundo ensaio)
  assertEquals(reg.ensaioVisto, ensaioDe());
});

// ------------------------------------------------------------ códigos

Deno.test("códigos: PRONTA 0; CANARIO_PAROU, FROTA_DIVIDIDA, ENSAIO_VERMELHO e INVENTARIO_INVALIDO 1; PAUSA_POS_CANARIO 4", async () => {
  const casos = [
    ["PRONTA", 0],
    ["CANARIO_PAROU", 1],
    ["FROTA_DIVIDIDA", 1],
    ["ENSAIO_VERMELHO", 1],
    ["INVENTARIO_INVALIDO", 1],
    ["PAUSA_POS_CANARIO", 4],
  ];
  for (const [estado, codigo] of casos) {
    const saida = pastaFora();
    const { deps } = depsDe({ resultado: resultadoDe(estado) });
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, codigo, estado);
    // o desfecho fica no diário e no resumo
    const diario = JSON.parse(
      fs.readFileSync(path.join(saida, "diario.json"), "utf8"),
    );
    assertEquals(diario.frota.estado, estado);
    const resumo = JSON.parse(
      fs.readFileSync(path.join(saida, "resumo.json"), "utf8"),
    );
    assertEquals(resumo.estado, estado);
    assert(!fs.existsSync(path.join(saida, "trava.json")), "a trava foi solta");
  }
  assertEquals(codigoDaFrota(resultadoDe("PRONTA"), []), 0);
  assertEquals(codigoDaFrota(resultadoDe("FROTA_DIVIDIDA"), [{ id: "x" }]), 3);
});

Deno.test("INCERTO (3): a frota deixou um disparo sem desfecho no diário — um run pode ter nascido", async () => {
  const saida = pastaFora();
  const { deps } = depsDe({
    pendente: true,
    resultado: resultadoDe("CANARIO_PAROU"),
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.INCERTO);
});

Deno.test("a frota LANÇA (erro inesperado no meio): código 3 — não se sabe o que saiu — e a trava é solta", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({ frotaLanca: true });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.INCERTO);
  assertStringIncludes(reg.log.join("\n"), "bug na frota");
  assert(!fs.existsSync(path.join(saida, "trava.json")));
});

Deno.test("outro orquestrador com a trava da pasta: código 2, a frota não roda", async () => {
  const saida = pastaFora();
  const outro = abrirDiario({ pasta: saida, sha: SHA });
  try {
    const { deps, reg } = depsDe();
    const r = await orquestrarRelease(argumentos(saida), deps);
    assertEquals(r.codigo, CODIGO.USO);
    assertEquals(reg.frotas.length, 0);
    assertStringIncludes(reg.log.join("\n"), "orquestrador");
  } finally {
    outro.diario.fechar();
  }
});

// ------------------------------------------------------------ login e canário

Deno.test("release que muda o login (send-otp-email): a frota recebe pausarDepoisDoCanario; sem login, null", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({
    funcoes: ["send-otp-email", "criar-pagamento"],
    mudam: ["send-otp-email"],
    resultado: resultadoDe("PAUSA_POS_CANARIO"),
  });
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PAUSA_POS_CANARIO);
  const args = reg.frotas[0];
  assertEquals(args.pausarDepoisDoCanario, ["send-otp-email"]);
  assertEquals(args.release.functions, ["send-otp-email"]);
  assertEquals(args.release.shaAnterior, BASE);
  assertEquals(args.release.sha, SHA);
  assertEquals(args.emVoo, 10);
  // a retomada que o resumo mostra pede a conferência e o --depois-do-canario
  const md = fs.readFileSync(path.join(saida, "resumo.md"), "utf8");
  assertStringIncludes(md, "--depois-do-canario");

  const sem = depsDe({ mudam: ["criar-pagamento"] });
  await orquestrarRelease(argumentos(pastaFora()), sem.deps);
  assertEquals(sem.reg.frotas[0].pausarDepoisDoCanario, null);
  assertEquals(sem.reg.frotas[0].release.functions, ["criar-pagamento"]);
});

Deno.test("--depois-do-canario: só com o diário da pasta em PAUSA_POS_CANARIO — senão 2 e a frota não roda; com a pausa anotada, a frota segue sem pausar", async () => {
  // pasta nova: nada pausou ainda
  const nova = pastaFora();
  const a = depsDe({ funcoes: ["send-otp-email"], mudam: ["send-otp-email"] });
  const r0 = await orquestrarRelease(
    argumentos(nova, { depoisDoCanario: true }),
    a.deps,
  );
  assertEquals(r0.codigo, CODIGO.USO);
  assertEquals(a.reg.frotas.length, 0);
  assertStringIncludes(a.reg.log.join("\n"), "PAUSA_POS_CANARIO");

  // 1ª execução pausa depois do canário
  const saida = pastaFora();
  const b = depsDe({
    funcoes: ["send-otp-email"],
    mudam: ["send-otp-email"],
    resultado: resultadoDe("PAUSA_POS_CANARIO"),
  });
  assertEquals(
    (await orquestrarRelease(argumentos(saida), b.deps)).codigo,
    CODIGO.PAUSA_POS_CANARIO,
  );
  // 2ª, depois de conferir o login: segue, sem pausar de novo
  const c = depsDe({ funcoes: ["send-otp-email"], mudam: ["send-otp-email"] });
  const r2 = await orquestrarRelease(
    argumentos(saida, { depoisDoCanario: true }),
    c.deps,
  );
  assertEquals(r2.codigo, CODIGO.PRONTA);
  assertEquals(c.reg.frotas[0].pausarDepoisDoCanario, null);
  // 3ª com a flag de novo: o diário já diz PRONTA, a flag não vale mais
  const d = depsDe({ funcoes: ["send-otp-email"], mudam: ["send-otp-email"] });
  assertEquals(
    (
      await orquestrarRelease(
        argumentos(saida, { depoisDoCanario: true }),
        d.deps,
      )
    ).codigo,
    CODIGO.USO,
  );
  assertEquals(d.reg.frotas.length, 0);
});

// ------------------------------------------------------------ SHA anterior

Deno.test("o SHA anterior da frota é o que o canário serve no ensaio; servindo 2 SHAs, a própria release ou um SHA fora deste clone, o ensaio vira VERMELHO (nada começa)", async () => {
  assertEquals(shaAnteriorDaFrota(ensaioDe([BASE]), C, SHA).sha, BASE);
  const casos = [
    [[BASE, OUTRO], "2 SHAs"],
    [[], "0 SHAs"],
    [[SHA], "já serve a release"],
    [[OUTRO], "neste clone"],
  ];
  for (const [shas, trecho] of casos) {
    const saida = pastaFora();
    const { deps, reg } = depsDe({ ensaio: ensaioDe(shas) });
    await orquestrarRelease(argumentos(saida), deps);
    const visto = reg.ensaioVisto;
    assertEquals(visto.codigo, 1, shas.join(","));
    const b = visto.bloqueios.find((x) => x.alvo === "SHA anterior da frota");
    assert(
      b,
      `sem o bloqueio do SHA anterior: ${JSON.stringify(visto.bloqueios)}`,
    );
    assertStringIncludes(b.motivo, trecho);
    assert(
      b.origem !== "prontidao",
      "o bloqueio não pode passar por prontidão",
    );
    assertEquals(reg.frotas[0].release.shaAnterior, null);
    assertEquals(reg.frotas[0].release.functions, []);
  }
});

Deno.test("o ensaio LANÇA: a frota recebe um ensaiar que lança (vira ENSAIO_VERMELHO lá dentro), e nada mais é lido", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({
    ensaioLanca: true,
    resultado: resultadoDe("ENSAIO_VERMELHO"),
  });
  const args = [];
  deps.atualizarFrota = async (a) => {
    args.push(a);
    await assertRejects(() => a.ensaiar(), Error, "o portão caiu");
    return resultadoDe("ENSAIO_VERMELHO");
  };
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PARADA);
  assertEquals(args.length, 1);
  assertEquals(reg.ensaios.length, 1);
});

Deno.test("a frota antiga recebe a MESMA política do portão (a quarentena e as lojas que nunca dormem saem dela)", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({ resultado: resultadoDe("PRONTA") });
  await orquestrarRelease(argumentos(saida), deps);
  assertEquals(reg.frotas.length, 1);
  assert(reg.frotas[0].politica === deps.portao.politica);
});

Deno.test("ALERTA no log: loja em quarentena e disjuntor aberto aparecem no log mesmo com a janela aberta (sem `parada`); sem as chaves o log é o de sempre", async () => {
  const comQuarentena = {
    ...resultadoDe("FROTA_DIVIDIDA"),
    parada: null,
    quarentena: [
      { ref: L2, estado: "PARADA", motivo: "RUN_FALHOU", comandos: ["# c"] },
    ],
    disjuntorGeral: null,
  };
  const a = depsDe({ resultado: comQuarentena });
  const r = await orquestrarRelease(argumentos(pastaFora()), a.deps);
  assertEquals(r.codigo, CODIGO.PARADA);
  const log = a.reg.log.join("\n");
  assertStringIncludes(log, "ATENÇÃO — 1 loja(s) em quarentena");
  assertStringIncludes(log, `${L2} RUN_FALHOU`);
  assertStringIncludes(log, "O app novo NÃO foi promovido.");
  assert(!log.includes("Parou em"), "janela aberta: ninguém 'parou a frota'");
  // disjuntor aberto: o motivo vai ao log, junto da loja que parou a frota
  const aberto = depsDe({
    resultado: {
      ...resultadoDe("FROTA_DIVIDIDA"),
      quarentena: [],
      disjuntorGeral: { aberto: true, causa: "SISTEMICO", motivo: "motivo-x" },
    },
  });
  await orquestrarRelease(argumentos(pastaFora()), aberto.deps);
  const logAberto = aberto.reg.log.join("\n");
  assertStringIncludes(logAberto, "Parou em");
  assertStringIncludes(
    logAberto,
    "ATENÇÃO — o disjuntor geral fechou a janela: motivo-x",
  );
  // NAO_CONSULTADO: uma loja com erro inesperado fechou a janela, o disjuntor nem foi consultado
  const semConsulta = depsDe({
    resultado: {
      ...resultadoDe("FROTA_DIVIDIDA"),
      quarentena: [],
      disjuntorGeral: {
        aberto: true,
        causa: "NAO_CONSULTADO",
        motivo: "motivo-y",
      },
    },
  });
  await orquestrarRelease(argumentos(pastaFora()), semConsulta.deps);
  const logSemConsulta = semConsulta.reg.log.join("\n");
  assertStringIncludes(
    logSemConsulta,
    "ATENÇÃO — a frota parou de abrir lojas novas porque uma loja terminou com erro inesperado; o disjuntor geral não chegou a ser consultado: motivo-y",
  );
  assert(!logSemConsulta.includes("o disjuntor geral fechou a janela"));
  // controle: sem as chaves, nenhuma linha nova
  const hoje = depsDe({ resultado: resultadoDe("FROTA_DIVIDIDA") });
  await orquestrarRelease(argumentos(pastaFora()), hoje.deps);
  assert(!hoje.reg.log.join("\n").includes("ATENÇÃO"));
  const comChavesVazias = depsDe({
    resultado: {
      ...resultadoDe("FROTA_DIVIDIDA"),
      quarentena: [],
      disjuntorGeral: null,
    },
  });
  await orquestrarRelease(argumentos(pastaFora()), comChavesVazias.deps);
  // (o caminho da pasta de saída muda de uma execução para outra: fora da comparação)
  const semCaminho = (log) =>
    log.filter(
      (l) => !l.startsWith("Resumo:") && !l.startsWith("Rodar de novo:"),
    );
  assertEquals(semCaminho(comChavesVazias.reg.log), semCaminho(hoje.reg.log));
});

Deno.test("o resumo vai para a pasta de saída com o comando de rodar de novo (mesmos argumentos)", async () => {
  const saida = pastaFora();
  const { deps } = depsDe({ resultado: resultadoDe("FROTA_DIVIDIDA") });
  const r = await orquestrarRelease(argumentos(saida, { emVoo: 3 }), deps);
  assertEquals(r.codigo, CODIGO.PARADA);
  const resumo = JSON.parse(
    fs.readFileSync(path.join(saida, "resumo.json"), "utf8"),
  );
  assertStringIncludes(
    resumo.retomada,
    "node scripts/frota/orquestrar-release.mjs",
  );
  assertStringIncludes(resumo.retomada, `--sha ${SHA}`);
  assertStringIncludes(resumo.retomada, `--deployment ${DPL}`);
  assertStringIncludes(resumo.retomada, "--em-voo 3");
  assertStringIncludes(resumo.retomada, `--saida "${saida}"`);
  assert(!resumo.retomada.includes("--depois-do-canario"));
  assert(fs.existsSync(path.join(saida, `loja-${C}.md`)));
});

// ------------------------------------------------- o transporte (01/12)

const PUBLICAVEL_C = ["sb", "publishable", "CanarioCanario0123456"].join("_");
const PUBLICAVEL_2 = ["sb", "publishable", "LojaDoisLojaDois01234"].join("_");
const SECRETA = ["sb", "secret", "NuncaNaChamada0123456"].join("_");

/** O inventário da Vercel como o portão o lê: uma sonda por loja, com a chave que a vitrine serve. */
const inventarioComChaves = (chaves) => ({
  vercel: { ok: true },
  completo: true,
  sondas: Object.entries(chaves).map(([ref, chave]) => ({
    dominio: `${ref}.vercel.app`,
    ficha: { status: 200, caderneta: "hit", refs: [ref] },
    chavePublica: chave,
    versao: { codeSha: BASE },
  })),
});

/** Deps cujo ensaio passa pelo `inventariar` do portão (como o publicarRelease de verdade). */
function depsComInventario(chaves, o = {}) {
  const r = depsDe(o);
  r.deps.portao.politica = {
    ...r.deps.portao.politica,
    enderecosEsperados: [],
  };
  r.deps.portao.inventariar = async () => inventarioComChaves(chaves);
  const publicar = r.deps.publicarRelease;
  r.deps.publicarRelease = async (opcoes, d) => {
    await d.inventariar(d.politica);
    return publicar(opcoes, d);
  };
  r.deps.chavesPublicas = new Map();
  return r;
}

Deno.test("transporte: as chaves PÚBLICAS saem do inventário que o ensaio leu — a chamada usa a da vitrine, e nenhuma chave que não é pública fica guardada", async () => {
  const { deps, reg } = depsComInventario({
    [C]: PUBLICAVEL_C,
    [L2]: PUBLICAVEL_2,
  });
  const r = await orquestrarRelease(argumentos(pastaFora()), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  assertEquals(
    [...deps.chavesPublicas.entries()].sort(),
    [
      [C, PUBLICAVEL_C],
      [L2, PUBLICAVEL_2],
    ].sort(),
  );
  assert(
    !reg.ensaioVisto.bloqueios.some(
      (b) => b.alvo === "chave pública da vitrine",
    ),
  );
});

Deno.test("transporte: loja sem chave pública válida na vitrine (ausente ou secreta) — o ensaio vira VERMELHO antes de qualquer disparo, e a secreta não é guardada", async () => {
  for (const chaveDaL2 of [null, SECRETA]) {
    const { deps, reg } = depsComInventario({
      [C]: PUBLICAVEL_C,
      [L2]: chaveDaL2,
    });
    await orquestrarRelease(argumentos(pastaFora()), deps);
    const b = reg.ensaioVisto.bloqueios.find(
      (x) => x.alvo === "chave pública da vitrine",
    );
    assert(b, JSON.stringify(reg.ensaioVisto.bloqueios));
    assertStringIncludes(b.motivo, L2);
    assert(b.origem !== "prontidao");
    assertEquals(reg.ensaioVisto.codigo, 1);
    assertEquals([...deps.chavesPublicas.keys()], [C]);
    // canário: a secreta não aparece em lugar nenhum do que o ensaio devolveu
    assert(!JSON.stringify(reg.ensaioVisto).includes("sb_secret"));
  }
});

Deno.test("transporte: a prova sem lerLogs passa na pré-checagem (só a chamada é exigida)", async () => {
  const { deps, reg } = depsDe({ provaDeBoot: { chamar: PROVA.chamar } });
  const r = await orquestrarRelease(argumentos(pastaFora()), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  assertEquals(reg.frotas.length, 1);
});

Deno.test("código 3 quando a prova de boot não sabe (rede ou resposta ilegível); BOOT, TIMEOUT e GATEWAY param com 1", () => {
  const comMotivo = (motivo, ondeNaParada = true) => {
    const r = resultadoDe("CANARIO_PAROU");
    if (ondeNaParada) r.parada.motivo = motivo;
    else r.lojas[1] = { ...r.lojas[1], estado: "PARADA", motivo };
    return r;
  };
  assertEquals(codigoDaFrota(comMotivo("CHAMADA_FALHOU"), []), CODIGO.INCERTO);
  assertEquals(
    codigoDaFrota(comMotivo("RESPOSTA_ESTRANHA", false), []),
    CODIGO.INCERTO,
  );
  for (const m of ["BOOT", "TIMEOUT", "GATEWAY", "SEGREDO_AUSENTE"])
    assertEquals(codigoDaFrota(comMotivo(m), []), CODIGO.PARADA, m);
});

// ------------------------------------- ressalvas da revisão Opus (01/12)

Deno.test("achado 5: lojas.json inválido (o inventário LANÇA) sai com 2 — nada lido nem disparado, a frota não roda e a trava é solta", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe();
  deps.inventario = () => {
    throw new Error("lojas.json: JSON inválido na linha 3");
  };
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.USO);
  assertEquals(reg.ensaios.length, 0);
  assertEquals(reg.frotas.length, 0);
  assertStringIncludes(reg.log.join("\n"), "lojas.json");
  assertStringIncludes(reg.log.join("\n"), "Nada foi disparado");
  assert(!fs.existsSync(path.join(saida, "trava.json")), "a trava foi solta");
});

Deno.test("achado 4: release de LOGIN que fica FROTA_DIVIDIDA depois do --depois-do-canario — a retomada leva --depois-do-canario, e rodar com ela é aceito (o canário já foi conferido)", async () => {
  const saida = pastaFora();
  const login = { funcoes: ["send-otp-email"], mudam: ["send-otp-email"] };
  // 1ª: pausa depois do canário
  const a = depsDe({ ...login, resultado: resultadoDe("PAUSA_POS_CANARIO") });
  assertEquals(
    (await orquestrarRelease(argumentos(saida), a.deps)).codigo,
    CODIGO.PAUSA_POS_CANARIO,
  );
  // 2ª: o humano conferiu o login; a frota divide (outra loja parou)
  const b = depsDe({ ...login, resultado: resultadoDe("FROTA_DIVIDIDA") });
  const r2 = await orquestrarRelease(
    argumentos(saida, { depoisDoCanario: true }),
    b.deps,
  );
  assertEquals(r2.codigo, CODIGO.PARADA);
  const resumo = JSON.parse(
    fs.readFileSync(path.join(saida, "resumo.json"), "utf8"),
  );
  assertStringIncludes(resumo.retomada, "--depois-do-canario");
  assertStringIncludes(b.reg.log.join("\n"), "--depois-do-canario");
  // 3ª: a linha de retomada, colada como veio, é aceita e não pausa de novo
  const c = depsDe(login);
  const r3 = await orquestrarRelease(
    argumentos(saida, { depoisDoCanario: true }),
    c.deps,
  );
  assertEquals(r3.codigo, CODIGO.PRONTA, c.reg.log.join("\n"));
  assertEquals(c.reg.frotas[0].pausarDepoisDoCanario, null);
  // sem a flag na execução que dividiu, a retomada não ganha a flag
  const outra = pastaFora();
  const d = depsDe({ resultado: resultadoDe("FROTA_DIVIDIDA") });
  await orquestrarRelease(argumentos(outra), d.deps);
  const resumoD = JSON.parse(
    fs.readFileSync(path.join(outra, "resumo.json"), "utf8"),
  );
  assert(!resumoD.retomada.includes("--depois-do-canario"));
});

// ------------- achado 1 (01/12): o --resolver destrava a loja parada

const PROJ = "loja-canario";
const FICHA_A = "901a-conferir-o-algo-aplicado";
const ARQ = "20269010000000_algo.sql";
const V_ARQ = "20269010000000";
const iso = (t) => new Date(t).toISOString();
const APLICAR_NO_CANARIO = {
  workflow: "aplicar-migrations.yml",
  ref: RAMO,
  inputs: { projeto: PROJ, expected_sha: SHA, migracoes: ARQ },
};
const CONFERIR_NO_CANARIO = {
  workflow: "conferir-banco-da-loja.yml",
  ref: RAMO,
  inputs: { consulta: FICHA_A, projeto: PROJ, expected_sha: SHA },
};

/** O diário de uma execução que parou: o disparo e o fim dele. → o id. */
function diarioParado(saida, disparo, fim) {
  const { diario } = abrirDiario({
    pasta: saida,
    sha: SHA,
    relogio: { agora: () => T0 },
  });
  const id = diario.anotarDisparo(C, {
    etapa:
      disparo.workflow === "aplicar-migrations.yml" ? "aplicar" : "conferir",
    consulta: FICHA_A,
    disparo,
  });
  if (fim) diario.anotarFim(id, fim);
  diario.fechar();
  return id;
}

const lerDiario = (saida) =>
  JSON.parse(fs.readFileSync(path.join(saida, "diario.json"), "utf8"));
const disparosDoCanario = (saida) =>
  new Map(Object.entries(lerDiario(saida).lojas)).get(C).disparos;

/**
 * As dependências do --resolver. `o`: ficha ("POSITIVA" | "NEGATIVA" | null =
 * nenhum run), criadaEm (o run da ficha), ledger (versões além da base),
 * applyDepois (o apply nasceu e terminou depois da ficha), ledgerLanca.
 */
function depsDoResolver(o = {}) {
  const reg = { log: [], api: 0, frotas: 0, ensaios: 0, leituras: [] };
  const criada = o.criadaEm ?? T0 + 60_000;
  const fichas = o.ficha
    ? [
        {
          databaseId: 6001,
          displayTitle: `conferir ${FICHA_A} em ${PROJ}`,
          headSha: SHA,
          createdAt: iso(criada),
          updatedAt: iso(criada + 30_000),
          status: "completed",
          conclusion: "success",
        },
      ]
    : [];
  const applies = o.applyDepois
    ? [
        {
          databaseId: 6002,
          displayTitle: `aplicar em ${PROJ}: ${ARQ}`,
          headSha: SHA,
          createdAt: iso(T0 + 1000),
          updatedAt: iso(criada + 90_000),
          status: "completed",
          conclusion: "success",
        },
      ]
    : [];
  const portao = {
    politica: { migrationsForaDaRelease: [] },
    canais: {
      ramoDaRelease: RAMO,
      validadeDaEvidenciaHoras: 6,
      canais: {},
      provasDeObjetos: [],
    },
    topoDoRamo: async () => SHA,
    arvoreIgual: async () => true,
    lerArquivoNoSha: leitorPadrao(),
    listarRuns: async (workflow) => {
      reg.leituras.push(workflow);
      return workflow === "conferir-banco-da-loja.yml" ? fichas : applies;
    },
    logDoRun: async () =>
      `VEREDITO-CONSULTA consulta=${FICHA_A} ref=${C} sha=${SHA} linhas=4 ok_false=${o.ficha === "NEGATIVA" ? 4 : 0} ok_nao_booleano=0\n`,
    migrationList: async (ref) => {
      assertEquals(ref, C);
      if (o.ledgerLanca) throw new Error("sem rede");
      return JSON.stringify({
        migrations: ["20260101000000", ...(o.ledger ?? [])].map((v) => ({
          local: v,
          remote: v,
        })),
      });
    },
    promover: async () => {
      throw new Error("nunca");
    },
  };
  const deps = {
    portao,
    inventario: () => ({
      lojas: [
        {
          ref: C,
          projeto: PROJ,
          titulo: "Canario",
          canario: true,
          canal: { migrations: PROJ },
        },
      ],
      canario: C,
      recusadas: [],
      problemas: [],
    }),
    relogio: { agora: () => T0 + 600_000, dormir: async () => {} },
    api: async () => {
      reg.api++;
      throw new Error("o --resolver nunca dispara");
    },
    publicarRelease: async () => {
      reg.ensaios++;
      throw new Error("o --resolver nunca ensaia");
    },
    atualizarFrota: async () => {
      reg.frotas++;
      throw new Error("o --resolver nunca roda a frota");
    },
    log: (l) => reg.log.push(String(l)),
  };
  return { deps, reg };
}

const resolverArgs = (saida, id, comoFoi, motivo = "conferi o Actions") => [
  "--resolver",
  id,
  "--como-foi",
  comoFoi,
  "--motivo",
  motivo,
  "--sha",
  SHA,
  "--saida",
  saida,
];

Deno.test("achado 1: --resolver — os argumentos: id, como-foi da lista, motivo, --sha e --saida; não se mistura com --deployment, --em-voo ou --depois-do-canario; --como-foi/--motivo sem --resolver é erro", () => {
  const saida = pastaFora();
  const id = `${C}#3`;
  const a = lerArgumentos(resolverArgs(saida, id, "nao-rodou", "nenhum run"));
  assertEquals(a.resolver, id);
  assertEquals(a.comoFoi, "nao-rodou");
  assertEquals(a.motivo, "nenhum run");
  assertEquals(a.sha, SHA);
  for (const [argv, trecho] of [
    [resolverArgs(saida, "abc#1", "rodou"), "--resolver"],
    [resolverArgs(saida, `${C}#0`, "rodou"), "--resolver"],
    [resolverArgs(saida, C, "rodou"), "--resolver"],
    [resolverArgs(saida, id, "talvez"), "--como-foi"],
    [resolverArgs(saida, id, "rodou", "   "), "--motivo"],
    [
      resolverArgs(saida, id, "rodou")
        .slice(0, 4)
        .concat(["--sha", SHA, "--saida", saida]),
      "--motivo",
    ],
    [
      resolverArgs(saida, id, "rodou").slice(0, 6).concat(["--saida", saida]),
      "--sha",
    ],
    [
      [...resolverArgs(saida, id, "rodou"), "--deployment", DPL],
      "não se mistura",
    ],
    [[...resolverArgs(saida, id, "rodou"), "--em-voo", "3"], "não se mistura"],
    [
      [...resolverArgs(saida, id, "rodou"), "--depois-do-canario"],
      "não se mistura",
    ],
    [
      [
        "--sha",
        SHA,
        "--deployment",
        DPL,
        "--saida",
        saida,
        "--como-foi",
        "rodou",
      ],
      "--resolver",
    ],
    [
      ["--sha", SHA, "--deployment", DPL, "--saida", saida, "--motivo", "x"],
      "--resolver",
    ],
  ])
    assertThrows(() => lerArgumentos(argv), Error, trecho, argv.join(" "));
  assertStringIncludes(USO, "--resolver");
});

Deno.test("achado 1: --resolver de um CONFERIR incerto grava a decisão no diário com data e motivo — NADA é disparado, ensaiado nem lido da frota; sai 0", async () => {
  const saida = pastaFora();
  const id = diarioParado(saida, CONFERIR_NO_CANARIO, {
    estado: "INCERTO",
    motivo: "RESPOSTA_PERDIDA",
  });
  const { deps, reg } = depsDoResolver();
  const codigo = await main(
    resolverArgs(saida, id, "nao-rodou", "nenhum run do conferir no Actions"),
    { fabricarDeps: () => deps, log: deps.log, erro: (l) => reg.log.push(l) },
  );
  assertEquals(codigo, 0, reg.log.join("\n"));
  const d = disparosDoCanario(saida)[0];
  assertEquals(d.resolucao.como, "nao-rodou");
  assertEquals(d.resolucao.motivo, "nenhum run do conferir no Actions");
  assert(Number.isFinite(Date.parse(d.resolucao.quando)));
  assertEquals([reg.api, reg.ensaios, reg.frotas], [0, 0, 0]);
  assertEquals(reg.leituras, [], "conferir não lê ficha nenhuma");
  assertStringIncludes(reg.log.join("\n"), "Nada foi disparado");
  assert(!fs.existsSync(path.join(saida, "trava.json")), "a trava foi solta");
  // de novo: já resolvido, recusa (2) sem mudar o diário
  const antes = fs.readFileSync(path.join(saida, "diario.json"), "utf8");
  const { deps: d2, reg: r2 } = depsDoResolver();
  assertEquals(
    await main(resolverArgs(saida, id, "rodou"), {
      fabricarDeps: () => d2,
      log: d2.log,
      erro: (l) => r2.log.push(l),
    }),
    CODIGO.USO,
  );
  assertEquals(fs.readFileSync(path.join(saida, "diario.json"), "utf8"), antes);
});

Deno.test("achado 1: --resolver recusa (2) sem gravar nem criar nada — pasta sem diário, id que o diário não tem, outro orquestrador com a trava", async () => {
  const vazia = pastaFora();
  const { deps, reg } = depsDoResolver();
  assertEquals(
    await main(resolverArgs(vazia, `${C}#1`, "rodou"), {
      fabricarDeps: () => deps,
      log: deps.log,
      erro: (l) => reg.log.push(l),
    }),
    CODIGO.USO,
  );
  assert(!fs.existsSync(vazia), "não cria pasta nem diário");
  const saida = pastaFora();
  diarioParado(saida, CONFERIR_NO_CANARIO, { estado: "INCERTO" });
  const antes = fs.readFileSync(path.join(saida, "diario.json"), "utf8");
  const b = depsDoResolver();
  assertEquals(
    await main(resolverArgs(saida, `${C}#9`, "rodou"), {
      fabricarDeps: () => b.deps,
      log: b.deps.log,
      erro: (l) => b.reg.log.push(l),
    }),
    CODIGO.USO,
  );
  assertStringIncludes(b.reg.log.join("\n"), `${C}#9`);
  const outro = abrirDiario({ pasta: saida, sha: SHA });
  try {
    const c = depsDoResolver();
    assertEquals(
      await main(resolverArgs(saida, `${C}#1`, "rodou"), {
        fabricarDeps: () => c.deps,
        log: c.deps.log,
        erro: (l) => c.reg.log.push(l),
      }),
      CODIGO.USO,
    );
    assertStringIncludes(c.reg.log.join("\n"), "orquestrador");
  } finally {
    outro.diario.fechar();
  }
  assertEquals(fs.readFileSync(path.join(saida, "diario.json"), "utf8"), antes);
});

Deno.test('achado 1: --resolver de APPLY incerto SEM prova recusa (2) e explica, com o comando da ficha "a" — sem ficha, ficha de antes do disparo, ficha que diz o contrário, apply que nasceu depois da ficha, ledger com o arquivo ou não lido', async () => {
  const casos = [
    ["nao-rodou", {}, "SEM_EVIDENCIA"],
    ["rodou", {}, "SEM_EVIDENCIA"],
    [
      "nao-rodou",
      { ficha: "NEGATIVA", criadaEm: T0 - 60_000 },
      "depois do disparo",
    ],
    ["rodou", { ficha: "NEGATIVA" }, "POSITIVA"],
    ["nao-rodou", { ficha: "POSITIVA" }, "NEGATIVA"],
    ["falhou-corrigido", { ficha: "POSITIVA" }, "NEGATIVA"],
    ["nao-rodou", { ficha: "NEGATIVA", applyDepois: true }, "SEM_EVIDENCIA"],
    ["nao-rodou", { ficha: "NEGATIVA", ledger: [V_ARQ] }, "ledger"],
    ["falhou-corrigido", { ficha: "NEGATIVA", ledgerLanca: true }, "ledger"],
  ];
  for (const [comoFoi, o, trecho] of casos) {
    const onde = `${comoFoi} ${JSON.stringify(o)}`;
    const saida = pastaFora();
    const id = diarioParado(saida, APLICAR_NO_CANARIO, {
      estado: "INCERTO",
      motivo: "RESPOSTA_PERDIDA",
    });
    const antes = fs.readFileSync(path.join(saida, "diario.json"), "utf8");
    const { deps, reg } = depsDoResolver(o);
    const codigo = await main(resolverArgs(saida, id, comoFoi), {
      fabricarDeps: () => deps,
      log: deps.log,
      erro: (l) => reg.log.push(l),
    });
    const log = reg.log.join("\n");
    assertEquals(codigo, CODIGO.USO, `${onde}\n${log}`);
    assertStringIncludes(log, trecho, onde);
    // o comando para tirar a ficha "a" fresca, para colar (nada é disparado)
    assertStringIncludes(
      log,
      "gh workflow run conferir-banco-da-loja.yml",
      onde,
    );
    assertStringIncludes(log, `-f "consulta=${FICHA_A}"`, onde);
    assertStringIncludes(log, "Nada foi gravado", onde);
    assertEquals(
      fs.readFileSync(path.join(saida, "diario.json"), "utf8"),
      antes,
      `${onde}: o diário não muda`,
    );
    assertEquals([reg.api, reg.ensaios, reg.frotas], [0, 0, 0], onde);
  }
});

Deno.test('achado 1: --resolver de APPLY provado — nao-rodou com a ficha "a" NEGATIVA depois do disparo e o ledger sem o arquivo; rodou com a POSITIVA — grava a decisão E a prova lida (run, data, ledger)', async () => {
  for (const [comoFoi, o, fim] of [
    [
      "nao-rodou",
      { ficha: "NEGATIVA" },
      { estado: "INCERTO", motivo: "SEM_ID" },
    ],
    [
      "falhou-corrigido",
      { ficha: "NEGATIVA" },
      { estado: "FALHOU", conclusao: "failure" },
    ],
    ["rodou", { ficha: "POSITIVA", ledger: [V_ARQ] }, { estado: "LIMITE" }],
    ["nao-rodou", { ficha: "NEGATIVA" }, null], // caiu sem id
  ]) {
    const onde = `${comoFoi} ${fim?.estado ?? "DISPARANDO"}`;
    const saida = pastaFora();
    const id = diarioParado(saida, APLICAR_NO_CANARIO, fim);
    const { deps, reg } = depsDoResolver(o);
    const codigo = await main(resolverArgs(saida, id, comoFoi), {
      fabricarDeps: () => deps,
      log: deps.log,
      erro: (l) => reg.log.push(l),
    });
    assertEquals(codigo, 0, `${onde}\n${reg.log.join("\n")}`);
    const d = disparosDoCanario(saida)[0];
    assertEquals(d.resolucao.como, comoFoi, onde);
    assertEquals(d.resolucao.prova.consulta, FICHA_A, onde);
    assertEquals(d.resolucao.prova.estado, o.ficha, onde);
    assertEquals(d.resolucao.prova.runId, 6001, onde);
    assertEquals(d.resolucao.prova.criadoEm, iso(T0 + 60_000), onde);
    assertEquals(
      d.resolucao.prova.ledger,
      { lido: true, doApply: comoFoi === "rodou" ? [V_ARQ] : [] },
      onde,
    );
    assertEquals([reg.api, reg.ensaios, reg.frotas], [0, 0, 0], onde);
  }
});

Deno.test("achado 1: a execução normal passa à frota o comando de destravar com o --sha e a --saida DELA", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe();
  await orquestrarRelease(argumentos(saida), deps);
  const linha = reg.frotas[0].comandoDeResolver(`${C}#4`);
  assertEquals(
    linha,
    `node scripts/frota/orquestrar-release.mjs --resolver ${C}#4 --como-foi <rodou|nao-rodou|falhou-corrigido> --motivo "<o que foi conferido no Actions>" --sha ${SHA} --saida "${saida}"`,
  );
  // a linha, colada como veio (trocando os <...>), é aceita pelo lerArgumentos
  const argv = [
    "--resolver",
    `${C}#4`,
    "--como-foi",
    "rodou",
    "--motivo",
    "x",
    "--sha",
    SHA,
    "--saida",
    saida,
  ];
  assertEquals(lerArgumentos(argv).resolver, `${C}#4`);
});

// ------------- T6n (01/12): o job da frota lê a mesma prova do apply que o --resolver

Deno.test("T6n: provaDoApply é exportada e devolve o MESMO que o --resolver lê do apply — a prova que ele grava no diário e o comando da ficha que ele mostra ao recusar", async () => {
  // dinâmico de propósito: sem o export, só ESTE teste fica vermelho (e não o arquivo todo)
  const modulo = await import("../scripts/frota/orquestrar-release.mjs");
  assertEquals(typeof modulo.provaDoApply, "function", "o export existe");

  // 1) com prova: o que o --resolver gravou no diário é o que a função devolve
  const saida = pastaFora();
  const id = diarioParado(saida, APLICAR_NO_CANARIO, {
    estado: "INCERTO",
    motivo: "SEM_ID",
  });
  const disparo = disparosDoCanario(saida)[0];
  const { deps, reg } = depsDoResolver({ ficha: "NEGATIVA" });
  const codigo = await main(resolverArgs(saida, id, "nao-rodou"), {
    fabricarDeps: () => deps,
    log: deps.log,
    erro: (l) => reg.log.push(l),
  });
  assertEquals(codigo, 0, reg.log.join("\n"));
  const gravada = disparosDoCanario(saida)[0].resolucao.prova;
  const lida = await modulo.provaDoApply(
    disparo,
    { sha: SHA },
    depsDoResolver({ ficha: "NEGATIVA" }).deps,
  );
  assertEquals(lida.problema, undefined);
  assertEquals(lida.prova, gravada);
  assertEquals(
    [lida.prova.consulta, lida.prova.estado, lida.prova.runId],
    [FICHA_A, "NEGATIVA", 6001],
  );

  // 2) sem ficha: a função devolve SEM_EVIDENCIA e o comando da ficha; o --resolver (a guarda
  //    é a do diário) recusa com o mesmo comando e não grava nada
  const saidaSem = pastaFora();
  const idSem = diarioParado(saidaSem, APLICAR_NO_CANARIO, {
    estado: "INCERTO",
    motivo: "SEM_ID",
  });
  const disparoSem = disparosDoCanario(saidaSem)[0];
  const sem = depsDoResolver({});
  const codigoSem = await main(resolverArgs(saidaSem, idSem, "nao-rodou"), {
    fabricarDeps: () => sem.deps,
    log: sem.deps.log,
    erro: (l) => sem.reg.log.push(l),
  });
  assertEquals(codigoSem, CODIGO.USO);
  const recusada = await modulo.provaDoApply(
    disparoSem,
    { sha: SHA },
    depsDoResolver({}).deps,
  );
  assertEquals(recusada.problema, undefined);
  assertEquals(recusada.prova.estado, "SEM_EVIDENCIA");
  const log = sem.reg.log.join("\n");
  assertStringIncludes(log, recusada.comandoDaFicha);
  assertStringIncludes(log, recusada.prova.estado);
  assertEquals(disparosDoCanario(saidaSem)[0].resolucao, undefined);
});

// ------------- Escala 300 (A4): checkpoint EM_ANDAMENTO, progresso [k/N] e SIGINT/SIGTERM

Deno.test("A4: grava checkpoint inicial EM_ANDAMENTO (só 2 arquivos, com Rodar de novo) ANTES da frota e sobrevive se a frota lançar", async () => {
  const saida = pastaFora();
  let arquivosNoInicio = null;
  let estadoNoInicio = null;
  let mdNoInicio = null;
  const { deps } = depsDe();
  deps.atualizarFrota = async () => {
    arquivosNoInicio = fs.readdirSync(saida).sort();
    estadoNoInicio = JSON.parse(
      fs.readFileSync(path.join(saida, "resumo.json"), "utf8"),
    ).estado;
    mdNoInicio = fs.readFileSync(path.join(saida, "resumo.md"), "utf8");
    throw new Error("queda simulada no meio");
  };
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.INCERTO);
  assertEquals(
    arquivosNoInicio,
    ["diario.json", "resumo.json", "resumo.md", "trava.json"].sort(),
    "checkpoint inicial grava só resumo.json e resumo.md (0 loja-*.md)",
  );
  assertEquals(estadoNoInicio, "EM_ANDAMENTO");
  assertStringIncludes(mdNoInicio, "**Estado: EM_ANDAMENTO**");
  assertStringIncludes(mdNoInicio, "## Rodar de novo");
  assertStringIncludes(mdNoInicio, `--saida "${saida}"`);
  assert(
    !fs.existsSync(path.join(saida, "trava.json")),
    "trava solta após erro",
  );
});

Deno.test("A4: aoConcluirLoja imprime [k/N] sem o caminho a.saida, sem duplicar Rodar de novo, e atualiza checkpoint O(1) por loja", async () => {
  const saida = pastaFora();
  let arquivosAposPrimeira = null;
  const { deps, reg } = depsDe();
  deps.atualizarFrota = async (args) => {
    assertEquals(typeof args.aoConcluirLoja, "function");
    await args.aoConcluirLoja({
      indice: 1,
      total: 2,
      loja: {
        ref: C,
        titulo: "Canario",
        canario: true,
        estado: "PRONTA",
        motivo: null,
        detalhe: null,
        versao: "RELEASE",
        passos: [],
      },
      parcial: {
        ...resultadoDe("FROTA_DIVIDIDA"),
        estado: "EM_ANDAMENTO",
        parada: null,
      },
    });
    arquivosAposPrimeira = fs.readdirSync(saida).sort();
    return resultadoDe("PRONTA");
  };
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PRONTA);
  // após 1ª loja: só loja-C.md nasceu, loja-L2.md ainda NÃO foi gravado
  assert(arquivosAposPrimeira.includes(`loja-${C}.md`));
  assert(!arquivosAposPrimeira.includes(`loja-${L2}.md`));
  const linhaProgresso = reg.log.find((l) => l.startsWith("[1/2]"));
  assert(linhaProgresso, `sem linha [1/2] no log: ${reg.log.join(" | ")}`);
  assertStringIncludes(linhaProgresso, C);
  assertStringIncludes(linhaProgresso, "PRONTA");
  assert(
    !linhaProgresso.includes(saida),
    "linha de progresso NUNCA inclui a.saida (preserva semCaminho)",
  );
  assertEquals(
    reg.log.filter((l) => l.startsWith("Rodar de novo:")).length,
    0,
    "execução PRONTA não imprime Rodar de novo no log",
  );
});

Deno.test("A4: main() registra SIGINT/SIGTERM, ativa devePararExterno ao receber sinal e remove TODOS os listeners no finally (normal e exceção)", async () => {
  for (const sinal of ["SIGINT", "SIGTERM"]) {
    const ouvintes = new Map();
    const processoFalso = {
      on: (ev, fn) => {
        if (!ouvintes.has(ev)) ouvintes.set(ev, new Set());
        ouvintes.get(ev).add(fn);
      },
      off: (ev, fn) => {
        ouvintes.get(ev)?.delete(fn);
      },
      emitir: (ev) => {
        for (const fn of [...(ouvintes.get(ev) ?? [])]) fn();
      },
    };
    const saida = pastaFora();
    const { deps, reg } = depsDe({ resultado: resultadoDe("FROTA_DIVIDIDA") });
    let viuAntes = null;
    let viuDepois = null;
    deps.atualizarFrota = async (args) => {
      assertEquals(typeof args.devePararExterno, "function");
      viuAntes = args.devePararExterno();
      processoFalso.emitir(sinal);
      viuDepois = args.devePararExterno();
      return resultadoDe("FROTA_DIVIDIDA");
    };
    const codigo = await main(
      ["--sha", SHA, "--deployment", DPL, "--saida", saida],
      {
        fabricarDeps: () => deps,
        log: deps.log,
        erro: (l) => reg.log.push(l),
        processo: processoFalso,
      },
    );
    assertEquals(codigo, CODIGO.PARADA, sinal);
    assertEquals(viuAntes, false, sinal);
    assertEquals(viuDepois, true, sinal);
    assertEquals(
      ouvintes.get("SIGINT")?.size ?? 0,
      0,
      `${sinal}: vazou SIGINT`,
    );
    assertEquals(
      ouvintes.get("SIGTERM")?.size ?? 0,
      0,
      `${sinal}: vazou SIGTERM`,
    );
    assert(
      !fs.existsSync(path.join(saida, "trava.json")),
      `${sinal}: trava solta`,
    );
  }

  // exceção dentro de fabricarDeps/orquestrarRelease também limpa os listeners no finally
  const ouvintesErro = new Map();
  const processoErro = {
    on: (ev, fn) => {
      if (!ouvintesErro.has(ev)) ouvintesErro.set(ev, new Set());
      ouvintesErro.get(ev).add(fn);
    },
    off: (ev, fn) => {
      ouvintesErro.get(ev)?.delete(fn);
    },
  };
  await assertRejects(
    () =>
      main(["--sha", SHA, "--deployment", DPL, "--saida", pastaFora()], {
        fabricarDeps: () => {
          throw new Error("boom");
        },
        log: () => {},
        erro: () => {},
        processo: processoErro,
      }),
    Error,
    "boom",
  );
  assertEquals(ouvintesErro.get("SIGINT")?.size ?? 0, 0);
  assertEquals(ouvintesErro.get("SIGTERM")?.size ?? 0, 0);
});

Deno.test("A4: sinal recebido durante a frota antiga com lojas da org (comJob) impede o disparo do frota.yml", async () => {
  const saida = pastaFora();
  const { deps, reg } = depsDe({ resultado: resultadoDe("PRONTA") });
  const J1 = "lojajoblojajoblojaja";
  let interrompido = false;
  deps.inventario = () => ({
    ...INVENTARIO,
    lojas: [
      ...INVENTARIO.lojas,
      { ref: J1, projeto: "loja-job", titulo: "Loja Job", canario: false },
    ],
  });
  deps.lojasDoJob = async () => [J1];
  deps.rodarGh = async () => {
    throw new Error("não deveria chamar gh após sinal");
  };
  deps.carregarLivroDaFrota = async () => {
    throw new Error("não deveria carregar livro após sinal");
  };
  deps.devePararExterno = () => interrompido;
  deps.atualizarFrota = async () => {
    interrompido = true;
    return resultadoDe("PRONTA");
  };
  const r = await orquestrarRelease(argumentos(saida), deps);
  assertEquals(r.codigo, CODIGO.PARADA);
  assertStringIncludes(reg.log.join("\n"), "interrompida por sinal");
  assertEquals(reg.log.filter((l) => l.startsWith("Rodar de novo:")).length, 1);
});
