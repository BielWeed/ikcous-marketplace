// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo. */
/**
 * Redefinição de senha da dona da loja nova (L2-19, scripts/frota/redefinir-dona.mjs):
 * quando a lojista esqueceu a senha e o e-mail da loja não sai (gancho desligado ou
 * Gmail da loja falhando), o dono gera UMA nova senha provisória forte via Auth Admin
 * API (PUT /auth/v1/admin/users/{id}, corpo estrito { password }), confere por
 * releitura que o hash mudou e mostra o texto pronto do WhatsApp UMA vez, só na tela
 * interativa. JAMAIS expõe ou chama DELETE.
 *
 * O que este arquivo trava (offline, 0 rede real):
 *  - recusas ANTES de cofre e rede: sem --aplicar (ensaio puro), LOJAS_PROTEGIDAS
 *    (ikcous-publicada, savy), LOJAS_LEGADAS (loja, sandbox), refAlheio (A8), lojas
 *    sem criar-projeto + banco SIM, e tela.interativa !== true;
 *  - entrada sem PII em argv/log: e-mail digitado 2x pela stdin sem eco, nunca via
 *    argv; mensagens/erros exibem no máximo mascararEmail(email) ou tamanho;
 *  - pré-leitura obrigatória (somenteLeitura: true) em auth.users + public.dono_da_loja:
 *    exige contas === 1, confirmada, não apagada, não banida (banned_until <= now()
 *    passa), e se dono_da_loja tiver registro o user_id DEVE coincidir; resposta fora
 *    do formato -> INCERTO ANTES de pedir chavesComSegredo;
 *  - conferência de hook_send_email_enabled (sem bloquear emergência quando true e sem
 *    vazar smtp_pass / hook_send_email_secrets);
 *  - troca segura: chavesComSegredo (reveal=true) -> sb_secret_ só apikey ou fallback
 *    service_role JWT (apikey + Bearer), senha forte, RE_ID validado antes da rede,
 *    PUT estrito { password }, redirect manual, ZERO DELETE;
 *  - falha fechada + pós-conferência (contas=1, confirmada, com_senha, md5 alterado
 *    sem expor hash) + exibição única em tela.escrever + erro de tela após PUT = INCERTO
 *    sem jamais apagar conta + repetibilidade e trava contra concorrência;
 *  - zero vazamento de senha, chave de serviço, hash, user_id, e-mail e segredos de
 *    configAuth em saída, JSON, estado, console, stdout/stderr, erros e pedidos à gestão.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  assert,
  assertEquals,
  assertMatch,
  assertNotEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { criarAcessoOAuth } from "../scripts/frota/acesso-oauth.mjs";
import { criarCofreMemoria } from "../scripts/frota/cofre-local.mjs";
import { senhaProvisoriaValida } from "../scripts/frota/criar-dona.mjs";
import {
  criarEstadoEmArquivo,
  executarPasso,
  lerArgumentos as lerArgumentosNovaLoja,
  mascararEmail,
} from "../scripts/frota/nova-loja.mjs";
import {
  criarClienteAuthRedefinicao,
  executarCli,
  lerArgumentos,
  linhaDaRedefinicao,
  main,
  redefinirDona,
  sqlDaContaParaRedefinir,
} from "../scripts/frota/redefinir-dona.mjs";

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
const EMAIL = "dona.falsa@exemplo.test";
const EMAIL_MISTO = "  Dona.Falsa@Exemplo.TEST  ";
const OUTRO_EMAIL = "cliente.falsa@exemplo.test";
// montadas em pedaços: literal sb_secret_… dispara o secretlint no pre-commit
const SECRETA = ["sb", "secret", "CHAVE_SECRETA_FALSA_0123456789"].join("_");
const SECRETA_MASCARADA = ["sb", "secret", "CHAV••••••••••••••••"].join("_");
const JWT_DE_SERVICO = "eyJSERVICE_ROLE_FALSA.corpo_FALSO_abc.assinatura_FALSA";
const PUBLICAVEL = "sb_publishable_CHAVE_PUBLICA_FALSA_0123";
const SMTP_SEGREDO = "SENHA_SMTP_FALSA_NAO_VAZAR_9876";
const HOOK_HASH = "a".repeat(64);
const HOST_AUTH = `${REF}.supabase.co`;
const REF_IKCOUS = "cafkrminfnokvgjqtkle";
const REF_SAVY = "gnjsrucsmjkajijrakzr";
const REF_OUTRA = "refdeoutralojaaaaaaa";

const LOJAS_BRUTAS = {
  lojas: {
    "ikcous-publicada": {
      ref: REF_IKCOUS,
      classe: "assinante",
      apelido: "IKCOUS",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_IKCOUS",
      functionsNomeadas: true,
    },
    savy: {
      ref: REF_SAVY,
      classe: "assinante",
      apelido: "Savy",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_SAVY",
      functionsNomeadas: true,
    },
    "outra-loja": {
      ref: REF_OUTRA,
      classe: "assinante",
      apelido: "Outra",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_LOJAS",
      functionsNomeadas: true,
    },
  },
};

const CANAIS_BRUTOS = {
  canais: {
    [REF_IKCOUS]: {
      migrations: "ikcous-publicada",
      functions: "ikcous-publicada",
    },
    [REF_SAVY]: { migrations: "savy", functions: "savy" },
  },
};

const ORG_CENTRAL = {
  slug: ORG,
  chaveDoCofre: "org-ikcous-lojas",
  segredoDoGitHub: "SUPABASE_ACCESS_TOKEN_LOJAS",
};

const md5 = (texto) => createHash("md5").update(texto).digest("hex");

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
 * Supabase falso (Management API + Auth Admin da loja).
 * `usuarios`: lista de contas ({ id, email, confirmada, apagada, banida, senha, hashOverride }).
 * `donos`: lista de user_ids em public.dono_da_loja (padrão: [id da primeira conta]).
 */
