// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes do próprio arquivo. */
/**
 * O comando que troca o endereço neutro de uma loja EM BRANCO pelo endereço com
 * o nome da lojista, antes da entrega (scripts/frota/endereco-com-nome.mjs). O
 * que este arquivo trava:
 *  - o ensaio é o padrão: nenhum pedido de rede, nenhum spawn, nada gravado;
 *  - IKCOUS, Savy e os alvos legados são recusados antes de qualquer rede;
 *  - --aplicar só toca em algo com o atestado da caderneta: ela tem a porta de
 *    troca e a loja está lá, ativa. Sem isso o SQL final falharia depois de a
 *    Vercel já ter o alias, o que para a publicação de toda a frota;
 *  - só base sem conta e ainda não entregue; nome ocupado vira recusa com
 *    sugestão e nada mais muda;
 *  - o endereço neutro SAI da lista de voltas do login (um nome largado não
 *    pode continuar recebendo o retorno de um login);
 *  - o cadastro do repositório só muda depois que o porteiro serve a loja no
 *    endereço novo; repetir não muda mais nada.
 *
 * Nenhuma rede real: gestão, Vercel e porteiro são falsos, o cofre é de
 * memória, os arquivos são textos em memória. Dados inventados.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { criarCofreMemoria } from "../scripts/frota/cofre-local.mjs";
import {
  cadastroComNome,
  enderecoComNome,
  lerArgumentos,
  sqlConferirCaderneta,
  sqlDaCadernetaNova,
  sqlDaLojaNova,
} from "../scripts/frota/endereco-com-nome.mjs";
import { ErroDoComando } from "../scripts/frota/nova-loja.mjs";

const REF = "refdalojanovaaaaaaaa";
const SLUG = "vitrine-teste";
const NOME = "atelie-exemplo";
const NEUTRO = `${SLUG}.vercel.app`;
const NOVO = `${NOME}.vercel.app`;
const REF_IKCOUS = "cafkrminfnokvgjqtkle";
const REF_SAVY = "gnjsrucsmjkajijrakzr";
const REF_LEGADO = "refdosandboxaaaaaaaa";
const REF_OUTRA = "refdeoutralojaaaaaaa";
const ACCESS = ["sbp", "oauth", "ACCESS_FALSO_0123456789abcdef"].join("_");
const AGORA = 1_800_000_000_000;
/** O que o SELECT de conferência mostra numa caderneta pronta para a troca. */
const ATESTADO = `com-troca:ativa:${REF}:${NEUTRO}`;

const LOJAS = {
  lojas: {
    loja: { ref: REF_IKCOUS, classe: "legado" },
    sandbox: { ref: REF_LEGADO, classe: "legado" },
    "ikcous-publicada": { ref: REF_IKCOUS, classe: "assinante" },
    savy: { ref: REF_SAVY, classe: "assinante" },
    "outra-loja": { ref: REF_OUTRA, classe: "assinante" },
    [SLUG]: { ref: REF, classe: "assinante" },
  },
};

const CANAIS = `{
  "canais": {
    "${REF_OUTRA}": {
      "nome": "outra-loja",
      "enderecoDeReserva": "outra-loja.vercel.app",
      "functionsPublicaveis": ["criar-pagamento"]
    },
    "${REF}": {
      "nome": "${SLUG}",
      "enderecoDeReserva": "${NEUTRO}",
      "functionsPublicaveis": ["criar-pagamento"]
    }
  }
}
`;

const POLITICA = `{
  "projetoVercel": {
    "id": "prj_FALSO0123456789",
    "time": "team_FALSO0123456789",
    "escopo": "time-de-mentira"
  },
  "enderecosEsperados": [
    {
      "dominio": "apelido-velho.vercel.app",
      "estado": "redirecionamento",
      "para": "outra-loja.vercel.app"
    }
  ],
  "enderecosDeReserva": [
    "outra-loja.vercel.app",
    "${NEUTRO}"
  ]
}
`;

const resposta = (status, corpo, cabecalhos = {}) =>
  new Response(corpo === undefined ? null : JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json", ...cabecalhos },
  });

