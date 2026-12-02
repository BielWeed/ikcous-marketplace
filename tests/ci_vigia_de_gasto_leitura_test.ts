// @ts-nocheck
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T1: a LEITURA das respostas da
 * API de gestão (`scripts/ci/vigia-de-gasto/leitura.mjs`). As respostas chegam de
 * fora e podem vir tortas; esta camada as transforma no formato que as regras
 * entendem, e, se não entende, devolve `{ erro }` (que a coleta registra como
 * falha de leitura, isto é, vigia cego) em vez de lançar ou chutar zero.
 *
 * Os formatos vêm da OpenAPI oficial (https://api.supabase.com/api/v1-json, lida em
 * 02/12/2026): lista de projetos da org (`OrganizationProjectsResponse`), adicionais
 * (`ListProjectAddonsResponse`) e logs (`AnalyticsResponse`: `result` e `error`).
 * As fixtures em tests/fixtures/vigia-de-gasto/ são INVENTADAS no mesmo formato.
 *
 * O QUE ESTES TESTES MEDEM:
 *  - projetos: o `ref`, o disco provisionado (soma dos bancos, e só se todos o
 *    informam) e a paginação (lista incompleta ou repetida = erro);
 *  - logs de saída: HIT conta como saída COM cache e todo o resto, inclusive o que
 *    não traz o campo, como SEM cache (o mais caro); bytes nulos contam zero; texto
 *    numérico (o ClickHouse devolve UInt64 como texto) é aceito; lixo é erro;
 *  - adicionais: tipo desconhecido NÃO é erro de leitura (tem de chegar às regras e
 *    alarmar); preço ausente vira `null`;
 *  - nada do corpo cru volta em mensagem de erro.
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
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const MODULO = join(RAIZ, "scripts/ci/vigia-de-gasto/leitura.mjs");
const FIXTURES = join(RAIZ, "tests/fixtures/vigia-de-gasto");
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };

const fixture = (nome) =>
  JSON.parse(Deno.readTextFileSync(join(FIXTURES, `${nome}.json`)));

const CASOS = [];
const caso = (nome, fn) => CASOS.push([nome, fn]);

// ---------- JSON ----------

caso(
  "json: texto válido vira valor; texto torto vira erro sem eco do corpo",
  ({ lerJson }) => {
    assertEquals(lerJson('{"a":1}'), { valor: { a: 1 } });
    for (const ruim of [
      "",
      "<html>segredo-no-corpo</html>",
      "{",
      undefined,
      null,
      42,
    ]) {
      const r = lerJson(ruim);
      assert(typeof r.erro === "string" && r.erro.length > 5, String(ruim));
      assertNotMatch(r.erro, /segredo-no-corpo|<html/);
    }
  },
);

// ---------- projetos ----------