function supabaseFalso(o = {}) {
  const idPadrao = o.idDona ?? randomUUID();
  const s = {
    usuarios: [],
    donos: [],
    chamadas: [],
    nRefresh: 1,
    refreshValido: REFRESH_1,
    leituras: 0,
    configAuthChamadas: 0,
  };
  if (o.usuarios !== undefined) {
    for (const u of o.usuarios) {
      const senha =
        u.senha === undefined ? "SENHA-ANTIGA-Existente-99" : u.senha;
      s.usuarios.push({
        id: u.id ?? randomUUID(),
        email: u.email.toLowerCase(),
        confirmada: u.confirmada ?? true,
        apagada: u.apagada ?? false,
        banida: u.banida ?? false,
        // `encrypted`: simula auth.users.encrypted_password (hash bcrypt fictício)
        encrypted:
          u.encrypted !== undefined
            ? u.encrypted
            : senha === ""
              ? ""
              : `$2a$10$falso.${md5(senha)}`,
        senha,
      });
    }
  } else {
    const senha = "SENHA-ANTIGA-Existente-99";
    s.usuarios.push({
      id: idPadrao,
      email: EMAIL,
      confirmada: true,
      apagada: false,
      banida: false,
      encrypted: `$2a$10$falso.${md5(senha)}`,
      senha,
    });
  }
  s.donos =
    o.donos !== undefined
      ? [...o.donos]
      : s.usuarios.length === 1
        ? [s.usuarios[0].id]
        : [];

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
        metodo === "GET" &&
        u.pathname === `/v1/projects/${REF}/config/auth`
      ) {
        s.configAuthChamadas += 1;
        if (o.configAuthStatus)
          return resposta(o.configAuthStatus, {
            message: `eco ${SMTP_SEGREDO}`,
          });
        return resposta(200, {
          hook_send_email_enabled: o.hookLigado ?? false,
          hook_send_email_secrets: HOOK_HASH,
          smtp_pass: SMTP_SEGREDO,
        });
      }
      if (
        metodo === "POST" &&
        u.pathname === `/v1/projects/${REF}/database/query`
      ) {
        if (o.bancoSqlstate)
          return resposta(400, {
            message: `ERROR:  ${o.bancoSqlstate}: relation "public.dono_da_loja" does not exist`,
          });
        if (o.bancoFalha) return resposta(o.bancoFalha, { message: "x" });
        const { query } = JSON.parse(corpoTexto);
        const m = /lower\('((?:[^']|'')*)'\)/.exec(query);
        if (!m) return resposta(400, { message: "ERROR:  42601: sql falso" });
        const email = m[1].replaceAll("''", "'").toLowerCase();
        s.leituras += 1;
        if (o.leituraSemForma && s.leituras === 1)
          return resposta(201, o.leituraSemForma);
        if (o.leituraDepoisCai && s.leituras > 1)
          return resposta(500, { message: "x" });
        if (o.leituraDepoisSemForma && s.leituras > 1)
          return resposta(201, o.leituraDepoisSemForma);
        const encontradas = s.usuarios.filter((x) => x.email === email);
        const unica = encontradas.length === 1 ? encontradas[0] : null;
        const linha = {
          contas: encontradas.length,
          user_id: unica ? unica.id : null,
          confirmada:
            encontradas.length > 0 && encontradas.every((x) => x.confirmada),
          apagada: encontradas.some((x) => x.apagada),
          banida: encontradas.some((x) => x.banida),
          com_senha:
            encontradas.length > 0 &&
            encontradas.every((x) => x.encrypted !== ""),
          hash_senha:
            unica && unica.encrypted !== "" ? md5(unica.encrypted) : null,
          donos: s.donos.length,
          e_a_dona: encontradas.some((x) => s.donos.includes(x.id)),
        };
        if (o.posLeituraOverride && s.leituras > 1)
          Object.assign(linha, o.posLeituraOverride(linha));
        return resposta(201, [linha]);
      }
      return resposta(404, { message: "rota falsa da gestão desconhecida" });
    }
    if (u.host === HOST_AUTH) {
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
        const f = o.authStatus(metodo, u.pathname);
        if (f) return resposta(f.status, f.corpo);
      }
      const atualizar = /^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/.exec(
        u.pathname,
      );
      if (metodo === "PUT" && atualizar) {
        const alvo = s.usuarios.find((x) => x.id === atualizar[1]);
        if (!alvo) {
          return resposta(404, {
            code: 404,
            error_code: "user_not_found",
            msg: "User not found",
          });
        }
        const b = JSON.parse(corpoTexto);
        if (typeof b.password !== "string" || b.password.length < 6) {
          return resposta(422, {
            code: 422,
            error_code: "weak_password",
            msg: "Password should be at least 6 characters.",
          });
        }
        if (o.perdeAResposta) {
          alvo.senha = b.password;
          alvo.encrypted = `$2a$10$falso.${md5(b.password)}`;
          throw new TypeError("falha de rede (falsa)");
        }
        if (o.authDemoraMs) {
          await new Promise((ok) => setTimeout(ok, o.authDemoraMs));
        }
        if (!o.naoMudaHash) {
          alvo.senha = b.password;
          alvo.encrypted = `$2a$10$falso.${md5(b.password)}`;
        }
        return resposta(o.putStatus ?? 200, {
          id: o.idDevolvido ?? alvo.id,
          aud: "authenticated",
          role: "authenticated",
          email: alvo.email,
        });
      }
      return resposta(404, { msg: "rota falsa do Auth desconhecida" });
    }
    return resposta(404, { message: "host falso desconhecido" });
  };
  s.doAuth = (metodo) =>
    s.chamadas.filter(
      (c) => c.host === HOST_AUTH && (metodo ? c.metodo === metodo : true),
    );
  s.daGestao = () => s.chamadas.filter((c) => c.host === "api.supabase.com");
  s.chavesLidas = () =>
    s.chamadas.filter((c) => c.caminho.endsWith("/api-keys"));
  return s;
}

/** Envolve um cofre de memória contando quantas vezes `ler` foi chamado. */
function cofreEspiao() {
  const base = criarCofreMemoria();
  return {
    leituras: 0,
    gravacoes: 0,
    async ler(slug) {
      this.leituras += 1;
      return await base.ler(slug);
    },
    async gravar(slug, dados) {
      this.gravacoes += 1;
      return await base.gravar(slug, dados);
    },
    async apagar(slug) {
      return await base.apagar(slug);
    },
    async travar(slug) {
      return await base.travar(slug);
    },
  };
}

async function ambiente(o = {}) {
  const pasta = await Deno.makeTempDir({ prefix: "redefinir-dona-teste-" });
  const api = supabaseFalso(o);
  const cofre = cofreEspiao();
  const saida = [];
  const entradas = [];
  const tela = [];
  const perguntas = [];
  const deps = {
    fetch: api.fetch,
    cofre,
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
      log: (...a) => saida.push(a.join(" ")),
      erro: (...a) => saida.push(a.join(" ")),
    },
    agora: () => AGORA,
    dormir: async () => {},
    lojasBrutas: () => structuredClone(o.lojasBrutas ?? LOJAS_BRUTAS),
    canaisBrutos: () => structuredClone(o.canaisBrutos ?? CANAIS_BRUTOS),
    orgCentral: () => structuredClone(o.orgCentral ?? ORG_CENTRAL),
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
  return { api, cofre, pasta, saida, entradas, tela, perguntas, deps };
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
  if (passo === "autorizar" && !Object.hasOwn(extra, "slug"))
    Reflect.deleteProperty(p, "slug");
  return p;
};

/** Org autorizada + loja com criar-projeto SIM e banco SIM no estado local. */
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
  a.api.chamadas.length = 0;
  a.api.leituras = 0;
  a.api.configAuthChamadas = 0;
  a.cofre.leituras = 0;
  a.cofre.gravacoes = 0;
  a.perguntas.length = 0;
  a.saida.length = 0;
  return a;
}

const lerEstado = async (a) =>
  await Deno.readTextFile(`${a.pasta}/${SLUG}.json`);

async function estadoDoPasso(a, passo) {
  return JSON.parse(await lerEstado(a)).passos[passo]?.veredito;
}

/** A primeira mensagem do WhatsApp: endereço, e-mail e o que fazer, SEM senha. */
const MENSAGEM_1 = (email, host = `${SLUG}.vercel.app`) =>
  `Sua senha foi redefinida.\nEndereço da loja: https://${host}\nE-mail: ${email}\nA senha provisória vai na próxima mensagem. Entre com ela e troque na hora em Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha. Depois avise quando trocar.`;
const ROTULO_DA_SENHA = "--- Mensagem 2 (só a senha) ---";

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

// ─── 1. peças puras e invariantes estáticas ─────────────────────────────────

Deno.test("sqlDaContaParaRedefinir: SELECT somente leitura em auth.users + dono_da_loja, aspas dobradas, md5(encrypted_password), zero DML", () => {
  const sql = sqlDaContaParaRedefinir("o'brien@exemplo.test");
  assertStringIncludes(sql, "lower('o''brien@exemplo.test')");
  assertMatch(sql, /^WITH /);
  assert(
    !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|GRANT|SET|TRUNCATE)\b/i.test(sql),
  );
  assertStringIncludes(sql, "auth.users");
  assertStringIncludes(sql, "public.dono_da_loja");
  assertStringIncludes(sql, "md5(");
  assertStringIncludes(
    sql,
    "COALESCE(u.banned_until > now(), false) AS banida",
  );
  assertStringIncludes(sql, "u.deleted_at IS NOT NULL AS apagada");
});

