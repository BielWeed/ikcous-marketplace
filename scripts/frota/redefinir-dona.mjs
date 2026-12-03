#!/usr/bin/env node
/**
 * redefinir-dona.mjs — redefine a senha da DONA da loja nova com uma SENHA
 * PROVISÓRIA forte, quando ela esqueceu a senha e o e-mail da loja não sai
 * (L2-19, molde do criar-dona.mjs).
 *
 * Pode ser chamado de dois jeitos (mesmo núcleo e mesmas travas):
 *   node scripts/frota/nova-loja.mjs redefinir-dona --loja <slug> [--aplicar]
 *   node scripts/frota/redefinir-dona.mjs --loja <slug> [--aplicar]
 *
 * Sem --aplicar: ENSAIO puro (0 fetchs, 0 leituras de cofre, 0 perguntas, 0
 * escritas). O e-mail da dona NUNCA entra por argumento: só 2x pela entrada
 * padrão, sem eco.
 *
 * COMO A SENHA É REDEFINIDA (conferido em supabase/auth internal/api/admin.go):
 *  - pré-leitura obrigatória (POST /database/query com read_only: true) em
 *    auth.users + public.dono_da_loja: exige exatamente 1 conta com esse
 *    e-mail, e-mail confirmado (email_confirmed_at IS NOT NULL), não apagada
 *    (deleted_at IS NULL), não banida (banned_until IS NULL OR banned_until
 *    <= now()) e, se public.dono_da_loja tiver registro, o user_id DEVE ser o
 *    dessa conta (donos > 1 também recusa). Qualquer resposta fora da forma =
 *    INCERTO antes de pedir a chave de serviço;
 *  - conferência informativa do gancho de e-mail (GET /config/auth, só o
 *    booleano hook_send_email_enabled; corpo e segredos nunca saem): o comando
 *    NÃO bloqueia quando hook_send_email_enabled === true, porque o runbook
 *    docs/runbooks/lojista-esqueceu-a-senha-e-o-email-da-loja-nao-sai.md cobre
 *    tanto loja nova antes do Gmail (gancho desligado) quanto loja cujo Gmail
 *    parou de enviar (gancho ligado falhando por senha de app/bloqueio Google).
 *    O estado do gancho vai apenas como orientação na mensagem final;
 *  - chave de serviço via GET /v1/projects/{ref}/api-keys?reveal=true
 *    (escopo secrets:read), escolhida por escolherChaveDeServico (sb_secret_ só
 *    no cabeçalho apikey; fallback service_role JWT em apikey + Authorization:
 *    Bearer), vivendo só na memória;
 *  - PUT https://<ref>.supabase.co/auth/v1/admin/users/<id> com redirect:
 *    "manual", timeout padrão e corpo estrito { password: senha } (sem e-mail,
 *    sem role, sem outros campos). O Supabase Auth aplica a política de força,
 *    atualiza encrypted_password e revoga sessões antigas sem enviar e-mail;
 *  - pós-leitura obrigatória (read_only: true) confirmando contas === 1, mesmo
 *    user_id, confirmada === true, ativa, com_senha === true e hash alterado
 *    (md5(encrypted_password) diferente do pré-leitura, sem jamais expor o
 *    hash). Só depois disso a senha aparece UMA vez, só em tela.escrever, e a
 *    variável da senha é zerada em seguida.
 *
 * O QUE ESTE ARQUIVO GARANTE (tests/frota_redefinir_dona_test.ts trava):
 *  - JAMAIS expõe ou chama DELETE: a conta da dona nunca é apagada (em erro de
 *    tela ou pós-leitura após o PUT, devolve INCERTO e basta repetir o comando
 *    para gerar outra senha provisória);
 *  - recusas ANTES de cofre e rede: sem --aplicar, LOJAS_PROTEGIDAS (IKCOUS,
 *    Savy), LOJAS_LEGADAS (loja, sandbox), refAlheio (A8), lojas sem
 *    criar-projeto + banco SIM, e tela.interativa !== true;
 *  - falha fechada: rede/timeout/5xx/3xx/200 com id divergente/pós-leitura
 *    falha ou hash inalterado -> INCERTO sem mostrar senha; 4xx (422/401/403/
 *    404/429) -> NÃO sem mostrar senha;
 *  - repetível: se a lojista perder a nova senha provisória, rodar de novo
 *    gera outra senha forte e sobrescreve a anterior com segurança;
 *  - zero vazamento: senha, chave de serviço, hash md5, user_id, segredos do
 *    configAuth e e-mail inteiro não saem em resultado, saída, estado, erro,
 *    console nem log (mensagens usam só mascararEmail ou tamanho).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { criarAcessoOAuth } from "./acesso-oauth.mjs";
import { ErroDoCofre, criarCofreDpapi } from "./cofre-local.mjs";
import {
  ErroDaDona,
  escolherChaveDeServico,
  gerarSenhaProvisoria,
  normalizarEmailDaDona,
  senhaProvisoriaValida,
} from "./criar-dona.mjs";
import { AlvoProtegido, resolverChaveDoCofre } from "./login-da-loja-nova.mjs";
import { literalDoEmail } from "./primeira-admin.mjs";
import {
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  buscarComPrazo,
  criarClienteGestao,
} from "./supabase-gestao.mjs";

const require = createRequire(import.meta.url);
const {
  CAMINHO_LOJAS,
  RE_PROJETO,
  RE_REF,
  RE_SEGREDO,
  textoSeguro: textoSeguroCadastro,
} = require("./lojas.cjs");
const { carregarOrgCentral } = require("./org-central.cjs");

const SIM = "SIM";
const NAO = "NÃO";
const INCERTO = "INCERTO";
const PRAZO_PADRAO_MS = 30_000;
const CODIGO_DE_SAIDA = Object.freeze({ [SIM]: 0, [NAO]: 1, [INCERTO]: 2 });

export class UsoErrado extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "UsoErrado";
    this.codigo = "USO";
  }
}

// ─── pré/pós-leitura (SQL só de leitura em auth.users + public.dono_da_loja) ─

const RE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RE_MD5 = /^[0-9a-f]{32}$/;
const RE_CHAVE_SECRETA = /^sb_secret_[A-Za-z0-9_-]{16,200}$/;
const RE_CHAVE_JWT =
  /^eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}$/;
const RE_CODIGO_DO_AUTH = /^[a-z][a-z_]{0,63}$/;

const CHAVES_DA_LEITURA =
  "apagada,banida,com_senha,confirmada,contas,donos,e_a_dona,hash_senha,user_id";

/**
 * UMA instrução SELECT (read_only) em auth.users + public.dono_da_loja.
 * Devolve uma única linha sem o e-mail e sem o bcrypt cru: só `md5` de
 * `encrypted_password` (para a pós-leitura provar que a senha mudou) e o
 * `user_id` quando `contas = 1` (usado só no caminho do PUT, nunca impresso).
 */