caso(
  "projetos: a página de fixture sai com ref, status e disco",
  ({ lerPaginaDeProjetos }) => {
    const r = lerPaginaDeProjetos(fixture("projetos-pagina"));
    assertEquals(r.erro, undefined);
    assertEquals(
      r.projetos.map((p) => [p.ref, p.status, p.discoGb]),
      [
        ["aaaaaaaaaaaaaaaaaaaa", "ACTIVE_HEALTHY", 8],
        ["bbbbbbbbbbbbbbbbbbbb", "ACTIVE_HEALTHY", 20], // banco principal 12 + réplica 8
        ["cccccccccccccccccccc", "INACTIVE", null], // sem banco listado: disco não medido
      ],
    );
    assertEquals([r.total, r.limite, r.offset], [3, 100, 0]);
  },
);
caso(
  "projetos: o nome da loja NÃO sai da leitura (privacidade do log)",
  ({ lerPaginaDeProjetos }) => {
    const r = lerPaginaDeProjetos(fixture("projetos-pagina"));
    assertNotMatch(JSON.stringify(r), /loja-ficticia/);
  },
);
caso(
  "projetos: disco só vale se TODOS os bancos informam o tamanho",
  ({ lerPaginaDeProjetos }) => {
    const f = fixture("projetos-pagina");
    Reflect.deleteProperty(f.projects[1].databases[1], "disk_volume_size_gb");
    assertEquals(lerPaginaDeProjetos(f).projetos[1].discoGb, null);
  },
);
caso(
  "projetos: ref fora do formato, sem lista ou sem paginação é erro",
  ({ lerPaginaDeProjetos }) => {
    const f = () => fixture("projetos-pagina");
    const refRuim = f();
    refRuim.projects[0].ref = "curto";
    const semRef = f();
    Reflect.deleteProperty(semRef.projects[0], "ref");
    const semPaginacao = f();
    Reflect.deleteProperty(semPaginacao, "pagination");
    const contagemRuim = f();
    contagemRuim.pagination.count = -1;
    for (const [nome, corpo] of [
      ["ref curto", refRuim],
      ["sem ref", semRef],
      ["sem paginação", semPaginacao],
      ["contagem negativa", contagemRuim],
      ["lista", []],
      ["nulo", null],
      ["texto", "ok"],
      [
        "projects não é lista",
        { projects: {}, pagination: { count: 0, limit: 100, offset: 0 } },
      ],
    ]) {
      const r = lerPaginaDeProjetos(corpo);
      assert(typeof r.erro === "string", nome);
      assertEquals(r.projetos, undefined, nome);
    }
  },
);
caso(
  "projetos: página vazia com contagem 0 é uma lista válida (sem lojas)",
  ({ lerPaginaDeProjetos }) => {
    const r = lerPaginaDeProjetos({
      projects: [],
      pagination: { count: 0, limit: 100, offset: 0 },
    });
    assertEquals(r.projetos, []);
  },
);
caso(
  "projetos: juntar páginas confere o total",
  ({ lerPaginaDeProjetos, juntarPaginasDeProjetos }) => {
    const pagina = (refs, offset, total) =>
      lerPaginaDeProjetos({
        projects: refs.map((ref) => ({
          ref,
          name: "x",
          status: "ACTIVE_HEALTHY",
          databases: [],
        })),
        pagination: { count: total, limit: 2, offset },
      });
    const a = "aaaaaaaaaaaaaaaaaaaa";
    const b = "bbbbbbbbbbbbbbbbbbbb";
    const c = "cccccccccccccccccccc";
    assertEquals(
      juntarPaginasDeProjetos([
        pagina([a, b], 0, 3),
        pagina([c], 2, 3),
      ]).projetos.map((p) => p.ref),
      [a, b, c],
    );
    // faltou uma página
    assert(
      juntarPaginasDeProjetos([pagina([a, b], 0, 3)]).erro,
      "lista incompleta é erro",
    );
    // o total mudou no meio da leitura
    assert(
      juntarPaginasDeProjetos([pagina([a, b], 0, 3), pagina([c], 2, 4)]).erro,
    );
    // ref repetido (página lida duas vezes)
    assert(
      juntarPaginasDeProjetos([pagina([a, b], 0, 3), pagina([b], 2, 3)]).erro,
    );
    // nenhuma página
    assert(juntarPaginasDeProjetos([]).erro);
    // uma página com erro
    assert(juntarPaginasDeProjetos([{ erro: "x" }]).erro);
  },
);

// ---------- logs de saída ----------