Deno.test("linhaDaRedefinicao: valida forma estrita e recusa qualquer formato torto", () => {
  const id = randomUUID();
  const h = md5("hash-falso");
  assert(
    linhaDaRedefinicao([
      {
        contas: 1,
        user_id: id,
        confirmada: true,
        apagada: false,
        banida: false,
        com_senha: true,
        hash_senha: h,
        donos: 1,
        e_a_dona: true,
      },
    ]) !== null,
  );
  // conta única confirmada sem senha ainda (com_senha=false, hash_senha=null) é válida
  assert(
    linhaDaRedefinicao([
      {
        contas: 1,
        user_id: id,
        confirmada: true,
        apagada: false,
        banida: false,
        com_senha: false,
        hash_senha: null,
        donos: 0,
        e_a_dona: false,
      },
    ]) !== null,
  );
  // 0 contas -> user_id e hash_senha nulos
  assert(
    linhaDaRedefinicao([
      {
        contas: 0,
        user_id: null,
        confirmada: false,
        apagada: false,
        banida: false,
        com_senha: false,
        hash_senha: null,
        donos: 1,
        e_a_dona: false,
      },
    ]) !== null,
  );
  const valida = {
    contas: 1,
    user_id: id,
    confirmada: true,
    apagada: false,
    banida: false,
    com_senha: true,
    hash_senha: h,
    donos: 1,
    e_a_dona: true,
  };
  for (const ruim of [
    null,
    [],
    [valida, valida],
    [{ ...valida, extra: 1 }],
    [{ ...valida, contas: "1" }],
    [{ ...valida, contas: -1 }],
    [{ ...valida, user_id: "nao-uuid" }],
    [{ ...valida, user_id: null }],
    [{ ...valida, contas: 0, user_id: id }],
    [{ ...valida, hash_senha: "$2a$10$nao_e_md5" }],
    [{ ...valida, com_senha: true, hash_senha: null }],
    [{ ...valida, com_senha: false, hash_senha: h }],
    [{ ...valida, donos: -1 }],
    [{ ...valida, confirmada: "true" }],
    [{ ...valida, e_a_dona: 1 }],
  ]) {
    assertEquals(linhaDaRedefinicao(ruim), null, JSON.stringify(ruim));
  }
});

Deno.test("invariante estática: scripts/frota/redefinir-dona.mjs JAMAIS usa DELETE nem Math.random", () => {
  const fonte = Deno.readTextFileSync(
    new URL("../scripts/frota/redefinir-dona.mjs", import.meta.url),
  );
  assert(
    !/method\s*:\s*["'`]DELETE["'`]/i.test(fonte),
    "redefinir-dona.mjs contém chamada HTTP DELETE",
  );
  assert(
    !fonte.includes("apagarUsuario"),
    "redefinir-dona.mjs cita apagarUsuario",
  );
  assert(
    !fonte.includes("criarClienteAuthAdmin"),
    "redefinir-dona.mjs importa criarClienteAuthAdmin (que expõe DELETE)",
  );
  assert(!fonte.includes("Math.random"), "redefinir-dona.mjs cita Math.random");
});

// ─── 2. cliente Auth Admin (somente PUT) ────────────────────────────────────

Deno.test("criarClienteAuthRedefinicao: expõe SÓ atualizarSenha, PUT estrito { password }, redirect manual, sb_secret_ vs service_role", async () => {
  const api = supabaseFalso();
  const id = api.usuarios[0].id;
  const clienteSecreta = criarClienteAuthRedefinicao({
    ref: REF,
    chave: SECRETA,
    tipo: "secreta",
    fetch: api.fetch,
  });
  assertEquals(Object.keys(clienteSecreta), ["atualizarSenha"]);
  assertEquals(Object.isFrozen(clienteSecreta), true);
  assertEquals(clienteSecreta.apagarUsuario, undefined);
  assertEquals(clienteSecreta.deletar, undefined);

  const r1 = await clienteSecreta.atualizarSenha({
    id,
    senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
  });
  assertEquals(r1, { id });
  const put1 = api.doAuth("PUT")[0];
  assertEquals(put1.url, `https://${HOST_AUTH}/auth/v1/admin/users/${id}`);
  assertEquals(put1.h.apikey, SECRETA);
  assertEquals(put1.h.authorization, undefined, "sb_secret_ só vai em apikey");
  assertEquals(put1.redirect, "manual");
  assertEquals(JSON.parse(put1.corpo), {
    password: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
  });
  assertEquals(api.doAuth("DELETE").length, 0);

  const api2 = supabaseFalso();
  const id2 = api2.usuarios[0].id;
  const clienteJwt = criarClienteAuthRedefinicao({
    ref: REF,
    chave: JWT_DE_SERVICO,
    tipo: "jwt",
    fetch: api2.fetch,
  });
  const r2 = await clienteJwt.atualizarSenha({
    id: id2,
    senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
  });
  assertEquals(r2, { id: id2 });
  const put2 = api2.doAuth("PUT")[0];
  assertEquals(put2.h.apikey, JWT_DE_SERVICO);
  assertEquals(put2.h.authorization, `Bearer ${JWT_DE_SERVICO}`);
});

Deno.test("criarClienteAuthRedefinicao: ref, chave, id (RE_ID) e senha fraca recusados ANTES de qualquer fetch", async () => {
  const api = supabaseFalso();
  for (const ref of ["", "curto", "REFDALOJANOVAAAAAAAA", "ref/../x", null]) {
    let lancou = false;
    try {
      criarClienteAuthRedefinicao({
        ref,
        chave: SECRETA,
        tipo: "secreta",
        fetch: api.fetch,
      });
    } catch {
      lancou = true;
    }
    assert(lancou, `aceitou ref ${String(ref)}`);
  }
  for (const [chave, tipo] of [
    ["", "secreta"],
    [SECRETA_MASCARADA, "secreta"],
    ["eyJ.curto", "jwt"],
    [SECRETA, "outro"],
  ]) {
    let lancou = false;
    try {
      criarClienteAuthRedefinicao({ ref: REF, chave, tipo, fetch: api.fetch });
    } catch {
      lancou = true;
    }
    assert(lancou, `aceitou chave ${String(chave)}`);
  }
  const c = criarClienteAuthRedefinicao({
    ref: REF,
    chave: SECRETA,
    tipo: "secreta",
    fetch: api.fetch,
  });
  const forte = "Abcde-Fghjk-Mnpqr-Stuvw-xyz23";
  for (const id of [
    "",
    "../../admin",
    "123",
    undefined,
    `${randomUUID()}/../x`,
    randomUUID().toUpperCase(),
  ]) {
    let lancou = false;
    try {
      await c.atualizarSenha({ id, senha: forte });
    } catch {
      lancou = true;
    }
    assert(lancou, `aceitou id ${String(id)}`);
  }
  for (const senha of ["", "curta", "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA", null]) {
    let lancou = false;
    try {
      await c.atualizarSenha({ id: randomUUID(), senha });
    } catch {
      lancou = true;
    }
    assert(lancou, `aceitou senha ${String(senha)}`);
  }
  assertEquals(api.chamadas.length, 0);
});

Deno.test("criarClienteAuthRedefinicao: 200 com id divergente, 500, timeout e 302 viram ESTADO_DESCONHECIDO sem ecoar id", async () => {
  const outroId = randomUUID();
  const api = supabaseFalso({ idDevolvido: outroId });
  const c = criarClienteAuthRedefinicao({
    ref: REF,
    chave: SECRETA,
    tipo: "secreta",
    fetch: api.fetch,
  });
  let erro = null;
  try {
    await c.atualizarSenha({
      id: api.usuarios[0].id,
      senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
    });
  } catch (e) {
    erro = e;
  }
  assert(erro, "deveria falhar com id divergente");
  assertEquals(erro.codigo, "ESTADO_DESCONHECIDO");
  assert(!erro.message.includes(outroId), "vazou id devolvido");
  assert(!erro.message.includes(api.usuarios[0].id), "vazou id pedido");

  // timeout
  const apiLenta = supabaseFalso({ authDemoraMs: 80 });
  const cLento = criarClienteAuthRedefinicao({
    ref: REF,
    chave: SECRETA,
    tipo: "secreta",
    fetch: apiLenta.fetch,
    prazoMs: 10,
  });
  let erroPrazo = null;
  try {
    await cLento.atualizarSenha({
      id: apiLenta.usuarios[0].id,
      senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
    });
  } catch (e) {
    erroPrazo = e;
  }
  assert(erroPrazo);
  assertEquals(erroPrazo.codigo, "ESTADO_DESCONHECIDO");

  // 302 (redirect bloqueado com redirect: "manual") e 500 -> ESTADO_DESCONHECIDO
  for (const status of [302, 500]) {
    const apiErro = supabaseFalso({
      authStatus: (m) => (m === "PUT" ? { status, corpo: { msg: "x" } } : null),
    });
    const cErro = criarClienteAuthRedefinicao({
      ref: REF,
      chave: SECRETA,
      tipo: "secreta",
      fetch: apiErro.fetch,
    });
    let err = null;
    try {
      await cErro.atualizarSenha({
        id: apiErro.usuarios[0].id,
        senha: "Abcde-Fghjk-Mnpqr-Stuvw-xyz23",
      });
    } catch (e) {
      err = e;
    }
    assert(err, `esperava erro para HTTP ${status}`);
    assertEquals(err.codigo, "ESTADO_DESCONHECIDO", `HTTP ${status}`);
  }
});

// ─── 3. recusas ANTES de cofre e rede ───────────────────────────────────────

Deno.test("redefinir-dona (nova-loja): sem --aplicar (ensaio puro) -> INCERTO com 0 fetchs, 0 cofre, 0 perguntas, 0 tela, 0 estado novo", async () => {
  const a = await pronto();
  const estadoAntes = await lerEstado(a);
  const r = await executarPasso(
    pedido("redefinir-dona", { aplicar: false }),
    a.deps,
  );
  assertEquals(r.veredito, "INCERTO");
  assertStringIncludes(r.mensagem, "ENSAIO");
  assertStringIncludes(r.mensagem, "PUT");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.cofre.leituras, 0);
  assertEquals(a.cofre.gravacoes, 0);
  assertEquals(a.perguntas.length, 0);
  assertEquals(a.tela.length, 0);
  assertEquals(await lerEstado(a), estadoAntes);
});

