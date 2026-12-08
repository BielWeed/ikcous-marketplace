// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/org-ao-vivo.mjs — a conferência AO VIVO de
 * que cada loja do inventário do job está na org central (01/12/2026, tarefa
 * T6e da SPEC-T6-FROTA-NO-JOB-01-12, §1.3 invariantes 2 e 15).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - loja do inventário ausente do `supabase projects list` (dublê) =
 *    FORA_DA_ORG; presente, mas com `organization_slug` de outra org =
 *    FORA_DA_ORG; o ref se compara EXATO, campo a campo (o ref que aparece só
 *    no nome ou no host de OUTRO projeto não confirma ninguém);
 *  - a lista ilegível NUNCA vira "todas na org" nem "nenhuma": saída não-JSON,
 *    JSON sem a forma, item sem ref, `ref` e `id` que discordam, saída != 0,
 *    prazo vencido, executor que não volta, lista vazia (ou sem NENHUMA loja
 *    do inventário) com inventário não vazio = INVENTARIO_INVALIDO, sem campo
 *    `lojas` no retorno;
 *  - o executor recebe SÓ {PATH, HOME, SUPABASE_ACCESS_TOKEN} no ambiente
 *    (espião), sem shell, com `projects list -o json`;
 *  - nada do token nem da saída crua aparece no retorno;
 *  - inventário vazio = válido, sem chamar o CLI; entrada torta, sem token,
 *    sem PATH/HOME ou sem slug = INVENTARIO_INVALIDO sem chamar o CLI.
 *
 * Nenhuma rede, nenhum supabase de verdade: o executor é um dublê.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARGS_DA_LISTA,
  MAX_BYTES_PAGINA_ORG,
  MAX_PAGINAS_ORG,
  MOTIVOS_DA_ORG_AO_VIVO,
  TAMANHO_PAGINA_ORG,
  conferirOrgAoVivo,
  executorDoCli,
} from "../scripts/frota/orquestrador/job/org-ao-vivo.mjs";

const SLUG = "orgcentralikcouslojs";
const OUTRA_ORG = "outraorgqualquerxyzw";
const REF_A = "aaaaaaaaaabbbbbbbbbb";
const REF_B = "ccccccccccdddddddddd";
const REF_C = "eeeeeeeeeeffffffffff";
// valores-sentinela: se aparecerem no retorno, vazou
const TOKEN = "sbp_TOKENSECRETODAORG0123456789abcdef";
const CRU = "SAIDACRUANUNCANORETORNO";

const AMBIENTE = Object.freeze({
  PATH: "/usr/bin:/bin",
  HOME: "/home/runner",
  GH_TOKEN: "ghs_naopodeirparaofilho",
  SUPABASE_ACCESS_TOKEN_LOJAS: TOKEN,
  CONFERIR_BANCO_API_BASE: "https://exemplo.invalid",
  SUPABASE_ACCESS_TOKEN: "sbp_outrotokendoambientequenaovale",
});

const LOJAS = Object.freeze([
  Object.freeze({ projeto: "loja-a", ref: REF_A, apelido: "A" }),
  Object.freeze({ projeto: "loja-b", ref: REF_B, apelido: "B" }),
]);

/** Um item como o `supabase projects list -o json` (CLI 3.x) devolve. */
const projeto = (ref, { slug = SLUG, ...resto } = {}) => ({
  created_at: "2026-11-01T00:00:00Z",
  database: {
    host: `db.${ref}.supabase.co`,
    postgres_engine: "17",
    release_channel: "ga",
    version: "17.6.1",
  },
  id: ref,
  linked: false,
  name: `projeto ${ref}`,
  organization_id: slug,
  organization_slug: slug,
  ref,
  region: "sa-east-1",
  status: "ACTIVE_HEALTHY",
  ...resto,
});

/** Executor dublê que responde `stdout` e guarda cada chamada. */
function dubleQueResponde(stdout) {
  const chamadas = [];
  const executar = async (comando, args, opcoes) => {
    chamadas.push({ comando, args, opcoes });
    return { stdout };
  };
  return { chamadas, executar };
}

const conferir = (executarArquivo, extra = {}) =>
  conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    ambiente: AMBIENTE,
    executarArquivo,
    ...extra,
  });

/** O retorno de lista ilegível: motivo certo, sem lojas, sem vazamento. */
function assertInvalido(r, contexto) {
  assertEquals(r.ok, false, contexto);
  assertEquals(
    r.motivo,
    MOTIVOS_DA_ORG_AO_VIVO.INVENTARIO_INVALIDO,
    `${contexto}: ${JSON.stringify(r)}`,
  );
  assert(!("lojas" in r), `${contexto}: ilegível nunca traz lojas`);
  assert(typeof r.detalhe === "string" && r.detalhe.length > 0, contexto);
  const texto = JSON.stringify(r);
  assert(!texto.includes(TOKEN), `${contexto}: o token vazou`);
  assert(!texto.includes(CRU), `${contexto}: a saída crua vazou`);
}

Deno.test("as duas lojas na lista da org: as duas confirmadas, na ordem, sem recusa", async () => {
  const { chamadas, executar } = dubleQueResponde(
    `${JSON.stringify([projeto(REF_B), projeto(REF_A)])}\n`,
  );
  const r = await conferir(executar);
  assertEquals(r.ok, true);
  assertEquals(r.motivo, null);
  assertEquals(r.lojas, [...LOJAS]);
  assertEquals(r.recusadas, []);
  assertEquals(chamadas.length, 1);
  assertEquals(chamadas[0].comando, "supabase");
  assertEquals(chamadas[0].args, ["projects", "list", "-o", "json"]);
  assertEquals([...ARGS_DA_LISTA], ["projects", "list", "-o", "json"]);
  assert(chamadas[0].opcoes.shell !== true, "nunca por shell");
});