caso(
  "logs de saída: HIT é com cache; MISS, DYNAMIC e sem campo são sem cache",
  ({ lerLogsDeSaida }) => {
    const r = lerLogsDeSaida(fixture("logs-saida"));
    assertEquals(r.erro, undefined);
    assertEquals(
      r.bytesComCache,
      1048576,
      "HIT; o HIT de bytes nulo conta zero",
    );
    assertEquals(r.bytesSemCache, 2097152 + 524288 + 1024);
    assertEquals(r.pedidos, 120 + 300 + 40 + 2 + 5);
  },
);
caso(
  "logs de saída: resultado vazio é zero (loja sem tráfego), não erro",
  ({ lerLogsDeSaida }) => {
    assertEquals(lerLogsDeSaida(fixture("logs-saida-vazio")), {
      bytesComCache: 0,
      bytesSemCache: 0,
      pedidos: 0,
    });
  },
);
caso(
  "logs de saída: o rótulo do cache não depende de maiúscula nem de espaço",
  ({ lerLogsDeSaida }) => {
    const r = lerLogsDeSaida({
      result: [{ cf_cache_status: " hit ", bytes: 10, pedidos: 1 }],
    });
    assertEquals(r.bytesComCache, 10);
  },
);
caso(
  "logs de saída: erro do analytics vira erro, sem eco da mensagem",
  ({ lerLogsDeSaida }) => {
    const r = lerLogsDeSaida(fixture("logs-erro"));
    assert(typeof r.erro === "string");
    assertNotMatch(r.erro, /consulta invalida/);
  },
);
caso(
  "logs de saída: linha torta é erro (nunca zero calado)",
  ({ lerLogsDeSaida }) => {
    for (const linha of [
      { cf_cache_status: "HIT", bytes: -1, pedidos: 1 },
      { cf_cache_status: "HIT", bytes: "muitos", pedidos: 1 },
      { cf_cache_status: "HIT", bytes: Number.NaN, pedidos: 1 },
      { cf_cache_status: "HIT", bytes: 1, pedidos: "-3" },
      { cf_cache_status: 7, bytes: 1, pedidos: 1 },
      "linha",
      null,
    ]) {
      assert(lerLogsDeSaida({ result: [linha] }).erro, JSON.stringify(linha));
    }
    for (const corpo of [
      null,
      [],
      "x",
      {},
      { result: "x" },
      { result: null },
    ]) {
      assert(lerLogsDeSaida(corpo).erro, JSON.stringify(corpo));
    }
  },
);
caso(
  "logs de saída: texto numérico (UInt64 do ClickHouse) é aceito",
  ({ lerLogsDeSaida }) => {
    const r = lerLogsDeSaida({
      result: [
        { cf_cache_status: "MISS", bytes: "123456789012", pedidos: "7" },
      ],
    });
    assertEquals(r.bytesSemCache, 123456789012);
  },
);

// ---------- logs de funções ----------

caso("logs de funções: uma linha com `chamadas`", ({ lerLogsDeFuncoes }) => {
  assertEquals(lerLogsDeFuncoes(fixture("logs-funcoes")), { funcoes: 4521 });
  assertEquals(lerLogsDeFuncoes({ result: [{ chamadas: 0 }] }), { funcoes: 0 });
});
caso(
  "logs de funções: sem linha (uma contagem sempre devolve uma) é erro",
  ({ lerLogsDeFuncoes }) => {
    assert(lerLogsDeFuncoes({ result: [] }).erro);
    assert(
      lerLogsDeFuncoes({ result: [{ chamadas: 1 }, { chamadas: 2 }] }).erro,
    );
    assert(lerLogsDeFuncoes({ result: [{ chamadas: "x" }] }).erro);
    assert(lerLogsDeFuncoes({ result: [{}] }).erro);
    assert(lerLogsDeFuncoes(fixture("logs-erro")).erro);
  },
);

// ---------- adicionais ----------

caso(
  "adicionais: a computação contratada sai normalizada",
  ({ lerAdicionais }) => {
    assertEquals(lerAdicionais(fixture("adicionais-esperado")), {
      adicionais: [
        {
          tipo: "compute_instance",
          id: "ci_micro",
          nome: "Micro",
          preco: {
            tipo: "usage",
            intervalo: "hourly",
            valor: 0.01344,
            descricao: "Compute instance micro",
          },
        },
      ],
    });
  },
);
caso(
  "adicionais: só os CONTRATADOS contam, não os disponíveis",
  ({ lerAdicionais }) => {
    const r = lerAdicionais(fixture("adicionais-esperado"));
    assert(r.adicionais.every((a) => a.id !== "pitr_7"));
  },
);
caso(
  "adicionais: tipo desconhecido e preço ausente passam para as regras",
  ({ lerAdicionais }) => {
    const r = lerAdicionais(fixture("adicionais-inesperado"));
    assertEquals(r.erro, undefined);
    assertEquals(
      r.adicionais.map((a) => a.id),
      ["ci_micro", "pitr_7", "novo_default"],
    );
    assertEquals(r.adicionais[2].tipo, "tipo_que_o_supabase_criar_amanha");
    assertEquals(r.adicionais[2].preco, null);
    assertEquals(r.adicionais[1].preco.valor, 100);
  },
);
caso(
  "adicionais: nenhum contratado é uma lista vazia válida",
  ({ lerAdicionais }) => {
    assertEquals(lerAdicionais({ selected_addons: [], available_addons: [] }), {
      adicionais: [],
    });
  },
);
caso("adicionais: formato que não dá para ler é erro", ({ lerAdicionais }) => {
  for (const corpo of [
    null,
    [],
    "x",
    {},
    { selected_addons: {} },
    { selected_addons: [null] },
    { selected_addons: [{ type: "pitr" }] },
    { selected_addons: [{ variant: { id: "x" } }] },
    { selected_addons: [{ type: "pitr", variant: { id: 5 } }] },
  ]) {
    assert(lerAdicionais(corpo).erro, JSON.stringify(corpo));
  }
});

