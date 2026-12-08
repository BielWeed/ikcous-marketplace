// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/resumo.mjs — o resumo de uma execução da frota
 * em disco (01/12/2026, tarefa 14 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11;
 * tarefa 2 do PLANO-E1-01-12).
 *
 * O QUE ESTES TESTES MEDEM, numa pasta temporária (nenhuma rede):
 *  - resumo.json, resumo.md e um loja-<ref>.md por loja, com a versão de cada
 *    uma (RELEASE / PARCIAL / ANTERIOR) e o comando de conserto em texto;
 *  - nenhuma chave sai em arquivo nenhum (canário: sb_publishable_, sbp_,
 *    eyJ…), mesmo quando o detalhe de uma parada a traz;
 *  - a pasta só vale absoluta e fora do repositório: senão nada é gravado;
 *  - rodar de novo substitui o resumo inteiro, sem sobra de temporário.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARQUIVO_DO_RESUMO_JSON,
  ARQUIVO_DO_RESUMO_MD,
  arquivoDaLoja,
  exigirPastaForaDoRepo,
  gravarResumo,
  semChaves,
} from "../scripts/frota/orquestrador/resumo.mjs";

const SHA = "1".repeat(40);
const C = "canariocanariocanari";
const L2 = "lojadoislojadoisloja";
const L3 = "lojatreslojatreslojt";
const L4 = "lojaquatrolojaquatro";

/** As chaves do canário, montadas na hora (nenhum literal de chave no arquivo). */
const PUBLICAVEL = ["sb", "publishable", "AbCdEf0123456789xyz"].join("_");
const PAT = ["sbp", "0123456789abcdef0123456789abcdef"].join("_");
const JWT = [
  ["ey", "JhbGciOiJIUzI1NiJ9"].join(""),
  "eyJyb2xlIjoiYW5vbiJ9",
  "c2lnbmF0dXJh",
].join(".");

function resultadoDividido() {
  return {
    estado: "FROTA_DIVIDIDA",
    sha: SHA,
    emVoo: 5,
    canario: C,
    ensaio: { verde: true, problemas: [] },
    parada: {
      ref: L2,
      estado: "PARADA",
      motivo: "RUN_FALHOU",
      detalhe: "o run 5003 (aplicar) terminou FALHOU",
      comandos: [
        `# ${L2}: PARADA RUN_FALHOU — o run 5003 (aplicar) terminou FALHOU`,
        `gh workflow run aplicar-migrations.yml --repo "BielWeed/ikcous-marketplace" --ref "claude/release" -f "projeto=loja-dois"`,
        "# depois do conserto, rodar a frota de novo: ela continua de onde parou",
      ],
    },
    problemas: [],
    recusadas: [{ ref: "almeidaalmeidaalmeid", motivo: "loja de teste" }],
    lojas: [
      {
        ref: C,
        titulo: "Canario",
        canario: true,
        estado: "PRONTA",
        motivo: null,
        detalhe: null,
        versao: "RELEASE",
        passos: [
          {
            etapa: "conferir",
            workflow: "conferir-banco-da-loja.yml",
            runId: 5001,
            estado: "SUCESSO",
          },
        ],
      },
      {
        ref: L2,
        titulo: "Loja Dois",
        canario: false,
        estado: "PARADA",
        motivo: "RUN_FALHOU",
        detalhe: "o run 5003 (aplicar) terminou FALHOU",
        versao: "PARCIAL",
        passos: [
          {
            etapa: "aplicar",
            workflow: "aplicar-migrations.yml",
            runId: 5003,
            estado: "FALHOU",
          },
        ],
      },
      {
        ref: L3,
        titulo: "Loja Tres",
        canario: false,
        estado: "PARADA",
        motivo: "FROTA_PAROU",
        detalhe: "a frota parou",
        versao: "ANTERIOR",
        passos: [],
      },
      {
        ref: L4,
        titulo: "Loja Quatro",
        canario: false,
        estado: "NAO_ABERTA",
        motivo: null,
        detalhe: null,
        versao: "ANTERIOR",
        passos: [],
      },
    ],
  };
}

