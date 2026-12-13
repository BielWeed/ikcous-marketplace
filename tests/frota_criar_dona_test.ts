// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-unsafe-regex -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, e as regex só rodam sobre texto inventado aqui. */
/**
 * O PASSO `criar-dona` do nova-loja (scripts/frota/criar-dona.mjs; decisão do
 * sócio de 01/12/2026): a primeira administradora da loja nasce JÁ CONFIRMADA,
 * com SENHA PROVISÓRIA que o dono manda pelo WhatsApp (o e-mail de confirmação
 * não chega: gancho desligado, sem SMTP). O que este arquivo trava:
 *
 *  - a senha aparece UMA vez, só na tela interativa do dono (telaDoDono), e em
 *    nenhum outro lugar: nem saída, nem resultado (JSON), nem arquivo de
 *    estado, nem console, nem erro, nem corpo ou URL de pedido à gestão; a
 *    chave de serviço não aparece em lugar nenhum além do cabeçalho do pedido
 *    ao Auth da própria loja;
 *  - o e-mail é digitado DUAS vezes pela entrada (nunca por argumento);
 *    divergente ou fora do formato = NÃO sem rede nem estado;
 *  - conta já existente com esse e-mail: NÃO, e NADA é alterado (nem senha,
 *    nem confirmação); a chave de serviço nem chega a ser lida;
 *  - o pedido ao Auth leva email_confirm = true e só os campos da lista;
 *  - a senha é forte (>= 20 caracteres, alfabeto sem 0/O/1/l, 5 grupos) e uma
 *    senha fraca (gerador com defeito) NUNCA sai nem cria conta;
 *  - sem terminal interativo (stdout/stderr redirecionados) = NÃO ANTES de
 *    criar: a senha não teria onde aparecer;
 *  - falha depois de criar (tela que quebra, conta que não confirmou) apaga a
 *    conta que ESTE comando criou, e só ela;
 *  - resposta perdida do pedido de criação = INCERTO, sem senha mostrada;
 *  - rodar de novo não cria outra conta nem troca a senha.
 *
 * Nenhuma rede real: o Supabase (gestão e Auth) é falso, os cofres são de
 * memória e o estado vai para uma pasta temporária.
 */
