// @ts-nocheck
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T2: o AVISO
 * (`scripts/ci/vigia-de-gasto/avisar.mjs`), que abre UMA issue quando o vigia
 * fica vermelho e só volta a comentar quando o quadro piora mais de 25% (ou muda
 * de natureza). Sem rede e sem o GitHub CLI de verdade: o `gh` é um dublê que
 * anota cada chamada.
 *
 * O que é medido:
 *  - a gravidade de cada alarme vermelho (chaves) e o marcador que a issue guarda;
 *  - a regra dos 25%: estrita (1,25 vezes exato NÃO é piora), alarme de outro tipo
 *    é piora, marcador ausente ou torto vale "nada foi avisado" (avisa);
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
    marcador({ dinheiro: 3 }),
    '<!-- vigia-de-gasto {"chaves":{"dinheiro":3}} -->',
  );
  const i = issue({
    corpo: `aviso\n\n${marcador({ dinheiro: 3 })}\n`,
    comentarios: [
      { corpo: `de novo\n${marcador({ dinheiro: 5, cego: 2 })}`, autor: BOT },
      { corpo: "uma conversa sem marcador", autor: BOT },
    ],
  });
  assertEquals(avisadoNaIssue(i), { dinheiro: 5, cego: 2 });
  // só o corpo
  assertEquals(avisadoNaIssue(issue({ corpo: marcador({ dinheiro: 3 }) })), {
    dinheiro: 3,
  });
  // sem nenhum marcador
  assertEquals(avisadoNaIssue(issue()), null);
  assertEquals(avisadoNaIssue(issue({ comentarios: undefined })), null);
});
caso(
  "marcador: só vale o escrito pelo GitHub Actions (comentário de gente não cala o vigia)",
  (m) => {
    const { marcador, avisadoNaIssue } = m.avisar;
    const i = issue({
      corpo: marcador({ dinheiro: 3 }),
      comentarios: [
        {
          corpo: marcador({ dinheiro: 1_000_000 }),
          autor: "alguem-com-acesso",
        },
        { corpo: marcador({ dinheiro: 1_000_000 }), autor: undefined },
      ],
    });
    assertEquals(avisadoNaIssue(i), { dinheiro: 3 });
    for (const autor of [
      "github-actions",
      "github-actions[bot]",
      "app/github-actions",
    ]) {
      assertEquals(
        avisadoNaIssue(issue({ corpo: marcador({ cego: 2 }), autor })),
        { cego: 2 },
        autor,
      );
    }
    for (const autor of [
      "alguem",
      "github-actions-fake",
      "xgithub-actions",
      "",
      null,
      42,
    ]) {
      assertEquals(
        avisadoNaIssue(issue({ corpo: marcador({ cego: 2 }), autor })),
        null,
        String(autor),
      );
    }
    // corpo de issue aberta por gente também não vale
    assertEquals(
      avisadoNaIssue(issue({ corpo: marcador({ cego: 2 }), autor: "alguem" })),
      null,
    );
  },
);
caso("marcador: torto ou com valor impossível vale como nada avisado", (m) => {
  const { avisadoNaIssue } = m.avisar;
  const com = (texto) => avisadoNaIssue(issue({ corpo: texto }));
  for (const ruim of [
    "<!-- vigia-de-gasto {nao json} -->",
    '<!-- vigia-de-gasto {"chaves":[1]} -->',
    '<!-- vigia-de-gasto {"chaves":{"dinheiro":-1}} -->',
    '<!-- vigia-de-gasto {"chaves":{"dinheiro":"3"}} -->',
    '<!-- vigia-de-gasto {"chaves":{"Dinheiro!":3}} -->',
    '<!-- vigia-de-gasto {"chaves":{"__proto__x":3,"a b":1}} -->',
    '<!-- vigia-de-gasto {"semchaves":{}} -->',
    "<!-- vigia-de-gasto -->",
    undefined,
    null,
    42,
  ]) {
    assertEquals(com(ruim), null, String(ruim));
  }
  // um marcador torto NO FIM não apaga o bom que veio antes? Não: vale o último LIDO,
  // e o torto vira null (o bom anterior fica). A regra é: o último marcador legível.
  const duplo = `<!-- vigia-de-gasto {"chaves":{"cego":1}} -->\n<!-- vigia-de-gasto {lixo} -->`;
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
  // nada vermelho: nada, com ou sem issue aberta
  assertEquals(decidirAviso({ chaves: {}, issueAberta: null }), {
    acao: "nada",
  });
  assertEquals(decidirAviso({ chaves: {}, issueAberta: issue() }), {
    acao: "nada",
  });
  // vermelho e nenhuma issue aberta: abrir
  assertEquals(decidirAviso({ chaves: { cego: 1 }, issueAberta: null }), {
    acao: "abrir",
  });
  // issue aberta sem marcador (ou de outro autor): comenta (errar para o lado de avisar)
  assertEquals(
    decidirAviso({ chaves: { cego: 1 }, issueAberta: issue({ numero: 9 }) }),
    { acao: "comentar", numero: 9 },
  );
  // issue aberta, mesmo quadro: nada
  const aberta = issue({ numero: 9, corpo: marcador({ dinheiro: 100 }) });
  assertEquals(
    decidirAviso({ chaves: { dinheiro: 110 }, issueAberta: aberta }),
    { acao: "nada" },
  );
  // piorou mais de 25%: comenta na MESMA issue
  assertEquals(
    decidirAviso({ chaves: { dinheiro: 130 }, issueAberta: aberta }),
    { acao: "comentar", numero: 9 },
  );
  // o último comentário do bot é o novo ponto de partida (130 já foi avisado)
  const depois = issue({
    numero: 9,
    corpo: marcador({ dinheiro: 100 }),
    comentarios: [{ corpo: marcador({ dinheiro: 130 }), autor: BOT }],
  });
  assertEquals(
    decidirAviso({ chaves: { dinheiro: 150 }, issueAberta: depois }),
    { acao: "nada" },
  );
  assertEquals(
    decidirAviso({ chaves: { dinheiro: 170 }, issueAberta: depois }),
    { acao: "comentar", numero: 9 },
  );
  // marcador falsificado por gente não faz o vigia calar
  const falsa = issue({
    numero: 9,
    corpo: marcador({ dinheiro: 100 }),
    comentarios: [{ corpo: marcador({ dinheiro: 1e9 }), autor: "intruso" }],
  });
  assertEquals(
    decidirAviso({ chaves: { dinheiro: 200 }, issueAberta: falsa }),
    { acao: "comentar", numero: 9 },
  );
});