function pastas() {
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), "resumo-fora-"));
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "resumo-repo-"));
  return {
    raiz,
    saida: path.join(fora, "release"),
    limpar: () => {
      fs.rmSync(fora, { recursive: true, force: true });
      fs.rmSync(raiz, { recursive: true, force: true });
    },
  };
}

const RETOMADA = `node scripts/frota/orquestrar-release.mjs --sha ${SHA} --deployment dpl_Teste --saida "C:\\saida"`;

Deno.test("grava resumo.json, resumo.md e um loja-<ref>.md por loja, com a versão de cada uma", () => {
  const p = pastas();
  try {
    const r = gravarResumo({
      pasta: p.saida,
      resultado: resultadoDividido(),
      raizDoRepo: p.raiz,
      agora: () => Date.parse("2026-12-01T12:00:00Z"),
      retomada: RETOMADA,
    });
    const nomes = fs.readdirSync(p.saida).sort();
    assertEquals(
      nomes,
      [
        `loja-${C}.md`,
        `loja-${L4}.md`,
        `loja-${L2}.md`,
        `loja-${L3}.md`,
        ARQUIVO_DO_RESUMO_JSON,
        ARQUIVO_DO_RESUMO_MD,
      ].sort(),
    );
    assertEquals(r.arquivos.length, 6);

    const json = JSON.parse(
      fs.readFileSync(path.join(p.saida, ARQUIVO_DO_RESUMO_JSON), "utf8"),
    );
    assertEquals(json.estado, "FROTA_DIVIDIDA");
    assertEquals(json.sha, SHA);
    assertEquals(json.geradoEm, "2026-12-01T12:00:00.000Z");
    assertEquals(json.contagem, { RELEASE: 1, PARCIAL: 1, ANTERIOR: 2 });
    assertEquals(
      json.lojas.map((l) => [l.ref, l.estado, l.versao]),
      [
        [C, "PRONTA", "RELEASE"],
        [L2, "PARADA", "PARCIAL"],
        [L3, "PARADA", "ANTERIOR"],
        [L4, "NAO_ABERTA", "ANTERIOR"],
      ],
    );
    assertEquals(json.parada.comandos.length, 3);
    assertEquals(json.retomada, RETOMADA);

    const md = fs.readFileSync(
      path.join(p.saida, ARQUIVO_DO_RESUMO_MD),
      "utf8",
    );
    assertStringIncludes(md, "FROTA_DIVIDIDA");
    assertStringIncludes(
      md,
      `| Loja Dois | ${L2} | PARADA | PARCIAL | RUN_FALHOU |`,
    );
    assertStringIncludes(md, `| Canario | ${C} | PRONTA | RELEASE |`);
    // o comando de conserto da parada, em texto, e o de rodar de novo
    assertStringIncludes(md, "gh workflow run aplicar-migrations.yml");
    assertStringIncludes(md, RETOMADA);

    const parada = fs.readFileSync(path.join(p.saida, `loja-${L2}.md`), "utf8");
    assertStringIncludes(parada, "PARCIAL");
    assertStringIncludes(parada, "gh workflow run aplicar-migrations.yml");
    assertStringIncludes(parada, "5003");
    // loja que não abriu: o conserto é rodar de novo
    const naoAberta = fs.readFileSync(
      path.join(p.saida, `loja-${L4}.md`),
      "utf8",
    );
    assertStringIncludes(naoAberta, "ANTERIOR");
    assertStringIncludes(naoAberta, RETOMADA);
    assert(!naoAberta.includes("gh workflow run"));
    // a pronta não pede conserto
    const pronta = fs.readFileSync(path.join(p.saida, `loja-${C}.md`), "utf8");
    assertStringIncludes(pronta, "RELEASE");
    assert(!pronta.includes(RETOMADA));
  } finally {
    p.limpar();
  }
});