import { randomUUID } from "node:crypto";
import {
  assert,
  assertEquals,
  assertMatch,
  assertNotEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { criarCofreMemoria } from "../scripts/frota/cofre-local.mjs";
import {
  ALFABETO_DA_SENHA,
  criarClienteAuthAdmin,
  escolherChaveDeServico,
  gerarSenhaProvisoria,
  normalizarEmailDaDona,
  senhaProvisoriaValida,
  sqlDaConta,
} from "../scripts/frota/criar-dona.mjs";
import {
  criarEstadoEmArquivo,
  executarPasso,
  lerArgumentos,
  telaDoDonoReal,
} from "../scripts/frota/nova-loja.mjs";
import {
  API_GESTAO,
  criarClienteGestao,
} from "../scripts/frota/supabase-gestao.mjs";

const SLUG = "loja-nova";
const ORG = "orgdalojistaaaaaaaaa";
const REF = "refdalojanovaaaaaaaa";
const CLIENT_ID = "b5f97263-0000-4000-8000-000000000000";
const CLIENT_SECRET = "sba_SEGREDO_DO_APP_FALSO_inventado_123";
const REDIRECT = "https://gestao.exemplo.test/autorizado";
const CODIGO = "codigo-FALSO-da-org-0123456789";
const ACCESS = "sbp_oauth_ACCESS_FALSO_0123456789abcdef";
const REFRESH_1 = "refresh-FALSO-um-0123456789";
const AGORA = 1_800_000_000_000;
// e-mail inventado (repositório público: nada de endereço real)
const EMAIL = "dona.falsa@exemplo.test";
const EMAIL_MISTO = "  Dona.Falsa@Exemplo.TEST  ";
// montadas em pedaços: um literal com a forma de chave secreta do Supabase
// (sb_secret_…) faz o secretlint barrar o commit, mesmo sendo inventada
const SECRETA = ["sb", "secret", "CHAVE_SECRETA_FALSA_0123456789"].join("_");
const SECRETA_MASCARADA = ["sb", "secret", "CHAV••••••••••••••••"].join("_");
const JWT_DE_SERVICO = "eyJSERVICE_ROLE_FALSA.corpo_FALSO_abc.assinatura_FALSA";
const PUBLICAVEL = "sb_publishable_CHAVE_PUBLICA_FALSA_0123";
const HOST_AUTH = `${REF}.supabase.co`;
/** A primeira mensagem do WhatsApp: endereço, e-mail e o que fazer, SEM senha. */
const MENSAGEM_1 = (email) =>
  `Sua loja foi criada.\nEndereço da loja: https://${SLUG}.vercel.app\nE-mail: ${email}\nA senha provisória vai na próxima mensagem. Entre com ela e troque em Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha. Depois a IKCOUS avisa quando o painel da loja estiver liberado para você.`;
const ROTULO_DA_SENHA = "--- Mensagem 2 (só a senha) ---";

const LOJAS_BRUTAS = {
  lojas: {
    "ikcous-publicada": {
      ref: "cafkrminfnokvgjqtkle",
      classe: "assinante",
      apelido: "IKCOUS",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_IKCOUS",
      functionsNomeadas: true,
    },
    savy: {
      ref: "gnjsrucsmjkajijrakzr",
      classe: "assinante",
      apelido: "Savy",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_SAVY",
      functionsNomeadas: true,
    },
  },
};

function resposta(status, corpo) {
  return new Response(
    corpo === undefined
      ? null
      : typeof corpo === "string"
        ? corpo
        : JSON.stringify(corpo),
    { status, headers: { "content-type": "application/json" } },
  );
}

/**
 * O Supabase falso: a gestão (token OAuth, chaves, database/query) e o Auth
 * da loja. `usuarios` = o auth.users da loja (e-mail -> conta). Cada pedido
 * fica em `chamadas` com host, método, caminho, query, cabeçalhos e corpo.
 */
function supabaseFalso(o = {}) {
  const s = {
    usuarios: new Map(),
    chamadas: [],
    nRefresh: 1,
    refreshValido: REFRESH_1,
    perguntas: [],
  };
  for (const [email, u] of Object.entries(o.usuarios ?? {})) {
    s.usuarios.set(email, {
      id: randomUUID(),
      confirmada: true,
      senha: "SENHA-ANTIGA-DA-CONTA-Existente",
      ...u,
    });
  }
  const chaves = o.chaves ?? [
    { name: "default", type: "secret", api_key: SECRETA },
    { name: "service_role", type: "legacy", api_key: JWT_DE_SERVICO },
    { name: "default", type: "publishable", api_key: PUBLICAVEL },
  ];
  const cabecalhos = (init) => {
    const h = {};
    for (const [k, v] of Object.entries(init?.headers ?? {}))
      h[k.toLowerCase()] = String(v);
    return h;
  };
  s.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = init.method ?? "GET";
    const h = cabecalhos(init);
    const corpoTexto = typeof init.body === "string" ? init.body : "";
    s.chamadas.push({
      host: u.host,
      metodo,
      caminho: u.pathname,
      busca: u.search,
      url: String(url),
      h,
      corpo: corpoTexto,
      redirect: init.redirect,
    });
    if (u.host === "api.supabase.com") {
      if (u.pathname === "/v1/oauth/token") {
        const campos = new URLSearchParams(init.body);
        if (campos.get("grant_type") === "authorization_code") {
          if (campos.get("code") !== CODIGO)
            return resposta(400, { error: "invalid_grant" });
          s.refreshValido = REFRESH_1;
        } else if (campos.get("refresh_token") === s.refreshValido) {
          s.nRefresh += 1;
          s.refreshValido = `refresh-FALSO-n${s.nRefresh}-0123456789`;
        } else {
          return resposta(400, { error: "invalid_grant" });
        }
        return resposta(200, {
          access_token: ACCESS,
          refresh_token: s.refreshValido,
          expires_in: 86400,
          token_type: "Bearer",
        });
      }
      if (h.authorization !== `Bearer ${ACCESS}`)
        return resposta(401, { message: "no" });
      if (metodo === "GET" && u.pathname === "/v1/organizations")
        return resposta(200, [{ slug: ORG }]);
      if (metodo === "GET" && u.pathname === `/v1/projects/${REF}/api-keys`) {
        if (o.chavesStatus) return resposta(o.chavesStatus, { message: "x" });
        const revelar = u.searchParams.get("reveal") === "true";
        return resposta(
          200,
          chaves.map((k) =>
            k.type === "secret" && !revelar
              ? { ...k, api_key: SECRETA_MASCARADA }
              : k,
          ),
        );
      }
      if (
        metodo === "POST" &&
        u.pathname === `/v1/projects/${REF}/database/query`
      ) {
        if (o.bancoFalha) return resposta(o.bancoFalha, { message: "x" });
        const { query } = JSON.parse(corpoTexto);
        const m = /lower\('((?:[^']|'')*)'\)/.exec(query);
        if (!m) return resposta(400, { message: "ERROR:  42601: sql falso" });
        const email = m[1].replaceAll("''", "'").toLowerCase();
        if (o.leituraSemForma) return resposta(201, [{ contas: "um" }]);
        s.leituras = (s.leituras ?? 0) + 1;
        if (o.leituraDepoisCai && s.leituras > 1)
          return resposta(500, { message: "x" });
        const c = s.usuarios.get(email);
        return resposta(201, [
          {
            contas: c ? 1 : 0,
            confirmada: c ? c.confirmada : false,
            com_senha: c ? c.senha !== "" : false,
          },
        ]);
      }
      return resposta(404, { message: "rota falsa da gestão desconhecida" });
    }
    if (u.host === HOST_AUTH) {
      // o gateway do Supabase: a chave secreta só vale no cabeçalho apikey
      const bearer = h.authorization;
      if (h.apikey === SECRETA) {
        if (bearer !== undefined)
          return resposta(403, { code: 403, error_code: "bad_jwt" });
      } else if (h.apikey === JWT_DE_SERVICO) {
        if (bearer !== `Bearer ${JWT_DE_SERVICO}`)
          return resposta(401, { code: 401, error_code: "no_authorization" });
      } else {
        return resposta(401, { code: 401, error_code: "no_authorization" });
      }
      if (o.authStatus) {
        const f = o.authStatus(metodo);
        if (f) return resposta(f.status, f.corpo);
      }
      if (metodo === "POST" && u.pathname === "/auth/v1/admin/users") {
        const b = JSON.parse(corpoTexto);
        const email = String(b.email).toLowerCase();
        if (typeof b.password !== "string" || b.password.length < 6)
          return resposta(422, {
            code: 422,
            error_code: "weak_password",
            msg: "Password should be at least 6 characters.",
            weak_password: { reasons: ["length"] },
          });
        if (s.usuarios.has(email))
          return resposta(422, {
            code: 422,
            error_code: "email_exists",
            msg: "A user with this email address has already been registered",
          });
        const conta = {
          id: randomUUID(),
          confirmada: b.email_confirm === true && !o.naoConfirma,
          senha: b.password,
          criadaPorEsteTeste: true,
        };
        s.usuarios.set(email, conta);
        if (o.perdeAResposta) throw new TypeError("falha de rede (falsa)");
        return resposta(200, {
          id: conta.id,
          aud: "authenticated",
          role: "authenticated",
          email,
          email_confirmed_at: conta.confirmada ? "2026-12-01T20:00:00Z" : null,
        });
      }
      const apagar = /^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/.exec(
        u.pathname,
      );
      if (metodo === "DELETE" && apagar) {
        if (o.apagarFalha) return resposta(500, { msg: "x" });
        for (const [email, c] of s.usuarios)
          if (c.id === apagar[1]) s.usuarios.delete(email);
        return resposta(200, {});
      }
      return resposta(404, { msg: "rota falsa do Auth desconhecida" });
    }
    return resposta(404, { message: "host falso desconhecido" });
  };
  s.doAuth = (metodo) =>
    s.chamadas.filter((c) => c.host === HOST_AUTH && c.metodo === metodo);
  s.daGestao = () => s.chamadas.filter((c) => c.host === "api.supabase.com");
  s.chavesLidas = () =>
    s.chamadas.filter((c) => c.caminho.endsWith("/api-keys"));
  return s;
}

/** Tudo de que o passo precisa, falso. `entradas` = o que a entrada devolve. */
async function ambiente(o = {}) {
  const pasta = await Deno.makeTempDir({ prefix: "criar-dona-teste-" });
  const api = supabaseFalso(o);
  const saida = [];
  const entradas = [];
  const tela = [];
  const perguntas = [];
  const deps = {
    fetch: api.fetch,
    cofre: criarCofreMemoria(),
    cofreDoBanco: criarCofreMemoria(),
    estado: criarEstadoEmArquivo({ pasta }),
    lerEntrada: async (pergunta) => {
      perguntas.push(pergunta);
      const v = entradas.shift();
      if (v === undefined) throw new Error("stdin falsa vazia");
      return v;
    },
    saida: {
      out: (...a) => saida.push(a.join(" ")),
      err: (...a) => saida.push(a.join(" ")),
    },
    agora: () => AGORA,
    dormir: async () => {},
    lojasBrutas: () => structuredClone(LOJAS_BRUTAS),
    orgCentral: () => ({ slug: ORG }),
    telaDoDono: {
      interativa: o.interativa ?? true,
      escrever: (t) => {
        if (o.telaQuebra) throw new Error("tela quebrada (falsa)");
        tela.push(String(t));
      },
    },
    aleatorio: o.aleatorio,
    gerarSenha: o.gerarSenha,
  };
  return { api, pasta, saida, entradas, tela, perguntas, deps };
}

const pedido = (passo, extra = {}) => {
  const p = {
    passo,
    slug: SLUG,
    aplicar: true,
    clientId: CLIENT_ID,
    redirect: REDIRECT,
    org: ORG,
    ...extra,
  };
  // autorizar é da org central: nunca leva --loja
  if (passo === "autorizar" && !Object.hasOwn(extra, "slug"))
    Reflect.deleteProperty(p, "slug");
  return p;
};