/** O mundo falso: a loja (banco e Auth), a Vercel, a caderneta e o porteiro. */
function mundo(o = {}) {
  const m = {
    chamadas: [],
    spawns: [],
    banco: {
      contas: 0,
      donos: 0,
      manutencao: true,
      dominio: NEUTRO,
      reserva: {
        ref: REF,
        slug: SLUG,
        em_entrega: false,
        pronta: false,
        em_execucao: false,
      },
      ...o.banco,
    },
    auth: {
      site_url: `https://${NEUTRO}`,
      uri_allow_list: `https://${NEUTRO}/**,https://outro.exemplo.test/**`,
      ...o.auth,
    },
    vercel: new Set(o.noProjeto ?? [NEUTRO]),
    caderneta: o.caderneta ?? NEUTRO,
  };

  m.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = init.method ?? "GET";
    const corpo = typeof init.body === "string" ? init.body : "";
    const chamada = { host: u.host, u, metodo, url: String(url), corpo };
    m.chamadas.push(chamada);
    const forcada = await o.falhar?.(chamada, m);
    if (forcada) return forcada;
    if (u.host === "api.supabase.com") {
      if (u.pathname === "/v1/oauth/token") {
        return resposta(200, {
          access_token: ACCESS,
          refresh_token: "refresh-FALSO-dois-0123456789",
          expires_in: 86400,
        });
      }
      if (u.pathname === `/v1/projects/${REF}/config/auth`) {
        if (metodo === "PATCH") Object.assign(m.auth, JSON.parse(corpo));
        return resposta(200, { ...m.auth });
      }
      if (u.pathname === `/v1/projects/${REF}/database/query`) {
        const { query } = JSON.parse(corpo);
        const r = m.banco.reserva;
        if (query.startsWith("BEGIN")) {
          m.banco.dominio = NOVO;
          if (r) r.slug = NOME;
          return resposta(201, [{ gravado: true }]);
        }
        if (query.includes("FROM public.ikcous_reserva_entrega")) {
          return resposta(201, r ? [{ leitura_filtrada: false, ...r }] : []);
        }
        return resposta(201, [
          {
            leitura_filtrada: false,
            contas: m.banco.contas,
            donos: m.banco.donos,
            manutencao: m.banco.manutencao,
            dominio: m.banco.dominio,
            tem_reserva: r !== null,
          },
        ]);
      }
      return resposta(404, {});
    }
    if (u.host === NOVO && u.pathname === "/identidade.json") {
      if (m.caderneta !== NOVO || !m.vercel.has(NOVO)) {
        return resposta(503, {}, { "x-ikcous-caderneta": "miss" });
      }
      return resposta(
        200,
        { host: NOVO, conexao: { supabaseUrl: `https://${REF}.supabase.co` } },
        { "x-ikcous-caderneta": "hit" },
      );
    }
    return resposta(404, {});
  };

  // a CLI da Vercel (`vercel api <caminho> -X <metodo> ...`)
  m.runner = async (args) => {
    m.spawns.push(args);
    const metodo = args[args.indexOf("-X") + 1];
    const forcada = o.vercelResponde?.(metodo, args, m);
    if (forcada) return forcada;
    if (metodo === "GET") {
      const host = args[1].split("/domains/")[1].split("?")[0];
      return m.vercel.has(host)
        ? {
            codigo: 0,
            saida: JSON.stringify({
              name: host,
              projectId: "prj_FALSO0123456789",
              verified: true,
            }),
            erro: "",
          }
        : {
            codigo: 1,
            saida: "",
            erro: "Error: Project Domain not found. (404)\n",
          };
    }
    const host = args.find((a) => a.startsWith("name=")).slice(5);
    m.vercel.add(host);
    return {
      codigo: 0,
      saida: JSON.stringify({ name: host, projectId: "prj_FALSO0123456789" }),
      erro: "",
    };
  };
  return m;
}

