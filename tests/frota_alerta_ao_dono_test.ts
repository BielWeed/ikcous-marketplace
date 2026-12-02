// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/**
 * O ALERTA AO DONO (LOTE Q, tarefa Q4, 02/12/2026): quando o disjuntor geral
 * fecha a janela da frota, ou quando sobram lojas em QUARENTENA, o resumo do
 * job (resumo.md e o GITHUB_STEP_SUMMARY) abre com um bloco "ATENÇÃO — precisa
 * de você", em português simples, ANTES de tudo.
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o bloco só existe com disjuntor aberto ou lojas em quarentena, e é a
 *    PRIMEIRA seção do resumo (job e caminho antigo);
 *  - o texto exato de cada causa (mesmo erro em 2 lojas, mais lojas que o
 *    limite, loja protegida, sistêmico, desconhecido, proteção que não decide);
 *  - singular e plural, e a lista que passa de 10 lojas ("… e mais N");
 *  - o conserto de cada loja em quarentena aparece no resumo do job;
 *  - CONTROLE: sem quarentena (chaves ausentes, `[]` e `null`), o resumo é
 *    igual ao de hoje, sem nenhuma palavra nova;
 *  - o alerta sobrevive ao teto de tamanho (GITHUB_STEP_SUMMARY: 1 MiB);
 *  - o código de saída não muda: continua vermelho (1), e o 3 continua vencendo.
 *
 * Nenhuma rede, nenhum disco fora de pastas temporárias.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { montarResumoMd } from "../scripts/frota/frota-no-job.mjs";
import {
  MAXIMO_DE_LOJAS_NO_ALERTA,
  montarAlertaAoDono,
} from "../scripts/frota/orquestrador/alerta-ao-dono.mjs";
import { gravarResumo } from "../scripts/frota/orquestrador/resumo.mjs";
import { CODIGO, codigoDaFrota } from "../scripts/frota/orquestrar-release.mjs";

const SHA = "1".repeat(40);
const TITULO_DO_ALERTA = "## ATENÇÃO — precisa de você";
const RETOMADA = "gh workflow run frota.yml --ref ramo -f sha=abc";
const RUNBOOK = "docs/runbooks/frota-parou-no-meio.md";

function refDe(i) {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `lojasintetica${s}`.padEnd(20, "x").slice(0, 20);
}

const loja = (i, extra = {}) => ({
  ref: refDe(i),
  titulo: `Loja Sintetica ${i}`,
  canario: false,
  estado: "PRONTA",
  motivo: null,
  detalhe: null,
  versao: "RELEASE",
  passos: [],
  ...extra,
});

/** Uma loja que parou, como o frota.mjs a põe em `lojas`. */
const lojaParada = (i, motivo = "RUN_FALHOU", extra = {}) =>
  loja(i, {
    estado: "PARADA",
    motivo,
    detalhe: `detalhe-da-${i}`,
    versao: "ANTERIOR",
    ...extra,
  });

/** Uma entrada de `resultado.quarentena`, como o frota.mjs a monta (comParada). */
const emQuarentena = (i, motivo = "RUN_FALHOU") => ({
  ref: refDe(i),
  estado: "PARADA",
  motivo,
  detalhe: `detalhe-da-${i}`,
  comandos: [`# conserto-da-loja-${i}`, `gh run view ${i}`],
});

const DISJUNTOR = (causa, extra = {}) => ({
  aberto: true,
  causa,
  motivo: `motivo tecnico de ${causa}`,
  ...extra,
});

const FRASES = {
  MESMO_ERRO:
    "o mesmo erro apareceu em 2 ou mais lojas. Isso é sinal de problema geral (da versão nova ou do ambiente), não de uma loja só.",
  PROTEGIDA:
    "parou uma loja protegida (o canário, a IKCOUS ou a Savy). Qualquer falha nelas fecha a frota.",
  SISTEMICO:
    "a falha não é de uma loja só: é de um tipo que atinge a frota inteira (por exemplo o limite de disparos do GitHub ou uma trava da versão).",
  DESCONHECIDO:
    "a falha é de um tipo que o sistema ainda não sabe classificar. Por segurança ele a trata como problema geral.",
  SEGURANCA:
    "a proteção automática não conseguiu decidir com segurança se a falha era só de uma loja. Por segurança a frota parou.",
};

const alerta = (entrada) => {
  const linhas = montarAlertaAoDono({ retomada: RETOMADA, ...entrada });
  return linhas === null ? null : linhas.join("\n");
};

// ------------------------------------------------------------ quando existe