// ---------- o texto da issue e do comentário ----------

caso(
  "texto: menção ao dono só com login válido, marcador sempre no fim",
  (m) => {
    const { corpoDaIssueNova, corpoDoComentario, avisadoNaIssue } = m.avisar;
    const chaves = { dinheiro: 3 };
    const nova = corpoDaIssueNova({
      corpo: "O vigia soou.",
      chaves,
      dono: "BielWeed",
    });
    assert(nova.startsWith("@BielWeed O vigia soou."));
    assertStringIncludes(
      nova.trimEnd().split("\n").at(-1),
      "<!-- vigia-de-gasto",
    );
    assertEquals(avisadoNaIssue(issue({ corpo: nova })), chaves);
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
      const n = corpoDaIssueNova({ corpo: "O vigia soou.", chaves, dono });
      assertNotMatch(n, /@/, String(dono));
      assert(n.startsWith("O vigia soou."));
    }
    const comentario = corpoDoComentario({ corpo: "Novo quadro.", chaves });
    assertStringIncludes(comentario, "piorou mais de 25%");
    assertStringIncludes(comentario, "Novo quadro.");
    assertEquals(avisadoNaIssue(issue({ corpo: comentario })), chaves);
  },
);
caso(
  "texto: o que passa do limite da issue é cortado e o marcador continua no fim",
  (m) => {
    const { corpoDaIssueNova, corpoDoComentario, avisadoNaIssue } = m.avisar;
    const grande = "x".repeat(200_000);
    const chaves = { cego: 4 };
    for (const texto of [
      corpoDaIssueNova({ corpo: grande, chaves, dono: "BielWeed" }),
      corpoDoComentario({ corpo: grande, chaves }),
    ]) {
      assert(texto.length < 65_536, `${texto.length}`);
      assertEquals(avisadoNaIssue(issue({ corpo: texto })), chaves);
      assertStringIncludes(texto, "texto cortado");
    }
  },
);

// ---------- o arquivo de aviso ----------