/** A org conectada (o refresh no cofre) e a loja com projeto e banco SIM. */
async function pronto(o = {}) {
  const a = await ambiente(o);
  a.entradas.push(CLIENT_SECRET, CODIGO);
  const x = await executarPasso(pedido("autorizar"), a.deps);
  assertEquals(x.veredito, "SIM", x.mensagem);
  const y = await executarPasso(pedido("autorizar", { receber: true }), a.deps);
  assertEquals(y.veredito, "SIM", y.mensagem);
  const em = new Date(AGORA).toISOString();
  await a.deps.estado.gravar(SLUG, {
    versao: 1,
    slug: SLUG,
    passos: {
      "criar-projeto": {
        veredito: "SIM",
        org: ORG,
        nome: `ikcous-${SLUG}`,
        ref: REF,
        status: "ACTIVE_HEALTHY",
        postEm: em,
        em,
      },
      banco: {
        veredito: "SIM",
        situacao: "OK",
        aplicadas: 2,
        total: 2,
        em,
      },
    },
  });
  // o que veio da autorização não conta: só o passo criar-dona
  a.api.chamadas.length = 0;
  a.perguntas.length = 0;
  a.saida.length = 0;
  return a;
}

const lerEstado = async (a) =>
  await Deno.readTextFile(`${a.pasta}/${SLUG}.json`);

async function estadoDoPasso(a, passo) {
  return JSON.parse(await lerEstado(a)).passos[passo]?.veredito;
}

/** A senha que o dono viu, tirada do texto da tela. */
function senhaDaTela(a) {
  const linhas = a.tela.join("\n").split("\n");
  const i = linhas.indexOf(ROTULO_DA_SENHA);
  assert(i >= 0 && linhas[i + 1], "a tela não trouxe a senha provisória");
  return linhas[i + 1];
}

function ocorrencias(texto, trecho) {
  return texto.split(trecho).length - 1;
}

// ─── as peças puras ─────────────────────────────────────────────────────────

Deno.test("senha provisória: >= 20 caracteres, 5 grupos de 5 com hífen, sem 0/O/1/l/I/o, com maiúscula, minúscula e dígito", () => {
  assert(!/[01OIlo]/.test(ALFABETO_DA_SENHA), "alfabeto ambíguo");
  const vistas = new Set();
  for (let i = 0; i < 300; i++) {
    const s = gerarSenhaProvisoria();
    assert(s.length >= 20, s.length);
    assertMatch(s, /^(?:[A-Za-z2-9]{5}-){4}[A-Za-z2-9]{5}$/);
    assert(!/[01OIlo]/.test(s), "caractere ambíguo na senha");
    assert(/[A-Z]/.test(s) && /[a-z]/.test(s) && /[2-9]/.test(s));
    assert(senhaProvisoriaValida(s));
    vistas.add(s);
  }
  assertEquals(vistas.size, 300, "senha repetida");
});

Deno.test("senha provisória: sem viés, todo símbolo do alfabeto aparece", () => {
  const vistos = new Set();
  for (let i = 0; i < 400; i++)
    for (const c of gerarSenhaProvisoria().replaceAll("-", "")) vistos.add(c);
  assertEquals(vistos.size, ALFABETO_DA_SENHA.length);
});

Deno.test("senha provisória: byte >= 224 é jogado fora (sem viés) e cada símbolo vem do byte certo", () => {
  // o 1o lote: 32 bytes de 224 a 255, TODOS rejeitados; depois 25 bytes que
  // escolhem os símbolos de índice 0-9 (A-K), 24-33 (a-k) e 48-52 (2-6)
  const indices = [
    ...Array.from({ length: 10 }, (_, i) => i),
    ...Array.from({ length: 10 }, (_, i) => 24 + i),
    ...Array.from({ length: 5 }, (_, i) => 48 + i),
  ];
  const lote = new Uint8Array(64);
  for (let i = 0; i < 32; i++) lote[i] = 224 + i;
  indices.forEach((v, i) => {
    lote[32 + i] = v;
  });
  const esperados = indices.map((i) => ALFABETO_DA_SENHA.charAt(i));
  const esperada = [0, 1, 2, 3, 4]
    .map((g) => esperados.slice(g * 5, g * 5 + 5).join(""))
    .join("-");
  assertEquals(
    gerarSenhaProvisoria(() => lote.slice()),
    esperada,
  );
  // o corte exato: 223 vale (índice 223 % 56 = 55), 224 não
  assertEquals(ALFABETO_DA_SENHA.length, 56);
});

Deno.test("senha provisória: gerador sem aleatoriedade (zeros, 255 ou curto) nunca devolve senha", () => {
  const zeros = () => new Uint8Array(64);
  const altos = () => new Uint8Array(64).fill(255);
  const curto = () => new Uint8Array(0);
  for (const f of [zeros, altos, curto])
    assertThrowsSync(() => gerarSenhaProvisoria(f));
});

function assertThrowsSync(f) {
  let lancou = false;
  try {
    f();
  } catch {
    lancou = true;
  }
  assert(lancou, "deveria ter lançado");
}

Deno.test("senhaProvisoriaValida: recusa curta, sem classe, ambígua, repetida e fora do formato", () => {
  for (const ruim of ["", "abc", "Abcde-Fghjk-Mnpqr-Stuvw"]) {
    assert(!senhaProvisoriaValida(ruim), ruim);
  }
  assert(senhaProvisoriaValida("Abcde-Fghjk-Mnpqr-Stuvw-xyz23"));
  assert(!senhaProvisoriaValida("AAAAA-AAAAA-AAAAA-AAAAA-AAAAA"), "repetida");
  assert(
    !senhaProvisoriaValida("abcde-fghjk-mnpqr-stuvw-xyzab"),
    "sem maiúscula",
  );
  assert(
    !senhaProvisoriaValida("ABCDE-FGHJK-MNPQR-STUVW-XYZAB"),
    "sem minúscula",
  );
  assert(!senhaProvisoriaValida("Abcde-Fghjk-Mnpqr-Stuvw-xyzab"), "sem dígito");
  assert(!senhaProvisoriaValida("Abcd0-Fghjk-Mnpqr-Stuvw-xyz23"), "tem 0");
  assert(!senhaProvisoriaValida("Abcdl-Fghjk-Mnpqr-Stuvw-xyz23"), "tem l");
  assert(!senhaProvisoriaValida(null));
  assert(!senhaProvisoriaValida(1234567890));
});

Deno.test("e-mail da dona: normaliza (aparar, minúsculas) e recusa o que não tem forma de e-mail", () => {
  assertEquals(normalizarEmailDaDona(EMAIL_MISTO), EMAIL);
  assertEquals(normalizarEmailDaDona("﻿dona@exemplo.test"), "dona@exemplo.test");
  for (const ruim of [
    "",
    "   ",
    "sem-arroba",
    "a@b",
    "a@@b.test",
    "a b@exemplo.test",
    "a@exemplo .test",
    "a\\b@exemplo.test",
    ".a@exemplo.test",
    "a.@exemplo.test",
    "a..b@exemplo.test",
    "a@.exemplo.test",
    "a@exemplo..test",
    "a@-exemplo.test",
    "a@exemplo.test-",
    "a@exemplo.test\nb@exemplo.test",
    `${"a".repeat(65)}@exemplo.test`,
    `a@${"b".repeat(250)}.test`,
    "ação@exemplo.test",
    null,
    undefined,
    42,
  ]) {
    assertEquals(normalizarEmailDaDona(ruim), null, JSON.stringify(ruim));
  }
});