Deno.test("sem disjuntor aberto e sem loja em quarentena não há alerta (nem com as chaves vazias)", () => {
  for (const entrada of [
    {},
    { disjuntorGeral: null, quarentena: [] },
    { disjuntorGeral: undefined, quarentena: undefined },
    { disjuntorGeral: { aberto: false }, quarentena: [] },
    { disjuntorGeral: null, quarentena: "x" },
    { disjuntorGeral: "x", quarentena: null },
    { disjuntorGeral: [], quarentena: {} },
  ]) {
    assertEquals(
      montarAlertaAoDono({ lojas: [loja(1)], ...entrada }),
      null,
      JSON.stringify(entrada),
    );
  }
});

Deno.test("só quarentena (a frota seguiu): o alerta diz quem ficou de lado e que o resto seguiu", () => {
  const t = alerta({
    disjuntorGeral: null,
    quarentena: [emQuarentena(1)],
    lojas: [lojaParada(1), loja(2), loja(3), loja(4)],
  });
  assertEquals(t.split("\n")[0], TITULO_DO_ALERTA);
  assertStringIncludes(t, "**O app novo NÃO foi promovido.**");
  assertStringIncludes(t, "1 loja parou");
  assertStringIncludes(t, refDe(1));
  assertStringIncludes(t, "Loja Sintetica 1");
  assertStringIncludes(t, "RUN_FALHOU");
  assertStringIncludes(
    t,
    "o problema é só dela: o sistema a deixou de lado e seguiu com as outras, porque o número de lojas paradas está dentro do limite.",
  );
  assertStringIncludes(t, "A frota não parou");
  assertStringIncludes(t, "3 lojas terminaram");
  assertStringIncludes(t, RUNBOOK);
  assertStringIncludes(t, RETOMADA);
});

Deno.test("cada causa do disjuntor tem a sua frase, exata, e o motivo técnico vai junto", () => {
  for (const [causa, frase] of Object.entries(FRASES).filter(
    ([c]) => c !== "SEGURANCA",
  )) {
    const t = alerta({
      disjuntorGeral: DISJUNTOR(causa),
      quarentena: [],
      parada: { ref: refDe(5), estado: "PARADA", motivo: "X" },
      lojas: [lojaParada(5), loja(1)],
    });
    assertStringIncludes(t, `**Por quê:** ${frase}`, causa);
    assertStringIncludes(t, `motivo tecnico de ${causa}`, causa);
  }
  for (const causa of ["ENTRADA_INVALIDA", "EXCECAO", "RESPOSTA_TORTA"]) {
    const t = alerta({
      disjuntorGeral: DISJUNTOR(causa),
      quarentena: [],
      parada: { ref: refDe(5), estado: "PARADA", motivo: "X" },
      lojas: [lojaParada(5)],
    });
    assertStringIncludes(t, `**Por quê:** ${FRASES.SEGURANCA}`, causa);
  }
});

Deno.test("causa TETO: diz quantas pararam e qual era o limite; sem os números, a frase continua certa", () => {
  const com = alerta({
    disjuntorGeral: DISJUNTOR("TETO", { locais: 4, teto: 3 }),
    quarentena: [emQuarentena(1), emQuarentena(2), emQuarentena(3)],
    parada: { ref: refDe(4), estado: "PARADA", motivo: "PRAZO" },
    lojas: [1, 2, 3, 4].map((i) => lojaParada(i)),
  });
  assertStringIncludes(
    com,
    "**Por quê:** pararam 4 lojas, mais que o limite de 3. Quando param mais lojas que o limite, o problema deixa de parecer de uma loja só.",
  );
  const sem = alerta({
    disjuntorGeral: DISJUNTOR("TETO"),
    quarentena: [],
    parada: { ref: refDe(4), estado: "PARADA", motivo: "PRAZO" },
    lojas: [lojaParada(4)],
  });
  assertStringIncludes(
    sem,
    "**Por quê:** pararam mais lojas que o limite aceito. Quando param mais lojas que o limite, o problema deixa de parecer de uma loja só.",
  );
});

Deno.test("causa que ninguém conhece (ou ausente): frase de segurança, sem inventar motivo", () => {
  for (const d of [
    { aberto: true, motivo: "texto solto" },
    DISJUNTOR("CAUSA_NOVA"),
    DISJUNTOR(42),
  ]) {
    const t = alerta({
      disjuntorGeral: d,
      quarentena: [],
      parada: { ref: refDe(5), estado: "PARADA", motivo: "X" },
      lojas: [lojaParada(5)],
    });
    assertStringIncludes(t, `**Por quê:** ${FRASES.SEGURANCA}`);
  }
});