async function montar(o = {}) {
  const m = mundo(o);
  const cofre = criarCofreMemoria();
  await cofre.gravar(
    "org-ikcous-lojas",
    JSON.stringify({
      versao: 1,
      clientId: "cliente-falso",
      clientSecret: "segredo-do-app-falso",
      redirectUri: "https://gestao.exemplo.test/autorizado",
      refresh: "refresh-FALSO-um-0123456789",
    }),
  );
  const arquivos = new Map([
    ["lojas.json", JSON.stringify(o.lojas ?? LOJAS)],
    ["canais-de-backend.json", o.canais ?? CANAIS],
    ["politica.json", o.politica ?? POLITICA],
  ]);
  const gravados = [];
  const registros = new Map(Object.entries(o.registros ?? {}));
  const tela = [];
  const estadoDaLoja = o.estado ?? {
    versao: 1,
    slug: SLUG,
    passos: { "criar-projeto": { veredito: "SIM", ref: o.ref ?? REF } },
  };
  let travada = false;
  const ocupadaPorOutro = o.travada === true;
  const deps = {
    fetch: m.fetch,
    cofre,
    agora: () => AGORA,
    vercel: m.runner,
    estado: {
      ler: async (slug) => (slug === estadoDaLoja.slug ? estadoDaLoja : null),
      travar: async () => {
        if (ocupadaPorOutro) {
          throw new ErroDoComando("Outro comando da loja está rodando.", {
            codigo: "TRAVADO",
          });
        }
        assert(!travada, "trava já tomada");
        travada = true;
        return async () => {
          travada = false;
        };
      },
    },
    registro: {
      ler: async (slug) => registros.get(slug) ?? null,
      gravar: async (slug, r) => {
        registros.set(slug, structuredClone(r));
      },
    },
    arquivos: {
      ler: (nome) => arquivos.get(nome),
      gravar: (nome, texto) => {
        gravados.push(nome);
        arquivos.set(nome, texto);
      },
    },
    out: (l) => tela.push(l),
  };
  const rodar = (pedido = {}) =>
    enderecoComNome(
      { loja: SLUG, nome: NOME, aplicar: false, ...pedido },
      deps,
    );
  const aplicar = (pedido = {}) =>
    rodar({ aplicar: true, caderneta: ATESTADO, ...pedido });
  return {
    m,
    arquivos,
    gravados,
    registros,
    tela,
    rodar,
    aplicar,
    estaTravada: () => travada,
  };
}

const posts = (m) => m.spawns.filter((a) => a[a.indexOf("-X") + 1] === "POST");
const consultas = (m) =>
  m.chamadas
    .filter((c) => c.url.includes("database/query"))
    .map((c) => JSON.parse(c.corpo).query);
const escritasNoBanco = (m) =>
  consultas(m).filter((q) => q.startsWith("BEGIN"));
const patches = (m) => m.chamadas.filter((c) => c.metodo === "PATCH");

/** Nada mudou fora daqui: nem Vercel, nem banco, nem Auth, nem arquivo. */
function nadaMudou(t) {
  assertEquals(posts(t.m), [], "houve reserva na Vercel");
  assertEquals(escritasNoBanco(t.m), [], "houve escrita no banco");
  assertEquals(patches(t.m), [], "houve PATCH no Auth");
  assertEquals(t.gravados, [], "houve gravação no repositório");
}

Deno.test("ensaio (o padrão): sem rede, sem spawn, nada gravado", async () => {
  const t = await montar();
  const r = await t.rodar();
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertStringIncludes(r.mensagem, "ENSAIO");
  assertStringIncludes(r.mensagem, NOVO);
  assertStringIncludes(r.mensagem, "--aplicar");
  assertEquals(t.m.chamadas, []);
  assertEquals(t.m.spawns, []);
  assertEquals(t.registros.size, 0);
  nadaMudou(t);
  const tela = t.tela.join("\n");
  assertStringIncludes(tela, sqlConferirCaderneta({ slug: SLUG }));
  assertStringIncludes(tela, "IKCOUS_FROTA_URL");
  assertStringIncludes(r.mensagem, "--caderneta");
});