Deno.test("loja do inventário AUSENTE da lista = FORA_DA_ORG; a outra continua confirmada", async () => {
  const { executar } = dubleQueResponde(JSON.stringify([projeto(REF_A)]));
  const r = await conferir(executar);
  assertEquals(r.ok, true);
  assertEquals(r.lojas, [LOJAS[0]]);
  assertEquals(r.recusadas.length, 1);
  assertEquals(r.recusadas[0].projeto, "loja-b");
  assertEquals(r.recusadas[0].ref, REF_B);
  assertEquals(r.recusadas[0].motivo, MOTIVOS_DA_ORG_AO_VIVO.FORA_DA_ORG);
  assert(r.recusadas[0].detalhe.includes(REF_B));
  assert(!JSON.stringify(r).includes(TOKEN));
});

Deno.test("a loja aparece, mas com organization_slug de OUTRA org = FORA_DA_ORG", async () => {
  const { executar } = dubleQueResponde(
    JSON.stringify([projeto(REF_A), projeto(REF_B, { slug: OUTRA_ORG })]),
  );
  const r = await conferir(executar);
  assertEquals(r.ok, true);
  assertEquals(r.lojas, [LOJAS[0]]);
  assertEquals(
    r.recusadas.map((x) => [x.ref, x.motivo]),
    [[REF_B, MOTIVOS_DA_ORG_AO_VIVO.FORA_DA_ORG]],
  );
  // o slug alheio nunca é impresso
  assert(!JSON.stringify(r).includes(OUTRA_ORG));
});

Deno.test("o ref se compara EXATO: o ref que só aparece no nome, no host ou no slug de OUTRO projeto não confirma a loja", async () => {
  const { executar } = dubleQueResponde(
    JSON.stringify([
      projeto(REF_A, { name: `copia de ${REF_B}` }),
      projeto(REF_C, {
        database: { host: `db.${REF_B}.supabase.co` },
        id: REF_C,
      }),
    ]),
  );
  const r = await conferir(executar);
  assertEquals(r.ok, true);
  assertEquals(r.lojas, [LOJAS[0]]);
  assertEquals(
    r.recusadas.map((x) => x.ref),
    [REF_B],
  );
});

Deno.test("o formato antigo (só `id`, sem `ref`) vale; `ref` e `id` que discordam = INVENTARIO_INVALIDO", async () => {
  // o item sem a chave `ref` (o JSON.stringify some com ela), só com o `id`
  const semRef = (ref) => ({ ...projeto(ref), ref: undefined });
  const antigo = dubleQueResponde(
    JSON.stringify([semRef(REF_A), semRef(REF_B)]),
  );
  const r = await conferir(antigo.executar);
  assertEquals(r.ok, true);
  assertEquals(r.lojas, [...LOJAS]);

  const torto = dubleQueResponde(
    JSON.stringify([projeto(REF_A), projeto(REF_B, { id: REF_C })]),
  );
  assertInvalido(await conferir(torto.executar), "ref e id discordam");
});

Deno.test("lista ilegível NUNCA vira 'todas': cada forma torta = INVENTARIO_INVALIDO, sem lojas", async () => {
  const bons = [projeto(REF_A), projeto(REF_B)];
  const casos = {
    "a tabela de texto, não JSON": `  LINKED | ORG ID | REFERENCE ID\n ${REF_A} ${REF_B} ${CRU}`,
    "JSON cortado": `${JSON.stringify(bons).slice(0, 40)}${CRU}`,
    "saída vazia": "",
    "só espaços": "  \n",
    null: "null",
    "objeto no lugar da lista": JSON.stringify({ projects: bons, CRU }),
    "lista com texto": JSON.stringify([...bons, CRU]),
    "lista com null": JSON.stringify([...bons, null]),
    "item sem ref nem id": JSON.stringify([
      ...bons,
      { organization_slug: SLUG, name: CRU },
    ]),
    "item com ref fora do formato": JSON.stringify([
      ...bons,
      projeto("REF-MAIUSCULA-ERRADA", { id: "REF-MAIUSCULA-ERRADA" }),
    ]),
    "item sem organization_slug": JSON.stringify([
      projeto(REF_A),
      projeto(REF_B, { organization_slug: undefined }),
    ]),
    "o mesmo ref em duas orgs": JSON.stringify([
      ...bons,
      projeto(REF_B, { slug: OUTRA_ORG }),
    ]),
    "lista vazia com inventário não vazio": "[]",
    "nenhuma loja do inventário na lista (token de outra org?)": JSON.stringify(
      [projeto(REF_C)],
    ),
    "stdout que não é texto": undefined,
  };
  for (const [nome, stdout] of Object.entries(casos)) {
    const { executar } = dubleQueResponde(stdout);
    assertInvalido(await conferir(executar), nome);
  }
});

Deno.test("o CLI que sai != 0, que estoura o prazo ou que falha ao abrir = INVENTARIO_INVALIDO, sem a mensagem do erro", async () => {
  const erroCom = (props) =>
    Object.assign(
      new Error(`Command failed: supabase projects list ${TOKEN} ${CRU}`),
      { stderr: `${CRU} ${TOKEN}`, stdout: JSON.stringify([projeto(REF_A)]) },
      props,
    );
  const casos = {
    "saiu 1": async () => {
      throw erroCom({ code: 1 });
    },
    "prazo (killed)": async () => {
      throw erroCom({ killed: true, signal: "SIGKILL", code: null });
    },
    "não abriu (ENOENT)": async () => {
      throw erroCom({ code: "ENOENT" });
    },
    "erro que não é Error": async () => {
      throw `${CRU} ${TOKEN}`;
    },
    "resolveu com código != 0": async () => ({
      stdout: JSON.stringify([projeto(REF_A), projeto(REF_B)]),
      code: 1,
    }),
    "resolveu com codigo != 0": async () => ({
      stdout: JSON.stringify([projeto(REF_A), projeto(REF_B)]),
      codigo: 2,
    }),
    "resolveu undefined": async () => undefined,
  };
  for (const [nome, executar] of Object.entries(casos)) {
    assertInvalido(await conferir(executar), nome);
  }
});