Deno.test("redefinir-dona (nova-loja): LOJAS_PROTEGIDAS e LOJAS_LEGADAS -> NÃO antes de cofre/rede/perguntas (com e sem --aplicar)", async () => {
  for (const slug of ["ikcous-publicada", "savy", "loja", "sandbox"]) {
    for (const aplicar of [true, false]) {
      const a = await ambiente();
      a.entradas.push(EMAIL, EMAIL);
      const r = await executarPasso(
        pedido("redefinir-dona", { slug, aplicar }),
        a.deps,
      );
      assertEquals(
        r.veredito,
        "NÃO",
        `${slug} aplicar=${aplicar}: ${r.mensagem}`,
      );
      assertStringIncludes(
        r.mensagem,
        ["ikcous-publicada", "savy"].includes(slug) ? "já vendem" : "legado",
      );
      assertEquals(a.api.chamadas.length, 0);
      assertEquals(a.cofre.leituras, 0);
      assertEquals(a.perguntas.length, 0);
      assertEquals(a.tela.length, 0);
    }
  }
});

Deno.test("redefinir-dona (nova-loja): refAlheio (A8: IKCOUS, Savy, outra loja, canal alheio) -> NÃO PARAR sem cofre/rede/perguntas", async () => {
  for (const ref of [REF_IKCOUS, REF_SAVY, REF_OUTRA]) {
    const a = await ambiente();
    await a.deps.estado.gravar(SLUG, {
      versao: 1,
      slug: SLUG,
      passos: {
        "criar-projeto": {
          veredito: "SIM",
          org: ORG,
          nome: `ikcous-${SLUG}`,
          ref,
          status: "ACTIVE_HEALTHY",
          em: new Date(AGORA).toISOString(),
        },
        banco: { veredito: "SIM", em: new Date(AGORA).toISOString() },
      },
    });
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("redefinir-dona"), a.deps);
    assertEquals(r.veredito, "NÃO", `${ref}: ${r.mensagem}`);
    assertStringIncludes(r.mensagem, "PARAR");
    assertEquals(a.api.chamadas.length, 0);
    assertEquals(a.cofre.leituras, 0);
    assertEquals(a.perguntas.length, 0);
    assertEquals(a.tela.length, 0);
  }
  // canal de outra loja em canais-de-backend.json
  const b = await pronto({
    canaisBrutos: {
      canais: { [REF]: { migrations: "outra-loja", functions: "outra-loja" } },
    },
  });
  b.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("redefinir-dona"), b.deps);
  assertEquals(r2.veredito, "NÃO");
  assertStringIncludes(r2.mensagem, "PARAR");
  assertEquals(b.api.chamadas.length, 0);
  assertEquals(b.cofre.leituras, 0);
  assertEquals(b.perguntas.length, 0);
});

Deno.test("redefinir-dona (nova-loja): sem criar-projeto ou sem banco SIM -> NÃO sem cofre/rede/perguntas", async () => {
  const semProjeto = await ambiente();
  semProjeto.entradas.push(EMAIL, EMAIL);
  const r1 = await executarPasso(pedido("redefinir-dona"), semProjeto.deps);
  assertEquals(r1.veredito, "NÃO");
  assertEquals(semProjeto.api.chamadas.length, 0);
  assertEquals(semProjeto.cofre.leituras, 0);
  assertEquals(semProjeto.perguntas.length, 0);

  const semBanco = await ambiente();
  await semBanco.deps.estado.gravar(SLUG, {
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
  semBanco.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("redefinir-dona"), semBanco.deps);
  assertEquals(r2.veredito, "NÃO");
  assertStringIncludes(r2.mensagem, "banco");
  assertEquals(semBanco.api.chamadas.length, 0);
  assertEquals(semBanco.cofre.leituras, 0);
  assertEquals(semBanco.perguntas.length, 0);
});

Deno.test("redefinir-dona (nova-loja): tela.interativa !== true bloqueia pipe/CI ANTES de cofre, prova do banco, perguntas ou rede", async () => {
  const a = await pronto({ interativa: false });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "terminal");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.cofre.leituras, 0);
  assertEquals(a.perguntas.length, 0);
  assertEquals(a.tela.length, 0);

  // mesmo em loja cadastrada sem banco SIM no caderninho, NÃO pode chamar a prova do banco na rede
  const lojasComNova = structuredClone(LOJAS_BRUTAS);
  lojasComNova.lojas[SLUG] = {
    ref: REF,
    classe: "assinante",
    apelido: "Nova",
    segredoDoToken: "SUPABASE_ACCESS_TOKEN_LOJAS",
    functionsNomeadas: true,
  };
  const b = await pronto({ interativa: false, lojasBrutas: lojasComNova });
  await b.deps.estado.gravar(SLUG, {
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
  b.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("redefinir-dona"), b.deps);
  assertEquals(r2.veredito, "NÃO");
  assertStringIncludes(r2.mensagem, "terminal");
  assertEquals(b.api.chamadas.length, 0);
  assertEquals(b.cofre.leituras, 0);
  assertEquals(b.perguntas.length, 0);
});

// ─── 4. entrada 2x e zero PII em argv/erro ──────────────────────────────────

Deno.test("redefinir-dona: e-mail nunca aceito em argv (nova-loja e CLI standalone) e erros não ecoam PII", () => {
  for (const argv of [
    ["redefinir-dona", "--loja", SLUG, "--email", EMAIL],
    ["redefinir-dona", "--loja", SLUG, EMAIL],
    ["redefinir-dona", "--loja", SLUG, `--email=${EMAIL}`],
    ["redefinir-dona", "--loja", SLUG, "--senha", "x"],
  ]) {
    let msg = "";
    try {
      lerArgumentosNovaLoja(argv);
    } catch (e) {
      msg = e.message;
    }
    assertNotEquals(msg, "", `nova-loja aceitou: ${argv.join(" ")}`);
    assert(!msg.includes("exemplo.test"), "erro ecoou e-mail");
  }
  assertEquals(
    lerArgumentosNovaLoja(["redefinir-dona", "--loja", SLUG, "--aplicar"])
      .passo,
    "redefinir-dona",
  );

  for (const argv of [
    ["--loja", SLUG, "--email", EMAIL],
    ["--loja", SLUG, EMAIL],
    ["--loja", SLUG, `--email=${EMAIL}`],
    ["--loja", SLUG, "--senha", "SEGREDO"],
    ["--loja", SLUG, "--projeto", REF],
    ["--aplicar"],
    ["--loja", SLUG, "--loja", SLUG],
    ["--loja", SLUG, "--aplicar", "--aplicar"],
    ["--loja", "INVALIDO!"],
  ]) {
    let msg = "";
    try {
      lerArgumentos(argv);
    } catch (e) {
      msg = e.message;
    }
    assertNotEquals(msg, "", `standalone aceitou: ${argv.join(" ")}`);
    assert(!msg.includes("exemplo.test"), "standalone ecoou e-mail");
    assert(!msg.includes("SEGREDO"), "standalone ecoou senha");
  }
  assertEquals(lerArgumentos(["--loja", SLUG, "--aplicar"]), {
    slug: SLUG,
    aplicar: true,
  });
  assertEquals(lerArgumentos(["--loja", SLUG]), {
    slug: SLUG,
    aplicar: false,
  });
});