Deno.test("canário de segredo: nenhuma chave sai em arquivo nenhum, nem vinda do detalhe da parada", () => {
  const p = pastas();
  try {
    const r = resultadoDividido();
    r.parada.detalhe = `resposta ${JWT} com apikey ${PUBLICAVEL}`;
    r.parada.comandos.push(`# token ${PAT}`);
    r.lojas[1].detalhe = `chave ${PUBLICAVEL}`;
    r.lojas[1].passos.push({ etapa: "prova-de-boot", corpo: `Bearer ${JWT}` });
    r.problemas.push(`o token ${PAT} vazou no log`);
    gravarResumo({ pasta: p.saida, resultado: r, raizDoRepo: p.raiz });
    const tudo = fs
      .readdirSync(p.saida)
      .map((n) => fs.readFileSync(path.join(p.saida, n), "utf8"))
      .join("\n");
    for (const marca of [
      "sb_publishable_",
      "sbp_",
      "eyJ",
      PUBLICAVEL,
      PAT,
      JWT,
    ])
      assert(!tudo.includes(marca), `"${marca}" saiu no resumo`);
    assertStringIncludes(tudo, "[chave removida]");
    // o JSON continua JSON depois da troca
    JSON.parse(
      fs.readFileSync(path.join(p.saida, ARQUIVO_DO_RESUMO_JSON), "utf8"),
    );
  } finally {
    p.limpar();
  }
});

Deno.test("semChaves troca as três famílias e deixa o resto como veio", () => {
  assertEquals(
    semChaves(`a ${PUBLICAVEL} b ${PAT} c ${JWT} d`),
    "a [chave removida] b [chave removida] c [chave removida] d",
  );
  assertEquals(semChaves("sem nada de chave"), "sem nada de chave");
});

Deno.test("semChaves troca CADA família que o cabeçalho promete, uma por uma e dentro de uma frase de erro da API (valores inventados, nenhum segredo real)", () => {
  const amostras = {
    "sb_secret_ (chave secreta do Supabase)": "sb_secret_FALSA_00",
    sb_publishable_: "sb_publishable_FALSA_0000_falsa",
    "sbp_ (token de acesso do Supabase)": "sbp_FALSA0000falsa",
    "ghp_ (token pessoal do GitHub)": "ghp_FALSA0000falsa",
    "ghs_ (GITHUB_TOKEN do job)": "ghs_FALSA0000falsa",
    "ghr_ (token de renovação do GitHub)": "ghr_FALSA0000falsa",
    gho_: "gho_FALSA0000falsa",
    ghu_: "ghu_FALSA0000falsa",
    "github_pat_ (token fino do GitHub)": "github_pat_FALSA_0000_falsa",
    "JWT (eyJ…)": "eyJFALSO0000.falso0000.falso0000",
  };
  for (const [familia, chave] of Object.entries(amostras)) {
    assertEquals(semChaves(chave), "[chave removida]", familia);
    const frase = `HTTP 401 da API: {"detalhe":"credencial ${chave} recusada"} (loja x)`;
    const saida = semChaves(frase);
    assert(!saida.includes(chave), `${familia}: a chave saiu em ${saida}`);
    assertEquals(
      saida,
      'HTTP 401 da API: {"detalhe":"credencial [chave removida] recusada"} (loja x)',
      familia,
    );
  }
  // duas chaves de famílias diferentes na mesma linha: as duas somem
  assertEquals(
    semChaves(
      `${amostras["ghs_ (GITHUB_TOKEN do job)"]} e ${amostras["sb_secret_ (chave secreta do Supabase)"]}`,
    ),
    "[chave removida] e [chave removida]",
  );
  // o que parece, mas não é chave, fica como veio
  assertEquals(
    semChaves("github_pat e sb_secret sem sufixo"),
    "github_pat e sb_secret sem sufixo",
  );
});

Deno.test("pasta relativa ou dentro do repositório é recusada, e nada é gravado", () => {
  const p = pastas();
  // relativa e única: se a guarda falhar, a sobra sai no finally
  const relativa = `saida-relativa-${crypto.randomUUID()}`;
  try {
    const casos = [
      relativa,
      p.raiz,
      path.join(p.raiz, "saida"),
      path.join(p.raiz, "a", "..", "b"),
    ];
    if (Deno.build.os === "windows")
      casos.push(path.join(p.raiz.toUpperCase(), "saida"));
    for (const pasta of casos) {
      assertThrows(
        () =>
          gravarResumo({
            pasta,
            resultado: resultadoDividido(),
            raizDoRepo: p.raiz,
          }),
        Error,
        "resumo",
      );
    }
    assertEquals(fs.readdirSync(p.raiz), []);
    assert(!fs.existsSync(relativa));
    // um irmão com nome parecido (".." no começo do nome) não é "dentro"
    exigirPastaForaDoRepo(`${p.raiz}-irmao`, p.raiz);
  } finally {
    fs.rmSync(relativa, { recursive: true, force: true });
    p.limpar();
  }
});