// ---------- medida semanal ----------

caso(
  "medida semanal: uma linha com usuários ativos e bytes de armazenamento",
  ({ lerMedidaSemanal }) => {
    assertEquals(lerMedidaSemanal(fixture("snapshot-semanal")), {
      usuariosAtivos: 1234,
      storageBytes: 73400320,
    });
    assertEquals(lerMedidaSemanal([{ usuarios_ativos: 0, storage_bytes: 0 }]), {
      usuariosAtivos: 0,
      storageBytes: 0,
    });
  },
);
caso(
  "medida semanal: sem linha, linha a mais ou coluna ruim é erro",
  ({ lerMedidaSemanal }) => {
    assert(lerMedidaSemanal([]).erro);
    assert(
      lerMedidaSemanal([
        { usuarios_ativos: 1, storage_bytes: 1 },
        { usuarios_ativos: 1, storage_bytes: 1 },
      ]).erro,
    );
    assert(lerMedidaSemanal([{ usuarios_ativos: "x", storage_bytes: 1 }]).erro);
    assert(lerMedidaSemanal([{ usuarios_ativos: 1 }]).erro);
    assert(lerMedidaSemanal([{ usuarios_ativos: -1, storage_bytes: 1 }]).erro);
    assert(lerMedidaSemanal({ error: "x" }).erro);
    assert(lerMedidaSemanal(null).erro);
  },
);

// ---------- saída de dados sem bytes ----------

caso(
  "saída sem bytes: lojas COM visitas e zero byte em todas é sinal de cegueira",
  ({ sinalDeSaidaSemBytes, lerLogsDeSaida }) => {
    const loja = (ref, bytesSemCache, bytesComCache, pedidos) => ({
      ref,
      bytesSemCache,
      bytesComCache,
      pedidos,
    });
    const SINAL = { ref: null, etapa: "saida-sem-bytes", status: null };
    const A = "aaaaaaaaaaaaaaaaaaaa";
    const B = "bbbbbbbbbbbbbbbbbbbb";
    // todas com visitas e sem um byte: o campo de tamanho sumiu dos logs
    assertEquals(
      sinalDeSaidaSemBytes([loja(A, 0, 0, 10), loja(B, 0, 0, 500)]),
      SINAL,
    );
    assertEquals(sinalDeSaidaSemBytes([loja(A, 0, 0, 1)]), SINAL);
    // basta uma loja com bytes (sem cache OU com cache) para o formato estar vivo
    assertEquals(
      sinalDeSaidaSemBytes([loja(A, 0, 0, 10), loja(B, 5, 0, 500)]),
      null,
    );
    assertEquals(sinalDeSaidaSemBytes([loja(A, 0, 7, 10)]), null);
    // loja sem visita não conta como "com tráfego": as que têm visita é que decidem
    assertEquals(
      sinalDeSaidaSemBytes([loja(A, 0, 0, 0), loja(B, 0, 0, 3)]),
      SINAL,
    );
    assertEquals(
      sinalDeSaidaSemBytes([loja(A, 0, 0, 0), loja(B, 9, 0, 3)]),
      null,
    );
    // ninguém teve visita (ou nenhuma loja): não há o que dizer sobre bytes
    assertEquals(sinalDeSaidaSemBytes([loja(A, 0, 0, 0)]), null);
    assertEquals(sinalDeSaidaSemBytes([]), null);
    // o caso do revisor: `bytes` ausente ou null vira zero na leitura, com visitas
    for (const linha of [
      { cf_cache_status: "MISS", pedidos: "5" },
      { cf_cache_status: "MISS", bytes: null, pedidos: 5 },
    ]) {
      const lida = lerLogsDeSaida({ result: [linha] });
      assertEquals(lida.erro, undefined);
      assertEquals(sinalDeSaidaSemBytes([{ ref: A, ...lida }]), SINAL);
    }
    // lista que não é lista é erro de quem chama
    for (const ruim of [null, undefined, "x", {}]) {
      assertThrows(
        () => sinalDeSaidaSemBytes(ruim),
        TypeError,
        "`saidas` tem de ser uma lista",
      );
    }
  },
);