Deno.test("o executor que NÃO volta: o prazo próprio fecha a leitura como INVENTARIO_INVALIDO", async () => {
  let opcoesVistas;
  const r = await conferir(
    (_c, _a, opcoes) => {
      opcoesVistas = opcoes;
      return new Promise(() => {});
    },
    { tempoLimiteMs: 20 },
  );
  assertInvalido(r, "executor pendurado");
  assertEquals(opcoesVistas.timeout, 20);
});

Deno.test("o executor que rejeita DEPOIS do prazo não vira rejeição solta", async () => {
  let rejeitar;
  const r = await conferir(
    () =>
      new Promise((_ok, falha) => {
        rejeitar = falha;
      }),
    { tempoLimiteMs: 10 },
  );
  assertInvalido(r, "pendurado e depois rejeitado");
  rejeitar(new Error(`${CRU} ${TOKEN}`));
  // dá a volta no laço: uma rejeição sem dono derrubaria o teste
  await new Promise((ok) => setTimeout(ok, 5));
});

Deno.test("o ambiente do executor tem EXATAMENTE {PATH, HOME, SUPABASE_ACCESS_TOKEN}, com o token da org", async () => {
  const { chamadas, executar } = dubleQueResponde(
    JSON.stringify([projeto(REF_A), projeto(REF_B)]),
  );
  await conferir(executar);
  const env = chamadas[0].opcoes.env;
  assertEquals(Object.keys(env).sort(), [
    "HOME",
    "PATH",
    "SUPABASE_ACCESS_TOKEN",
  ]);
  assertEquals(env.PATH, AMBIENTE.PATH);
  assertEquals(env.HOME, AMBIENTE.HOME);
  // o token é o PASSADO (o da org), nunca o SUPABASE_ACCESS_TOKEN do ambiente
  assertEquals(env.SUPABASE_ACCESS_TOKEN, TOKEN);
  assert(env !== AMBIENTE, "objeto novo, nunca o ambiente do processo");
  assertEquals(Object.getPrototypeOf(env), Object.prototype);
});

Deno.test("executorDoCli repassa ao execFile o ambiente e as opções tais como vieram, sem shell", async () => {
  const vistos = [];
  const execFileFalso = (comando, args, opcoes, cb) => {
    vistos.push({ comando, args, opcoes });
    cb(null, "[]", "aviso no stderr");
  };
  const executar = executorDoCli(execFileFalso);
  const env = { PATH: "/p", HOME: "/h", SUPABASE_ACCESS_TOKEN: TOKEN };
  const r = await executar("supabase", [...ARGS_DA_LISTA], {
    env,
    timeout: 5,
  });
  assertEquals(r, { stdout: "[]" });
  assertEquals(Object.keys(vistos[0].opcoes.env).sort(), [
    "HOME",
    "PATH",
    "SUPABASE_ACCESS_TOKEN",
  ]);
  assertEquals(vistos[0].opcoes.shell, false);
  assertEquals(vistos[0].opcoes.timeout, 5);

  // erro do execFile = rejeição (quem chama trata como ilegível)
  const comErro = executorDoCli((_c, _a, _o, cb) =>
    cb(Object.assign(new Error("x"), { code: 1 }), "", ""),
  );
  let rejeitou = false;
  await comErro("supabase", [], { env }).catch(() => {
    rejeitou = true;
  });
  assert(rejeitou);

  // e o executor real sai da conferência por padrão com o mesmo ambiente
  const r2 = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    ambiente: AMBIENTE,
    executarArquivo: executorDoCli((_c, _a, opcoes, cb) => {
      vistos.push({ opcoes });
      cb(null, JSON.stringify([projeto(REF_A), projeto(REF_B)]), "");
    }),
  });
  assertEquals(r2.ok, true);
  assertEquals(Object.keys(vistos.at(-1).opcoes.env).sort(), [
    "HOME",
    "PATH",
    "SUPABASE_ACCESS_TOKEN",
  ]);
});

Deno.test("inventário vazio = válido, SEM chamar o CLI", async () => {
  const { chamadas, executar } = dubleQueResponde("[]");
  const r = await conferir(executar, { lojas: [] });
  assertEquals(r, { ok: true, motivo: null, lojas: [], recusadas: [] });
  assertEquals(chamadas.length, 0);
});

Deno.test("sem token, sem PATH, sem HOME, sem slug ou inventário torto = INVENTARIO_INVALIDO, SEM chamar o CLI", async () => {
  const casos = {
    "token vazio": { token: "" },
    "token ausente": { token: undefined },
    "token não-texto": { token: 123 },
    "sem PATH": { ambiente: { ...AMBIENTE, PATH: undefined } },
    "PATH vazio": { ambiente: { ...AMBIENTE, PATH: "" } },
    "sem HOME": { ambiente: { HOME: undefined, PATH: "/bin" } },
    "ambiente ausente": { ambiente: null },
    "slug null": { slug: null },
    "slug vazio": { slug: "" },
    "lojas não é lista": { lojas: { a: LOJAS[0] } },
    "loja sem ref": { lojas: [{ projeto: "x" }] },
    "ref fora do formato": { lojas: [{ projeto: "x", ref: "ABC" }] },
    "loja null": { lojas: [null] },
    "ref que não é texto": { lojas: [{ projeto: "x", ref: [REF_A] }] },
    "ref repetido": { lojas: [LOJAS[0], { ...LOJAS[0], projeto: "outra" }] },
  };
  for (const [nome, extra] of Object.entries(casos)) {
    const { chamadas, executar } = dubleQueResponde(
      JSON.stringify([projeto(REF_A), projeto(REF_B)]),
    );
    const r = await conferir(executar, extra);
    assertInvalido(r, nome);
    assertEquals(chamadas.length, 0, `${nome}: chamou o CLI`);
  }
});