Deno.test("ref fora do formato não vira nome de arquivo: recusa antes de gravar", () => {
  const p = pastas();
  try {
    const r = resultadoDividido();
    r.lojas[2].ref = "../../fora";
    assertThrows(
      () => gravarResumo({ pasta: p.saida, resultado: r, raizDoRepo: p.raiz }),
      Error,
      "ref",
    );
    assert(!fs.existsSync(p.saida) || fs.readdirSync(p.saida).length === 0);
    assertThrows(() => arquivoDaLoja("CANARIO"), Error, "ref");
    assertEquals(arquivoDaLoja(C), `loja-${C}.md`);
  } finally {
    p.limpar();
  }
});

Deno.test("resultado ausente ou sem lojas é uso errado", () => {
  const p = pastas();
  try {
    for (const resultado of [null, {}, { estado: "PRONTA", sha: SHA }])
      assertThrows(
        () => gravarResumo({ pasta: p.saida, resultado, raizDoRepo: p.raiz }),
        Error,
        "resumo",
      );
  } finally {
    p.limpar();
  }
});

Deno.test("rodar duas vezes substitui o resumo inteiro e não deixa temporário", () => {
  const p = pastas();
  try {
    gravarResumo({
      pasta: p.saida,
      resultado: resultadoDividido(),
      raizDoRepo: p.raiz,
    });
    const r = resultadoDividido();
    r.estado = "PRONTA";
    r.parada = null;
    r.lojas = r.lojas.map((l) => ({
      ...l,
      estado: "PRONTA",
      versao: "RELEASE",
      motivo: null,
      detalhe: null,
    }));
    gravarResumo({ pasta: p.saida, resultado: r, raizDoRepo: p.raiz });
    const nomes = fs.readdirSync(p.saida);
    assert(!nomes.some((n) => n.includes(".tmp")), nomes.join(","));
    const json = JSON.parse(
      fs.readFileSync(path.join(p.saida, ARQUIVO_DO_RESUMO_JSON), "utf8"),
    );
    assertEquals(json.estado, "PRONTA");
    assertEquals(json.contagem, { RELEASE: 4, PARCIAL: 0, ANTERIOR: 0 });
    const parada = fs.readFileSync(path.join(p.saida, `loja-${L2}.md`), "utf8");
    assert(!parada.includes("gh workflow run"));
  } finally {
    p.limpar();
  }
});

Deno.test("achado 1: a loja que NÃO é a da parada mas tem disparo a destravar mostra o comando do --resolver dela (antes do rodar de novo), no md dela e no resumo", () => {
  const p = pastas();
  try {
    const r = resultadoDividido();
    const linha = `node scripts/frota/orquestrar-release.mjs --resolver ${L3}#2 --como-foi <rodou|nao-rodou|falhou-corrigido> --motivo "x" --sha ${SHA} --saida "C:\fora"`;
    r.lojas[2] = {
      ...r.lojas[2],
      motivo: "DISPARO_INCERTO",
      resolver: [linha],
    };
    gravarResumo({
      pasta: p.saida,
      resultado: r,
      retomada: "node scripts/frota/orquestrar-release.mjs --sha x",
      raizDoRepo: p.raiz,
    });
    const md = fs.readFileSync(path.join(p.saida, arquivoDaLoja(L3)), "utf8");
    assertStringIncludes(md, linha);
    assert(
      md.indexOf(linha) <
        md.indexOf("node scripts/frota/orquestrar-release.mjs --sha x"),
      "resolver vem antes de rodar de novo",
    );
    const resumo = fs.readFileSync(
      path.join(p.saida, ARQUIVO_DO_RESUMO_MD),
      "utf8",
    );
    assertStringIncludes(resumo, linha);
    // a loja sem nada a destravar segue com o texto de sempre
    const md4 = fs.readFileSync(path.join(p.saida, arquivoDaLoja(L4)), "utf8");
    assert(!md4.includes("--resolver"));
  } finally {
    p.limpar();
  }
});