Deno.test("sqlDaConta: SELECT só de leitura, e-mail como literal com aspa dobrada, nada de DML", () => {
  const sql = sqlDaConta("o'brien@exemplo.test");
  assertStringIncludes(sql, "lower('o''brien@exemplo.test')");
  assertMatch(sql, /^SELECT /);
  assert(!/\b(INSERT|UPDATE|DELETE|DROP|ALTER|GRANT|SET)\b/i.test(sql));
  assertStringIncludes(sql, "auth.users");
});

Deno.test("escolherChaveDeServico: prefere a secreta inteira, cai na service_role JWT e recusa máscara", () => {
  const publica = { name: "default", type: "publishable", api_key: PUBLICAVEL };
  const secreta = { name: "default", type: "secret", api_key: SECRETA };
  const legada = {
    name: "service_role",
    type: "legacy",
    api_key: JWT_DE_SERVICO,
  };
  assertEquals(escolherChaveDeServico([publica, legada, secreta]), {
    chave: SECRETA,
    tipo: "secreta",
  });
  assertEquals(escolherChaveDeServico([publica, legada]), {
    chave: JWT_DE_SERVICO,
    tipo: "jwt",
  });
  // máscara (sem reveal) ou chave publicável nunca servem
  const mascarada = { ...secreta, api_key: SECRETA_MASCARADA };
  assertEquals(escolherChaveDeServico([publica, mascarada]), null);
  assertEquals(
    escolherChaveDeServico([
      publica,
      { name: "anon", type: "legacy", api_key: JWT_DE_SERVICO },
    ]),
    null,
    "a anon não é a service_role",
  );
  assertEquals(escolherChaveDeServico([]), null);
  assertEquals(escolherChaveDeServico(null), null);
  assertEquals(escolherChaveDeServico({}), null);
  assertEquals(escolherChaveDeServico([null, 3, "x"]), null);
});

// ─── o cliente do Auth da loja ──────────────────────────────────────────────

Deno.test("cliente do Auth: host fixo da loja, cabeçalhos por tipo de chave, redirect manual", async () => {
  const api = supabaseFalso();
  const secreta = criarClienteAuthAdmin({
    ref: REF,
    chave: SECRETA,
    tipo: "secreta",
    fetch: api.fetch,
  });
  const u = await secreta.criarUsuario({
    email: EMAIL,
    senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
  });
  assertMatch(u.id, /^[0-9a-f-]{36}$/);
  const c = api.doAuth("POST")[0];
  assertEquals(c.url, `https://${HOST_AUTH}/auth/v1/admin/users`);
  assertEquals(c.h.apikey, SECRETA);
  assertEquals(c.h.authorization, undefined, "chave secreta só no apikey");
  assertEquals(c.redirect, "manual");
  assertEquals(JSON.parse(c.corpo), {
    email: EMAIL,
    password: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
    email_confirm: true,
  });

  const api2 = supabaseFalso();
  const jwt = criarClienteAuthAdmin({
    ref: REF,
    chave: JWT_DE_SERVICO,
    tipo: "jwt",
    fetch: api2.fetch,
  });
  await jwt.criarUsuario({
    email: EMAIL,
    senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
  });
  const c2 = api2.doAuth("POST")[0];
  assertEquals(c2.h.apikey, JWT_DE_SERVICO);
  assertEquals(c2.h.authorization, `Bearer ${JWT_DE_SERVICO}`);
});

Deno.test("cliente do Auth: ref e chave inválidos são recusados ANTES de qualquer fetch", async () => {
  const api = supabaseFalso();
  for (const ref of [
    "",
    "curto",
    "REFDALOJANOVAAAAAAAA",
    "ref/../x",
    undefined,
  ]) {
    let lancou = false;
    try {
      criarClienteAuthAdmin({
        ref,
        chave: SECRETA,
        tipo: "secreta",
        fetch: api.fetch,
      });
    } catch {
      lancou = true;
    }
    assert(lancou, `ref aceito: ${ref}`);
  }
  for (const [chave, tipo] of [
    ["", "secreta"],
    [SECRETA_MASCARADA, "secreta"],
    ["eyJ.curto", "jwt"],
    [`${SECRETA}\r\nX-Evil: 1`, "secreta"],
    [SECRETA, "outro"],
  ]) {
    let lancou = false;
    try {
      criarClienteAuthAdmin({ ref: REF, chave, tipo, fetch: api.fetch });
    } catch {
      lancou = true;
    }
    assert(lancou, `chave aceita: ${chave}`);
  }
  assertEquals(api.chamadas.length, 0);
});

Deno.test("cliente do Auth: senha fraca, e-mail torto e id de conta fora do formato são recusados ANTES de qualquer fetch", async () => {
  const api = supabaseFalso();
  const c = criarClienteAuthAdmin({
    ref: REF,
    chave: SECRETA,
    tipo: "secreta",
    fetch: api.fetch,
  });
  const forte = "Abcde-Fghjk-Mnpqr-Stuvw-xyz23";
  for (const [email, senha] of [
    [EMAIL, "curta"],
    [EMAIL, ""],
    [EMAIL, "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA"],
    [EMAIL_MISTO, forte], // não normalizado
    ["sem-arroba", forte],
    [undefined, forte],
  ]) {
    let lancou = false;
    try {
      await c.criarUsuario({ email, senha });
    } catch {
      lancou = true;
    }
    assert(lancou, `aceitou ${String(senha)}`);
  }
  for (const id of [
    "",
    "../../x",
    "123",
    undefined,
    `${randomUUID()}/../x`,
    randomUUID().toUpperCase(),
  ]) {
    let lancou = false;
    try {
      await c.apagarUsuario(id);
    } catch {
      lancou = true;
    }
    assert(lancou, `apagou com id ${String(id)}`);
  }
  assertEquals(api.chamadas.length, 0);
  // o id certo passa e vai ao caminho certo
  const id = randomUUID();
  await c.apagarUsuario(id);
  assertEquals(api.chamadas.at(-1).metodo, "DELETE");
  assertEquals(api.chamadas.at(-1).caminho, `/auth/v1/admin/users/${id}`);
});

Deno.test("cliente da gestão: chavesComSegredo é GET /api-keys?reveal=true; o modelo chaves não aceita reveal", async () => {
  const api = supabaseFalso();
  const g = criarClienteGestao({ token: ACCESS, fetch: api.fetch });
  const lista = await g.pedir("chavesComSegredo", {
    ref: REF,
    consulta: { reveal: "true" },
  });
  assertEquals(
    api.chamadas.at(-1).url,
    `${API_GESTAO}/v1/projects/${REF}/api-keys?reveal=true`,
  );
  assertEquals(api.chamadas.at(-1).metodo, "GET");
  assert(lista.some((k) => k.api_key === SECRETA));
  // o modelo antigo continua sem poder revelar
  const antes = api.chamadas.length;
  let lancou = false;
  try {
    await g.pedir("chaves", { ref: REF, consulta: { reveal: "true" } });
  } catch {
    lancou = true;
  }
  assert(lancou, "chaves aceitou reveal");
  assertEquals(api.chamadas.length, antes);
  // e o que não é "reveal" também é recusado no modelo novo
  lancou = false;
  try {
    await g.pedir("chavesComSegredo", { ref: REF, consulta: { x: "1" } });
  } catch {
    lancou = true;
  }
  assert(lancou);
});