Deno.test("a entrada não é alterada", async () => {
  const lojas = structuredClone([...LOJAS]);
  const ambiente = { ...AMBIENTE };
  const { executar } = dubleQueResponde(JSON.stringify([projeto(REF_A)]));
  await conferirOrgAoVivo({
    lojas,
    slug: SLUG,
    token: TOKEN,
    ambiente,
    executarArquivo: executar,
  });
  assertEquals(lojas, [...LOJAS]);
  assertEquals(ambiente, { ...AMBIENTE });
});

// ---------------------------------------------------------------------------
// Management API paginada (GET /v1/organizations/{slug}/projects) — T54-05
// ---------------------------------------------------------------------------

const LETRAS = "abcdefghijklmnopqrstuvwxyz";
function refPorIndice(indice) {
  let n = indice;
  let sufixo = "";
  for (let i = 0; i < 6; i++) {
    sufixo = LETRAS.charAt(n % 26) + sufixo;
    n = Math.floor(n / 26);
  }
  return `aaaaaaaaaaaaaa${sufixo}`;
}

function urlDaPagina(offset, slug = SLUG, limit = 100) {
  return `https://api.supabase.com/v1/organizations/${encodeURIComponent(slug)}/projects?limit=${limit}&offset=${offset}`;
}

function respostaApi(url, corpo, opcoes = {}) {
  const {
    status = 200,
    redirected = false,
    headers = { "content-type": "application/json" },
    urlResposta = url,
  } = opcoes;
  const texto = typeof corpo === "string" ? corpo : JSON.stringify(corpo);
  const res = new Response(texto, { status, headers });
  if (urlResposta !== undefined) {
    Object.defineProperty(res, "url", { value: urlResposta });
  }
  if (redirected) {
    Object.defineProperty(res, "redirected", { value: true });
  }
  return res;
}

function assertSemVazamento(valor, contexto, extras = []) {
  const proibidos = [
    TOKEN,
    CRU,
    OUTRA_ORG,
    "https://api.supabase.com",
    "evil.invalid",
    ...extras,
  ];
  const serializado = JSON.stringify(valor);
  const inspecionado = Deno.inspect(valor, { depth: 8, colors: false });
  const detalhe = typeof valor?.detalhe === "string" ? valor.detalhe : "";
  for (const segredo of proibidos) {
    assert(
      !serializado.includes(segredo),
      `${contexto}: vazou "${segredo}" em JSON`,
    );
    assert(
      !inspecionado.includes(segredo),
      `${contexto}: vazou "${segredo}" em inspect`,
    );
    assert(
      !detalhe.includes(segredo),
      `${contexto}: vazou "${segredo}" em detalhe`,
    );
  }
}

function assertInvalidoApi(r, contexto, extras = []) {
  assertInvalido(r, contexto);
  assertSemVazamento(r, contexto, extras);
}

Deno.test("API paginada: constantes TAMANHO_PAGINA_ORG=100 e MAX_PAGINAS_ORG=50 exportadas", () => {
  assertEquals(TAMANHO_PAGINA_ORG, 100);
  assertEquals(MAX_PAGINAS_ORG, 50);
  assertEquals(MAX_BYTES_PAGINA_ORG, 2 * 1024 * 1024);
});

Deno.test("API paginada: 320 projetos em 4 páginas (100+100+100+20) confirma da 1ª à 320ª sem marcar >100 como FORA_DA_ORG", async () => {
  const total = 320;
  const lojas320 = Array.from({ length: total }, (_, i) => ({
    projeto: `loja-${i + 1}`,
    ref: refPorIndice(i),
    apelido: `L${i + 1}`,
  }));
  const itensDaOrg = lojas320.map((l) => projeto(l.ref));
  const chamadas = [];

  const fetchImpl = async (url, init) => {
    chamadas.push({ url, init });
    const parsed = new URL(url);
    const limit = Number(parsed.searchParams.get("limit"));
    const offset = Number(parsed.searchParams.get("offset"));
    const fatia = itensDaOrg.slice(offset, offset + limit);
    return respostaApi(url, { projects: fatia });
  };

  const r = await conferirOrgAoVivo({
    lojas: lojas320,
    slug: SLUG,
    token: TOKEN,
    fetchImpl,
  });

  assertEquals(r.ok, true);
  assertEquals(r.motivo, null);
  assertEquals(r.lojas.length, total);
  assertEquals(r.lojas, lojas320);
  assertEquals(r.recusadas, []);
  assertEquals(
    chamadas.map((c) => c.url),
    [urlDaPagina(0), urlDaPagina(100), urlDaPagina(200), urlDaPagina(300)],
  );
  for (const c of chamadas) {
    assertEquals(c.init.method, "GET");
    assertEquals(c.init.redirect, "error");
    assertEquals(c.init.headers.Authorization, `Bearer ${TOKEN}`);
    assertEquals(c.init.headers.Accept, "application/json");
    assert(c.init.signal instanceof AbortSignal);
  }

  // 321ª loja ausente das 4 páginas = apenas ela vira FORA_DA_ORG
  const ausente = {
    projeto: "loja-321",
    ref: refPorIndice(999),
    apelido: "L321",
  };
  const rComAusente = await conferirOrgAoVivo({
    lojas: [...lojas320, ausente],
    slug: SLUG,
    token: TOKEN,
    fetchImpl,
  });
  assertEquals(rComAusente.ok, true);
  assertEquals(rComAusente.lojas.length, total);
  assertEquals(rComAusente.recusadas.length, 1);
  assertEquals(rComAusente.recusadas[0].ref, ausente.ref);
  assertEquals(
    rComAusente.recusadas[0].motivo,
    MOTIVOS_DA_ORG_AO_VIVO.FORA_DA_ORG,
  );
  assertSemVazamento(rComAusente, "321ª loja ausente");
});

