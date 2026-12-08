// @ts-nocheck
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T2: o AVISO
 * (`scripts/ci/vigia-de-gasto/avisar.mjs`), que abre UMA issue quando o vigia
 * fica vermelho e só volta a comentar quando o quadro piora mais de 25% (ou muda
 * de natureza). Sem rede e sem o GitHub CLI de verdade: o `gh` é um dublê que
 * anota cada chamada.
 *
 * O que é medido:
 *  - a gravidade de cada alarme vermelho (chaves, que SÓ saem daqui cifradas) e o
 *    marcador público da issue: os TIPOS e o texto cifrado, nunca valor nem ref;
 *  - a regra dos 25%: estrita (1,25 vezes exato NÃO é piora), alarme de outro tipo
 *    é piora; quem compara é a coleta (tem a chave) e o aviso recebe `piorou`;
 *    sem issue aberta SEMPRE abre; marcador ausente ou torto vale "nada avisado";
 *  - só vale marcador escrito pelo GitHub Actions: comentário de outra pessoa com
 *    um marcador enorme não pode calar o vigia (silêncio nunca vale como "tudo
 *    bem");
 *  - o `gh` roda com argumentos separados (sem shell) e o corpo vai por stdin;
 *  - o login a mencionar é validado, e o texto cortado ainda termina no marcador.
 *
 * ESTRUTURA: casos nomeados que recebem o módulo; os MUTANTES (cópia com um
 * defeito plantado) rodam o caso que TEM de reprovar.
 */
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertNotMatch,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const PASTA = join(RAIZ, "scripts/ci/vigia-de-gasto");
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const { avaliar } = await import(toFileUrl(join(PASTA, "regras.mjs")).href);

const GB = 1e9;
const A = "aaaaaaaaaaaaaaaaaaaa";
const BOT = "github-actions";
const MICRO = {
  tipo: "compute_instance",
  id: "ci_micro",
  nome: "Micro",
  preco: null,
};

const dias = (de, ate, lojas) => {
  const out = {};
  let ms = Date.parse(`${de}T00:00:00Z`);
  const fim = Date.parse(`${ate}T00:00:00Z`);
  for (; ms <= fim; ms += 86400000) {
    out[new Date(ms).toISOString().slice(0, 10)] = { lojas: lojas() };
  }
  return out;
};
const reg = (sem = 0, com = 0, funcoes = 0) => ({
  bytesSemCache: sem,
  bytesComCache: com,
  funcoes,
});
/** Dezembro inteiro, hoje 01/01/2027, com o último dia trocado por `ultimoDia`. */
function dezembro({ ultimoDia, adicionais, falhas = [] } = {}) {
  const estado = {
    dias: dias("2026-12-01", "2026-12-31", () => ({ [A]: reg() })),
  };
  if (ultimoDia) estado.dias["2026-12-31"] = { lojas: ultimoDia };
  return {
    hoje: "2027-01-01",
    estado,
    projetos: [{ ref: A }],
    adicionais: adicionais ?? { [A]: [MICRO] },
    falhas,
  };
}
const funcoesParaUsd = (usd) => 2_000_000 + Math.round((usd / 2) * 1_000_000);

const issue = ({
  numero = 7,
  corpo = "texto",
  autor = BOT,
  comentarios = [],
} = {}) => ({ numero, corpo, autor, comentarios });

const CASOS = [];
const caso = (nome, fn) => CASOS.push([nome, fn]);

// ---------- a gravidade e o marcador ----------

caso(
  "chaves: a gravidade de cada alarme vermelho, e o amarelo não entra",
  (m) => {
    // dinheiro vermelho + pico + adicional + cego, tudo junto
    const e = dezembro({
      ultimoDia: { [A]: reg(30 * GB, 0, funcoesParaUsd(5)) },
      adicionais: { [A]: [{ ...MICRO, tipo: "ipv4", id: "ipv4_default" }] },
      falhas: [{ ref: A, etapa: "logs", status: 503 }],
    });
    const r = avaliar(e);
    const chaves = m.avisar.chavesDoAlarme(r);
    assertEquals(Object.keys(chaves).sort(), [
      `adicional-${A}`,
      "cego",
      "dinheiro",
      "ritmo-pico",
    ]);
    assertEquals(
      chaves.dinheiro,
      r.alarmes.find((a) => a.regra === "dinheiro").extraUsd,
    );
    assertEquals(chaves["ritmo-pico"], 30);
    assertEquals(chaves[`adicional-${A}`], 1);
    assertEquals(chaves.cego, 1);
    // amarelo (US$ 1,50 de 2 por loja: mais da metade, menos que o limite) não gera chave
    const amarelo = avaliar(
      dezembro({ ultimoDia: { [A]: reg(0, 0, funcoesParaUsd(1.5)) } }),
    );
    assertEquals(amarelo.veredito, "amarelo");
    assertEquals(m.avisar.chavesDoAlarme(amarelo), {});
    // verde: nada
    assertEquals(m.avisar.chavesDoAlarme(avaliar(dezembro())), {});
    // o histórico que não abriu é um alarme de natureza própria: comenta mesmo
    // com uma issue de "cego" já aberta
    assertEquals(
      m.avisar.chavesDoAlarme(avaliar({ ...dezembro(), estado: null })),
      { cego: 1, "cego-historico": 1 },
    );
    // os TIPOS são o que pode aparecer em público: sem ref e sem repetição
    assertEquals(m.avisar.tiposDoAlarme(r), [
      "dinheiro",
      "ritmo",
      "adicional",
      "cego",
    ]);
    assertEquals(m.avisar.tiposDoAlarme(amarelo), []);
    // projeção também tem a sua chave
    const proj = {
      alarmes: [
        {
          regra: "ritmo",
          motivo: "projecao",
          nivel: "vermelho",
          extraProjetadoUsd: 3,
        },
      ],
    };
    assertEquals(m.avisar.chavesDoAlarme(proj), { "ritmo-projecao": 3 });
  },
);
caso("marcador: vai no fim do texto e o mais recente vence", (m) => {
  const { marcador, avisadoNaIssue } = m.avisar;
  assertEquals(
    marcador(["dinheiro"], "QUJD"),
    '<!-- vigia-de-gasto {"tipos":["dinheiro"],"cofre":"QUJD"} -->',
  );
  assertEquals(
    marcador(["cego"], null),
    '<!-- vigia-de-gasto {"tipos":["cego"]} -->',
  );
  const i = issue({
    corpo: `aviso\n\n${marcador(["dinheiro"], "QUJD")}\n`,
    comentarios: [
      {
        corpo: `de novo\n${marcador(["dinheiro", "cego"], "REVG")}`,
        autor: BOT,
      },
      { corpo: "uma conversa sem marcador", autor: BOT },
    ],
  });
  assertEquals(avisadoNaIssue(i), {
    tipos: ["dinheiro", "cego"],
    cofre: "REVG",
  });
  // só o corpo, e marcador sem texto cifrado (o aviso fixo de vigia cego)
  assertEquals(avisadoNaIssue(issue({ corpo: marcador(["cego"], null) })), {
    tipos: ["cego"],
    cofre: null,
  });
  // sem nenhum marcador
  assertEquals(avisadoNaIssue(issue()), null);
  assertEquals(avisadoNaIssue(issue({ comentarios: undefined })), null);
});
caso(
  "marcador: só vale o escrito pelo GitHub Actions (comentário de gente não cala o vigia)",
  (m) => {
    const { marcador, avisadoNaIssue } = m.avisar;
    const falso = marcador(["dinheiro", "ritmo", "adicional", "cego"], "WFla");
    const i = issue({
      corpo: marcador(["dinheiro"], "QUJD"),
      comentarios: [
        { corpo: falso, autor: "alguem-com-acesso" },
        { corpo: falso, autor: undefined },
      ],
    });
    assertEquals(avisadoNaIssue(i), { tipos: ["dinheiro"], cofre: "QUJD" });
    for (const autor of [
      "github-actions",
      "github-actions[bot]",
      "app/github-actions",
    ]) {
      assertEquals(
        avisadoNaIssue(issue({ corpo: marcador(["cego"], null), autor })),
        { tipos: ["cego"], cofre: null },
        autor,
      );
    }
    // inclusive o corpo de issue aberta por gente
    for (const autor of [
      "alguem",
      "github-actions-fake",
      "xgithub-actions",
      "",
      null,
      42,
    ]) {
      assertEquals(
        avisadoNaIssue(issue({ corpo: marcador(["cego"], null), autor })),
        null,
        String(autor),
      );
    }
  },
);
caso("marcador: torto ou fora do formato vale como nada avisado", (m) => {
  const { avisadoNaIssue } = m.avisar;
  const com = (texto) => avisadoNaIssue(issue({ corpo: texto }));
  for (const ruim of [
    "<!-- vigia-de-gasto {nao json} -->",
    '<!-- vigia-de-gasto {"tipos":{}} -->',
    '<!-- vigia-de-gasto {"tipos":["outro"]} -->',
    '<!-- vigia-de-gasto {"tipos":["cego"],"cofre":3} -->',
    '<!-- vigia-de-gasto {"tipos":["cego"],"cofre":"nao base64!"} -->',
    // o formato antigo, com valores em claro
    '<!-- vigia-de-gasto {"chaves":{"cego":1}} -->',
    "<!-- vigia-de-gasto -->",
    undefined,
    null,
    42,
  ]) {
    assertEquals(com(ruim), null, String(ruim));
  }
  const duplo = `<!-- vigia-de-gasto {"tipos":["cego"]} -->\n<!-- vigia-de-gasto {lixo} -->`;
  assertEquals(
    com(duplo),
    null,
    "o último marcador do texto é o que vale; torto = nada",
  );
});

// ---------- a regra dos 25% ----------

caso(
  "piora: mais de 25% acima do último aviso, estrito (1,25x exato não é piora)",
  (m) => {
    const { piorou } = m.avisar;
    assertEquals(piorou({ dinheiro: 100 }, { dinheiro: 100 }), false);
    assertEquals(
      piorou({ dinheiro: 125 }, { dinheiro: 100 }),
      false,
      "1,25x exato",
    );
    assertEquals(piorou({ dinheiro: 125.01 }, { dinheiro: 100 }), true);
    assertEquals(
      piorou({ dinheiro: 90 }, { dinheiro: 100 }),
      false,
      "melhorou",
    );
    // alarme de outro tipo é piora, mesmo pequeno
    assertEquals(piorou({ dinheiro: 100, cego: 1 }, { dinheiro: 100 }), true);
    // sem nada avisado antes: qualquer chave é piora
    assertEquals(piorou({ cego: 1 }, {}), true);
    // valor anterior zero: qualquer positivo é piora, zero não
    assertEquals(piorou({ dinheiro: 0.01 }, { dinheiro: 0 }), true);
    assertEquals(piorou({ dinheiro: 0 }, { dinheiro: 0 }), false);
    // basta UMA chave piorar
    assertEquals(
      piorou(
        { dinheiro: 100, "ritmo-pico": 51 },
        { dinheiro: 100, "ritmo-pico": 40 },
      ),
      true,
    );
    assertEquals(m.avisar.FATOR_DE_PIORA, 1.25);
  },
);
caso("decisão: nada, abrir ou comentar", (m) => {
  const { decidirAviso, marcador } = m.avisar;
  const decidir = (tipos, piorou, issueAberta) =>
    decidirAviso({ tipos, piorou, issueAberta });
  // nada vermelho: nada, com ou sem issue aberta
  assertEquals(decidir([], true, null), { acao: "nada" });
  assertEquals(decidir([], true, issue()), { acao: "nada" });
  // vermelho e nenhuma issue aberta: SEMPRE abre (issue fechada à mão incluída)
  assertEquals(decidir(["cego"], false, null), { acao: "abrir" });
  assertEquals(decidir(["cego"], true, null), { acao: "abrir" });
  // issue aberta sem marcador (ou de outro autor): comenta (errar para o lado de avisar)
  assertEquals(decidir(["cego"], false, issue({ numero: 9 })), {
    acao: "comentar",
    numero: 9,
  });
  const aberta = issue({ numero: 9, corpo: marcador(["dinheiro"], "QUJD") });
  // mesmo tipo e a coleta não viu piora: nada
  assertEquals(decidir(["dinheiro"], false, aberta), { acao: "nada" });
  // a coleta viu piora: comenta na MESMA issue
  assertEquals(decidir(["dinheiro"], true, aberta), {
    acao: "comentar",
    numero: 9,
  });
  // alarme de natureza nova: comenta mesmo sem a coleta dizer
  assertEquals(decidir(["dinheiro", "cego"], false, aberta), {
    acao: "comentar",
    numero: 9,
  });
  // marcador falsificado por gente não faz o vigia calar
  const falsa = issue({
    numero: 9,
    corpo: marcador(["dinheiro"], "QUJD"),
    comentarios: [{ corpo: marcador(["cego"], null), autor: "intruso" }],
  });
  assertEquals(decidir(["cego"], false, falsa), {
    acao: "comentar",
    numero: 9,
  });
});

// ---------- o texto da issue e do comentário ----------

caso(
  "texto: menção ao dono só com login válido, marcador sempre no fim e sem valores",
  (m) => {
    const { corpoDaIssueNova, corpoDoComentario, avisadoNaIssue } = m.avisar;
    const marca = { tipos: ["dinheiro"], cofre: "QUJD" };
    const nova = corpoDaIssueNova({
      corpo: "O vigia soou.",
      ...marca,
      dono: "BielWeed",
    });
    assert(nova.startsWith("@BielWeed O vigia soou."));
    assertStringIncludes(
      nova.trimEnd().split("\n").at(-1),
      "<!-- vigia-de-gasto",
    );
    assertEquals(avisadoNaIssue(issue({ corpo: nova })), marca);
    for (const dono of [
      undefined,
      null,
      "",
      "a b",
      "@x",
      "x\ny",
      "<b>",
      "a".repeat(40),
      "-",
      "x;y",
    ]) {
      const n = corpoDaIssueNova({ corpo: "O vigia soou.", ...marca, dono });
      assertNotMatch(n, /@/, String(dono));
      assert(n.startsWith("O vigia soou."));
    }
    const comentario = corpoDoComentario({ corpo: "Novo quadro.", ...marca });
    assertStringIncludes(comentario, "O vigia soou de novo");
    assertStringIncludes(comentario, "Novo quadro.");
    // o texto fixo do comentário não carrega número nenhum
    assertNotMatch(comentario.split("<!--")[0], /\d/);
    assertEquals(avisadoNaIssue(issue({ corpo: comentario })), marca);
  },
);
caso(
  "texto: o que passa do limite da issue é cortado e o marcador continua no fim",
  (m) => {
    const { corpoDaIssueNova, corpoDoComentario, avisadoNaIssue } = m.avisar;
    const grande = "x".repeat(200_000);
    const marca = { tipos: ["cego"], cofre: "Q".repeat(40_000) };
    for (const texto of [
      corpoDaIssueNova({ corpo: grande, ...marca, dono: "BielWeed" }),
      corpoDoComentario({ corpo: grande, ...marca }),
    ]) {
      assert(texto.length < 65_536, `${texto.length}`);
      assertEquals(avisadoNaIssue(issue({ corpo: texto })), marca);
      assertStringIncludes(texto, "texto cortado");
    }
  },
);

// ---------- o arquivo de aviso ----------

caso("aviso.json: leitura estrita", (m) => {
  const { lerAviso } = m.avisar;
  const bom = {
    versao: 2,
    veredito: "vermelho",
    titulo: "t",
    corpo: "c",
    tipos: ["cego"],
    piorou: false,
    cofre: "QUJD",
  };
  assertEquals(lerAviso(JSON.stringify(bom)).erro, undefined);
  assertEquals(
    lerAviso(JSON.stringify({ ...bom, corpo: null, tipos: [], cofre: null }))
      .erro,
    undefined,
  );
  for (const ruim of [
    "",
    "{",
    "null",
    "[]",
    JSON.stringify({ ...bom, versao: 1 }),
    JSON.stringify({ ...bom, titulo: 3 }),
    JSON.stringify({ ...bom, corpo: 3 }),
    JSON.stringify({ ...bom, tipos: {} }),
    JSON.stringify({ ...bom, tipos: ["outro"] }),
    JSON.stringify({ ...bom, piorou: "sim" }),
    JSON.stringify({ ...bom, cofre: 3 }),
    JSON.stringify({ ...bom, cofre: "x -->\n@alguem" }),
  ]) {
    assert(typeof lerAviso(ruim).erro === "string", ruim);
  }
});

// ---------- executar o aviso com um gh de mentira ----------

/** Um `gh` falso: anota cada chamada e responde a lista de issues pedida. */
function ghFalso(listaDeIssues) {
  const chamadas = [];
  const gh = (args, entrada) => {
    chamadas.push({ args, entrada });
    if (args[0] === "issue" && args[1] === "list") {
      return Promise.resolve(JSON.stringify(listaDeIssues));
    }
    return Promise.resolve("");
  };
  return { gh, chamadas };
}
const aviso = (extra = {}) => ({
  versao: 2,
  veredito: "vermelho",
  titulo: "Supabase: o vigia de gasto ficou cego",
  corpo: "Corpo do aviso.",
  tipos: ["cego"],
  piorou: false,
  cofre: "QUJD",
  ...extra,
});
const daIssue = ({ corpo, comentarios = [], numero = 12 }) => ({
  number: numero,
  body: corpo,
  author: { login: BOT },
  comments: comentarios.map((c) => ({ body: c, author: { login: BOT } })),
});
const REPO = "dono/repositorio";

caso(
  "executar: sem issue aberta abre uma, com rótulo, corpo por stdin e sem shell",
  async (m) => {
    const { gh, chamadas } = ghFalso([]);
    const r = await m.avisar.avisar({
      aviso: aviso(),
      gh,
      repo: REPO,
      dono: "BielWeed",
    });
    assertEquals(r.acao, "abrir");
    assertEquals(
      chamadas.map((c) => c.args.slice(0, 2).join(" ")),
      ["label create", "issue list", "issue create"],
    );
    const cria = chamadas[2];
    // cada valor é UM argumento (nada de string de shell) e o corpo vai por stdin
    assertEquals(cria.args, [
      "issue",
      "create",
      "--repo",
      REPO,
      "--title",
      "Supabase: o vigia de gasto ficou cego",
      "--label",
      "vigia-de-gasto",
      "--body-file",
      "-",
    ]);
    assert(cria.entrada.startsWith("@BielWeed Corpo do aviso."));
    assertStringIncludes(
      cria.entrada,
      '<!-- vigia-de-gasto {"tipos":["cego"],"cofre":"QUJD"} -->',
    );
    // o rótulo é criado idempotente (--force) antes de listar
    assert(chamadas[0].args.includes("--force"));
    assert(
      chamadas[1].args.includes("--label") && chamadas[1].args.includes("open"),
    );
  },
);
caso(
  "executar: issue aberta e quadro igual não faz nada além de olhar",
  async (m) => {
    const aberta = daIssue({
      corpo: `x\n${m.avisar.marcador(["cego"], "QUJD")}`,
    });
    const { gh, chamadas } = ghFalso([aberta]);
    const r = await m.avisar.avisar({
      aviso: aviso(),
      gh,
      repo: REPO,
      dono: "BielWeed",
    });
    assertEquals(r.acao, "nada");
    assertEquals(
      chamadas.map((c) => c.args.slice(0, 2).join(" ")),
      ["label create", "issue list"],
    );
  },
);
caso(
  "executar: com piora comenta na issue aberta, sem abrir outra",
  async (m) => {
    const aberta = daIssue({
      corpo: `x\n${m.avisar.marcador(["cego"], "QUJD")}`,
      numero: 31,
    });
    const { gh, chamadas } = ghFalso([aberta]);
    const r = await m.avisar.avisar({
      aviso: aviso({ piorou: true, cofre: "REVG" }),
      gh,
      repo: REPO,
      dono: "BielWeed",
    });
    assertEquals(r, { acao: "comentar", numero: 31 });
    const comenta = chamadas.at(-1);
    assertEquals(comenta.args, [
      "issue",
      "comment",
      "31",
      "--repo",
      REPO,
      "--body-file",
      "-",
    ]);
    assertStringIncludes(comenta.entrada, "O vigia soou de novo");
    assertStringIncludes(comenta.entrada, '"cofre":"REVG"');
    assert(
      !chamadas.some((c) => c.args[1] === "create" && c.args[0] === "issue"),
    );
  },
);
caso("executar: verde ou sem corpo não chama o gh nenhuma vez", async (m) => {
  for (const a of [
    aviso({ tipos: [] }),
    aviso({ corpo: null }),
    aviso({ corpo: null, tipos: [] }),
  ]) {
    const { gh, chamadas } = ghFalso([]);
    const r = await m.avisar.avisar({
      aviso: a,
      gh,
      repo: REPO,
      dono: "BielWeed",
    });
    assertEquals(r.acao, "nada");
    assertEquals(chamadas.length, 0);
  }
});
caso(
  "executar: erro do gh sobe (o passo falha, nunca fica calado)",
  async (m) => {
    const gh = () => Promise.reject(new Error("falhou"));
    let subiu = false;
    try {
      await m.avisar.avisar({ aviso: aviso(), gh, repo: REPO, dono: "x" });
    } catch {
      subiu = true;
    }
    assert(subiu);
  },
);
caso(
  "programa: sem argumento, sem repositório ou com aviso torto sai 1",
  async (m) => {
    const dir = Deno.makeTempDirSync({ prefix: "vigia-avisar-" });
    try {
      const ruim = join(dir, "ruim.json");
      Deno.writeTextFileSync(ruim, "{ nao json");
      const bom = join(dir, "bom.json");
      Deno.writeTextFileSync(
        bom,
        JSON.stringify({
          versao: 2,
          veredito: "verde",
          titulo: "t",
          corpo: null,
          tipos: [],
          piorou: false,
          cofre: null,
        }),
      );
      const env = { GITHUB_REPOSITORY: REPO };
      assertEquals(await m.avisar.main(["node", "avisar.mjs"], env), 1);
      assertEquals(await m.avisar.main(["node", "avisar.mjs", bom], {}), 1);
      assertEquals(
        await m.avisar.main(["node", "avisar.mjs", bom], {
          GITHUB_REPOSITORY: "sem barra",
        }),
        1,
      );
      assertEquals(await m.avisar.main(["node", "avisar.mjs", ruim], env), 1);
      // verde: não chama o gh e sai 0
      assertEquals(await m.avisar.main(["node", "avisar.mjs", bom], env), 0);
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  },
);

caso(
  "programa: sem aviso.json (a coleta quebrou antes de gravá-lo) abre a issue do vigia cego, com texto fixo",
  async (m) => {
    const dir = Deno.makeTempDirSync({ prefix: "vigia-avisar-cego-" });
    try {
      const env = { GITHUB_REPOSITORY: REPO, VIGIA_DONO: "BielWeed" };
      const ausente = join(dir, "nao-existe", "aviso.json");
      const { gh, chamadas } = ghFalso([]);
      assertEquals(
        await m.avisar.main(["node", "avisar.mjs", ausente], env, gh),
        0,
      );
      const cria = chamadas.find(
        (c) => c.args[0] === "issue" && c.args[1] === "create",
      );
      assert(cria, "tem de abrir a issue do vigia cego");
      assert(
        cria.args.includes("Supabase: o vigia de gasto ficou cego"),
        "o título é o do vigia cego (mesma issue de sempre)",
      );
      assertStringIncludes(cria.entrada, "vigia de gasto ficou cego");
      assertStringIncludes(cria.entrada, 'organização "IKCOUS Lojas"');
      assertStringIncludes(cria.entrada, '{"tipos":["cego"]}');
      // o texto fixo é um aviso válido: o mesmo formato que a coleta grava
      assertEquals(
        typeof m.avisar.lerAviso(JSON.stringify(m.avisar.AVISO_DE_CEGUEIRA))
          .aviso,
        "object",
      );

      // com issue do cego já aberta, o texto fixo não repete o aviso
      const aberta = daIssue({
        corpo: `x\n\n${m.avisar.marcador(["cego"], "QUJD")}\n`,
      });
      const outra = ghFalso([aberta]);
      assertEquals(
        await m.avisar.main(["node", "avisar.mjs", ausente], env, outra.gh),
        0,
      );
      assert(
        !outra.chamadas.some(
          (c) => c.args[0] === "issue" && c.args[1] !== "list",
        ),
        "não abre nem comenta de novo",
      );
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  },
);
caso(
  "programa: aviso.json que existe mas está torto continua sendo erro (só o ARQUIVO AUSENTE vira cego)",
  async (m) => {
    const dir = Deno.makeTempDirSync({ prefix: "vigia-avisar-torto-" });
    try {
      const torto = join(dir, "aviso.json");
      Deno.writeTextFileSync(torto, "{ nao json");
      const { gh, chamadas } = ghFalso([]);
      assertEquals(
        await m.avisar.main(
          ["node", "avisar.mjs", torto],
          { GITHUB_REPOSITORY: REPO },
          gh,
        ),
        1,
      );
      assertEquals(chamadas.length, 0);
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  },
);

// ---------- o módulo de verdade ----------

async function carregar(dir) {
  return { avisar: await import(toFileUrl(join(dir, "avisar.mjs")).href) };
}
const real = await carregar(PASTA);

for (const [nome, fn] of CASOS) {
  Deno.test(`vigia de gasto, aviso: ${nome}`, SEM_SANITIZAR, () => fn(real));
}

// ---------- mutantes ----------

async function carregarMutante(velho, novo, nome) {
  const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-aviso-mutante-" });
  for (const e of Deno.readDirSync(PASTA)) {
    if (e.isFile && e.name.endsWith(".mjs")) {
      Deno.copyFileSync(join(PASTA, e.name), join(dir, e.name));
    }
  }
  const caminho = join(dir, "avisar.mjs");
  const src = Deno.readTextFileSync(caminho);
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez`,
  );
  Deno.writeTextFileSync(caminho, src.replace(velho, novo));
  return await carregar(dir);
}

/** [nome, trecho original, trecho mutado, caso que TEM de reprovar] */
const MUTANTES: Array<[string, string, string, string]> = [
  [
    "piora com >= (1,25x exato passa a ser piora)",
    "valor > anteriores[chave] * FATOR_DE_PIORA",
    "valor >= anteriores[chave] * FATOR_DE_PIORA",
    "piora: mais de 25% acima do último aviso, estrito (1,25x exato não é piora)",
  ],
  [
    "fator de piora de 50% em vez de 25%",
    "export const FATOR_DE_PIORA = 1.25;",
    "export const FATOR_DE_PIORA = 1.5;",
    "piora: mais de 25% acima do último aviso, estrito (1,25x exato não é piora)",
  ],
  [
    "alarme de outro tipo deixa de ser piora",
    "if (!Object.hasOwn(anteriores, chave)) return true;",
    "",
    "piora: mais de 25% acima do último aviso, estrito (1,25x exato não é piora)",
  ],
  [
    "a piora vista pela coleta é ignorada",
    "if (houvePiora || tipos.some((t) => !ditos.includes(t))) {",
    "if (tipos.some((t) => !ditos.includes(t))) {",
    "decisão: nada, abrir ou comentar",
  ],
  [
    "alarme de natureza nova deixa de comentar",
    "if (houvePiora || tipos.some((t) => !ditos.includes(t))) {",
    "if (houvePiora) {",
    "decisão: nada, abrir ou comentar",
  ],
  [
    "qualquer autor vale para o marcador",
    "!RE_AUTOR_DO_ACTIONS.test(t.autor)",
    "false",
    "marcador: só vale o escrito pelo GitHub Actions (comentário de gente não cala o vigia)",
  ],
  [
    "o marcador mais ANTIGO vence",
    "if (achadas) atual = achadas;",
    "if (achadas && atual === null) atual = achadas;",
    "marcador: vai no fim do texto e o mais recente vence",
  ],
  [
    "marcador com tipo desconhecido aceito",
    "bruto.tipos.every((t) => TIPOS.includes(t))",
    "true",
    "marcador: torto ou fora do formato vale como nada avisado",
  ],
  [
    "marcador com texto cifrado fora do formato aceito",
    "if (cofre !== null && !ehCofre(cofre)) return null;",
    "",
    "marcador: torto ou fora do formato vale como nada avisado",
  ],
  [
    "sem alarme vermelho ainda abre issue",
    'if (tipos.length === 0) return { acao: "nada" };',
    "",
    "decisão: nada, abrir ou comentar",
  ],
  [
    "issue aberta ignorada (abre outra todo dia)",
    'if (!issueAberta) return { acao: "abrir" };',
    'if (true) return { acao: "abrir" };',
    "decisão: nada, abrir ou comentar",
  ],
  [
    "sem marcador vale como já avisado",
    "const ditos = avisadoNaIssue(issueAberta)?.tipos ?? [];",
    "const ditos = avisadoNaIssue(issueAberta)?.tipos ?? TIPOS;",
    "decisão: nada, abrir ou comentar",
  ],
  [
    "amarelo entra nas chaves",
    'if (a.nivel !== "vermelho") continue;',
    "",
    "chaves: a gravidade de cada alarme vermelho, e o amarelo não entra",
  ],
  [
    "login do dono sem validação",
    'RE_LOGIN.test(dono ?? "") ? `@${dono} ` : ""',
    'dono ? `@${dono} ` : ""',
    "texto: menção ao dono só com login válido, marcador sempre no fim e sem valores",
  ],
  [
    "texto sem corte",
    "texto.length <= limite",
    "true",
    "texto: o que passa do limite da issue é cortado e o marcador continua no fim",
  ],
  [
    "o marcador some da issue nova",
    "return comMarcador(`${mencao}${corpo}`, tipos, cofre);",
    "return `${mencao}${corpo}\\n`;",
    "texto: menção ao dono só com login válido, marcador sempre no fim e sem valores",
  ],
  [
    "o rótulo é criado sem --force (quebra se já existe)",
    '    "--force",\n',
    "",
    "executar: sem issue aberta abre uma, com rótulo, corpo por stdin e sem shell",
  ],
  [
    "o corpo da issue vai no argumento e não no stdin",
    '        "--body-file",\n        "-",\n      ],\n      corpoDaIssueNova',
    '        "--body",\n        "x",\n      ],\n      corpoDaIssueNova',
    "executar: sem issue aberta abre uma, com rótulo, corpo por stdin e sem shell",
  ],
  [
    "o comentário vai para outra issue",
    "String(decisao.numero),",
    "String(decisao.numero + 1),",
    "executar: com piora comenta na issue aberta, sem abrir outra",
  ],
  [
    "aviso verde ainda chama o gh",
    "if (aviso.tipos.length === 0 || aviso.corpo === null) {",
    "if (false) {",
    "executar: verde ou sem corpo não chama o gh nenhuma vez",
  ],
  [
    "aviso com texto cifrado fora do formato aceito",
    "(bruto.cofre !== null && !ehCofre(bruto.cofre))",
    "false",
    "aviso.json: leitura estrita",
  ],
  [
    "arquivo ausente deixa de virar o aviso de vigia cego",
    "const lido = existsSync(caminho)",
    "const lido = true",
    "programa: sem aviso.json (a coleta quebrou antes de gravá-lo) abre a issue do vigia cego, com texto fixo",
  ],
  [
    "aviso.json torto passa a virar vigia cego em vez de erro",
    '? lerAviso(readFileSync(caminho, "utf8"))',
    '? { aviso: AVISO_DE_CEGUEIRA, lixo: lerAviso(readFileSync(caminho, "utf8")) }',
    "programa: aviso.json que existe mas está torto continua sendo erro (só o ARQUIVO AUSENTE vira cego)",
  ],
];

for (const [nome, velho, novo, casoQueDeveCair] of MUTANTES) {
  Deno.test(
    `vigia de gasto, aviso: mutante reprovado, ${nome}`,
    SEM_SANITIZAR,
    async () => {
      const alvo = CASOS.find(([n]) => n === casoQueDeveCair);
      assert(alvo, `o caso "${casoQueDeveCair}" não existe`);
      const mutante = await carregarMutante(velho, novo, nome);
      let falhou = false;
      try {
        await alvo[1](mutante);
      } catch {
        falhou = true;
      }
      assert(
        falhou,
        `o caso "${casoQueDeveCair}" deixou o mutante "${nome}" passar`,
      );
    },
  );
}