// ------------- Escala 300 (A4): refsParaGravar O(1) para checkpoints

Deno.test("A4: refsParaGravar: [] grava só resumo.json e resumo.md (2 arquivos), com EM_ANDAMENTO e Rodar de novo", () => {
  const p = pastas();
  try {
    const r = { ...resultadoDividido(), estado: "EM_ANDAMENTO", parada: null };
    const gravado = gravarResumo({
      pasta: p.saida,
      resultado: r,
      retomada: RETOMADA,
      raizDoRepo: p.raiz,
      agora: () => Date.parse("2026-12-03T12:00:00Z"),
      refsParaGravar: [],
    });
    const nomes = fs.readdirSync(p.saida).sort();
    assertEquals(nomes, [ARQUIVO_DO_RESUMO_JSON, ARQUIVO_DO_RESUMO_MD].sort());
    assertEquals(gravado.arquivos.length, 2);
    const md = fs.readFileSync(
      path.join(p.saida, ARQUIVO_DO_RESUMO_MD),
      "utf8",
    );
    assertStringIncludes(md, "**Estado: EM_ANDAMENTO**");
    assertStringIncludes(md, "## Rodar de novo");
    assertStringIncludes(md, RETOMADA);
    const json = JSON.parse(
      fs.readFileSync(path.join(p.saida, ARQUIVO_DO_RESUMO_JSON), "utf8"),
    );
    assertEquals(json.estado, "EM_ANDAMENTO");
    assertEquals(json.lojas.length, 4);
  } finally {
    p.limpar();
  }
});

Deno.test("A4: refsParaGravar: [ref] (e Set / duplicado) grava só 3 arquivos e preserva loja-*.md anteriores", () => {
  const p = pastas();
  try {
    // 1ª loja concluída: grava resumo.json, resumo.md e loja-C.md (3 arquivos)
    const g1 = gravarResumo({
      pasta: p.saida,
      resultado: resultadoDividido(),
      retomada: RETOMADA,
      raizDoRepo: p.raiz,
      refsParaGravar: [C, C],
    });
    assertEquals(g1.arquivos.length, 3);
    assertEquals(
      fs.readdirSync(p.saida).sort(),
      [`loja-${C}.md`, ARQUIVO_DO_RESUMO_JSON, ARQUIVO_DO_RESUMO_MD].sort(),
    );

    // 2ª loja concluída (via Set): grava só 3 arquivos (reaproveita loja-C.md no disco)
    const g2 = gravarResumo({
      pasta: p.saida,
      resultado: resultadoDividido(),
      retomada: RETOMADA,
      raizDoRepo: p.raiz,
      refsParaGravar: new Set([L2]),
    });
    assertEquals(g2.arquivos.length, 3);
    assert(g2.arquivos.some((c) => c.endsWith(`loja-${L2}.md`)));
    assert(!g2.arquivos.some((c) => c.endsWith(`loja-${C}.md`)));
    assertEquals(
      fs.readdirSync(p.saida).sort(),
      [
        `loja-${C}.md`,
        `loja-${L2}.md`,
        ARQUIVO_DO_RESUMO_JSON,
        ARQUIVO_DO_RESUMO_MD,
      ].sort(),
    );
  } finally {
    p.limpar();
  }
});

Deno.test("A4: refsParaGravar inválido (null, texto, ref fora do formato) recusa ANTES de gravar qualquer arquivo", () => {
  for (const invalido of [null, "canario", 42, {}, ["../../fora"], ["CURTO"]]) {
    const p = pastas();
    try {
      assertThrows(
        () =>
          gravarResumo({
            pasta: p.saida,
            resultado: resultadoDividido(),
            raizDoRepo: p.raiz,
            refsParaGravar: invalido,
          }),
        Error,
        "resumo",
        JSON.stringify(invalido),
      );
      assert(
        !fs.existsSync(p.saida) || fs.readdirSync(p.saida).length === 0,
        `gravou com ${JSON.stringify(invalido)}`,
      );
    } finally {
      p.limpar();
    }
  }
});