Deno.test("redefinir-dona: e-mails divergentes ou inválidos abortam sem cofre, sem rede, sem tela e sem ecoar PII", async () => {
  // divergentes
  const a = await pronto();
  a.entradas.push(EMAIL, "dona.falsa@exemplo.tset");
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "iguais");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.cofre.leituras, 0);
  assertEquals(a.tela.length, 0);
  assert(!`${r.mensagem}\n${a.saida.join("\n")}`.includes("exemplo.test"));

  // 1a digitação inválida não pede a 2a
  for (const ruim of ["", "   ", "sem-arroba", "a@b", "a b@exemplo.test"]) {
    const b = await pronto();
    b.entradas.push(ruim, EMAIL);
    const r2 = await executarPasso(pedido("redefinir-dona"), b.deps);
    assertEquals(r2.veredito, "NÃO");
    assertEquals(b.perguntas.length, 1);
    assertEquals(b.api.chamadas.length, 0);
    assertEquals(b.cofre.leituras, 0);
    if (ruim.trim().length > 2)
      assert(!r2.mensagem.includes(ruim.trim()), "ecoou texto inválido");
  }

  // 2a digitação inválida
  const c = await pronto();
  c.entradas.push(EMAIL, "lixo-sem-arroba");
  const r3 = await executarPasso(pedido("redefinir-dona"), c.deps);
  assertEquals(r3.veredito, "NÃO");
  assertEquals(c.api.chamadas.length, 0);
  assertEquals(c.cofre.leituras, 0);
  assert(!r3.mensagem.includes("lixo-sem-arroba"));
  assert(!r3.mensagem.includes(EMAIL));
});

// ─── 5. pré-leitura obrigatória (somenteLeitura: true) ──────────────────────

Deno.test("redefinir-dona: pré-leitura recusa 0 contas, >1 conta, não confirmada, apagada, banida, dono_da_loja divergente, >1 dono e tabela ausente — ANTES de chavesComSegredo", async () => {
  const id1 = randomUUID();
  const id2 = randomUUID();
  const cenarios = [
    ["0 contas", { usuarios: [], donos: [] }, "NÃO", "nenhuma conta"],
    [
      "2 contas com o mesmo e-mail",
      {
        usuarios: [
          { id: id1, email: EMAIL },
          { id: id2, email: EMAIL },
        ],
        donos: [id1],
      },
      "NÃO",
      "2 contas",
    ],
    [
      "e-mail não confirmado",
      {
        usuarios: [{ id: id1, email: EMAIL, confirmada: false }],
        donos: [id1],
      },
      "NÃO",
      "confirm",
    ],
    [
      "conta apagada (deleted_at)",
      { usuarios: [{ id: id1, email: EMAIL, apagada: true }], donos: [id1] },
      "NÃO",
      "apagada",
    ],
    [
      "conta banida (banned_until > now)",
      { usuarios: [{ id: id1, email: EMAIL, banida: true }], donos: [id1] },
      "NÃO",
      "banida",
    ],
    [
      "dono_da_loja de OUTRO user_id",
      {
        usuarios: [
          { id: id1, email: EMAIL },
          { id: id2, email: OUTRO_EMAIL },
        ],
        donos: [id2],
      },
      "NÃO",
      "dono_da_loja",
    ],
    [
      "dono_da_loja com 2 donos",
      { usuarios: [{ id: id1, email: EMAIL }], donos: [id1, id2] },
      "NÃO",
      "dono_da_loja",
    ],
    [
      "tabela dono_da_loja ausente (42P01)",
      { bancoSqlstate: "42P01" },
      "NÃO",
      "dono_da_loja",
    ],
    [
      "resposta SQL fora do formato",
      { leituraSemForma: [{ contas: "um" }] },
      "INCERTO",
      "formato",
    ],
    ["resposta SQL vazia", { leituraSemForma: [] }, "INCERTO", "formato"],
    ["banco 500 na pré-leitura", { bancoFalha: 500 }, "INCERTO", "500"],
    ["banco 401 na pré-leitura", { bancoFalha: 401 }, "INCERTO", "401"],
  ];

  for (const [nome, opcoes, veredito, trecho] of cenarios) {
    const a = await pronto(opcoes);
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("redefinir-dona"), a.deps);
    assertEquals(r.veredito, veredito, `${nome}: ${r.mensagem}`);
    assertStringIncludes(r.mensagem.toLowerCase(), trecho.toLowerCase(), nome);
    assertEquals(
      a.api.chavesLidas().length,
      0,
      `${nome}: leu chavesComSegredo`,
    );
    assertEquals(a.api.doAuth().length, 0, `${nome}: chamou Auth`);
    assertEquals(a.tela.length, 0, `${nome}: escreveu na tela`);
    assertEquals(
      await estadoDoPasso(a, "redefinir-dona"),
      undefined,
      `${nome}: gravou estado sem mudança`,
    );
    assert(!r.mensagem.includes(EMAIL), `${nome}: vazou e-mail`);
    assert(!r.mensagem.includes(id1), `${nome}: vazou user_id`);
    assert(!r.mensagem.includes(id2), `${nome}: vazou outro user_id`);
  }
});

// ─── 6. caminho feliz + zero vazamento + ordem das chamadas ─────────────────