export function sqlDaContaParaRedefinir(email) {
  const lit = literalDoEmail(email);
  return `WITH alvo AS MATERIALIZED (
  SELECT lower(${lit}) AS email
), contas AS MATERIALIZED (
  SELECT u.id,
         u.email_confirmed_at IS NOT NULL AS confirmada,
         u.deleted_at IS NOT NULL AS apagada,
         COALESCE(u.banned_until > now(), false) AS banida,
         COALESCE(u.encrypted_password, '') <> '' AS com_senha,
         CASE WHEN COALESCE(u.encrypted_password, '') <> '' THEN md5(u.encrypted_password) ELSE NULL END AS hash_senha
    FROM auth.users u JOIN alvo ON lower(u.email) = alvo.email
)
SELECT (SELECT count(*) FROM contas)::int AS contas,
       CASE WHEN (SELECT count(*) FROM contas) = 1 THEN (SELECT c.id::text FROM contas c LIMIT 1) ELSE NULL END AS user_id,
       COALESCE((SELECT bool_and(c.confirmada) FROM contas c), false) AS confirmada,
       COALESCE((SELECT bool_or(c.apagada) FROM contas c), false) AS apagada,
       COALESCE((SELECT bool_or(c.banida) FROM contas c), false) AS banida,
       COALESCE((SELECT bool_and(c.com_senha) FROM contas c), false) AS com_senha,
       CASE WHEN (SELECT count(*) FROM contas) = 1 THEN (SELECT c.hash_senha FROM contas c LIMIT 1) ELSE NULL END AS hash_senha,
       (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
       EXISTS (SELECT 1 FROM contas c JOIN public.dono_da_loja d ON d.user_id = c.id) AS e_a_dona;`;
}

/** Confere estritamente a linha devolvida por `sqlDaContaParaRedefinir` (ou null). */
export function linhaDaRedefinicao(linhas) {
  if (!Array.isArray(linhas) || linhas.length !== 1) return null;
  const l = linhas[0];
  if (l === null || typeof l !== "object" || Array.isArray(l)) return null;
  if (Object.keys(l).sort().join(",") !== CHAVES_DA_LEITURA) return null;
  if (
    !(Number.isSafeInteger(l.contas) && l.contas >= 0) ||
    !(Number.isSafeInteger(l.donos) && l.donos >= 0) ||
    typeof l.confirmada !== "boolean" ||
    typeof l.apagada !== "boolean" ||
    typeof l.banida !== "boolean" ||
    typeof l.com_senha !== "boolean" ||
    typeof l.e_a_dona !== "boolean"
  ) {
    return null;
  }
  if (l.contas === 1) {
    if (typeof l.user_id !== "string" || !RE_ID.test(l.user_id)) return null;
    if (l.com_senha) {
      if (typeof l.hash_senha !== "string" || !RE_MD5.test(l.hash_senha)) {
        return null;
      }
    } else if (l.hash_senha !== null) {
      return null;
    }
  } else if (l.user_id !== null || l.hash_senha !== null) {
    return null;
  }
  return l;
}

// ─── o cliente do Auth Admin (SOMENTE PUT; JAMAIS expõe DELETE) ─────────────

function codigoDoAuth(texto) {
  try {
    const c = JSON.parse(texto)?.error_code;
    return typeof c === "string" && RE_CODIGO_DO_AUTH.test(c) ? c : "";
  } catch {
    return "";
  }
}

const desconhecido = (onde, motivo) =>
  new ErroDaDona(
    `${onde}: ${motivo}. O pedido PODE ter sido aplicado (ESTADO_DESCONHECIDO).`,
    { codigo: ESTADO_DESCONHECIDO },
  );