// ─── o passo, de ponta a ponta ──────────────────────────────────────────────

Deno.test("criar-dona: cria a conta JÁ CONFIRMADA, mostra a senha UMA vez só na tela e em lugar nenhum mais", async () => {
  const a = await pronto();
  // espiões: nada pode escapar por console nem por stdout/stderr do processo
  const escapou = [];
  const velhos = {};
  for (const k of ["log", "error", "warn", "info", "debug"]) {
    velhos[k] = console[k];
    console[k] = (...x) => escapou.push(x.join(" "));
  }
  const escrever = (nome) => {
    const f = process[nome].write;
    process[nome].write = (t) => {
      escapou.push(String(t));
      return true;
    };
    return () => {
      process[nome].write = f;
    };
  };
  const soltarOut = escrever("stdout");
  const soltarErr = escrever("stderr");
  let r;
  try {
    a.entradas.push(EMAIL_MISTO, EMAIL);
    r = await executarPasso(pedido("criar-dona"), a.deps);
  } finally {
    soltarOut();
    soltarErr();
    for (const [k, f] of Object.entries(velhos)) console[k] = f;
  }
  assertEquals(r.veredito, "SIM", r.mensagem);

  // a conta existe, confirmada, com a senha que a tela mostrou
  const conta = a.api.usuarios.get(EMAIL);
  assert(conta, "a conta não foi criada");
  assertEquals(conta.confirmada, true);
  const senha = senhaDaTela(a);
  assertEquals(conta.senha, senha);
  assert(senhaProvisoriaValida(senha));

  // a tela: o texto pronto do WhatsApp, e a senha UMA vez
  const tela = a.tela.join("\n");
  assertStringIncludes(tela, MENSAGEM_1(EMAIL));
  // a senha vai SOZINHA na segunda mensagem: a lojista segura o dedo, copia e
  // cola, sem catar 29 caracteres no meio de um parágrafo
  assertStringIncludes(tela, `\n${ROTULO_DA_SENHA}\n${senha}\n\n`);
  // a loja ainda não aceita pedidos: dizer "pronta" confundia a lojista ao ver
  // o painel com os passos por fazer (02/12/2026)
  assert(
    !tela.includes("pronta."),
    "a mensagem não pode dizer que a loja está pronta",
  );
  assertEquals(ocorrencias(tela, senha), 1);

  // o Auth recebeu email_confirm = true e a senha (só ali)
  const post = a.api.doAuth("POST");
  assertEquals(post.length, 1);
  const corpo = JSON.parse(post[0].corpo);
  assertEquals(corpo.email_confirm, true);
  assertEquals(corpo.email, EMAIL);
  assertEquals(Object.keys(corpo).sort(), [
    "email",
    "email_confirm",
    "password",
  ]);
  assertEquals(corpo.password, senha);
  assertEquals(post[0].h.apikey, SECRETA);

  // a PESQUISA: senha e chave de serviço em todo lugar que não pode
  const saida = a.saida.join("\n");
  const json = JSON.stringify(r);
  const estado = await lerEstado(a);
  const todosEscapes = escapou.join("\n");
  const pedidosDaGestao = a.api
    .daGestao()
    .map((c) => `${c.url}\n${c.corpo}\n${JSON.stringify(c.h)}`)
    .join("\n");
  const urlsDoAuth = a.api
    .doAuth("POST")
    .map((c) => `${c.url}\n${c.busca}`)
    .join("\n");
  for (const [onde, texto] of [
    ["saída", saida],
    ["resultado JSON", json],
    ["estado", estado],
    ["console/stdout/stderr", todosEscapes],
    ["pedidos da gestão", pedidosDaGestao],
    ["URL do Auth", urlsDoAuth],
    ["perguntas", a.perguntas.join("\n")],
  ]) {
    assert(!texto.includes(senha), `a SENHA vazou em: ${onde}`);
    assert(!texto.includes(SECRETA), `a CHAVE SECRETA vazou em: ${onde}`);
    assert(!texto.includes(JWT_DE_SERVICO), `a CHAVE JWT vazou em: ${onde}`);
  }
  assert(!tela.includes(SECRETA), "a chave de serviço foi à tela");
  // o e-mail inteiro também não vai ao estado nem à mensagem
  assert(
    !estado.includes(EMAIL) && !json.includes(EMAIL) && !saida.includes(EMAIL),
  );
  assertEquals(await estadoDoPasso(a, "criar-dona"), "SIM");
  assertEquals(Object.keys(JSON.parse(estado).passos["criar-dona"]).sort(), [
    "em",
    "veredito",
  ]);
});

Deno.test("criar-dona: a chave é lida com reveal=true, depois de checar a conta, e a leitura de existência é read_only", async () => {
  const a = await pronto();
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  const ordem = a.api
    .daGestao()
    .filter((c) => !c.caminho.startsWith("/v1/oauth"))
    .map(
      (c) =>
        `${c.metodo} ${c.caminho.replace(`/v1/projects/${REF}`, "")}${c.busca}`,
    );
  assertEquals(ordem, [
    "POST /database/query",
    "GET /api-keys?reveal=true",
    "POST /database/query",
  ]);
  for (const c of a.api
    .daGestao()
    .filter((c) => c.caminho.endsWith("/database/query")))
    assertEquals(JSON.parse(c.corpo).read_only, true, "consulta de escrita");
});