Deno.test("redefinir-dona: troca senha por PUT, pós-conferência confirma md5 novo, mostra bloco WhatsApp 1x e ZERO vazamento de segredo/PII/hash/id", async () => {
  const a = await pronto({ hookLigado: false });
  const idAntes = a.api.usuarios[0].id;
  const hashAntes = md5(a.api.usuarios[0].encrypted);
  const escapou = [];
  const velhos = {};
  for (const k of ["log", "error", "warn", "info", "debug"]) {
    velhos[k] = console[k];
    console[k] = (...x) => escapou.push(x.join(" "));
  }
  const interceptar = (nome) => {
    const orig = process[nome].write;
    process[nome].write = (t) => {
      escapou.push(String(t));
      return true;
    };
    return () => {
      process[nome].write = orig;
    };
  };
  const soltarOut = interceptar("stdout");
  const soltarErr = interceptar("stderr");
  let r;
  try {
    a.entradas.push(EMAIL_MISTO, EMAIL);
    r = await executarPasso(pedido("redefinir-dona"), a.deps);
  } finally {
    soltarOut();
    soltarErr();
    for (const [k, f] of Object.entries(velhos)) console[k] = f;
  }
  assertEquals(r.veredito, "SIM", r.mensagem);

  // nova senha válida e aplicada no Auth
  const senha = senhaDaTela(a);
  assert(senhaProvisoriaValida(senha));
  assertEquals(a.api.usuarios[0].senha, senha);
  const hashDepois = md5(a.api.usuarios[0].encrypted);
  assertNotEquals(hashDepois, hashAntes);

  // bloco WhatsApp na tela com a senha EXATAMENTE 1 vez
  const tela = a.tela.join("\n");
  assertEquals(ocorrencias(tela, senha), 1);
  assertStringIncludes(tela, MENSAGEM_1(EMAIL));
  // a senha vai SOZINHA na segunda mensagem: a lojista segura o dedo, copia e
  // cola, sem catar 29 caracteres no meio de um parágrafo
  assertStringIncludes(tela, `\n${ROTULO_DA_SENHA}\n${senha}\n\n`);

  // ordem das chamadas na Management API e somenteLeitura=true em TODAS as queries
  const ordem = a.api
    .daGestao()
    .filter((c) => !c.caminho.startsWith("/v1/oauth"))
    .map(
      (c) =>
        `${c.metodo} ${c.caminho.replace(`/v1/projects/${REF}`, "")}${c.busca}`,
    );
  assertEquals(ordem, [
    "POST /database/query",
    "GET /config/auth",
    "GET /api-keys?reveal=true",
    "POST /database/query",
  ]);
  const queries = a.api
    .daGestao()
    .filter((c) => c.caminho.endsWith("/database/query"));
  assertEquals(queries.length, 2);
  for (const q of queries)
    assertEquals(JSON.parse(q.corpo).read_only, true, "query não read_only");

  // Auth recebeu APENAS 1 PUT com corpo estrito { password }, zero DELETE, zero POST
  assertEquals(a.api.doAuth("PUT").length, 1);
  assertEquals(a.api.doAuth("DELETE").length, 0);
  assertEquals(a.api.doAuth("POST").length, 0);
  const put = a.api.doAuth("PUT")[0];
  assertEquals(put.caminho, `/auth/v1/admin/users/${idAntes}`);
  assertEquals(JSON.parse(put.corpo), { password: senha });
  assertEquals(put.h.apikey, SECRETA);
  assertEquals(put.h.authorization, undefined);
  assertEquals(put.redirect, "manual");

  // mensagem usa e-mail mascarado e cita estado do gancho de e-mail
  assertStringIncludes(r.mensagem, mascararEmail(EMAIL));
  assertStringIncludes(r.mensagem, "DESLIGADO");

  // ZERO vazamento em todas as superfícies
  const saida = a.saida.join("\n");
  const json = JSON.stringify(r);
  const estado = await lerEstado(a);
  const escapes = escapou.join("\n");
  const pedidosGestao = a.api
    .daGestao()
    .map((c) => `${c.url}\n${c.corpo}\n${JSON.stringify(c.h)}`)
    .join("\n");
  const urlsAuth = a.api
    .doAuth()
    .map((c) => `${c.url}\n${c.busca}`)
    .join("\n");

  for (const [onde, texto] of [
    ["saída", saida],
    ["resultado JSON", json],
    ["estado", estado],
    ["console/stdout/stderr", escapes],
    ["pedidos da gestão", pedidosGestao],
    ["URL do Auth", urlsAuth],
    ["perguntas", a.perguntas.join("\n")],
  ]) {
    assert(!texto.includes(senha), `SENHA vazou em ${onde}`);
    assert(!texto.includes(SECRETA), `SECRETA vazou em ${onde}`);
    assert(!texto.includes(JWT_DE_SERVICO), `JWT vazou em ${onde}`);
    assert(!texto.includes(hashAntes), `hashAntes vazou em ${onde}`);
    assert(!texto.includes(hashDepois), `hashDepois vazou em ${onde}`);
    assert(!texto.includes(SMTP_SEGREDO), `SMTP_SEGREDO vazou em ${onde}`);
    assert(!texto.includes(HOOK_HASH), `HOOK_HASH vazou em ${onde}`);
  }
  for (const [onde, texto] of [
    ["saída", saida],
    ["resultado JSON", json],
    ["estado", estado],
    ["console/stdout/stderr", escapes],
    ["tela", tela],
  ]) {
    assert(!texto.includes(SECRETA), `SECRETA vazou em ${onde}`);
    assert(!texto.includes(JWT_DE_SERVICO), `JWT vazou em ${onde}`);
    assert(!texto.includes(hashAntes), `hashAntes vazou em ${onde}`);
    assert(!texto.includes(hashDepois), `hashDepois vazou em ${onde}`);
    assert(!texto.includes(idAntes), `user_id vazou em ${onde}`);
    assert(!texto.includes(SMTP_SEGREDO), `SMTP_SEGREDO vazou em ${onde}`);
    assert(!texto.includes(HOOK_HASH), `HOOK_HASH vazou em ${onde}`);
  }
  assert(
    !estado.includes(EMAIL) && !json.includes(EMAIL) && !saida.includes(EMAIL),
    "e-mail inteiro vazou fora da tela",
  );
  assertEquals(await estadoDoPasso(a, "redefinir-dona"), "SIM");
  assertEquals(
    Object.keys(JSON.parse(estado).passos["redefinir-dona"]).sort(),
    ["em", "veredito"],
  );
});

Deno.test("redefinir-dona: a mensagem leva o endereço que a loja USA (o do canal no cadastro), pelo nova-loja e pelo script direto", async () => {
  const host = "nome-da-lojista.vercel.app";
  const canaisBrutos = {
    canais: {
      ...CANAIS_BRUTOS.canais,
      [REF]: {
        nome: SLUG,
        migrations: SLUG,
        functions: SLUG,
        enderecoDeReserva: host,
      },
    },
  };
  const a = await pronto({ canaisBrutos });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertStringIncludes(a.tela.join("\n"), MENSAGEM_1(EMAIL, host));

  const b = await pronto({ canaisBrutos });
  b.entradas.push(EMAIL, EMAIL);
  assertEquals(await main(["--loja", SLUG, "--aplicar"], b.deps), 0);
  assertStringIncludes(b.tela.join("\n"), MENSAGEM_1(EMAIL, host));
});

Deno.test("redefinir-dona: aceita dono_da_loja vazia (antes de definir-dono), conta inicialmente sem senha, e-mail com apóstrofo e hook_send_email_enabled=true ou indisponível", async () => {
  // dono_da_loja vazia + conta inicialmente sem senha + apóstrofo + hook ligado
  const emailApostrofo = "o'brien@exemplo.test";
  const a = await pronto({
    usuarios: [{ email: emailApostrofo, senha: "", encrypted: "" }],
    donos: [],
    hookLigado: true,
  });
  a.entradas.push(emailApostrofo, emailApostrofo);
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertStringIncludes(r.mensagem, "LIGADO");
  assertStringIncludes(r.mensagem, "definir-dono");
  assert(!r.mensagem.includes(SMTP_SEGREDO));
  assert(!r.mensagem.includes(HOOK_HASH));

  // configAuth retorna 403 -> não bloqueia a emergência, só informa que não conferiu o gancho
  const b = await pronto({ configAuthStatus: 403 });
  b.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("redefinir-dona"), b.deps);
  assertEquals(r2.veredito, "SIM", r2.mensagem);
  assertStringIncludes(r2.mensagem, "gancho");
  assert(!r2.mensagem.includes(SMTP_SEGREDO));
});