Deno.test("API paginada: exatamente 100 projetos consulta offset=100 vazio e encerra com sucesso", async () => {
  const lojas100 = Array.from({ length: 100 }, (_, i) => ({
    projeto: `loja-${i + 1}`,
    ref: refPorIndice(i),
  }));
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    const offset = Number(new URL(url).searchParams.get("offset"));
    const projects = offset === 0 ? lojas100.map((l) => projeto(l.ref)) : [];
    return respostaApi(url, { projects });
  };
  const r = await conferirOrgAoVivo({
    lojas: lojas100,
    slug: SLUG,
    token: TOKEN,
    fetchImpl,
  });
  assertEquals(r.ok, true);
  assertEquals(r.lojas.length, 100);
  assertEquals(r.recusadas, []);
  assertEquals(urls, [urlDaPagina(0), urlDaPagina(100)]);
});

Deno.test("API paginada: aceita organization_slug === slug e itens sem organization_slug com organization_id + response.url exata; recusa divergente e ausência de URL exata", async () => {
  // 1) itens com organization_slug === slug (mesmo quando new Response tem url === "")
  const rComSlug = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ projects: [projeto(REF_A), projeto(REF_B)] }),
        { status: 200 },
      ),
  });
  assertEquals(rComSlug.ok, true);
  assertEquals(rComSlug.lojas, [...LOJAS]);

  // 2) itens SEM organization_slug (só organization_id + ref) com response.url EXATA
  const semSlug = (ref) => ({
    ref,
    name: `projeto ${ref}`,
    organization_id: "org-uuid-opaco-12345",
    status: "ACTIVE_HEALTHY",
  });
  const rSemSlugComUrlExata = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) =>
      respostaApi(url, { projects: [semSlug(REF_A), semSlug(REF_B)] }),
  });
  assertEquals(rSemSlugComUrlExata.ok, true);
  assertEquals(rSemSlugComUrlExata.lojas, [...LOJAS]);

  // 3) formato só `id` (sem `ref`) com response.url exata aceito; ref !== id recusado
  const rSoId = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) =>
      respostaApi(url, {
        projects: [
          { id: REF_A, organization_id: "org-uuid" },
          { id: REF_B, organization_id: "org-uuid" },
        ],
      }),
  });
  assertEquals(rSoId.ok, true);
  assertEquals(rSoId.lojas, [...LOJAS]);

  const rRefIdDiverge = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) =>
      respostaApi(url, {
        projects: [projeto(REF_A), projeto(REF_B, { id: REF_C })],
      }),
  });
  assertInvalidoApi(rRefIdDiverge, "API ref !== id");

  // 4) item SEM organization_slug quando response.url é vazia ("") ou ausente = INVENTARIO_INVALIDO
  const rSemSlugSemUrl = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ projects: [semSlug(REF_A), semSlug(REF_B)] }),
        { status: 200 },
      ),
  });
  assertInvalidoApi(
    rSemSlugSemUrl,
    "item sem organization_slug e response.url vazia",
  );

  // 5) item com organization_slug de OUTRA org = falha fechado (sem vazar OUTRA_ORG!)
  const rOutraOrg = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) =>
      respostaApi(url, {
        projects: [projeto(REF_A), projeto(REF_B, { slug: OUTRA_ORG })],
      }),
  });
  assertInvalidoApi(rOutraOrg, "item com organization_slug de outra org");

  // 6) item com organization_slug de tipo inválido (null, "", número) = INVENTARIO_INVALIDO
  for (const slugRuim of [null, "", 123, {}]) {
    const rRuim = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      fetchImpl: async (url) =>
        respostaApi(url, {
          projects: [
            projeto(REF_A),
            { ...projeto(REF_B), organization_slug: slugRuim },
          ],
        }),
    });
    assertInvalidoApi(
      rRuim,
      `organization_slug inválido (${String(slugRuim)})`,
    );
  }
});

Deno.test("API paginada: teto MAX_PAGINAS_ORG (50 páginas cheias) falha fechado e NUNCA trunca; 49 cheias + 99 passa", async () => {
  let chamadas50 = 0;
  const loja0 = { projeto: "loja-0", ref: refPorIndice(0) };
  const fetch50Cheias = async (url) => {
    chamadas50++;
    const offset = Number(new URL(url).searchParams.get("offset"));
    const projects = Array.from({ length: 100 }, (_, i) =>
      projeto(refPorIndice(offset + i)),
    );
    return respostaApi(url, { projects });
  };
  const rCheio = await conferirOrgAoVivo({
    lojas: [loja0],
    slug: SLUG,
    token: TOKEN,
    fetchImpl: fetch50Cheias,
  });
  assertInvalidoApi(rCheio, "50 páginas cheias");
  assertEquals(chamadas50, 50, "para exatamente no teto de 50 páginas");

  // 49 páginas cheias (4900) + 50ª página com 99 itens (4999) = passa!
  let chamadas4999 = 0;
  const loja4999 = { projeto: "loja-4999", ref: refPorIndice(4998) };
  const fetch4999 = async (url) => {
    chamadas4999++;
    const offset = Number(new URL(url).searchParams.get("offset"));
    const qtd = offset === 4900 ? 99 : 100;
    const projects = Array.from({ length: qtd }, (_, i) =>
      projeto(refPorIndice(offset + i)),
    );
    return respostaApi(url, { projects });
  };
  const r4999 = await conferirOrgAoVivo({
    lojas: [loja0, loja4999],
    slug: SLUG,
    token: TOKEN,
    fetchImpl: fetch4999,
  });
  assertEquals(r4999.ok, true);
  assertEquals(r4999.lojas, [loja0, loja4999]);
  assertEquals(chamadas4999, 50);
});