/**
 * Cliente mínimo do Auth Admin da loja para redefinição de senha.
 * Expõe SOMENTE `atualizarSenha({ id, senha })` (PUT /auth/v1/admin/users/{id},
 * corpo estrito `{ password }`, redirect: "manual"). Nunca expõe nem chama
 * outro método HTTP.
 *
 * @param {{ ref: string, chave: string, tipo: "secreta" | "jwt",
 *   fetch?: typeof fetch, prazoMs?: number }} opcoes
 */
export function criarClienteAuthRedefinicao({
  ref,
  chave,
  tipo,
  fetch: fetchFn = globalThis.fetch,
  prazoMs = PRAZO_PADRAO_MS,
} = {}) {
  if (!(typeof ref === "string" && RE_REF.test(ref))) {
    throw new ErroDaDona("Auth da loja: ref inválido (20 letras minúsculas).", {
      codigo: "PEDIDO_INVALIDO",
    });
  }
  const forma =
    tipo === "secreta"
      ? RE_CHAVE_SECRETA
      : tipo === "jwt"
        ? RE_CHAVE_JWT
        : null;
  if (forma === null || typeof chave !== "string" || !forma.test(chave)) {
    throw new ErroDaDona("Auth da loja: chave de serviço fora da forma.", {
      codigo: "PEDIDO_INVALIDO",
    });
  }
  const base = `https://${ref}.supabase.co/auth/v1/admin/users`;
  const cabecalhos = () => ({
    apikey: chave,
    accept: "application/json",
    // a secreta (sb_secret_…) não é JWT: vai SÓ em apikey
    ...(tipo === "jwt" ? { authorization: `Bearer ${chave}` } : {}),
  });

  return Object.freeze({
    /** Troca APENAS a senha da conta `id` (PUT estrito `{ password }`). */
    async atualizarSenha({ id, senha }) {
      if (typeof id !== "string" || !RE_ID.test(id)) {
        throw new ErroDaDona("Auth da loja: id de conta inválido.", {
          codigo: "PEDIDO_INVALIDO",
        });
      }
      if (!senhaProvisoriaValida(senha)) {
        throw new ErroDaDona(
          "Auth da loja: senha fora da conferência de força.",
          { codigo: "PEDIDO_INVALIDO" },
        );
      }
      const onde = "PUT /auth/v1/admin/users/{id}";
      const { status, texto } = await buscarComPrazo(
        fetchFn,
        `${base}/${id}`,
        {
          method: "PUT",
          redirect: "manual",
          headers: { ...cabecalhos(), "content-type": "application/json" },
          body: JSON.stringify({ password: senha }),
        },
        prazoMs,
        onde,
      ).catch((e) => {
        if (e instanceof ErroDaGestao) {
          throw desconhecido(onde, "a conexão falhou ou estourou o prazo");
        }
        throw e;
      });
      if (status === 200) {
        let corpo = null;
        try {
          corpo = JSON.parse(texto);
        } catch {
          corpo = null;
        }
        if (
          corpo === null ||
          typeof corpo !== "object" ||
          Array.isArray(corpo) ||
          typeof corpo.id !== "string" ||
          !RE_ID.test(corpo.id)
        ) {
          throw desconhecido(onde, "HTTP 200 sem o id da conta no corpo");
        }
        if (corpo.id !== id) {
          throw desconhecido(
            onde,
            "HTTP 200 devolveu um id de conta diferente do pedido",
          );
        }
        return { id: corpo.id };
      }
      const codigo = codigoDoAuth(texto);
      if (status === 422 && codigo === "weak_password") {
        throw new ErroDaDona(
          "o Auth da loja recusou a nova senha provisória pela política de senhas do projeto (HTTP 422, weak_password); nada foi alterado. A senha não é impressa.",
          { codigo: "SENHA_FRACA", status },
        );
      }
      if (status === 401 || status === 403) {
        throw new ErroDaDona(
          `o Auth da loja recusou a chave de serviço (HTTP ${status}); nada foi alterado.`,
          { codigo: "SEM_ACESSO", status },
        );
      }
      if (status === 404) {
        throw new ErroDaDona(
          `o Auth da loja respondeu HTTP 404${codigo ? ` (${codigo})` : ""}: conta não encontrada no momento da troca; nada foi alterado.`,
          { codigo: "NAO_ENCONTRADA", status },
        );
      }
      if (status === 429) {
        throw new ErroDaDona(
          "o Auth da loja respondeu HTTP 429 (limite de pedidos); nada foi alterado. Espere e rode de novo.",
          { codigo: "LIMITE", status },
        );
      }
      if (status >= 400 && status < 500) {
        throw new ErroDaDona(
          `o Auth da loja recusou o pedido (HTTP ${status}${codigo ? `, ${codigo}` : ""}); nada foi alterado.`,
          { codigo: "RECUSADO", status },
        );
      }
      throw desconhecido(onde, `HTTP ${status}`);
    },
  });
}

// ─── o passo (núcleo puro) ──────────────────────────────────────────────────

const PERGUNTA_1 = "Digite o e-mail da dona da loja e tecle Enter: ";
const PERGUNTA_2 =
  "Digite o MESMO e-mail outra vez, para conferir, e tecle Enter: ";

const nao = (mensagem) => ({ veredito: NAO, mensagem, mudou: false });
const incerto = (mensagem, mudou = false) => ({
  veredito: INCERTO,
  mensagem,
  mudou,
});