Deno.test("disjuntor aberto: diz o que já foi feito (a janela fechou, quantas já estavam prontas, quantas nem abriram, quantas pararam em voo)", () => {
  const t = alerta({
    disjuntorGeral: DISJUNTOR("MESMO_ERRO"),
    quarentena: [emQuarentena(1)],
    parada: { ref: refDe(2), estado: "PARADA", motivo: "RUN_FALHOU" },
    lojas: [
      lojaParada(1),
      lojaParada(2),
      lojaParada(3, "FROTA_PAROU"),
      loja(4),
      loja(5),
      loja(6, { estado: "NAO_ABERTA", motivo: "JANELA", versao: "ANTERIOR" }),
      loja(7, { estado: "NAO_ABERTA", motivo: "JANELA", versao: "ANTERIOR" }),
    ],
  });
  assertStringIncludes(
    t,
    "A frota parou de abrir lojas novas. 2 lojas já tinham terminado com o app novo; 2 nem chegaram a ser abertas e continuam como estavam; 1 que estava em andamento parou no próximo ponto seguro.",
  );
  assertStringIncludes(t, "2 lojas pararam");
  assertStringIncludes(t, refDe(1));
  assertStringIncludes(t, refDe(2));
  // a loja que só parou em voo (FROTA_PAROU) não é "a que quebrou"
  assert(!t.includes(`${refDe(3)}\``), "FROTA_PAROU não entra na lista");
});

Deno.test("singular e plural: 1 loja que parou, 1 pronta, 1 não aberta", () => {
  const um = alerta({
    disjuntorGeral: DISJUNTOR("PROTEGIDA"),
    quarentena: [],
    parada: { ref: refDe(1), estado: "PARADA", motivo: "RUN_FALHOU" },
    lojas: [
      lojaParada(1),
      loja(2),
      loja(3, { estado: "NAO_ABERTA", motivo: "JANELA", versao: "ANTERIOR" }),
    ],
  });
  assertStringIncludes(um, "1 loja parou");
  assertStringIncludes(
    um,
    "1 loja já tinha terminado com o app novo; 1 nem chegou a ser aberta e continua como estava.",
  );
  assert(!um.includes("1 lojas"));
  const dois = alerta({
    disjuntorGeral: DISJUNTOR("MESMO_ERRO"),
    quarentena: [emQuarentena(1)],
    parada: { ref: refDe(2), estado: "PARADA", motivo: "RUN_FALHOU" },
    lojas: [lojaParada(1), lojaParada(2)],
  });
  assertStringIncludes(dois, "2 lojas pararam");
});

Deno.test("mais de 10 lojas: lista as 10 primeiras e diz '… e mais N'; o número no título é o total", () => {
  assertEquals(MAXIMO_DE_LOJAS_NO_ALERTA, 10);
  const n = 14;
  const quarentena = Array.from({ length: n }, (_, k) => emQuarentena(k + 1));
  const t = alerta({
    disjuntorGeral: null,
    quarentena,
    lojas: Array.from({ length: n }, (_, k) => lojaParada(k + 1)),
  });
  assertStringIncludes(t, "14 lojas pararam");
  for (let k = 1; k <= 10; k++) assertStringIncludes(t, refDe(k));
  for (let k = 11; k <= 14; k++)
    assert(!t.includes(refDe(k)), `a loja ${k} passou do corte`);
  assertStringIncludes(t, "… e mais 4");
  // exatamente 10: não há "e mais"
  const dez = alerta({
    disjuntorGeral: null,
    quarentena: quarentena.slice(0, 10),
    lojas: Array.from({ length: 10 }, (_, k) => lojaParada(k + 1)),
  });
  assert(!dez.includes("e mais"));
});

Deno.test("a loja que abriu o disjuntor também é listada, uma vez só, mesmo se aparecer nas duas listas", () => {
  const t = alerta({
    disjuntorGeral: DISJUNTOR("MESMO_ERRO"),
    quarentena: [emQuarentena(1)],
    parada: { ref: refDe(1), estado: "PARADA", motivo: "RUN_FALHOU" },
    lojas: [lojaParada(1)],
  });
  assertStringIncludes(t, "1 loja parou");
  assertEquals(t.split(refDe(1)).length - 1, 1);
});