// ---------- o módulo de verdade ----------

const real = await import(toFileUrl(MODULO).href);

for (const [nome, fn] of CASOS) {
  Deno.test(`vigia de gasto, leitura: ${nome}`, SEM_SANITIZAR, () => fn(real));
}

Deno.test(
  "vigia de gasto, leitura: nenhuma mensagem de erro carrega o corpo",
  SEM_SANITIZAR,
  () => {
    const SEGREDO = "sbp_corpo_que_nao_pode_vazar";
    const corpos = [
      { result: [{ cf_cache_status: SEGREDO, bytes: SEGREDO, pedidos: 1 }] },
      { selected_addons: [{ type: SEGREDO }] },
      {
        projects: [{ ref: SEGREDO }],
        pagination: { count: 1, limit: 1, offset: 0 },
      },
      [{ usuarios_ativos: SEGREDO, storage_bytes: 1 }],
      { result: [{ chamadas: SEGREDO }] },
    ];
    const leituras = [
      real.lerLogsDeSaida,
      real.lerAdicionais,
      real.lerPaginaDeProjetos,
      real.lerMedidaSemanal,
      real.lerLogsDeFuncoes,
    ];
    for (const corpo of corpos) {
      for (const ler of leituras) {
        const r = ler(corpo);
        if (r.erro !== undefined) assertNotMatch(r.erro, /sbp_corpo/);
      }
    }
  },
);

// ---------- mutantes ----------

const fonte = () => Deno.readTextFileSync(MODULO);