Deno.test("redefinir-dona: fallback para service_role JWT quando não há sb_secret_ (apikey + Bearer)", async () => {
  const a = await pronto({
    chaves: [
      { name: "default", type: "publishable", api_key: PUBLICAVEL },
      { name: "service_role", type: "legacy", api_key: JWT_DE_SERVICO },
    ],
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  const put = a.api.doAuth("PUT")[0];
  assertEquals(put.h.apikey, JWT_DE_SERVICO);
  assertEquals(put.h.authorization, `Bearer ${JWT_DE_SERVICO}`);
  assert(!JSON.stringify(r).includes(JWT_DE_SERVICO));
  assert(!a.tela.join("\n").includes(JWT_DE_SERVICO));
});

// ─── 7. erros, incertezas, pós-leitura e erro de tela ───────────────────────

Deno.test("redefinir-dona: chave mascarada/ausente ou chavesComSegredo falhando -> sem PUT e sem tela", async () => {
  const a = await pronto({
    chaves: [
      { name: "default", type: "publishable", api_key: PUBLICAVEL },
      { name: "default", type: "secret", api_key: SECRETA_MASCARADA },
    ],
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "chave de serviço");
  assertEquals(a.api.doAuth().length, 0);
  assertEquals(a.tela.length, 0);
  assert(!r.mensagem.includes(SECRETA_MASCARADA));

  for (const status of [401, 403, 404, 429, 500]) {
    const b = await pronto({ chavesStatus: status });
    b.entradas.push(EMAIL, EMAIL);
    const rb = await executarPasso(pedido("redefinir-dona"), b.deps);
    assert(
      ["NÃO", "INCERTO"].includes(rb.veredito),
      `${status}: ${rb.mensagem}`,
    );
    assertStringIncludes(rb.mensagem, "chave de serviço");
    assertEquals(b.api.doAuth().length, 0);
    assertEquals(b.tela.length, 0);
  }
});

Deno.test("redefinir-dona: gerador fraco ou sem entropia -> NÃO, 0 PUT, 0 tela, sem imprimir senha fraca", async () => {
  for (const fraca of ["curta", "", "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA", null]) {
    const a = await pronto({ gerarSenha: () => fraca });
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("redefinir-dona"), a.deps);
    assertEquals(r.veredito, "NÃO");
    assertStringIncludes(r.mensagem, "força");
    assertEquals(a.api.doAuth().length, 0);
    assertEquals(a.tela.length, 0);
    if (typeof fraca === "string" && fraca.length > 3)
      assert(!r.mensagem.includes(fraca));
  }
  const b = await pronto({ aleatorio: (n) => Buffer.alloc(n) });
  b.entradas.push(EMAIL, EMAIL);
  const rb = await executarPasso(pedido("redefinir-dona"), b.deps);
  assertEquals(rb.veredito, "NÃO");
  assertStringIncludes(rb.mensagem, "entropia");
  assertEquals(b.api.doAuth().length, 0);
});

Deno.test("redefinir-dona: PUT 422/401/403/404/429/400 -> NÃO sem senha, sem DELETE, sem corpo cru; 500/503/rede/id divergente -> INCERTO sem senha, sem DELETE", async () => {
  const casos = [
    [422, "weak_password", "NÃO"],
    [422, "validation_failed", "NÃO"],
    [401, "no_authorization", "NÃO"],
    [403, "not_admin", "NÃO"],
    [404, "user_not_found", "NÃO"],
    [429, "over_request_rate_limit", "NÃO"],
    [400, "bad_json", "NÃO"],
    [500, "unexpected_failure", "INCERTO"],
    [503, "service_unavailable", "INCERTO"],
  ];
  for (const [status, errorCode, esperado] of casos) {
    const a = await pronto({
      authStatus: (m) =>
        m === "PUT"
          ? {
              status,
              corpo: {
                code: status,
                error_code: errorCode,
                msg: `eco proibido ${SECRETA} e ${EMAIL}`,
              },
            }
          : null,
    });
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("redefinir-dona"), a.deps);
    assertEquals(r.veredito, esperado, `${status}/${errorCode}: ${r.mensagem}`);
    assertEquals(a.tela.length, 0, `${status}: mostrou senha`);
    assertEquals(a.api.doAuth("DELETE").length, 0, `${status}: chamou DELETE`);
    const senhaEnviada = JSON.parse(a.api.doAuth("PUT")[0].corpo).password;
    const tudo = `${r.mensagem}\n${a.saida.join("\n")}\n${await lerEstado(a)}`;
    assert(!tudo.includes(SECRETA));
    assert(!tudo.includes(EMAIL));
    assert(!tudo.includes(senhaEnviada));
    assertEquals(
      await estadoDoPasso(a, "redefinir-dona"),
      esperado === "INCERTO" ? "INCERTO" : undefined,
      `${status}: estado indevido`,
    );
  }

  // resposta perdida (rede cai depois de enviar PUT)
  const rede = await pronto({ perdeAResposta: true });
  rede.entradas.push(EMAIL, EMAIL);
  const rRede = await executarPasso(pedido("redefinir-dona"), rede.deps);
  assertEquals(rRede.veredito, "INCERTO", rRede.mensagem);
  assertEquals(rede.tela.length, 0);
  assertEquals(rede.api.doAuth("DELETE").length, 0);
  assertEquals(await estadoDoPasso(rede, "redefinir-dona"), "INCERTO");

  // 200 com id divergente
  const div = await pronto({ idDevolvido: randomUUID() });
  div.entradas.push(EMAIL, EMAIL);
  const rDiv = await executarPasso(pedido("redefinir-dona"), div.deps);
  assertEquals(rDiv.veredito, "INCERTO", rDiv.mensagem);
  assertEquals(div.tela.length, 0);
  assertEquals(div.api.doAuth("DELETE").length, 0);
});

Deno.test("redefinir-dona: pós-leitura falha, fora do formato, hash igual ou conta inconsistente -> INCERTO sem mostrar senha, sem expor hash e sem DELETE", async () => {
  const cenarios = [
    ["pós-leitura cai (500)", { leituraDepoisCai: true }],
    ["pós-leitura sem formato", { leituraDepoisSemForma: [{ contas: "x" }] }],
    ["hash da senha não mudou", { naoMudaHash: true }],
    [
      "conta perdeu confirmação",
      { posLeituraOverride: () => ({ confirmada: false }) },
    ],
    [
      "conta ficou sem senha",
      { posLeituraOverride: () => ({ com_senha: false, hash_senha: null }) },
    ],
    [
      "contas != 1 na pós-leitura",
      {
        posLeituraOverride: () => ({
          contas: 2,
          user_id: null,
          hash_senha: null,
        }),
      },
    ],
    [
      "user_id mudou na pós-leitura",
      { posLeituraOverride: () => ({ user_id: randomUUID() }) },
    ],
  ];
  for (const [nome, opcoes] of cenarios) {
    const a = await pronto(opcoes);
    const hashAntes = md5(a.api.usuarios[0].encrypted);
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarPasso(pedido("redefinir-dona"), a.deps);
    assertEquals(r.veredito, "INCERTO", `${nome}: ${r.mensagem}`);
    assertEquals(a.tela.length, 0, `${nome}: mostrou senha não confirmada`);
    assertEquals(a.api.doAuth("DELETE").length, 0, `${nome}: chamou DELETE`);
    const senhaEnviada = JSON.parse(a.api.doAuth("PUT")[0].corpo).password;
    const tudo = `${r.mensagem}\n${a.saida.join("\n")}\n${await lerEstado(a)}`;
    assert(!tudo.includes(senhaEnviada), `${nome}: vazou senha`);
    assert(!tudo.includes(hashAntes), `${nome}: vazou hash`);
    assert(!tudo.includes(SECRETA), `${nome}: vazou chave`);
  }
});

Deno.test("redefinir-dona: erro em tela.escrever após PUT -> INCERTO, JAMAIS apaga a conta, sem vazar senha", async () => {
  const a = await pronto({ telaQuebra: true });
  const idAntes = a.api.usuarios[0].id;
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertStringIncludes(r.mensagem, "redefinir-dona");
  assertEquals(a.api.doAuth("DELETE").length, 0, "CHAMOU DELETE!");
  assertEquals(a.api.usuarios.length, 1, "conta desapareceu!");
  assertEquals(a.api.usuarios[0].id, idAntes);
  const senhaEnviada = JSON.parse(a.api.doAuth("PUT")[0].corpo).password;
  const tudo = `${r.mensagem}\n${a.saida.join("\n")}\n${await lerEstado(a)}`;
  assert(!tudo.includes(senhaEnviada));
  assert(!tudo.includes(SECRETA));
  assert(!tudo.includes(EMAIL));
  assertEquals(await estadoDoPasso(a, "redefinir-dona"), "INCERTO");
});

// ─── 8. repetibilidade e concorrência ───────────────────────────────────────

Deno.test("redefinir-dona: repetível (lojista perdeu a senha provisória -> gera outra nova) e recusa posterior sem efeito não rebaixa SIM", async () => {
  const a = await pronto();
  a.entradas.push(EMAIL, EMAIL);
  const r1 = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r1.veredito, "SIM", r1.mensagem);
  const senha1 = senhaDaTela(a);
  const hash1 = md5(a.api.usuarios[0].encrypted);

  // segunda redefinição: deve funcionar normalmente com outra senha e novo hash
  a.tela.length = 0;
  a.entradas.push(EMAIL, EMAIL);
  const r2 = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r2.veredito, "SIM", r2.mensagem);
  const senha2 = senhaDaTela(a);
  const hash2 = md5(a.api.usuarios[0].encrypted);
  assertNotEquals(senha2, senha1);
  assertNotEquals(hash2, hash1);
  assertEquals(a.api.usuarios[0].senha, senha2);
  assertEquals(a.api.doAuth("PUT").length, 2);
  assertEquals(a.api.doAuth("DELETE").length, 0);

  // terceira tentativa com e-mails divergentes -> NÃO sem alterar senha nem rebaixar SIM
  a.tela.length = 0;
  a.entradas.push(EMAIL, "errado@exemplo.test");
  const r3 = await executarPasso(pedido("redefinir-dona"), a.deps);
  assertEquals(r3.veredito, "NÃO");
  assertEquals(a.api.usuarios[0].senha, senha2);
  assertEquals(await estadoDoPasso(a, "redefinir-dona"), "SIM");
});