Deno.test("sem o atestado da caderneta: nada é lido da rede nem tocado, e o SELECT aparece", async () => {
  for (const caderneta of [
    undefined,
    "",
    "ativa",
    `ativa:${REF}`,
    `com-troca:ativa:${REF}`,
    `com-troca:ativa:${REF}:${NEUTRO} `,
  ]) {
    const t = await montar();
    const r = await t.aplicar({ caderneta });
    assertEquals(r.veredito, "INCERTO", `${caderneta}: ${r.mensagem}`);
    assertStringIncludes(r.mensagem, "--caderneta");
    assertStringIncludes(
      t.tela.join("\n"),
      sqlConferirCaderneta({ slug: SLUG }),
    );
    assertEquals(t.m.chamadas, [], String(caderneta));
    assertEquals(t.m.spawns, [], String(caderneta));
    assertEquals(t.registros.size, 0);
    nadaMudou(t);
  }
});

Deno.test("caderneta sem a porta de troca, sem a loja ou com ela fora do ar: NÃO antes de tocar", async () => {
  const casos = [
    [`sem-troca:ativa:${REF}:${NEUTRO}`, "frota_trocar_dominio"],
    ["com-troca:sem-loja:-:-", "não está na caderneta"],
    [`com-troca:adormecida:${REF}:${NEUTRO}`, "--acordar"],
    [`com-troca:encerrada:${REF}:${NEUTRO}`, "encerrada"],
    [`com-troca:desligada:${REF}:${NEUTRO}`, "desligada"],
    [`com-troca:ativa:${REF_OUTRA}:${NEUTRO}`, REF_OUTRA],
    [`com-troca:ativa:${REF}:terceiro.vercel.app`, "terceiro.vercel.app"],
  ];
  for (const [caderneta, aviso] of casos) {
    const t = await montar();
    const r = await t.aplicar({ caderneta });
    assertEquals(r.veredito, "NÃO", `${caderneta}: ${r.mensagem}`);
    assertStringIncludes(r.mensagem, aviso);
    assertEquals(t.m.chamadas, [], caderneta);
    assertEquals(t.m.spawns, [], caderneta);
    assertEquals(t.registros.size, 0);
    nadaMudou(t);
  }
});

Deno.test("o atestado tirado depois de a caderneta já ter virado também serve", async () => {
  const t = await montar();
  await t.aplicar();
  t.m.caderneta = NOVO;
  const r = await t.aplicar({ caderneta: `com-troca:ativa:${REF}:${NOVO}` });
  assertEquals(r.veredito, "SIM", r.mensagem);
});