Deno.test("API paginada: estagnação (página cheia repetindo os mesmos refs, API ignorando offset) falha fechado na 2ª página", async () => {
  const paginaFixa = Array.from({ length: 100 }, (_, i) =>
    projeto(refPorIndice(i)),
  );
  let chamadas = 0;
  const r = await conferirOrgAoVivo({
    lojas: [{ projeto: "loja-0", ref: refPorIndice(0) }],
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) => {
      chamadas++;
      return respostaApi(url, { projects: paginaFixa });
    },
  });
  assertInvalidoApi(r, "estagnação");
  assertEquals(chamadas, 2, "detecta estagnação logo na 2ª página");
});

Deno.test("API paginada: redirect: 'error', redirected: true, response.url divergente e erro de redirect undici falham fechado sem vazar segredo", async () => {
  // 1) erro estilo Node 24/undici (TypeError('fetch failed', { cause: Error('unexpected redirect') }))
  const erroRedirectUndici = new TypeError(`fetch failed ${TOKEN} ${CRU}`, {
    cause: new Error(
      `unexpected redirect to https://evil.invalid/?token=${TOKEN}&body=${CRU}`,
    ),
  });
  let chamadasUndici = 0;
  const rUndici = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (_url, init) => {
      chamadasUndici++;
      assertEquals(init.redirect, "error");
      throw erroRedirectUndici;
    },
  });
  assertEquals(chamadasUndici, 1);
  assertInvalidoApi(rUndici, "erro de redirect undici");

  // 2) response.redirected === true
  let cancelouRedirect = false;
  const rRedirected = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) => {
      const stream = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(
            new TextEncoder().encode(
              JSON.stringify({ projects: [projeto(REF_A), projeto(REF_B)] }),
            ),
          );
          ctrl.close();
        },
        cancel() {
          cancelouRedirect = true;
        },
      });
      const res = new Response(stream, { status: 200 });
      Object.defineProperty(res, "url", { value: url });
      Object.defineProperty(res, "redirected", { value: true });
      return res;
    },
  });
  assertInvalidoApi(rRedirected, "response.redirected === true");
  assertEquals(cancelouRedirect, true, "cancela corpo ao rejeitar redirect");

  // 3) response.url divergente (outra org ou outro host) mesmo com organization_slug === SLUG
  const urlsDivergentes = [
    urlDaPagina(0, OUTRA_ORG),
    `https://evil.invalid/v1/organizations/${SLUG}/projects?limit=100&offset=0`,
    urlDaPagina(100, SLUG),
  ];
  for (const urlErrada of urlsDivergentes) {
    const rUrlErrada = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      fetchImpl: async (url) =>
        respostaApi(
          url,
          { projects: [projeto(REF_A), projeto(REF_B)] },
          { urlResposta: urlErrada },
        ),
    });
    assertInvalidoApi(rUrlErrada, `response.url divergente (${urlErrada})`);
  }
});

Deno.test("API paginada: HTTP 401/403/500, falha na 2ª página e exceção rica em segredo falham fechado sem vazar token nem corpo", async () => {
  for (const status of [401, 403, 404, 429, 500, 503]) {
    let chamadas = 0;
    const r = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      fetchImpl: async (url) => {
        chamadas++;
        return respostaApi(
          url,
          JSON.stringify({
            message: `Unauthorized ${TOKEN} ${CRU} https://evil.invalid/`,
          }),
          { status },
        );
      },
    });
    assertEquals(chamadas, 1, `HTTP ${status}: fetchImpl deve ser chamado`);
    assertInvalidoApi(r, `HTTP ${status}`);
    assert(
      r.detalhe.includes(`HTTP ${status}`),
      `HTTP ${status}: detalhe deveria reportar HTTP ${status}, veio: ${r.detalhe}`,
    );
  }

  // página 1 dá 200 OK com 100 itens, página 2 dá HTTP 500 -> falha fechado, nunca devolve parcial!
  const loja0 = { projeto: "loja-0", ref: refPorIndice(0) };
  let chamadasMeio = 0;
  const rMeio = await conferirOrgAoVivo({
    lojas: [loja0],
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) => {
      chamadasMeio++;
      const offset = Number(new URL(url).searchParams.get("offset"));
      if (offset === 0) {
        return respostaApi(url, {
          projects: Array.from({ length: 100 }, (_, i) =>
            projeto(refPorIndice(i)),
          ),
        });
      }
      return respostaApi(url, `Internal Error ${TOKEN} ${CRU}`, {
        status: 500,
      });
    },
  });
  assertEquals(
    chamadasMeio,
    2,
    "deve chamar página 1 e página 2 antes de falhar",
  );
  assertInvalidoApi(rMeio, "HTTP 500 na 2ª página");

  // erro assíncrono e síncrono contendo TOKEN e CRU em message, stack e cause
  const erroComSegredo = new Error(
    `boom ${TOKEN} ${CRU} https://evil.invalid`,
    {
      cause: new Error(`cause ${TOKEN} ${CRU}`),
    },
  );
  erroComSegredo.stack = `Error: ${TOKEN} ${CRU}\n  at https://evil.invalid/a.js:1:1`;

  let chamadasAsync = 0;
  assertInvalidoApi(
    await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      fetchImpl: async () => {
        chamadasAsync++;
        throw erroComSegredo;
      },
    }),
    "fetch rejeitou com segredo",
  );
  assertEquals(chamadasAsync, 1);

  let chamadasSync = 0;
  assertInvalidoApi(
    await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      fetchImpl: () => {
        chamadasSync++;
        throw erroComSegredo;
      },
    }),
    "fetch lançou sincronamente com segredo",
  );
  assertEquals(chamadasSync, 1);
});