Deno.test("sem nome da loja no resumo, o ref sozinho basta; texto de fora é escapado pela função recebida", () => {
  const t = montarAlertaAoDono({
    disjuntorGeral: DISJUNTOR("MESMO_ERRO"),
    quarentena: [{ ...emQuarentena(1), detalhe: "<b>oi</b> @dono" }],
    parada: null,
    lojas: [],
    retomada: RETOMADA,
    esc: (x) => String(x).replace(/</g, "&lt;").replace(/@/g, "&#64;"),
  }).join("\n");
  assertStringIncludes(t, refDe(1));
  assertStringIncludes(t, "&lt;b>oi&lt;/b> &#64;dono");
  assert(!t.includes("<b>"));
});

// ------------------------------------------------------------ o resumo do job

function dadosDe(extra = {}) {
  return {
    estado: "FROTA_DIVIDIDA",
    estadoDaFrota: "FROTA_DIVIDIDA",
    codigo: 1,
    sha: SHA,
    emVoo: 5,
    canario: "canariocanariocanari",
    lojas: [lojaParada(1), loja(2), loja(3)],
    parada: null,
    alertas: [],
    janela: null,
    refresco: null,
    resolucoes: [],
    livro: { emAndamento: [], aplicarEmAndamento: [], ilegivel: null },
    retomada: RETOMADA,
    motivoDoJob: null,
    ...extra,
  };
}

Deno.test("resumo do job: o bloco de ATENÇÃO é a PRIMEIRA seção, antes do estado, e o conserto da loja em quarentena é o dela", () => {
  const md = montarResumoMd(
    dadosDe({
      quarentena: [emQuarentena(1)],
      disjuntorGeral: null,
    }),
  );
  const secoes = md.split("\n").filter((l) => l.startsWith("## "));
  assertEquals(secoes[0], TITULO_DO_ALERTA);
  assert(md.indexOf(TITULO_DO_ALERTA) < md.indexOf("**Estado:"));
  assert(md.indexOf(TITULO_DO_ALERTA) < md.indexOf("Lojas:"));
  assertEquals(md.split("\n")[0], "# Frota das lojas — resumo do job");
  // o conserto da loja em quarentena (não o genérico)
  const depois = md.slice(md.indexOf("## Lojas que PARARAM"));
  assertStringIncludes(depois, "# conserto-da-loja-1");
  assertStringIncludes(depois, "Em quarentena: a frota seguiu sem esta loja.");
});

Deno.test("resumo do job: disjuntor aberto sem loja em quarentena (a 1ª parada já abriu) também alerta", () => {
  const md = montarResumoMd(
    dadosDe({
      quarentena: [],
      disjuntorGeral: DISJUNTOR("SISTEMICO"),
      parada: {
        ref: refDe(1),
        estado: "PARADA",
        motivo: "LIMITE",
        detalhe: "d",
        comandos: ["# conserto-da-parada"],
      },
    }),
  );
  assertEquals(
    md.split("\n").filter((l) => l.startsWith("## "))[0],
    TITULO_DO_ALERTA,
  );
  assertStringIncludes(md, FRASES.SISTEMICO);
  // a loja da parada continua com o conserto dela (como hoje)
  assertStringIncludes(md, "# conserto-da-parada");
});

Deno.test("CONTROLE: sem quarentena o resumo do job é o de hoje — chaves ausentes, `[]` e `null` dão o MESMO texto, sem palavra nova", () => {
  const base = montarResumoMd(dadosDe());
  assertEquals(
    montarResumoMd(dadosDe({ quarentena: [], disjuntorGeral: null })),
    base,
  );
  assertEquals(
    montarResumoMd(dadosDe({ quarentena: null, disjuntorGeral: undefined })),
    base,
  );
  for (const palavra of ["ATENÇÃO", "quarentena", "promovido", "runbook"])
    assert(!base.includes(palavra), `palavra nova: ${palavra}`);
  assertEquals(base.split("\n")[0], "# Frota das lojas — resumo do job");
  assertEquals(base.split("\n")[2].startsWith("**Estado:"), true);
});