caso("aviso.json: leitura estrita", (m) => {
  const { lerAviso } = m.avisar;
  const bom = {
    versao: 1,
    veredito: "vermelho",
    titulo: "t",
    corpo: "c",
    chaves: { cego: 1 },
  };
  assertEquals(lerAviso(JSON.stringify(bom)).erro, undefined);
  assertEquals(
    lerAviso(JSON.stringify({ ...bom, corpo: null, chaves: {} })).erro,
    undefined,
  );
  for (const ruim of [
    "",
    "{",
    "null",
    "[]",
    JSON.stringify({ ...bom, versao: 2 }),
    JSON.stringify({ ...bom, titulo: 3 }),
    JSON.stringify({ ...bom, corpo: 3 }),
    JSON.stringify({ ...bom, chaves: [] }),
    JSON.stringify({ ...bom, chaves: { cego: -1 } }),
    JSON.stringify({ ...bom, chaves: { cego: "1" } }),
    JSON.stringify({ ...bom, chaves: { "Chave Torta": 1 } }),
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
  versao: 1,
  veredito: "vermelho",
  titulo: "Supabase: o vigia de gasto ficou cego",
  corpo: "Corpo do aviso.",
  chaves: { cego: 2 },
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
      '<!-- vigia-de-gasto {"chaves":{"cego":2}} -->',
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
    const aberta = daIssue({ corpo: `x\n${m.avisar.marcador({ cego: 2 })}` });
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
  "executar: piorou mais de 25% comenta na issue aberta, sem abrir outra",
  async (m) => {
    const aberta = daIssue({
      corpo: `x\n${m.avisar.marcador({ cego: 2 })}`,
      numero: 31,
    });
    const { gh, chamadas } = ghFalso([aberta]);
    const r = await m.avisar.avisar({
      aviso: aviso({ chaves: { cego: 3 } }),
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
    assertStringIncludes(comenta.entrada, "piorou mais de 25%");
    assertStringIncludes(comenta.entrada, '{"chaves":{"cego":3}}');
    assert(
      !chamadas.some((c) => c.args[1] === "create" && c.args[0] === "issue"),
    );
  },
);
caso("executar: verde ou sem corpo não chama o gh nenhuma vez", async (m) => {
  for (const a of [
    aviso({ chaves: {} }),
    aviso({ corpo: null }),
    aviso({ corpo: null, chaves: {} }),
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
          versao: 1,
          veredito: "verde",
          titulo: "t",
          corpo: null,
          chaves: {},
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
      assertStringIncludes(cria.entrada, '{"chaves":{"cego":1}}');
      // o texto fixo é um aviso válido: o mesmo formato que a coleta grava
      assertEquals(
        typeof m.avisar.lerAviso(JSON.stringify(m.avisar.AVISO_DE_CEGUEIRA))
          .aviso,
        "object",
      );

      // com issue do cego já aberta, o texto fixo (cego: 1) não repete o aviso
      const aberta = daIssue({
        corpo: `x\n\n${m.avisar.marcador({ cego: 2 })}\n`,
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
    "marcador com valor negativo aceito",
    "!numeroFinito(v) || v < 0) return null;",
    "!numeroFinito(v)) return null;",
    "marcador: torto ou com valor impossível vale como nada avisado",
  ],
  [
    "marcador com chave fora do padrão aceita",
    "if (!RE_CHAVE.test(k) || !numeroFinito(v) || v < 0) return null;",
    "if (!numeroFinito(v) || v < 0) return null;",
    "marcador: torto ou com valor impossível vale como nada avisado",
  ],
  [
    "sem alarme vermelho ainda abre issue",
    'if (Object.keys(chaves).length === 0) return { acao: "nada" };',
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
    "const anteriores = avisadoNaIssue(issueAberta) ?? {};",
    "const anteriores = avisadoNaIssue(issueAberta) ?? { cego: 1e12, dinheiro: 1e12 };",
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
    "texto: menção ao dono só com login válido, marcador sempre no fim",
  ],
  [
    "texto sem corte",
    "texto.length <= LIMITE_DO_CORPO",
    "true",
    "texto: o que passa do limite da issue é cortado e o marcador continua no fim",
  ],
  [
    "o marcador some da issue nova",
    "return `${limitar(`${mencao}${corpo}`)}\\n\\n${marcador(chaves)}\\n`;",
    "return `${limitar(`${mencao}${corpo}`)}\\n`;",
    "texto: menção ao dono só com login válido, marcador sempre no fim",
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
    "executar: piorou mais de 25% comenta na issue aberta, sem abrir outra",
  ],
  [
    "aviso verde ainda chama o gh",
    "if (Object.keys(aviso.chaves).length === 0 || aviso.corpo === null) {",
    "if (false) {",
    "executar: verde ou sem corpo não chama o gh nenhuma vez",
  ],
  [
    "aviso com chave fora do formato aceito",
    'if (!RE_CHAVE.test(k) || !numeroFinito(v) || v < 0) {\n      return { erro: "o arquivo de aviso tem uma chave',
    'if (false) {\n      return { erro: "o arquivo de aviso tem uma chave',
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
