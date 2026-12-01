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
  MOTIVOS_DA_ORG_AO_VIVO,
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