Deno.test("SQL de conferência da caderneta: só leitura, uma linha mesmo sem a loja, com a porta e o estado", () => {
  const sql = sqlConferirCaderneta({ slug: SLUG });
  assert(sql.startsWith("SELECT"), sql);
  assert(!/\b(BEGIN|INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/.test(sql), sql);
  assertStringIncludes(
    sql,
    "to_regprocedure('public.frota_trocar_dominio(text, text, text, text, text, timestamptz)')",
  );
  assertStringIncludes(
    sql,
    `LEFT JOIN public.frota_lojas fl ON fl.id = '${SLUG}'`,
  );
  assertStringIncludes(sql, "fl.estado");
  assertStringIncludes(sql, "NOT fl.ativa");
  assertThrows(() => sqlConferirCaderneta({ slug: "x'; DROP" }));
});

Deno.test("IKCOUS, Savy e legados: recusa antes de qualquer rede", async () => {
  const projeto = (ref, slug = SLUG) => ({
    versao: 1,
    slug,
    passos: { "criar-projeto": { veredito: "SIM", ref } },
  });
  const casos = [
    { estado: projeto(REF_IKCOUS) },
    { estado: projeto(REF_SAVY) },
    { estado: projeto("dekxabvqdsuukijblazl") },
    { estado: projeto("lofznuxcvezrhxsgjqyg") },
    { estado: projeto(REF_LEGADO) },
    { estado: projeto(REF, "sandbox"), loja: "sandbox" },
    { estado: projeto(REF, "savy"), loja: "savy" },
    { estado: projeto(REF, "ikcous-publicada"), loja: "ikcous-publicada" },
  ];
  for (const caso of casos) {
    // o cadastro BATE com o pedido: quem barra é a guarda, não um desencontro
    const slug = caso.loja ?? SLUG;
    const ref = caso.estado.passos["criar-projeto"].ref;
    const t = await montar({
      estado: caso.estado,
      lojas: {
        lojas: { ...LOJAS.lojas, [slug]: { ...LOJAS.lojas[slug], ref } },
      },
      canais: CANAIS.replace(`"${REF}"`, `"${ref}"`).replace(
        `"${NEUTRO}"`,
        `"${slug}.vercel.app"`,
      ),
      politica: POLITICA.replace(`"${NEUTRO}"`, `"${slug}.vercel.app"`),
    });
    const r = await t.aplicar(caso.loja ? { loja: caso.loja } : {});
    assertEquals(r.veredito, "NÃO", `${JSON.stringify(caso)} ${r.mensagem}`);
    assertEquals(t.m.chamadas, []);
    assertEquals(t.m.spawns, []);
    nadaMudou(t);
  }
});

Deno.test("nome fora da regra da gestão ou de loja da casa: NÃO sem rede", async () => {
  for (const nome of [
    "ikcous-nova",
    "minha-savy",
    "Atelie",
    "atelie-",
    "a",
    "atelie--ana",
    "1atelie",
    "a".repeat(25),
    "admin",
    "lojas",
    "sandbox",
    "atelie.com",
    SLUG,
  ]) {
    const t = await montar();
    const r = await t.aplicar({ nome });
    assertEquals(r.veredito, "NÃO", `${nome}: ${r.mensagem}`);
    assertEquals(t.m.chamadas, [], nome);
    assertEquals(t.m.spawns, [], nome);
    nadaMudou(t);
  }
});

Deno.test("nome que o cadastro já dá a outra loja: NÃO com sugestão, sem rede", async () => {
  for (const nome of ["outra-loja", "apelido-velho"]) {
    const t = await montar();
    const r = await t.aplicar({ nome });
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertStringIncludes(r.mensagem, `${nome}-loja`);
    assertEquals(t.m.chamadas, []);
    assertEquals(t.m.spawns, []);
  }
});

Deno.test("base fora do cadastro deste checkout: NÃO sem rede", async () => {
  const { [SLUG]: _fora, ...lojas } = LOJAS.lojas;
  const t = await montar({ lojas: { lojas } });
  const r = await t.aplicar();
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertStringIncludes(r.mensagem, "cadastro");
  assertEquals(t.m.chamadas, []);
});

Deno.test("loja com conta, dona ou fora de manutenção: nada muda", async () => {
  for (const banco of [
    { contas: 1 },
    { donos: 1 },
    { manutencao: false },
    { dominio: "terceiro.vercel.app" },
    { dominio: null },
  ]) {
    const t = await montar({ banco });
    const r = await t.aplicar();
    assertEquals(r.veredito, "NÃO", `${JSON.stringify(banco)} ${r.mensagem}`);
    assertEquals(t.m.spawns, []);
    nadaMudou(t);
    assert(!t.estaTravada());
  }
});

Deno.test("base já entregue, em entrega ou de outro projeto: nada muda", async () => {
  const base = {
    ref: REF,
    slug: SLUG,
    em_entrega: false,
    pronta: false,
    em_execucao: false,
  };
  for (const reserva of [
    { ...base, pronta: true },
    { ...base, em_entrega: true },
    { ...base, em_execucao: true },
    { ...base, ref: REF_OUTRA },
    { ...base, slug: "um-terceiro" },
  ]) {
    const t = await montar({ banco: { reserva } });
    const r = await t.aplicar();
    assertEquals(r.veredito, "NÃO", `${JSON.stringify(reserva)} ${r.mensagem}`);
    assertEquals(t.m.spawns, []);
    nadaMudou(t);
  }
});

Deno.test("login apontando para um terceiro endereço: nada muda, nem na Vercel", async () => {
  for (const site_url of [
    "https://terceiro.vercel.app",
    "",
    "isto nao e url",
  ]) {
    const t = await montar({ auth: { site_url } });
    const r = await t.aplicar();
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertEquals(t.m.spawns, []);
    nadaMudou(t);
  }
});

Deno.test("nome ocupado na Vercel: recusa com sugestão e o resto fica como estava", async () => {
  for (const erro of [
    "Error: Domain is already in use by a different project. (409)\n",
    `{"error":{"code":"domain_already_in_use"}}`,
  ]) {
    const t = await montar({
      vercelResponde: (metodo) =>
        metodo === "POST" ? { codigo: 1, saida: "", erro } : null,
    });
    const r = await t.aplicar();
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertStringIncludes(r.mensagem, `${NOME}-loja`);
    assertEquals(escritasNoBanco(t.m), []);
    assertEquals(patches(t.m), []);
    assertEquals(t.gravados, []);
  }
});

Deno.test("endereço que já está no projeto sem pedido deste comando: não adota", async () => {
  const t = await montar({ noProjeto: [NEUTRO, NOVO] });
  const r = await t.aplicar();
  assertEquals(r.veredito, "NÃO", r.mensagem);
  nadaMudou(t);
});

Deno.test("pedido que saiu sem resposta aceita: INCERTO na retomada, sem escrever", async () => {
  const t = await montar({
    noProjeto: [NEUTRO, NOVO],
    registros: {
      [SLUG]: { nome: NOME, ref: REF, pedidoEm: "2027-01-15T00:00:00.000Z" },
    },
  });
  const r = await t.aplicar();
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  nadaMudou(t);
});

Deno.test("primeira rodada: Vercel, banco e login mudam; falta a caderneta e o repositório fica", async () => {
  const t = await montar();
  const r = await t.aplicar();
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertStringIncludes(r.mensagem, "caderneta");
  assertEquals(posts(t.m).length, 1);
  assert(posts(t.m)[0].includes(`name=${NOVO}`));
  assertEquals(escritasNoBanco(t.m).length, 1);
  assertEquals(t.m.auth.site_url, `https://${NOVO}`);
  // o neutro SAI da lista; o que não é dele fica
  assertEquals(
    t.m.auth.uri_allow_list,
    `https://outro.exemplo.test/**,https://${NOVO}/**`,
  );
  assertEquals(Object.keys(JSON.parse(patches(t.m)[0].corpo)).sort(), [
    "site_url",
    "uri_allow_list",
  ]);
  const tela = t.tela.join("\n");
  assertStringIncludes(tela, "frota_trocar_dominio");
  assertStringIncludes(tela, "banco de IKCOUS_FROTA_URL");
  assert(!tela.includes("projeto da IKCOUS"), tela);
  assertStringIncludes(tela, NOVO);
  assertEquals(t.gravados, []);
  assertEquals(t.registros.get(SLUG).nome, NOME);
  assert(t.registros.get(SLUG).reservadoEm);
  assert(!t.estaTravada());
});

Deno.test("depois da caderneta: SIM, cadastro do repositório atualizado; repetir não muda nada", async () => {
  const t = await montar();
  await t.aplicar();
  t.m.caderneta = NOVO; // o SQL rodou pelo MCP
  const r = await t.aplicar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertStringIncludes(r.mensagem, `ligar-base.mjs --loja ${SLUG}`);
  assertEquals(posts(t.m).length, 1, "reservou de novo");
  assertEquals(patches(t.m).length, 1, "mexeu no login de novo");
  assertEquals(t.gravados, ["canais-de-backend.json", "politica.json"]);

  assertEquals(
    t.arquivos.get("canais-de-backend.json"),
    CANAIS.replace(`"${NEUTRO}"`, `"${NOVO}"`),
  );
  const antes = JSON.parse(POLITICA);
  const depois = JSON.parse(t.arquivos.get("politica.json"));
  assertEquals(depois.enderecosDeReserva, ["outra-loja.vercel.app", NOVO]);
  assertEquals(depois.enderecosEsperados, [
    ...antes.enderecosEsperados,
    { dominio: NEUTRO, estado: "manutencao" },
  ]);
  assertEquals(depois.projetoVercel, antes.projetoVercel);

  const terceira = await t.aplicar();
  assertEquals(terceira.veredito, "SIM", terceira.mensagem);
  assertEquals(t.gravados.length, 2, "regravou o repositório");
  assertEquals(posts(t.m).length, 1);
});

Deno.test("base sem reserva de entrega: troca e avisa que a gestão ainda vai reservá-la", async () => {
  const t = await montar({ banco: { reserva: null } });
  const r = await t.aplicar();
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertEquals(escritasNoBanco(t.m).length, 1);
  assertStringIncludes(
    t.tela.join("\n"),
    `reservar-base.mjs --loja ${SLUG} --nome ${NOME}`,
  );
});

Deno.test("a entrega começou entre a leitura e a gravação: o banco recusa e o login não muda", async () => {
  const t = await montar({
    falhar: (c) =>
      c.url.includes("database/query") &&
      JSON.parse(c.corpo).query.startsWith("BEGIN")
        ? resposta(400, { message: "ERROR:  IKN03: troca recusada" })
        : null,
  });
  const r = await t.aplicar();
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertStringIncludes(r.mensagem, "entrega");
  assertEquals(patches(t.m), []);
  assertEquals(t.gravados, []);
});

Deno.test("resposta perdida na gravação: INCERTO se não ficou, segue se ficou", async () => {
  for (const ficou of [false, true]) {
    let uma = true;
    const t = await montar({
      falhar: (c, m) => {
        if (
          uma &&
          c.url.includes("database/query") &&
          JSON.parse(c.corpo).query.startsWith("BEGIN")
        ) {
          uma = false;
          if (ficou) {
            m.banco.dominio = NOVO;
            m.banco.reserva.slug = NOME;
          }
          throw new TypeError("caiu");
        }
        return null;
      },
    });
    const r = await t.aplicar();
    assertEquals(r.veredito, "INCERTO", r.mensagem);
    assertEquals(patches(t.m).length, ficou ? 1 : 0);
    assertEquals(t.gravados, []);
  }
});

Deno.test("o porteiro serve OUTRO banco no endereço novo: nunca SIM", async () => {
  const t = await montar({
    falhar: (c) =>
      c.host === NOVO
        ? resposta(
            200,
            {
              host: NOVO,
              conexao: { supabaseUrl: `https://${REF_OUTRA}.supabase.co` },
            },
            { "x-ikcous-caderneta": "hit" },
          )
        : null,
  });
  const r = await t.aplicar();
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertEquals(t.gravados, []);
});

Deno.test("login falha depois de a Vercel e o banco mudarem: avisa que a frota fica parada e a repetição termina", async () => {
  let uma = true;
  const t = await montar({
    falhar: (c) => {
      if (uma && c.metodo === "PATCH") {
        uma = false;
        return resposta(500, {});
      }
      return null;
    },
  });
  const r = await t.aplicar();
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertStringIncludes(r.mensagem, "ATENÇÃO");
  assertStringIncludes(r.mensagem, NOVO);
  assert(!t.estaTravada());

  t.m.caderneta = NOVO;
  const segunda = await t.aplicar();
  assertEquals(segunda.veredito, "SIM", segunda.mensagem);
  assertEquals(posts(t.m).length, 1);
  assertEquals(escritasNoBanco(t.m).length, 1);
  assertEquals(t.m.auth.site_url, `https://${NOVO}`);
});

Deno.test("recusa do banco depois de o nome entrar na Vercel: NÃO com o aviso do endereço que ficou", async () => {
  const t = await montar({
    falhar: (c) =>
      c.url.includes("database/query") &&
      JSON.parse(c.corpo).query.startsWith("BEGIN")
        ? resposta(400, { message: "ERROR:  IKN01: a loja ja tem conta" })
        : null,
  });
  const r = await t.aplicar();
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertStringIncludes(r.mensagem, "ATENÇÃO");
});

Deno.test("trocou de nome no meio: o endereço anterior ainda no projeto barra o segundo", async () => {
  const t = await montar({
    noProjeto: [NEUTRO, "primeiro-nome.vercel.app"],
    registros: {
      [SLUG]: {
        nome: "primeiro-nome",
        ref: REF,
        pedidoEm: "2027-01-15T00:00:00.000Z",
        reservadoEm: "2027-01-15T00:00:01.000Z",
      },
    },
  });
  const r = await t.aplicar();
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertStringIncludes(r.mensagem, "primeiro-nome");
  nadaMudou(t);
});

Deno.test("outro comando da mesma loja rodando: nada é lido da rede nem gravado", async () => {
  const t = await montar({ travada: true });
  const r = await t.aplicar();
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(t.m.chamadas, []);
  assertEquals(t.m.spawns, []);
  nadaMudou(t);
});

Deno.test("cadastro: edição do texto não mexe no resto, nem em arquivo com CRLF, e repetir não duplica", () => {
  for (const eol of ["\n", "\r\n"]) {
    const entrada = {
      canais: CANAIS.replaceAll("\n", eol),
      politica: POLITICA.replaceAll("\n", eol),
      neutro: NEUTRO,
      novo: NOVO,
    };
    const uma = cadastroComNome(entrada);
    const outra = cadastroComNome({ ...entrada, ...uma });
    assertEquals(outra, uma);
    assertEquals(
      uma.politica.split(eol).length,
      POLITICA.split("\n").length + 4,
    );
    if (eol === "\r\n") assert(!/(^|[^\r])\n/.test(uma.politica));
  }
});

Deno.test("SQL da loja: uma transação, reserva travada primeiro, guardas de conta e entrega", () => {
  const sql = sqlDaLojaNova({ ref: REF, slug: SLUG, nome: NOME });
  assert(sql.startsWith("BEGIN;"));
  assert(sql.trimEnd().endsWith("COMMIT;"));
  const reserva = sql.indexOf("UPDATE public.ikcous_reserva_entrega");
  const contas = sql.indexOf("auth.users");
  const ficha = sql.indexOf("UPDATE public.store_config");
  assert(reserva > 0 && reserva < contas && contas < ficha, sql);
  assertStringIncludes(sql, "pedido_id IS NULL");
  assertStringIncludes(sql, "NOT pronta");
  assertStringIncludes(sql, "manutencao IS TRUE");
  assertStringIncludes(sql, `dominio_publico IN ('${NEUTRO}', '${NOVO}')`);
});

Deno.test("SQL da caderneta: usa a porta de troca, numa transação, só com formatos fechados", () => {
  const sql = sqlDaCadernetaNova({ ref: REF, slug: SLUG, nome: NOME });
  assert(sql.startsWith("BEGIN;"));
  assertStringIncludes(sql, "'novo-em-preparo'");
  // voltar a um nome já usado: a linha "antigo" dele continua lá. Sem isto o INSERT estoura a chave; se a linha for de OUTRA
  // loja, a porta de troca recusa (SEM_PREPARO) e a transação inteira volta.
  assertStringIncludes(sql, "ON CONFLICT (host) DO NOTHING;");
  assertStringIncludes(sql, "public.frota_trocar_dominio(");
  assertStringIncludes(sql, `p_de => '${NEUTRO}'`);
  assertStringIncludes(sql, `p_para => '${NOVO}'`);
  assertThrows(() =>
    sqlDaCadernetaNova({ ref: REF, slug: SLUG, nome: "x'; DROP" }),
  );
  assertThrows(() => sqlDaLojaNova({ ref: "curto", slug: SLUG, nome: NOME }));
});

Deno.test("argumentos: --aplicar é a única forma de gravar; resto desconhecido não é ecoado", () => {
  assertEquals(lerArgumentos(["--loja", SLUG, "--nome", NOME]), {
    loja: SLUG,
    nome: NOME,
    aplicar: false,
  });
  assertEquals(
    lerArgumentos(["--loja", SLUG, "--nome", NOME, "--aplicar"]).aplicar,
    true,
  );
  assertEquals(
    lerArgumentos([
      "--loja",
      SLUG,
      "--nome",
      NOME,
      "--caderneta",
      ATESTADO,
      "--aplicar",
    ]).caderneta,
    ATESTADO,
  );
  const e = assertThrows(() => lerArgumentos(["--senha-secreta-colada"]));
  assert(!e.message.includes("senha-secreta-colada"));
  assertThrows(() => lerArgumentos(["--loja", SLUG]));
});