function nomeSeguro(e) {
  const n = e?.name;
  return typeof n === "string" && /^[A-Za-z]{1,40}$/.test(n) ? n : "erro";
}

function textoSeguro(e) {
  if (e instanceof ErroDaGestao || e instanceof ErroDaDona) return e.message;
  return `falha do tipo ${nomeSeguro(e)} (detalhe não impresso)`;
}

function telaInterativaValida(tela) {
  return (
    tela !== null &&
    typeof tela === "object" &&
    tela.interativa === true &&
    typeof tela.escrever === "function"
  );
}

/** O que sai na tela do dono: o texto pronto do WhatsApp com a nova senha, UMA vez. */
function blocoDaTela(email, senha) {
  return [
    "",
    "==== NOVA SENHA PROVISORIA DA DONA: aparece so esta vez, so nesta tela ====",
    "Copie o texto abaixo e mande em conversa direta no WhatsApp para a dona da loja:",
    "",
    `Sua senha foi redefinida. Entre com o e-mail ${email} e a senha provisória ${senha} e troque na hora em Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha. Depois avise quando trocar.`,
    "",
    "A senha NAO foi gravada em lugar nenhum e nao sera mostrada de novo. Depois de copiar, limpe a tela (cls).",
    "===========================================================================",
    "",
  ].join("\n");
}

/** Lê apenas o booleano `hook_send_email_enabled` de GET /config/auth (nunca
 * imprime nem propaga o corpo). Erro vira `null` (não trava a emergência). */
async function lerEstadoDoGanchoDeEmail(gestao, ref) {
  try {
    const config = await gestao.pedir("configAuth", { ref });
    if (
      config !== null &&
      typeof config === "object" &&
      !Array.isArray(config) &&
      typeof config.hook_send_email_enabled === "boolean"
    ) {
      return config.hook_send_email_enabled;
    }
    return null;
  } catch {
    return null;
  }
}

function notaDoGanchoDeEmail(ganchoLigado) {
  if (ganchoLigado === true) {
    return " O gancho de e-mail do login está LIGADO (hook_send_email_enabled = true): como o e-mail de recuperação não saiu, confira com ela o Gmail da loja em Painel > Ajustes > Minha loja > E-mail da loja (senha de app ou bloqueio do Google).";
  }
  if (ganchoLigado === false) {
    return " O gancho de e-mail do login ainda está DESLIGADO: peça que ela cadastre o Gmail da loja em Painel > Ajustes > Minha loja > E-mail da loja depois de entrar, para o 'Esqueceu a senha?' passar a funcionar.";
  }
  return " Não consegui conferir se o gancho de e-mail do login está ligado; peça que ela verifique o Gmail em Painel > Ajustes > Minha loja > E-mail da loja depois de entrar.";
}

/**
 * Redefine a senha da dona da loja com uma nova senha provisória forte.
 * Devolve `{ veredito, mensagem, mudou }`: `mudou` indica se o pedido de troca
 * chegou ao Auth (só então o estado local registra o veredito).
 *
 * @param {{
 *   gestao: { pedir: Function, consultarBanco: Function },
 *   ref: string,
 *   slug: string,
 *   lerEntrada: (pergunta: string) => Promise<string>,
 *   fetch?: typeof fetch,
 *   aleatorio?: (n: number) => Uint8Array,
 *   gerarSenha?: () => string,
 *   tela: { interativa: boolean, escrever: (texto: string) => void },
 *   mascarar: (email: string) => string,
 *   prazoMs?: number,
 * }} dep
 */
