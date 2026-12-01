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