Deno.test("alerta sobrevive ao teto de tamanho: resumo gigante corta as PRONTA, mas o alerta fica no topo, e até num teto minúsculo", () => {
  const lojas = [
    ...Array.from({ length: 14 }, (_, k) => lojaParada(k + 1)),
    ...Array.from({ length: 400 }, (_, k) => loja(k + 100)),
  ];
  const d = dadosDe({
    lojas,
    quarentena: Array.from({ length: 14 }, (_, k) => emQuarentena(k + 1)),
    disjuntorGeral: DISJUNTOR("TETO", { locais: 14, teto: 3 }),
    parada: { ref: refDe(14), estado: "PARADA", motivo: "RUN_FALHOU" },
  });
  const tam = (t) => new TextEncoder().encode(t).length;
  const cheio = montarResumoMd(d, { limite: 10_000_000 });
  for (const limite of [tam(cheio) - 3000, 6000, 1500]) {
    const md = montarResumoMd(d, { limite });
    assert(tam(md) <= limite, `${tam(md)} > ${limite}`);
    assertEquals(md.split("\n")[2], TITULO_DO_ALERTA, `limite ${limite}`);
  }
  // com o teto padrão de 1 MiB o alerta cabe inteiro e o resto também
  const padrao = montarResumoMd(d);
  assertStringIncludes(padrao, "… e mais 4");
  assert(tam(padrao) < 1024 * 1024);
  // o alerta em si é pequeno (lojas listadas limitadas a 10)
  const soAlerta = montarAlertaAoDono({
    disjuntorGeral: d.disjuntorGeral,
    quarentena: d.quarentena,
    parada: d.parada,
    lojas,
    retomada: RETOMADA,
  }).join("\n");
  assert(tam(soAlerta) < 6000, `alerta com ${tam(soAlerta)} bytes`);
});

// ------------------------------------------------------------ o resumo do caminho antigo

Deno.test("resumo.md do caminho antigo (gravarResumo): o alerta também é a primeira seção; sem quarentena o arquivo não ganha nada", () => {
  const pasta = path.join(
    os.tmpdir(),
    `alerta-resumo-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const resultado = {
    estado: "FROTA_DIVIDIDA",
    sha: SHA,
    emVoo: 3,
    canario: "canariocanariocanari",
    ensaio: { verde: true, problemas: [] },
    parada: {
      ref: refDe(2),
      estado: "PARADA",
      motivo: "RUN_FALHOU",
      detalhe: "d",
      comandos: ["# c"],
    },
    problemas: [],
    recusadas: [],
    lojas: [lojaParada(1), lojaParada(2), loja(3)],
    quarentena: [emQuarentena(1)],
    disjuntorGeral: DISJUNTOR("MESMO_ERRO"),
  };
  try {
    gravarResumo({ pasta, resultado, retomada: RETOMADA });
    const md = fs.readFileSync(path.join(pasta, "resumo.md"), "utf8");
    assertEquals(
      md.split("\n").filter((l) => l.startsWith("## "))[0],
      TITULO_DO_ALERTA,
    );
    assert(md.indexOf(TITULO_DO_ALERTA) < md.indexOf("**Estado:"));
    assertStringIncludes(md, FRASES.MESMO_ERRO);
    // sem as chaves: igual a hoje
    const sem = path.join(pasta, "sem");
    const { quarentena: _q, disjuntorGeral: _d, ...hoje } = resultado;
    gravarResumo({ pasta: sem, resultado: hoje, retomada: RETOMADA });
    const mdSem = fs.readFileSync(path.join(sem, "resumo.md"), "utf8");
    assert(!mdSem.includes("ATENÇÃO"));
    assert(!mdSem.includes("quarentena"));
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------ o código de saída

Deno.test("código de saída: loja em quarentena = FROTA_DIVIDIDA = 1 (vermelho, o e-mail do GitHub avisa); o 3 continua vencendo; PRONTA sem quarentena continua 0", () => {
  const dividida = {
    estado: "FROTA_DIVIDIDA",
    parada: null,
    lojas: [lojaParada(1)],
    quarentena: [emQuarentena(1)],
    disjuntorGeral: null,
  };
  assertEquals(codigoDaFrota(dividida, []), CODIGO.PARADA);
  assertEquals(CODIGO.PARADA, 1);
  // o 3 (disparo sem desfecho) continua vencendo
  assertEquals(codigoDaFrota(dividida, [{ id: "x" }]), CODIGO.INCERTO);
  // estado incoerente (PRONTA com loja em quarentena) NUNCA sai verde
  assertEquals(
    codigoDaFrota({ ...dividida, estado: "PRONTA" }, []),
    CODIGO.PARADA,
  );
  // controle: sem quarentena, igual a hoje
  assertEquals(
    codigoDaFrota({ estado: "PRONTA", lojas: [loja(1)] }, []),
    CODIGO.PRONTA,
  );
  assertEquals(
    codigoDaFrota({ estado: "PRONTA", lojas: [], quarentena: [] }, []),
    CODIGO.PRONTA,
  );
  assertEquals(
    codigoDaFrota({ estado: "PAUSA_POS_CANARIO", lojas: [] }, []),
    CODIGO.PAUSA_POS_CANARIO,
  );
});