Deno.test("redefinir-dona: duas chamadas simultâneas na MESMA loja -> trava da loja permite só uma", async () => {
  const a = await pronto();
  const orig = a.deps.fetch;
  a.deps.fetch = async (url, init) => {
    await new Promise((ok) => setTimeout(ok, 10));
    return await orig(url, init);
  };
  a.entradas.push(EMAIL, EMAIL, EMAIL, EMAIL);
  const [x, y] = await Promise.all([
    executarPasso(pedido("redefinir-dona"), a.deps),
    executarPasso(pedido("redefinir-dona"), a.deps),
  ]);
  assertEquals([x.veredito, y.veredito].filter((v) => v === "SIM").length, 1);
  assertEquals([x.veredito, y.veredito].filter((v) => v === "NÃO").length, 1);
  assertEquals(a.api.doAuth("PUT").length, 1);
});

// ─── 9. CLI standalone scripts/frota/redefinir-dona.mjs ─────────────────────

Deno.test("redefinir-dona CLI standalone: caminho feliz via resolverChaveDoCofre + acesso-oauth, ensaio puro, recusas pré-cofre/rede e uso errado", async () => {
  const a = await pronto();

  // ensaio puro (sem --aplicar) -> INCERTO, código 2, 0 cofre, 0 fetch
  const ensaio = await executarCli(["--loja", SLUG], a.deps);
  assertEquals(ensaio.veredito, "INCERTO");
  assertEquals(ensaio.codigo, 2);
  assertStringIncludes(ensaio.mensagem, "ENSAIO");
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.cofre.leituras, 0);

  // protegidas, legadas e uso errado -> 0 cofre, 0 fetch
  for (const slug of ["ikcous-publicada", "savy", "loja", "sandbox"]) {
    const rec = await executarCli(["--loja", slug, "--aplicar"], a.deps);
    assertEquals(rec.veredito, "NÃO", slug);
    assertEquals(rec.codigo, 1);
  }
  const uso = await main(["--loja", SLUG, "--email", EMAIL], a.deps);
  assertEquals(uso, 2);
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.cofre.leituras, 0);

  // tela não interativa -> NÃO, 0 cofre, 0 fetch
  const semTela = await executarCli(["--loja", SLUG, "--aplicar"], {
    ...a.deps,
    telaDoDono: { interativa: false, escrever: () => {} },
  });
  assertEquals(semTela.veredito, "NÃO");
  assertEquals(semTela.codigo, 1);
  assertEquals(a.api.chamadas.length, 0);
  assertEquals(a.cofre.leituras, 0);

  // caminho feliz standalone com --aplicar (usa resolverChaveDoCofre -> org-ikcous-lojas)
  a.entradas.push(EMAIL, EMAIL);
  const ok = await main(["--loja", SLUG, "--aplicar"], a.deps);
  assertEquals(ok, 0);
  const senha = senhaDaTela(a);
  assertEquals(a.api.usuarios[0].senha, senha);
  assertEquals(a.api.doAuth("PUT").length, 1);
  assertEquals(a.api.doAuth("DELETE").length, 0);
  assertEquals(await estadoDoPasso(a, "redefinir-dona"), "SIM");
});

Deno.test("redefinir-dona CLI standalone: loja cadastrada com segredo próprio resolve chave do cofre pelo slug (via resolverChaveDoCofre)", async () => {
  const lojasProprias = structuredClone(LOJAS_BRUTAS);
  lojasProprias.lojas[SLUG] = {
    ref: REF,
    classe: "assinante",
    apelido: "Propria",
    segredoDoToken: "SUPABASE_ACCESS_TOKEN_LOJA_NOVA",
    functionsNomeadas: true,
  };
  const a = await ambiente({ lojasBrutas: lojasProprias });
  // grava refresh sob a chave do SLUG (não sob org-ikcous-lojas!) via fluxo OAuth real
  const acesso = criarAcessoOAuth({
    cofre: a.deps.cofre,
    fetch: a.deps.fetch,
    agora: a.deps.agora,
  });
  await acesso.abrir({
    slug: SLUG,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT,
  });
  await acesso.receber({ slug: SLUG, colado: CODIGO });
  a.api.chamadas.length = 0;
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
        em,
      },
      banco: { veredito: "SIM", em },
    },
  });
  a.entradas.push(EMAIL, EMAIL);
  const r = await executarCli(["--loja", SLUG, "--aplicar"], a.deps);
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(r.codigo, 0);
  assertEquals(a.api.doAuth("PUT").length, 1);
});

Deno.test("redefinir-dona CLI standalone: sem banco SIM, refAlheio ou lojas.json ilegível recusa ANTES do cofre", async () => {
  // sem banco SIM
  const semBanco = await ambiente();
  await semBanco.deps.estado.gravar(SLUG, {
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
  const r1 = await executarCli(["--loja", SLUG, "--aplicar"], semBanco.deps);
  assertEquals(r1.veredito, "NÃO");
  assertEquals(semBanco.cofre.leituras, 0);
  assertEquals(semBanco.api.chamadas.length, 0);

  // refAlheio (A8)
  const alheio = await ambiente();
  await alheio.deps.estado.gravar(SLUG, {
    versao: 1,
    slug: SLUG,
    passos: {
      "criar-projeto": {
        veredito: "SIM",
        org: ORG,
        nome: `ikcous-${SLUG}`,
        ref: REF_SAVY,
        status: "ACTIVE_HEALTHY",
        em: new Date(AGORA).toISOString(),
      },
      banco: { veredito: "SIM", em: new Date(AGORA).toISOString() },
    },
  });
  const r2 = await executarCli(["--loja", SLUG, "--aplicar"], alheio.deps);
  assertEquals(r2.veredito, "NÃO");
  assertStringIncludes(r2.mensagem, "PARAR");
  assertEquals(alheio.cofre.leituras, 0);
  assertEquals(alheio.api.chamadas.length, 0);

  // lojas.json ilegível -> falha fechada INCERTO antes do cofre
  const quebrado = await pronto();
  quebrado.deps.lojasBrutas = () => {
    throw new Error("disco");
  };
  const r3 = await executarCli(["--loja", SLUG, "--aplicar"], quebrado.deps);
  assertEquals(r3.veredito, "INCERTO");
  assertEquals(quebrado.cofre.leituras, 0);
  assertEquals(quebrado.api.chamadas.length, 0);
});

Deno.test("redefinir-dona (chamada direta): recusa tela inválida ou nula antes de pedir e-mail", async () => {
  const api = supabaseFalso();
  let leu = 0;
  for (const tela of [
    null,
    undefined,
    {},
    { interativa: false, escrever: () => {} },
    { interativa: true },
  ]) {
    const r = await redefinirDona({
      gestao: {
        pedir: () => {
          throw new Error("rede");
        },
        consultarBanco: () => {
          throw new Error("rede");
        },
      },
      ref: REF,
      slug: SLUG,
      lerEntrada: async () => {
        leu += 1;
        return EMAIL;
      },
      fetch: api.fetch,
      tela,
      mascarar: mascararEmail,
    });
    assertEquals(r.veredito, "NÃO");
    assertEquals(r.mudou, false);
  }
  assertEquals(leu, 0);
  assertEquals(api.chamadas.length, 0);
});

Deno.test("redefinir-dona CLI standalone: erro ao gravar estado após troca confirmada vira INCERTO (código 2) sem vazar senha nem apagar conta", async () => {
  const a = await pronto();
  const gravarOrig = a.deps.estado.gravar;
  a.deps.estado.gravar = async () => {
    throw new Error("disco cheio (falso)");
  };
  try {
    a.entradas.push(EMAIL, EMAIL);
    const r = await executarCli(["--loja", SLUG, "--aplicar"], a.deps);
    assertEquals(r.veredito, "INCERTO", r.mensagem);
    assertEquals(r.codigo, 2);
    const senha = senhaDaTela(a);
    assertEquals(a.api.usuarios[0].senha, senha);
    assertEquals(a.api.doAuth("DELETE").length, 0);
    assert(!r.mensagem.includes(senha));
    assert(!a.saida.join("\n").includes(senha));
  } finally {
    a.deps.estado.gravar = gravarOrig;
  }
});