Deno.test("API paginada: payload inválido (array raiz, projects não-lista, JSON quebrado, vazio) e teto de corpo streaming", async () => {
  const casos = {
    "array na raiz (contrato errado)": JSON.stringify([
      projeto(REF_A),
      projeto(REF_B),
    ]),
    "projects é texto": JSON.stringify({ projects: "nao", CRU }),
    "projects é null": JSON.stringify({ projects: null, CRU }),
    "objeto sem projects": JSON.stringify({ items: [projeto(REF_A)], CRU }),
    "raiz null": "null",
    "JSON quebrado": `{"projects":[{"ref":"${REF_A}"${CRU}`,
    "corpo vazio": "",
    "projects vazio com inventário não vazio": JSON.stringify({ projects: [] }),
    "nenhuma loja do inventário presente": JSON.stringify({
      projects: [projeto(REF_C)],
    }),
    "item null em projects": JSON.stringify({
      projects: [projeto(REF_A), null],
    }),
    "item sem ref nem id": JSON.stringify({
      projects: [{ organization_slug: SLUG, name: CRU }],
    }),
  };
  for (const [nome, corpo] of Object.entries(casos)) {
    let chamadas = 0;
    const r = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      fetchImpl: async (url) => {
        chamadas++;
        return respostaApi(url, corpo);
      },
    });
    assertEquals(chamadas, 1, `${nome}: deve chamar fetchImpl`);
    assertInvalidoApi(r, nome);
  }

  // content-length acima do limite cancela stream ANTES de puxar chunks
  let puxouChunkHeader = false;
  let cancelouHeader = false;
  const rHeaderGrande = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) => {
      const stream = new ReadableStream(
        {
          pull(ctrl) {
            puxouChunkHeader = true;
            ctrl.enqueue(new Uint8Array(1024));
            ctrl.close();
          },
          cancel() {
            cancelouHeader = true;
          },
        },
        { highWaterMark: 0 },
      );
      const res = new Response(stream, {
        status: 200,
        headers: { "content-length": String(MAX_BYTES_PAGINA_ORG + 1) },
      });
      Object.defineProperty(res, "url", { value: url });
      return res;
    },
  });
  assertInvalidoApi(rHeaderGrande, "content-length acima do limite");
  assertEquals(
    puxouChunkHeader,
    false,
    "não lê corpo quando content-length excede teto",
  );
  assertEquals(
    cancelouHeader,
    true,
    "cancela stream quando content-length excede teto",
  );

  // stream chunked sem content-length que ultrapassa o teto: cancela sem materializar tudo
  const tamanhoChunk = 256 * 1024;
  let chunksPuxados = 0;
  let cancelouStream = false;
  const rStreamGrande = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    fetchImpl: async (url) => {
      const stream = new ReadableStream({
        pull(ctrl) {
          chunksPuxados++;
          if (chunksPuxados > 40) {
            ctrl.close();
            return;
          }
          ctrl.enqueue(new Uint8Array(tamanhoChunk).fill(97));
        },
        cancel() {
          cancelouStream = true;
        },
      });
      const res = new Response(stream, { status: 200 });
      Object.defineProperty(res, "url", { value: url });
      return res;
    },
  });
  assertInvalidoApi(rStreamGrande, "stream acima do limite de bytes");
  assertEquals(
    cancelouStream,
    true,
    "cancela stream ao estourar teto de bytes",
  );
  assert(
    chunksPuxados <= 12,
    `esperava parar logo após o teto (~9 chunks de 256 KiB), puxou ${chunksPuxados}`,
  );
});

Deno.test("API paginada: prazo total (tempoLimiteMs) aborta via AbortController, compartilha saldo entre páginas e limpa timers/streams", async () => {
  // 1) timeout na 1ª página: aborta signal e não vaza rejeição tardia
  let sinalVisto = null;
  let rejeitarDepois;
  const rTimeout1 = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    tempoLimiteMs: 25,
    fetchImpl: (_url, init) => {
      sinalVisto = init.signal;
      return new Promise((_ok, falha) => {
        rejeitarDepois = falha;
      });
    },
  });
  assertInvalidoApi(rTimeout1, "timeout na 1ª página");
  assertEquals(sinalVisto?.aborted, true, "AbortController abortou o signal");
  rejeitarDepois(new Error(`late ${TOKEN} ${CRU}`));
  await new Promise((ok) => setTimeout(ok, 10));

  // 2) prazo compartilhado entre páginas: página 1 gasta ~35ms de 60ms, página 2 estoura no saldo restante
  let sinalPagina2 = null;
  const inicio = performance.now();
  const rTimeout2 = await conferirOrgAoVivo({
    lojas: [{ projeto: "loja-0", ref: refPorIndice(0) }],
    slug: SLUG,
    token: TOKEN,
    tempoLimiteMs: 60,
    fetchImpl: async (url, init) => {
      const offset = Number(new URL(url).searchParams.get("offset"));
      if (offset === 0) {
        await new Promise((ok) => setTimeout(ok, 35));
        return respostaApi(url, {
          projects: Array.from({ length: 100 }, (_, i) =>
            projeto(refPorIndice(i)),
          ),
        });
      }
      sinalPagina2 = init.signal;
      return new Promise((_ok, falha) => {
        init.signal.addEventListener("abort", () =>
          falha(new Error(`aborted ${TOKEN}`)),
        );
      });
    },
  });
  const duracaoMs = performance.now() - inicio;
  assertInvalidoApi(rTimeout2, "timeout no saldo restante da 2ª página");
  assertEquals(sinalPagina2?.aborted, true);
  assert(
    duracaoMs < 200,
    `prazo total deveria estourar em ~60ms, levou ${Math.round(duracaoMs)}ms`,
  );

  // 3) corpo pendurado no stream também estoura o prazo e cancela o stream sem vazar recurso
  let cancelouPendurado = false;
  const rStreamPendurado = await conferirOrgAoVivo({
    lojas: LOJAS,
    slug: SLUG,
    token: TOKEN,
    tempoLimiteMs: 25,
    fetchImpl: async (url) => {
      const stream = new ReadableStream({
        pull() {
          return new Promise(() => {});
        },
        cancel() {
          cancelouPendurado = true;
        },
      });
      const res = new Response(stream, { status: 200 });
      Object.defineProperty(res, "url", { value: url });
      return res;
    },
  });
  assertInvalidoApi(rStreamPendurado, "stream pendurado");
  assertEquals(cancelouPendurado, true, "cancela leitor pendente no timeout");
});