async function carregarMutante(velho: string, novo: string, nome: string) {
  const src = fonte();
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez`,
  );
  const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-leitura-mutante-" });
  const arq = join(dir, "leitura.mjs");
  Deno.writeTextFileSync(arq, src.replace(velho, novo));
  return await import(toFileUrl(arq).href);
}

/** [nome, trecho original, trecho mutado, caso que TEM de reprovar] */
const MUTANTES: Array<[string, string, string, string]> = [
  [
    "tudo que não é HIT passa a valer como com cache",
    'return normalizado === "HIT";',
    "return true;",
    "logs de saída: HIT é com cache; MISS, DYNAMIC e sem campo são sem cache",
  ],
  [
    "HIT passa a valer como sem cache",
    'return normalizado === "HIT";',
    "return false;",
    "logs de saída: HIT é com cache; MISS, DYNAMIC e sem campo são sem cache",
  ],
  [
    "rótulo do cache passa a depender de maiúscula",
    "String(rotulo).trim().toUpperCase()",
    "String(rotulo)",
    "logs de saída: o rótulo do cache não depende de maiúscula nem de espaço",
  ],
  [
    "erro do analytics ignorado",
    "if (corpo.error !== undefined && corpo.error !== null) {",
    "if (false) {",
    "logs de saída: erro do analytics vira erro, sem eco da mensagem",
  ],
  [
    "bytes negativos aceitos",
    "Number.isFinite(n) && n >= 0",
    "Number.isFinite(n)",
    "logs de saída: linha torta é erro (nunca zero calado)",
  ],
  [
    "texto não numérico aceito como zero",
    "if (!numeroEmTexto(v.trim())) return null;",
    "if (!numeroEmTexto(v.trim())) return 0;",
    "logs de saída: linha torta é erro (nunca zero calado)",
  ],
  [
    "contagem de funções com mais de uma linha aceita",
    "if (linhas.length !== 1) {",
    "if (false) {",
    "logs de funções: sem linha (uma contagem sempre devolve uma) é erro",
  ],
  [
    "adicionais disponíveis contados como contratados",
    "for (const a of corpo.selected_addons) {",
    "for (const a of [...corpo.selected_addons, ...(corpo.available_addons ?? []).flatMap((x) => x.variants.map((v) => ({ type: x.type, variant: v })))]) {",
    "adicionais: só os CONTRATADOS contam, não os disponíveis",
  ],
  [
    "tipo de adicional desconhecido vira erro de leitura",
    'typeof a.type !== "string" || a.type === ""',
    'typeof a.type !== "string" || a.type === "" || a.type === "tipo_que_o_supabase_criar_amanha"',
    "adicionais: tipo desconhecido e preço ausente passam para as regras",
  ],
  [
    "o nome da loja passa a sair da leitura",
    "projetos.push({ ref: p.ref, status, discoGb });",
    "projetos.push({ ref: p.ref, nome: p.name, status, discoGb });",
    "projetos: o nome da loja NÃO sai da leitura (privacidade do log)",
  ],
  [
    "disco vale mesmo com banco sem tamanho",
    "bancos.length > 0 && bancos.every(temDisco)",
    "bancos.length > 0",
    "projetos: disco só vale se TODOS os bancos informam o tamanho",
  ],
  [
    "lista incompleta de projetos aceita",
    "if (projetos.length !== total) {",
    "if (false) {",
    "projetos: juntar páginas confere o total",
  ],
  [
    "ref repetido entre páginas aceito",
    "if (vistos.has(p.ref))",
    "if (false)",
    "projetos: juntar páginas confere o total",
  ],
  [
    "sinal de bytes: basta UMA loja sem bytes (some no lugar de every)",
    "comVisitas.every(",
    "comVisitas.some(",
    "saída sem bytes: lojas COM visitas e zero byte em todas é sinal de cegueira",
  ],
  [
    "sinal de bytes: ninguém com visita também dá sinal",
    "comVisitas.length > 0 &&",
    "",
    "saída sem bytes: lojas COM visitas e zero byte em todas é sinal de cegueira",
  ],
  [
    "sinal de bytes: loja sem visita passa a contar como com tráfego",
    "(s) => s.pedidos > 0",
    "(s) => s.pedidos >= 0",
    "saída sem bytes: lojas COM visitas e zero byte em todas é sinal de cegueira",
  ],
  [
    "sinal de bytes: só os bytes sem cache contam",
    "s.bytesSemCache + s.bytesComCache === 0",
    "s.bytesSemCache === 0",
    "saída sem bytes: lojas COM visitas e zero byte em todas é sinal de cegueira",
  ],
  [
    "sinal de bytes: lista torta aceita",
    "if (!Array.isArray(saidas)) {",
    "if (false) {",
    "saída sem bytes: lojas COM visitas e zero byte em todas é sinal de cegueira",
  ],
];

for (const [nome, velho, novo, casoQueDeveCair] of MUTANTES) {
  Deno.test(
    `vigia de gasto, leitura: mutante reprovado, ${nome}`,
    SEM_SANITIZAR,
    async () => {
      assert(
        CASOS.some(([n]) => n === casoQueDeveCair),
        `o caso "${casoQueDeveCair}" não existe`,
      );
      const mutante = await carregarMutante(velho, novo, nome);
      const falhou = [];
      for (const [n, fn] of CASOS) {
        try {
          fn(mutante);
        } catch {
          falhou.push(n);
        }
      }
      assert(
        falhou.includes(casoQueDeveCair),
        `o caso "${casoQueDeveCair}" deixou o mutante "${nome}" passar (caiu em: ${falhou.join(" | ") || "nenhum"})`,
      );
    },
  );
}