export async function redefinirDona(dep) {
  const {
    gestao,
    ref,
    slug,
    lerEntrada,
    fetch: fetchFn,
    aleatorio,
    gerarSenha,
    tela,
    mascarar,
    prazoMs,
  } = dep;

  // 0. a senha só aparece numa tela de terminal interativo
  if (!telaInterativaValida(tela)) {
    return nao(
      "redefinir-dona só roda num terminal interativo, sem redirecionar a saída (nada de `2>`, `>` nem `|` do outro lado): a nova senha provisória aparece uma vez só, só na tela, e não pode cair em arquivo nem em log. Nada foi feito.",
    );
  }

  // 1. o e-mail, digitado duas vezes pela stdin (sem eco)
  let email;
  try {
    const bruto1 = await lerEntrada(PERGUNTA_1);
    const um = normalizarEmailDaDona(bruto1);
    if (um === null) {
      const tam = typeof bruto1 === "string" ? bruto1.trim().length : 0;
      return nao(
        `o e-mail digitado (${tam} caracteres) não tem forma de e-mail (uma linha, com @ e um domínio com ponto, sem espaço nem acento); o texto não é impresso. Nada foi feito.`,
      );
    }
    const bruto2 = await lerEntrada(PERGUNTA_2);
    const dois = normalizarEmailDaDona(bruto2);
    if (dois === null) {
      const tam = typeof bruto2 === "string" ? bruto2.trim().length : 0;
      return nao(
        `o segundo e-mail digitado (${tam} caracteres) não tem forma de e-mail; o texto não é impresso. Nada foi feito.`,
      );
    }
    if (um !== dois) {
      return nao(
        "os dois e-mails digitados não são iguais (os textos não são impressos). Confira com a lojista e rode de novo. Nada foi feito.",
      );
    }
    email = um;
  } catch (e) {
    return nao(
      `não consegui ler o e-mail pela entrada (${nomeSeguro(e)}). Nada foi feito.`,
    );
  }

  // 2. pré-leitura obrigatória (somenteLeitura: true) em auth.users + public.dono_da_loja
  let antes;
  try {
    antes = linhaDaRedefinicao(
      await gestao.consultarBanco(ref, sqlDaContaParaRedefinir(email), {
        somenteLeitura: true,
      }),
    );
  } catch (e) {
    if (e instanceof ErroDaGestao && e.sqlstate === "42P01") {
      return nao(
        "public.dono_da_loja não existe neste banco (SQLSTATE 42P01): a migration 20261383000000_so_o_dono_da_loja_define_cargo foi aplicada? Nada foi alterado.",
      );
    }
    return incerto(
      `não consegui ler a conta e a dona da loja: ${textoSeguro(e)} Nada foi alterado.`,
    );
  }
  if (antes === null) {
    return incerto(
      "a leitura da conta e de public.dono_da_loja voltou fora do formato esperado; nada foi alterado.",
    );
  }
  if (antes.donos > 1) {
    return nao(
      `public.dono_da_loja tem ${antes.donos} registros (fora do desenho: a loja só pode ter uma dona); nada foi alterado. Avise o programador.`,
    );
  }
  if (antes.contas === 0) {
    return nao(
      "nenhuma conta com esse e-mail nesta loja; nada foi alterado. Confira o e-mail com a lojista (se a conta ainda não foi criada, rode criar-dona).",
    );
  }
  if (antes.contas > 1) {
    return nao(
      `há ${antes.contas} contas com esse e-mail nesta loja (fora do esperado: precisa ser uma só); nada foi alterado. Avise o programador.`,
    );
  }
  if (antes.apagada) {
    return nao(
      "a conta com esse e-mail está apagada (deleted_at preenchido) no Auth da loja; nada foi alterado.",
    );
  }
  if (antes.banida) {
    return nao(
      "a conta com esse e-mail está banida no Auth da loja; nada foi alterado.",
    );
  }
  if (!antes.confirmada) {
    return nao(
      "o e-mail desta conta não está confirmado no Auth da loja; redefinir-dona só troca a senha de conta já confirmada. Nada foi alterado.",
    );
  }
  if (antes.donos === 1 && !antes.e_a_dona) {
    return nao(
      "esta loja já tem uma dona cadastrada em public.dono_da_loja e o e-mail digitado NÃO é o da dona; nada foi alterado. Este comando só redefine a senha da dona da loja.",
    );
  }
  if (!RE_ID.test(antes.user_id)) {
    return incerto(
      "o id da conta veio fora do formato esperado; nada foi alterado.",
    );
  }

  // 3. conferência informativa do gancho de e-mail (sem bloquear a emergência)
  const ganchoLigado = await lerEstadoDoGanchoDeEmail(gestao, ref);

  // 4. a chave de serviço da loja, só na memória (nunca impressa)
  let servico;
  try {
    servico = escolherChaveDeServico(
      await gestao.pedir("chavesComSegredo", {
        ref,
        consulta: { reveal: "true" },
      }),
    );
  } catch (e) {
    const semAcesso = e?.codigo === "SEM_ACESSO";
    const mensagem = `não consegui ler a chave de serviço da loja: ${textoSeguro(e)}${semAcesso ? " A autorização da org central precisa do escopo secrets:read (ensaio M1)." : ""} Nada foi alterado.`;
    return e?.codigo === ESTADO_DESCONHECIDO
      ? incerto(mensagem)
      : nao(mensagem);
  }
  if (servico === null) {
    return nao(
      "não achei a chave de serviço inteira da loja (a lista veio sem a secreta ou a service_role, ou só com a versão mascarada): a autorização da org central pode não ter o escopo secrets:read (ensaio M1). Nada foi alterado.",
    );
  }

  // 5. a nova senha provisória: forte ou nada
  let senha;
  try {
    senha = gerarSenha ? gerarSenha() : gerarSenhaProvisoria(aleatorio);
  } catch (e) {
    return nao(`${textoSeguro(e)} Nada foi alterado.`);
  }
  if (!senhaProvisoriaValida(senha)) {
    senha = "";
    return nao(
      "a nova senha provisória gerada não passou na conferência de força (20 caracteres ou mais, 5 grupos, sem 0/O/1/l, com maiúscula, minúscula e dígito); ela não é impressa. Nada foi alterado.",
    );
  }

  // 6. PUT /auth/v1/admin/users/<id> com corpo estrito { password } (JAMAIS DELETE)
  try {
    const auth = criarClienteAuthRedefinicao({
      ref,
      chave: servico.chave,
      tipo: servico.tipo,
      fetch: fetchFn,
      ...(prazoMs ? { prazoMs } : {}),
    });
    await auth.atualizarSenha({ id: antes.user_id, senha });
  } catch (e) {
    senha = "";
    if (e?.codigo === ESTADO_DESCONHECIDO) {
      return incerto(
        `não sei se a senha foi trocada (${textoSeguro(e)}) e NENHUMA senha foi mostrada. A conta não foi apagada: rode redefinir-dona de novo para gerar outra senha provisória.`,
        true,
      );
    }
    return nao(textoSeguro(e));
  }

  // 7. pós-leitura obrigatória (somenteLeitura: true): confirma conta e hash novo
  let depois = null;
  try {
    depois = linhaDaRedefinicao(
      await gestao.consultarBanco(ref, sqlDaContaParaRedefinir(email), {
        somenteLeitura: true,
      }),
    );
  } catch {
    depois = null;
  }
  const posOk =
    depois !== null &&
    depois.contas === 1 &&
    depois.user_id === antes.user_id &&
    depois.confirmada === true &&
    depois.apagada === false &&
    depois.banida === false &&
    depois.com_senha === true &&
    depois.hash_senha !== null &&
    depois.hash_senha !== antes.hash_senha &&
    (depois.donos === 0 || (depois.donos === 1 && depois.e_a_dona === true));

  if (!posOk) {
    senha = "";
    const motivo =
      depois === null
        ? "a releitura de conferência caiu ou voltou fora do formato"
        : depois.hash_senha === antes.hash_senha
          ? "a releitura mostrou que o hash da senha no banco não mudou"
          : "a releitura mostrou a conta fora do estado esperado (única, confirmada, ativa e com senha)";
    return incerto(
      `o Auth aceitou o pedido de troca, mas ${motivo}: NENHUMA senha foi mostrada e a conta NÃO foi apagada. Rode redefinir-dona de novo para gerar outra senha provisória confirmada.`,
      true,
    );
  }

  // 8. a nova senha aparece UMA vez, só na tela, e é zerada logo após
  try {
    tela.escrever(blocoDaTela(email, senha));
  } catch {
    return incerto(
      "a senha da dona foi trocada e confirmada no banco, mas a tela não conseguiu mostrar a nova senha provisória (nenhuma senha foi gravada e a conta NÃO foi apagada). Abra um terminal interativo limpo e rode redefinir-dona de novo para gerar outra senha provisória.",
      true,
    );
  } finally {
    senha = "";
  }

  const quem = typeof mascarar === "function" ? mascarar(email) : "a dona";
  const notaSemDono =
    depois.donos === 0
      ? " Atenção: esta loja ainda não tem dona gravada em dono_da_loja (lembre de rodar primeira-admin e definir-dono se ainda faltarem)."
      : "";
  return {
    veredito: SIM,
    mensagem: `a senha da dona (${quem}) foi redefinida na loja ${slug} com uma nova senha provisória (conferido na releitura: 1 conta, confirmada, ativa e hash da senha alterado). A senha foi mostrada UMA vez, só na tela do terminal, e não foi gravada em lugar nenhum. Mande em conversa direta no WhatsApp e peça que ela troque na hora em Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha. Se ela perder esta senha, basta rodar redefinir-dona de novo.${notaSemDono}${notaDoGanchoDeEmail(ganchoLigado)}`,
    mudou: true,
  };
}