Deno.test("seleção produção vs legado e validação de opções: sem executarArquivo/fetchImpl usa globalThis.fetch; com executarArquivo não toca fetch", async () => {
  const fetchOriginal = globalThis.fetch;
  try {
    // 1) produção (sem executarArquivo, sem fetchImpl, mesmo sem PATH/HOME): usa globalThis.fetch na URL paginada
    const urlsProducao = [];
    globalThis.fetch = async (url, init) => {
      urlsProducao.push({ url, init });
      return respostaApi(url, { projects: [projeto(REF_A), projeto(REF_B)] });
    };
    const rProd = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      ambiente: {},
    });
    assertEquals(rProd.ok, true);
    assertEquals(rProd.lojas, [...LOJAS]);
    assertEquals(urlsProducao.length, 1);
    assertEquals(urlsProducao[0].url, urlDaPagina(0));

    // 2) legado (com executarArquivo, sem fetchImpl): usa CLI e NUNCA toca globalThis.fetch
    let tocouFetch = false;
    globalThis.fetch = async () => {
      tocouFetch = true;
      throw new Error("não deveria tocar rede no caminho legado CLI");
    };
    const { chamadas, executar } = dubleQueResponde(
      JSON.stringify([projeto(REF_A), projeto(REF_B)]),
    );
    const rLegado = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      ambiente: AMBIENTE,
      executarArquivo: executar,
    });
    assertEquals(rLegado.ok, true);
    assertEquals(rLegado.lojas, [...LOJAS]);
    assertEquals(chamadas.length, 1);
    assertEquals(tocouFetch, false);

    // 3) com fetchImpl E executarArquivo juntos: fetchImpl prevalece, CLI não é chamado
    let chamouCli = false;
    const rPreferencia = await conferirOrgAoVivo({
      lojas: LOJAS,
      slug: SLUG,
      token: TOKEN,
      ambiente: AMBIENTE,
      executarArquivo: async () => {
        chamouCli = true;
        return { stdout: "[]" };
      },
      fetchImpl: async (url) =>
        respostaApi(url, { projects: [projeto(REF_A), projeto(REF_B)] }),
    });
    assertEquals(rPreferencia.ok, true);
    assertEquals(chamouCli, false);

    // 3b) globalThis.fetch indisponível em modo produção falha fechado sem lançar
    globalThis.fetch = undefined;
    assertInvalidoApi(
      await conferirOrgAoVivo({
        lojas: LOJAS,
        slug: SLUG,
        token: TOKEN,
      }),
      "globalThis.fetch ausente",
    );
  } finally {
    globalThis.fetch = fetchOriginal;
  }

  // 4) fetchImpl ou executarArquivo não-função = INVENTARIO_INVALIDO (mesmo com lojas vazias)
  for (const ruim of ["nao", 123, null, {}]) {
    assertInvalidoApi(
      await conferirOrgAoVivo({
        lojas: LOJAS,
        slug: SLUG,
        token: TOKEN,
        fetchImpl: ruim,
      }),
      `fetchImpl inválido (${String(ruim)})`,
    );
    assertInvalidoApi(
      await conferirOrgAoVivo({
        lojas: [],
        slug: SLUG,
        token: TOKEN,
        fetchImpl: ruim,
      }),
      `fetchImpl inválido com lojas vazias (${String(ruim)})`,
    );
    assertInvalidoApi(
      await conferirOrgAoVivo({
        lojas: LOJAS,
        slug: SLUG,
        token: TOKEN,
        ambiente: AMBIENTE,
        executarArquivo: ruim,
      }),
      `executarArquivo inválido (${String(ruim)})`,
    );
  }

  // 5) inventário vazio com fetchImpl válido não chama rede
  let chamouFetchVazio = false;
  const rVazio = await conferirOrgAoVivo({
    lojas: [],
    slug: "",
    token: "",
    fetchImpl: async () => {
      chamouFetchVazio = true;
      return respostaApi(urlDaPagina(0), { projects: [] });
    },
  });
  assertEquals(rVazio, { ok: true, motivo: null, lojas: [], recusadas: [] });
  assertEquals(chamouFetchVazio, false);

  // 6) tempoLimiteMs inválido, slug traversal e token com quebra de linha recusados antes da rede
  let chamouFetchInvalido = false;
  const fetchEspiao = async () => {
    chamouFetchInvalido = true;
    return respostaApi(urlDaPagina(0), { projects: [] });
  };
  for (const extra of [
    { tempoLimiteMs: 0 },
    { tempoLimiteMs: -10 },
    { tempoLimiteMs: Number.NaN },
    { tempoLimiteMs: "50" },
    { slug: ".." },
    { slug: "." },
    { slug: "org/outra" },
    { token: `${TOKEN}\r\nX-Injected: 1` },
  ]) {
    assertInvalidoApi(
      await conferirOrgAoVivo({
        lojas: LOJAS,
        slug: SLUG,
        token: TOKEN,
        fetchImpl: fetchEspiao,
        ...extra,
      }),
      `entrada inválida API (${JSON.stringify(extra)})`,
    );
  }
  assertEquals(chamouFetchInvalido, false);
});