Deno.test("criar-dona: com a chave service_role em JWT (sem secreta), usa apikey e Bearer", async () => {
  const a = await pronto({
    chaves: [
      { name: "default", type: "publishable", api_key: PUBLICAVEL },
      { name: "service_role", type: "legacy", api_key: JWT_DE_SERVICO },
    ],
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  const p = a.api.doAuth("POST")[0];
  assertEquals(p.h.apikey, JWT_DE_SERVICO);
  assertEquals(p.h.authorization, `Bearer ${JWT_DE_SERVICO}`);
  assert(!a.saida.join("\n").includes(JWT_DE_SERVICO));
  assert(!JSON.stringify(r).includes(JWT_DE_SERVICO));
});

Deno.test("criar-dona (mutante b): e-mails DIVERGENTES abortam sem rede, sem estado e sem ecoar e-mail", async () => {
  const a = await pronto();
  a.entradas.push(EMAIL, "outra.pessoa@exemplo.test");
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "iguais");
  assertEquals(a.api.chamadas.length, 0, "tocou a rede");
  assertEquals(a.api.usuarios.size, 0);
  assertEquals(a.tela.length, 0);
  assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
  const tudo = `${r.mensagem}\n${a.saida.join("\n")}`;
  assert(!tudo.includes("exemplo.test"), "eco de e-mail");
  // erro de digitação de uma letra também diverge
  const b = await pronto();
  b.entradas.push(EMAIL, "dona.falsa@exemplo.tset");
  const r2 = await executarPasso(pedido("criar-dona"), b.deps);
  assertEquals(r2.veredito, "NÃO");
  assertEquals(b.api.chamadas.length, 0);
});

Deno.test("criar-dona: só a caixa muda (Dona@X = dona@x): não é divergência", async () => {
  const a = await pronto();
  a.entradas.push("Dona.Falsa@exemplo.test", "dona.falsa@EXEMPLO.test");
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  assert(a.api.usuarios.has(EMAIL));
});

Deno.test("criar-dona: e-mail fora do formato aborta já na primeira digitação (não pede a segunda) e sem rede", async () => {
  for (const ruim of ["sem-arroba", "a@b", "", "   ", "a b@exemplo.test"]) {
    const a = await pronto();
    a.entradas.push(ruim, EMAIL);
    const r = await executarPasso(pedido("criar-dona"), a.deps);
    assertEquals(r.veredito, "NÃO", `${JSON.stringify(ruim)}: ${r.mensagem}`);
    assertEquals(a.api.chamadas.length, 0);
    assertEquals(a.perguntas.length, 1, "pediu a segunda digitação");
    assertEquals(a.tela.length, 0);
    assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
  }
  // segunda digitação ruim
  const b = await pronto();
  b.entradas.push(EMAIL, "lixo");
  const r2 = await executarPasso(pedido("criar-dona"), b.deps);
  assertEquals(r2.veredito, "NÃO");
  assertEquals(b.api.chamadas.length, 0);
});

Deno.test("criar-dona: as duas perguntas vão pela entrada, e o e-mail NUNCA é aceito por argumento", () => {
  for (const argv of [
    ["criar-dona", "--loja", SLUG, "--email", EMAIL],
    ["criar-dona", "--loja", SLUG, EMAIL],
    ["criar-dona", "--loja", SLUG, `--email=${EMAIL}`],
    ["criar-dona", "--loja", SLUG, "--senha", "x"],
  ]) {
    let msg = "";
    try {
      lerArgumentos(argv);
    } catch (e) {
      msg = e.message;
    }
    assertNotEquals(msg, "", `aceitou: ${argv.join(" ")}`);
    assert(!msg.includes("exemplo.test"), "o erro ecoou o e-mail");
  }
  assertEquals(
    lerArgumentos(["criar-dona", "--loja", SLUG, "--aplicar"]).passo,
    "criar-dona",
  );
});

Deno.test("criar-dona (mutante c): conta que JÁ existe -> NÃO e NADA é alterado; a chave nem é lida", async () => {
  const a = await pronto({
    usuarios: {
      [EMAIL]: { confirmada: false, senha: "SENHA-ANTIGA-DA-CONTA-Existente" },
    },
  });
  const antes = structuredClone([...a.api.usuarios]);
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "já existe");
  assertStringIncludes(r.mensagem, "nada foi alterado");
  assertEquals(a.api.chavesLidas().length, 0, "leu a chave de serviço à toa");
  assertEquals(a.api.doAuth("POST").length, 0);
  assertEquals(a.api.doAuth("DELETE").length, 0);
  assertEquals([...a.api.usuarios], antes, "mexeu na conta existente");
  assertEquals(a.tela.length, 0);
  assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
});

Deno.test("criar-dona: a existência vale pelo e-mail em qualquer caixa", async () => {
  const a = await pronto({ usuarios: { [EMAIL]: {} } });
  a.entradas.push("DONA.FALSA@EXEMPLO.TEST", "dona.falsa@exemplo.test");
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertEquals(a.api.doAuth("POST").length, 0);
});

Deno.test("criar-dona: rodar DE NOVO não cria outra conta, não troca a senha e não rebaixa o estado SIM", async () => {
  const a = await pronto();
  a.entradas.push(EMAIL, EMAIL);
  const primeira = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(primeira.veredito, "SIM", primeira.mensagem);
  const senha = senhaDaTela(a);
  a.tela.length = 0;
  a.entradas.push(EMAIL, EMAIL);
  const segunda = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(segunda.veredito, "NÃO");
  assertStringIncludes(segunda.mensagem, "já existe");
  assertStringIncludes(segunda.mensagem, "primeira-admin");
  assertEquals(a.api.doAuth("POST").length, 1, "criou outra conta");
  assertEquals(a.api.usuarios.size, 1);
  assertEquals(a.api.usuarios.get(EMAIL).senha, senha, "trocou a senha");
  assertEquals(a.tela.length, 0, "mostrou senha de novo");
  assertEquals(await estadoDoPasso(a, "criar-dona"), "SIM");
});

Deno.test("criar-dona: dois comandos ao mesmo tempo na MESMA loja: só um cria (a trava da loja)", async () => {
  const a = await pronto();
  const f = a.deps.fetch;
  a.deps.fetch = async (url, init) => {
    await new Promise((ok) => setTimeout(ok, 5));
    return await f(url, init);
  };
  a.entradas.push(EMAIL, EMAIL, EMAIL, EMAIL);
  const [x, y] = await Promise.all([
    executarPasso(pedido("criar-dona"), a.deps),
    executarPasso(pedido("criar-dona"), a.deps),
  ]);
  assertEquals([x.veredito, y.veredito].filter((v) => v === "SIM").length, 1);
  assertEquals(a.api.doAuth("POST").length, 1);
  assertEquals(a.api.usuarios.size, 1);
});

Deno.test("criar-dona: corrida (a conta aparece entre a leitura e a criação): o Auth recusa e NADA é alterado", async () => {
  const a = await pronto();
  // a leitura diz "não existe"; o Auth, na hora, diz email_exists
  a.api.usuarios.set(EMAIL, {
    id: randomUUID(),
    confirmada: false,
    senha: "SENHA-ANTIGA-DA-CONTA-Existente",
  });
  const lerOriginal = a.deps.fetch;
  a.deps.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.pathname.endsWith("/database/query"))
      return resposta(201, [
        { contas: 0, confirmada: false, com_senha: false },
      ]);
    return await lerOriginal(url, init);
  };
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "já existe");
  assertEquals(
    a.api.usuarios.get(EMAIL).senha,
    "SENHA-ANTIGA-DA-CONTA-Existente",
  );
  assertEquals(a.api.usuarios.get(EMAIL).confirmada, false);
  assertEquals(
    a.api.doAuth("DELETE").length,
    0,
    "apagou conta que não era sua",
  );
  assertEquals(a.tela.length, 0);
  assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
});

Deno.test("criar-dona (mutante e): gerador com senha fraca/curta/fora do formato NUNCA cria conta nem aparece", async () => {
  for (const fraca of [
    "curta",
    "",
    "12345678901234567890",
    "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA",
    "Abcd0-Fghjk-Mnpqr-Stuvw-xyz23",
    "abcde-fghjk-mnpqr-stuvw-xyzab",
    null,
    undefined,
    42,
  ]) {
    const a = await pronto({ gerarSenha: () => fraca });
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("criar-dona"), a.deps);
    assertEquals(r.veredito, "NÃO", `${String(fraca)}: ${r.mensagem}`);
    assertEquals(
      a.api.doAuth("POST").length,
      0,
      `criou conta com ${String(fraca)}`,
    );
    assertEquals(a.api.usuarios.size, 0);
    assertEquals(a.tela.length, 0);
    const tudo = `${r.mensagem}\n${a.saida.join("\n")}`;
    if (typeof fraca === "string" && fraca.length > 3)
      assert(!tudo.includes(fraca), "a senha fraca foi impressa");
  }
});