// ─── linha de comando standalone (via resolverChaveDoCofre + acesso-oauth) ──

const USO =
  "Uso: node scripts/frota/redefinir-dona.mjs --loja <slug> [--aplicar]  (o e-mail entra SÓ 2x pela entrada padrão)";
const POR_ENTRADA =
  "o e-mail da dona entra SÓ pela entrada padrão (2x quando o comando pedir), nunca por argumento";

/** Lê e valida argv do script standalone. Nunca ecoa valores desconhecidos. */
export function lerArgumentos(argv) {
  if (!Array.isArray(argv)) throw new UsoErrado("argumentos ilegíveis.");
  let slug;
  let aplicar = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv.at(i);
    if (t === "--aplicar") {
      if (aplicar) throw new UsoErrado("--aplicar repetido.");
      aplicar = true;
    } else if (t === "--loja") {
      const v = argv.at(++i);
      if (typeof v !== "string" || v === "" || v.startsWith("--")) {
        throw new UsoErrado("--loja exige um valor.");
      }
      if (slug !== undefined) throw new UsoErrado("--loja repetido.");
      slug = v;
    } else if (typeof t === "string" && t.startsWith("--")) {
      throw new UsoErrado(
        `opção desconhecida: ${textoSeguroCadastro(t.split("=")[0])} (valor não impresso); ${POR_ENTRADA}.`,
      );
    } else {
      throw new UsoErrado(`argumento a mais (não impresso); ${POR_ENTRADA}.`);
    }
  }
  if (typeof slug !== "string" || !RE_PROJETO.test(slug)) {
    throw new UsoErrado(
      "--loja <slug> é obrigatório (minúsculas, dígitos e hífen, começando por letra).",
    );
  }
  return { slug, aplicar };
}

function fonteDeToken(acesso, chaveDoCofre, agora) {
  let atual = null;
  let emVoo = null;
  return async () => {
    if (
      atual &&
      (atual.expiraEm === null || agora() < atual.expiraEm - 60_000)
    ) {
      return atual.accessToken;
    }
    emVoo ??= acesso
      .renovar({ slug: chaveDoCofre })
      .then((r) => {
        atual = r;
        return r;
      })
      .finally(() => {
        emVoo = null;
      });
    return (await emVoo).accessToken;
  };
}

const segredoDoToken = (slug) =>
  `SUPABASE_ACCESS_TOKEN_${slug.toUpperCase().replace(/-/g, "_")}`;

function lerJsonLocal(caminho) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho derivado de CAMINHO_LOJAS (constante do repositório)
  return JSON.parse(readFileSync(caminho, "utf8"));
}

/**
 * Executa o CLI standalone `redefinir-dona.mjs --loja <slug> [--aplicar]` com
 * todas as recusas pré-cofre/rede, `resolverChaveDoCofre` e `acesso-oauth.mjs`.
 */
export async function executarCli(argv = process.argv.slice(2), deps = {}) {
  const saida = deps.saida ?? {
    out: (l) => console.log(l),
    err: (l) => console.error(l),
  };
  const escreverOut = (l) => (saida.out ?? saida.log ?? console.log)(l);
  const escreverErr = (l) => (saida.err ?? saida.erro ?? console.error)(l);
  const devolver = (veredito, mensagem) => {
    escreverOut(`[redefinir-dona] ${veredito}: ${mensagem}`);
    return {
      veredito,
      mensagem,
      codigo: Reflect.get(CODIGO_DE_SAIDA, veredito) ?? 1,
    };
  };

  let args;
  try {
    args = lerArgumentos(argv);
  } catch (e) {
    const msg = e instanceof UsoErrado ? e.message : "argumentos ilegíveis.";
    escreverErr(`USO ERRADO: ${msg}`);
    escreverErr(USO);
    return { veredito: NAO, mensagem: msg, codigo: 2 };
  }

  // import adiado: nova-loja.mjs importa redefinirDona deste arquivo
  const novaLoja = await import("./nova-loja.mjs");
  const {
    ErroDoComando,
    LOJAS_LEGADAS,
    LOJAS_PROTEGIDAS,
    TETO_DO_SLUG,
    criarEstadoEmArquivo,
    criarLeitorDeLinhas,
    mascararEmail,
    refAlheio,
    telaDoDonoReal,
  } = novaLoja;

  const { slug, aplicar } = args;
  const lojasBrutas = deps.lojasBrutas ?? (() => lerJsonLocal(CAMINHO_LOJAS));
  const canaisBrutos =
    deps.canaisBrutos ??
    (() =>
      lerJsonLocal(
        path.join(path.dirname(CAMINHO_LOJAS), "canais-de-backend.json"),
      ));
  const orgCentral = deps.orgCentral ?? (() => carregarOrgCentral());
  const estado = deps.estado ?? criarEstadoEmArquivo();
  const tela = deps.telaDoDono ?? telaDoDonoReal();
  const agora = deps.agora ?? Date.now;
  const fetchFn = deps.fetch ?? globalThis.fetch;

  // 1. Recusas pelo nome da loja ANTES de ler estado, cofre ou rede
  if (LOJAS_PROTEGIDAS.includes(slug)) {
    return devolver(
      NAO,
      `a loja ${slug}: o redefinir-dona nunca roda nas lojas que já vendem (IKCOUS e Savy). Nada foi feito.`,
    );
  }
  if (LOJAS_LEGADAS.includes(slug)) {
    return devolver(
      NAO,
      `a loja ${textoSeguroCadastro(slug, 40)} é um alvo legado de teste (classe legado em lojas.json): o redefinir-dona nunca roda nele. Nada foi feito.`,
    );
  }
  let org;
  try {
    org = orgCentral();
  } catch {
    return devolver(
      INCERTO,
      "não consegui ler scripts/frota/org-central.json para conferir o alvo; nada foi feito.",
    );
  }
  if (slug === org?.chaveDoCofre) {
    return devolver(
      NAO,
      `a loja ${slug} tem o nome da chave do cofre da org central (scripts/frota/org-central.json). Nada foi feito.`,
    );
  }
  if (segredoDoToken(slug) === org?.segredoDoGitHub) {
    return devolver(
      NAO,
      `a loja ${slug} colidiria com o nome do segredo da org central (${org.segredoDoGitHub}). Nada foi feito.`,
    );
  }
  if (!RE_SEGREDO.test(segredoDoToken(slug))) {
    return devolver(
      NAO,
      `a loja ${slug} passa do limite de ${TETO_DO_SLUG} caracteres do cadastro da frota. Nada foi feito.`,
    );
  }
  if (slug.endsWith("-")) {
    return devolver(
      NAO,
      `o nome da loja ${slug} não pode terminar em hífen. Nada foi feito.`,
    );
  }

  // 2. Estado local (criar-projeto + banco SIM) e guarda A8 (refAlheio) ANTES do cofre
  let atual;
  try {
    atual = await estado.ler(slug);
  } catch (e) {
    return devolver(
      NAO,
      e instanceof ErroDoComando
        ? e.message
        : `não consegui ler o estado local da loja ${slug}. Nada foi feito.`,
    );
  }
  const cp = atual?.passos?.["criar-projeto"];
  const ref = cp?.ref;
  if (cp?.veredito !== SIM || typeof ref !== "string" || !RE_REF.test(ref)) {
    return devolver(
      NAO,
      `redefinir-dona só roda em loja aberta pelo nova-loja: o estado local de ${slug} não tem projeto com criar-projeto SIM. Nada foi feito.`,
    );
  }
  let alheio;
  try {
    alheio = refAlheio({ lojasBrutas, canaisBrutos }, slug, ref);
  } catch (e) {
    const msg =
      e instanceof ErroDoComando
        ? e.message
        : "não consegui conferir se o projeto pertence a outra loja; nada foi feito.";
    return devolver(INCERTO, msg);
  }
  if (alheio) {
    return devolver(
      NAO,
      `PARAR: o estado local da loja ${slug} aponta um projeto que não é dela (${alheio}): o redefinir-dona nunca roda nele. Nada foi feito.`,
    );
  }
  if (atual?.passos?.banco?.veredito !== SIM) {
    return devolver(
      NAO,
      `o estado local de ${slug} não tem banco SIM: rode banco --aplicar até dar SIM antes do redefinir-dona. Nada foi feito.`,
    );
  }

  // 3. Sem --aplicar: ENSAIO puro (0 cofre, 0 rede, 0 perguntas, 0 escritas)
  if (!aplicar) {
    return devolver(
      INCERTO,
      `ENSAIO (sem --aplicar, nada foi lido nem gravado): exigiria um terminal interativo, pediria o e-mail da dona DUAS vezes pela entrada (divergente = NÃO) e leria (só leitura) a conta e public.dono_da_loja no projeto ${ref} (exigindo 1 conta confirmada, ativa e, se houver dona cadastrada, que seja a própria dona); depois leria a chave de serviço da loja (só na memória), trocaria a senha pelo Auth da loja (PUT, jamais DELETE) por uma nova senha provisória forte, conferiria por releitura que o hash da senha mudou e mostraria a senha UMA vez, só na tela, dentro do texto pronto do WhatsApp.`,
    );
  }

  // 4. Terminal interativo ANTES de abrir cofre ou chamar rede
  if (!telaInterativaValida(tela)) {
    return devolver(
      NAO,
      "redefinir-dona só roda num terminal interativo, sem redirecionar a saída (nada de `2>`, `>` nem `|` do outro lado): a nova senha provisória aparece uma vez só, só na tela, e não pode cair em arquivo nem em log. Nada foi feito.",
    );
  }

  // 5. Resolver chave do cofre pelo contrato (reforça protegidas/legadas/lojas.json)
  let chaveDoCofre;
  try {
    chaveDoCofre = await resolverChaveDoCofre({
      projeto: ref,
      loja: slug,
      cadastro: lojasBrutas,
      orgCentral,
    });
  } catch (e) {
    if (e instanceof AlvoProtegido) {
      return devolver(NAO, e.message);
    }
    return devolver(
      INCERTO,
      e instanceof Error && e.name === "Parada"
        ? e.message
        : "não consegui resolver a chave do cofre pelo cadastro da frota; nada foi feito.",
    );
  }

  // 6. Trava da loja + acesso OAuth + execução
  let liberar;
  try {
    liberar = await estado.travar(slug);
  } catch (e) {
    return devolver(
      NAO,
      e instanceof ErroDoComando
        ? e.message
        : `não consegui travar a loja ${slug}; nada foi feito.`,
    );
  }

  const leitor = deps.lerEntrada === undefined ? criarLeitorDeLinhas() : null;
  try {
    const cofre = deps.cofre ?? criarCofreDpapi();
    const acesso = criarAcessoOAuth({ cofre, fetch: fetchFn, agora });
    const token = fonteDeToken(acesso, chaveDoCofre, agora);
    const gestao = criarClienteGestao({ token, fetch: fetchFn });
    const r = await redefinirDona({
      gestao,
      ref,
      slug,
      lerEntrada: deps.lerEntrada ?? ((p) => leitor.ler(p)),
      fetch: fetchFn,
      aleatorio: deps.aleatorio,
      gerarSenha: deps.gerarSenha,
      tela,
      mascarar: mascararEmail,
      prazoMs: deps.prazoMs,
    });
    const veredito = [SIM, NAO, INCERTO].includes(r?.veredito)
      ? r.veredito
      : INCERTO;
    const mensagem = String(r?.mensagem ?? "");
    if (r?.mudou === true) {
      try {
        const latest = (await estado.ler(slug)) ?? {
          versao: 1,
          slug,
          passos: {},
        };
        latest.passos["redefinir-dona"] = {
          veredito,
          em: new Date(agora()).toISOString(),
        };
        await estado.gravar(slug, latest);
      } catch (e) {
        const nota =
          e instanceof ErroDoComando || e instanceof ErroDoCofre
            ? e.message
            : "não consegui atualizar o arquivo de estado local.";
        return devolver(
          veredito === SIM ? INCERTO : veredito,
          `${mensagem} ${nota}`,
        );
      }
    }
    return devolver(veredito, mensagem);
  } catch (e) {
    const nosso =
      e instanceof ErroDaGestao ||
      e instanceof ErroDoCofre ||
      e instanceof ErroDoComando ||
      e instanceof ErroDaDona;
    const ehIncerto =
      e?.codigo === ESTADO_DESCONHECIDO || e?.codigo === "COFRE_NAO_GRAVOU";
    return devolver(
      ehIncerto ? INCERTO : NAO,
      nosso
        ? e.message
        : `erro inesperado (${nomeSeguro(e)}); a mensagem crua não é impressa.`,
    );
  } finally {
    leitor?.fechar();
    await liberar();
  }
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  return (await executarCli(argv, deps)).codigo;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (c) => {
      process.exitCode = c;
    },
    () => {
      console.error("erro inesperado (detalhes não impressos)");
      process.exitCode = 1;
    },
  );
}