Deno.test("criar-dona: fonte de aleatoriedade sem entropia (zeros) -> NÃO, nada criado", async () => {
  const a = await pronto({ aleatorio: (n) => Buffer.alloc(n) });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertEquals(a.api.doAuth("POST").length, 0);
  assertEquals(a.tela.length, 0);
});

Deno.test("criar-dona: a política do Auth recusa a senha (weak_password) -> NÃO, sem imprimir a senha, nada gravado", async () => {
  const a = await pronto({
    authStatus: (m) =>
      m === "POST"
        ? {
            status: 422,
            corpo: {
              code: 422,
              error_code: "weak_password",
              msg: "Password is known to be weak",
              weak_password: { reasons: ["pwned"] },
            },
          }
        : null,
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "senha");
  assertEquals(a.tela.length, 0);
  assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
  const senha = JSON.parse(a.api.doAuth("POST")[0].corpo).password;
  assert(!`${r.mensagem}${a.saida.join("")}`.includes(senha));
});

Deno.test("criar-dona: sem terminal interativo (saída redirecionada) -> NÃO antes de perguntar ou criar", async () => {
  const a = await pronto({ interativa: false });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "terminal");
  assertEquals(a.perguntas.length, 0, "pediu e-mail sem terminal");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.api.usuarios.size, 0);
  assertEquals(a.tela.length, 0);
  assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
});

Deno.test("criar-dona: a tela quebra DEPOIS de criar -> apaga a conta criada agora (e só ela) e diz NÃO sem senha", async () => {
  const a = await pronto({ telaQuebra: true });
  a.api.usuarios.set("outra@exemplo.test", {
    id: randomUUID(),
    confirmada: true,
    senha: "SENHA-DE-OUTRA-PESSOA-Intacta",
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(
    a.api.usuarios.has(EMAIL),
    false,
    "a conta ficou sem senha conhecida",
  );
  assertEquals(
    a.api.usuarios.get("outra@exemplo.test").senha,
    "SENHA-DE-OUTRA-PESSOA-Intacta",
  );
  const del = a.api.doAuth("DELETE");
  assertEquals(del.length, 1);
  const senha = JSON.parse(a.api.doAuth("POST")[0].corpo).password;
  assert(
    !`${r.mensagem}\n${a.saida.join("\n")}\n${await lerEstado(a).catch(() => "")}`.includes(
      senha,
    ),
  );
  assertEquals(await estadoDoPasso(a, "criar-dona"), undefined);
});

Deno.test("criar-dona: a tela quebra e o apagamento TAMBÉM falha -> mensagem diz o que apagar à mão, sem segredo", async () => {
  const a = await pronto({ telaQuebra: true, apagarFalha: true });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertStringIncludes(r.mensagem, "Authentication");
  const senha = JSON.parse(a.api.doAuth("POST")[0].corpo).password;
  const tudo = `${r.mensagem}\n${a.saida.join("\n")}`;
  assert(!tudo.includes(senha) && !tudo.includes(SECRETA));
  assert(!tudo.includes(EMAIL), "e-mail inteiro na mensagem");
});

Deno.test("criar-dona: a conta nasce NÃO confirmada (o Auth ignorou email_confirm) -> apaga e diz NÃO, sem mostrar senha", async () => {
  const a = await pronto({ naoConfirma: true });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertStringIncludes(r.mensagem, "confirm");
  assertEquals(a.api.usuarios.has(EMAIL), false);
  assertEquals(a.api.doAuth("DELETE").length, 1);
  assertEquals(a.tela.length, 0);
});

Deno.test("criar-dona: a releitura de conferência cai depois de criar -> mostra a senha (a conta existe), INCERTO, sem rebaixar", async () => {
  const a = await pronto({ leituraDepoisCai: true });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertStringIncludes(r.mensagem, "primeira-admin");
  const senha = senhaDaTela(a);
  assertEquals(a.api.usuarios.get(EMAIL).senha, senha);
  assertEquals(ocorrencias(a.tela.join("\n"), senha), 1);
  assert(!`${r.mensagem}${a.saida.join("")}`.includes(senha));
});

Deno.test("criar-dona: resposta PERDIDA do pedido de criação -> INCERTO, nenhuma senha mostrada, diz como conferir", async () => {
  const a = await pronto({ perdeAResposta: true });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertEquals(a.tela.length, 0, "mostrou senha sem saber se a conta existe");
  assertStringIncludes(r.mensagem, "Authentication");
  const senha = JSON.parse(a.api.doAuth("POST")[0].corpo).password;
  const tudo = `${r.mensagem}\n${a.saida.join("\n")}\n${await lerEstado(a)}`;
  assert(!tudo.includes(senha) && !tudo.includes(SECRETA));
  assertEquals(await estadoDoPasso(a, "criar-dona"), "INCERTO");
  // rodar de novo: a conta existe -> para, sem apagar nem trocar nada, e não rebaixa
  a.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r2.veredito, "NÃO");
  assertEquals(a.api.doAuth("DELETE").length, 0);
  assertEquals(a.api.doAuth("POST").length, 1);
  assertEquals(await estadoDoPasso(a, "criar-dona"), "INCERTO");
});

Deno.test("criar-dona: erro do Auth (500, 401, 429, 400) vira mensagem sem corpo cru, sem chave e sem senha", async () => {
  const casos = [
    [500, "INCERTO"],
    [401, "NÃO"],
    [403, "NÃO"],
    [429, "NÃO"],
    [400, "NÃO"],
  ];
  for (const [status, esperado] of casos) {
    const a = await pronto({
      authStatus: (m) =>
        m === "POST"
          ? {
              status,
              corpo: {
                msg: `eco indevido ${SECRETA} e ${EMAIL}`,
                error_code: "validation_failed",
              },
            }
          : null,
    });
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("criar-dona"), a.deps);
    assertEquals(r.veredito, esperado, `${status}: ${r.mensagem}`);
    assertStringIncludes(r.mensagem, String(status));
    const senha = JSON.parse(a.api.doAuth("POST")[0].corpo).password;
    const tudo = `${r.mensagem}\n${a.saida.join("\n")}\n${await lerEstado(a)}`;
    assert(!tudo.includes(SECRETA), `eco do corpo no ${status}`);
    assert(!tudo.includes(EMAIL), `e-mail na mensagem no ${status}`);
    assert(!tudo.includes(senha), `senha no ${status}`);
    assertEquals(a.tela.length, 0);
  }
});

Deno.test("criar-dona: chave de serviço ilegível (só máscara) ou sem acesso -> NÃO e NADA criado", async () => {
  // só a secreta mascarada e nenhuma service_role
  const a = await pronto({
    chaves: [
      { name: "default", type: "publishable", api_key: PUBLICAVEL },
      { name: "default", type: "secret", api_key: SECRETA_MASCARADA },
    ],
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "chave de serviço");
  assertEquals(a.api.doAuth("POST").length, 0);
  assert(!r.mensagem.includes(SECRETA_MASCARADA));
  for (const status of [401, 403, 404, 429, 500]) {
    const b = await pronto({ chavesStatus: status });
    b.entradas.push(EMAIL, EMAIL);
    const rb = await executarPasso(pedido("criar-dona"), b.deps);
    assert(["NÃO", "INCERTO"].includes(rb.veredito), `${status}`);
    assertEquals(
      b.api.doAuth("POST").length,
      0,
      `criou com a chave negada ${status}`,
    );
    assertEquals(b.tela.length, 0);
  }
});

Deno.test("criar-dona: leitura de existência que cai ou volta fora do formato -> não cria nada", async () => {
  for (const opcao of [
    { bancoFalha: 500 },
    { bancoFalha: 401 },
    { leituraSemForma: true },
  ]) {
    const a = await pronto(opcao);
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("criar-dona"), a.deps);
    assert(["NÃO", "INCERTO"].includes(r.veredito), r.mensagem);
    assertEquals(a.api.doAuth("POST").length, 0);
    assertEquals(a.api.chavesLidas().length, 0);
    assertEquals(a.tela.length, 0);
  }
});

Deno.test("criar-dona sem --aplicar (ensaio): nenhuma rede, nenhuma pergunta, nenhum estado novo", async () => {
  const a = await pronto();
  const antes = await lerEstado(a);
  const r = await executarPasso(
    pedido("criar-dona", { aplicar: false }),
    a.deps,
  );
  assertEquals(r.veredito, "INCERTO");
  assertStringIncludes(r.mensagem, "ENSAIO");
  assertStringIncludes(r.mensagem, "senha provisória");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.perguntas.length, 0);
  assertEquals(a.tela.length, 0);
  assertEquals(await lerEstado(a), antes);
});

Deno.test("criar-dona: sem criar-projeto/banco SIM no estado local -> NÃO sem rede nem pergunta", async () => {
  const a = await ambiente();
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.perguntas.length, 0);
  const e = await ambiente();
  await e.deps.estado.gravar(SLUG, {
    versao: 1,
    slug: SLUG,
    passos: {
      "criar-projeto": {
        veredito: "SIM",
        org: ORG,
        nome: `ikcous-${SLUG}`,
        ref: REF,
        status: "ACTIVE_HEALTHY",
        em: new Date(AGORA).toISOString(),
      },
    },
  });
  e.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("criar-dona"), e.deps);
  assertEquals(r2.veredito, "NÃO");
  assertStringIncludes(r2.mensagem, "banco");
  assertEquals(e.api.chamadas.length, 0);
});

Deno.test("criar-dona: nunca nas lojas que já vendem (IKCOUS, Savy) nem nos alvos legados, com ou sem --aplicar", async () => {
  for (const slug of ["ikcous-publicada", "savy", "loja", "sandbox"]) {
    for (const aplicar of [true, false]) {
      const a = await ambiente();
      a.entradas.push(EMAIL, EMAIL);
      const r = await executarPasso(
        pedido("criar-dona", { slug, aplicar }),
        a.deps,
      );
      assertEquals(r.veredito, "NÃO", `${slug}: ${r.mensagem}`);
      // a recusa é a do despachante (pelo nome), antes de ler o estado
      assertStringIncludes(
        r.mensagem,
        ["ikcous-publicada", "savy"].includes(slug) ? "já vendem" : "legado",
      );
      assertEquals(a.api.chamadas.length, 0);
      assertEquals(a.perguntas.length, 0);
      assertEquals(a.tela.length, 0);
    }
  }
  // o estado local apontando o projeto de uma loja que já vende: PARAR
  const a = await ambiente();
  await a.deps.estado.gravar(SLUG, {
    versao: 1,
    slug: SLUG,
    passos: {
      "criar-projeto": {
        veredito: "SIM",
        org: ORG,
        nome: `ikcous-${SLUG}`,
        ref: "gnjsrucsmjkajijrakzr",
        status: "ACTIVE_HEALTHY",
        em: new Date(AGORA).toISOString(),
      },
      banco: { veredito: "SIM", em: new Date(AGORA).toISOString() },
    },
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.tela.length, 0);
});

Deno.test("criar-dona: o projeto do estado local é canal de OUTRA loja (canais-de-backend.json) -> PARAR sem rede, entrada nem tela", async () => {
  const a = await pronto();
  a.deps.canaisBrutos = () => ({
    canais: { [REF]: { migrations: "outra-loja", functions: "outra-loja" } },
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("criar-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "PARAR");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.perguntas.length, 0);
  assertEquals(a.tela.length, 0);
});

Deno.test("senha provisória: o sorteio vem do crypto (a fonte injetada), nunca do Math.random", () => {
  const original = Math.random;
  let chamadas = 0;
  Math.random = () => {
    chamadas += 1;
    return 0.5;
  };
  try {
    for (let i = 0; i < 20; i++) gerarSenhaProvisoria();
    // fonte determinística injetada: o resultado depende SÓ dela
    const lote = new Uint8Array(64);
    for (let i = 0; i < 25; i++) lote[i] = [0, 24, 48, 5, 30][i % 5] + (i % 3);
    assertEquals(
      gerarSenhaProvisoria(() => lote.slice()),
      gerarSenhaProvisoria(() => lote.slice()),
    );
  } finally {
    Math.random = original;
  }
  assertEquals(chamadas, 0, "o gerador usou Math.random");
  // e, sem fonte injetada, o padrão é o randomBytes do node:crypto
  const fonte = Deno.readTextFileSync(
    new URL("../scripts/frota/criar-dona.mjs", import.meta.url),
  );
  assert(!fonte.includes("Math.random"), "criar-dona.mjs cita Math.random");
  assertStringIncludes(fonte, 'import { randomBytes } from "node:crypto"');
});

Deno.test("telaDoDonoReal: só é interativa com entrada E stderr em terminal, e escreve no stderr", () => {
  const ent = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  const err = Object.getOwnPropertyDescriptor(process.stderr, "isTTY");
  const escrita = process.stderr.write;
  const escritos = [];
  process.stderr.write = (t) => {
    escritos.push(String(t));
    return true;
  };
  const poe = (e, r) => {
    Object.defineProperty(process.stdin, "isTTY", {
      value: e,
      configurable: true,
    });
    Object.defineProperty(process.stderr, "isTTY", {
      value: r,
      configurable: true,
    });
  };
  try {
    const tela = telaDoDonoReal();
    for (const [e, r, esperado] of [
      [true, true, true],
      [true, false, false],
      [false, true, false],
      [false, false, false],
      [undefined, true, false],
      ["true", true, false],
    ]) {
      poe(e, r);
      assertEquals(tela.interativa, esperado, `stdin=${e} stderr=${r}`);
    }
    tela.escrever("SEGREDO-NA-TELA");
    assertEquals(escritos, ["SEGREDO-NA-TELA"]);
  } finally {
    process.stderr.write = escrita;
    for (const [alvo, d] of [
      [process.stdin, ent],
      [process.stderr, err],
    ]) {
      if (d) Object.defineProperty(alvo, "isTTY", d);
      else Reflect.deleteProperty(alvo, "isTTY");
    }
  }
});
