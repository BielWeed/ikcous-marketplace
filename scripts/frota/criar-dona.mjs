/**
 * criar-dona.mjs — a conta da DONA da loja nova, já confirmada, com SENHA
 * PROVISÓRIA (decisão do sócio, 01/12/2026). O e-mail de confirmação não
 * chega a ela (gancho de envio desligado, sem SMTP; o serviço padrão do
 * Supabase só entrega a membros da equipe do projeto e limita a 2 por hora),
 * então o dono cria a conta pelo Auth da loja, já confirmada, e manda a senha
 * pelo WhatsApp. Ela entra com e-mail e senha e troca em Perfil > Segurança e
 * conta > aba Segurança > Nova senha > Atualizar Senha. Depois seguem `primeira-admin` e `definir-dono`.
 *
 * Quem chama é o passo `criar-dona` do nova-loja.mjs (registrado lá; este
 * arquivo não lê cofre, estado nem argumento). Tudo o que fala com a rede
 * entra por injeção: `gestao` (o cliente da Management API, com a autorização
 * da org central) e `fetch` (o do Auth da loja).
 *
 * COMO A CONTA É CRIADA (conferido em 01/12/2026):
 *  - POST https://<ref>.supabase.co/auth/v1/admin/users com o corpo
 *    { email, password, email_confirm: true } (supabase/auth, admin.go:
 *    `email_confirm` chama user.Confirm, e o e-mail nasce confirmado sem SMTP;
 *    https://supabase.com/docs/reference/javascript/auth-admin-createuser,
 *    lida em 01/12/2026: `email`, `password`, `email_confirm`). O Auth devolve
 *    422 `email_exists` se o e-mail já tem conta (nada é alterado) e 422
 *    `weak_password` se a política do projeto recusa a senha;
 *  - a chave de serviço sai de GET /v1/projects/{ref}/api-keys?reveal=true
 *    (escopo OAuth secrets:read; sem `reveal` a secreta vem mascarada). A
 *    secreta (sb_secret_…) vai SÓ no cabeçalho `apikey` (não é JWT: no
 *    Authorization ela é recusada, https://supabase.com/docs/guides/getting-
 *    started/migrating-to-new-api-keys); a legada service_role (JWT) vai nos
 *    dois. A chave vive só na memória desta chamada e nunca é impressa.
 *
 * O QUE ESTE ARQUIVO GARANTE (tests/frota_criar_dona_test.ts trava):
 *  - a senha (>= 20 caracteres: 5 grupos de 5 com hífen, alfabeto sem 0/O/1/
 *    l/I/o, sorteada com crypto sem viés) só existe na memória e na TELA do
 *    dono (`tela.escrever`, que no terminal é o stderr de um terminal
 *    interativo), UMA vez, sozinha na segunda mensagem pronta do WhatsApp (a
 *    primeira leva o endereço da loja e o e-mail). Nunca no
 *    resultado, na saída, no estado, em erro, em log nem em URL;
 *  - sem terminal interativo o comando para ANTES de perguntar e de criar: a
 *    senha não teria onde aparecer;
 *  - antes de criar, lê (read_only) se o e-mail já tem conta nesta loja; se
 *    tem, PARA sem alterar nada (nem senha, nem confirmação) e sem ler a chave;
 *  - depois de criar, relê (read_only) que a conta é única, confirmada e tem
 *    senha; se não, ou se a tela não consegue mostrar a senha, apaga a conta
 *    que ESTE comando acabou de criar (pelo id que o Auth devolveu) e só ela;
 *  - resposta perdida do pedido de criação = INCERTO, sem senha mostrada.
 */
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { literalDoEmail } from "./primeira-admin.mjs";
import {
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  buscarComPrazo,
} from "./supabase-gestao.mjs";

const require = createRequire(import.meta.url);
const { RE_REF } = require("./lojas.cjs");

const SIM = "SIM";
const NAO = "NÃO";
const INCERTO = "INCERTO";
const PRAZO_PADRAO_MS = 30_000;

export class ErroDaDona extends Error {
  /** @param {string} mensagem texto SEM senha, chave nem corpo de resposta */
  constructor(mensagem, extra = {}) {
    super(mensagem);
    this.name = "ErroDaDona";
    this.codigo = extra.codigo ?? "ERRO";
    if (extra.status !== undefined) this.status = extra.status;
  }
}

// ─── a senha provisória ─────────────────────────────────────────────────────

/** 24 maiúsculas (sem I, O) + 24 minúsculas (sem l, o) + 8 dígitos (sem 0, 1):
 * 56 símbolos, nenhum que se confunda ao copiar pelo WhatsApp. */
export const ALFABETO_DA_SENHA =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const GRUPOS = 5;
const TAMANHO_DO_GRUPO = 5;
const SIMBOLOS = GRUPOS * TAMANHO_DO_GRUPO;
/** O maior múltiplo de 56 que cabe num byte: acima dele o byte é jogado fora
 * (sem isso os primeiros símbolos saíam mais que os últimos). */
const CORTE_DO_BYTE = 256 - (256 % ALFABETO_DA_SENHA.length);
const RE_GRUPO_DA_SENHA = /^[A-HJ-NP-Za-km-np-z2-9]{5}$/;
/** Metade dos símbolos distintos, no mínimo: barra gerador de aleatoriedade
 * quebrado (constante, curto) e senha de teclado. */
const MINIMO_DE_DISTINTOS = 12;

/** A senha passa na conferência de força? (Também usada contra gerador
 * injetado: o que não passa nunca cria conta nem aparece.) */
export function senhaProvisoriaValida(senha) {
  if (typeof senha !== "string" || senha.length < 20) return false;
  const grupos = senha.split("-");
  if (
    grupos.length !== GRUPOS ||
    !grupos.every((g) => RE_GRUPO_DA_SENHA.test(g))
  ) {
    return false;
  }
  if (!/[A-Z]/.test(senha) || !/[a-z]/.test(senha) || !/[2-9]/.test(senha)) {
    return false;
  }
  return new Set(senha.replaceAll("-", "")).size >= MINIMO_DE_DISTINTOS;
}

/**
 * 5 grupos de 5 símbolos separados por hífen, sorteados com `aleatorio`
 * (crypto.randomBytes), por amostragem com rejeição (sem viés). LANÇA se a
 * fonte de aleatoriedade não rende (curta, só bytes rejeitados, constante).
 */
export function gerarSenhaProvisoria(aleatorio = randomBytes) {
  for (let tentativa = 0; tentativa < 20; tentativa++) {
    const simbolos = [];
    for (let lote = 0; lote < 20 && simbolos.length < SIMBOLOS; lote++) {
      const bytes = aleatorio(64);
      if (!(bytes instanceof Uint8Array)) break;
      for (const b of bytes) {
        if (b < CORTE_DO_BYTE) {
          simbolos.push(ALFABETO_DA_SENHA.charAt(b % ALFABETO_DA_SENHA.length));
          if (simbolos.length === SIMBOLOS) break;
        }
      }
    }
    if (simbolos.length < SIMBOLOS) continue;
    const grupos = [];
    for (let g = 0; g < GRUPOS; g++) {
      grupos.push(
        simbolos
          .slice(g * TAMANHO_DO_GRUPO, (g + 1) * TAMANHO_DO_GRUPO)
          .join(""),
      );
    }
    const senha = grupos.join("-");
    if (senhaProvisoriaValida(senha)) return senha;
  }
  throw new ErroDaDona(
    "o gerador de números aleatórios não produziu uma senha forte (fonte sem entropia); nada foi criado.",
    { codigo: "SENHA_NAO_GEROU" },
  );
}

// ─── o e-mail ───────────────────────────────────────────────────────────────

const RE_LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}$/;
const RE_CARACTERES_DO_ROTULO = /^[A-Za-z0-9-]+$/;
/** Um rótulo do domínio: 1 a 63 letras, dígitos e hífen, sem hífen nas pontas. */
const rotuloValido = (r) =>
  r.length <= 63 &&
  RE_CARACTERES_DO_ROTULO.test(r) &&
  !r.startsWith("-") &&
  !r.endsWith("-");
const TETO_EMAIL = 254;

/** O e-mail aparado e em minúsculas (o Auth também o grava em minúsculas), ou
 * null se não tem forma de e-mail (ASCII, um @, domínio com ponto). Nunca
 * ecoa o texto. */
export function normalizarEmailDaDona(texto) {
  if (typeof texto !== "string") return null;
  const t = texto.replace(/^﻿/, "").trim().toLowerCase();
  if (t === "" || t.length > TETO_EMAIL) return null;
  const partes = t.split("@");
  if (partes.length !== 2) return null;
  const [local, dominio] = partes;
  if (
    !RE_LOCAL.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  ) {
    return null;
  }
  const rotulos = dominio.split(".");
  if (rotulos.length < 2 || !rotulos.every(rotuloValido)) {
    return null;
  }
  // o último rótulo (a terminação) tem letra: "a@1.2" não é endereço
  if (!/[a-z]/.test(rotulos.at(-1))) return null;
  return t;
}

// ─── a leitura da conta (SQL só de leitura) ─────────────────────────────────

/** UMA instrução SELECT. Uma linha: quantas contas têm este e-mail, se todas
 * estão confirmadas e se todas têm senha. Nenhum id, nenhum e-mail na
 * resposta. O e-mail entra como literal com a aspa dobrada. */
export function sqlDaConta(email) {
  const lit = literalDoEmail(email);
  return `SELECT count(*)::int AS contas, COALESCE(bool_and(u.email_confirmed_at IS NOT NULL), false) AS confirmada, COALESCE(bool_and(COALESCE(u.encrypted_password, '') <> ''), false) AS com_senha FROM auth.users u WHERE lower(u.email) = lower(${lit});`;
}

function linhaDaConta(linhas) {
  if (!Array.isArray(linhas) || linhas.length !== 1) return null;
  const l = linhas[0];
  if (l === null || typeof l !== "object" || Array.isArray(l)) return null;
  if (Object.keys(l).sort().join(",") !== "com_senha,confirmada,contas") {
    return null;
  }
  if (
    !(Number.isSafeInteger(l.contas) && l.contas >= 0) ||
    typeof l.confirmada !== "boolean" ||
    typeof l.com_senha !== "boolean"
  ) {
    return null;
  }
  return l;
}

// ─── a chave de serviço ─────────────────────────────────────────────────────

/** Secreta INTEIRA: a mascarada (sem reveal, com •) não casa. */
const RE_CHAVE_SECRETA = /^sb_secret_[A-Za-z0-9_-]{16,200}$/;
const RE_CHAVE_JWT =
  /^eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}$/;

/**
 * Da lista de GET /api-keys?reveal=true, a chave que serve ao Auth admin: a
 * secreta (preferida: a legada sai de uso em 2027) ou, na falta dela, a
 * `service_role` legada. A `anon`, a publicável e qualquer máscara não servem.
 * @returns {{ chave: string, tipo: "secreta" | "jwt" } | null}
 */
export function escolherChaveDeServico(lista) {
  if (!Array.isArray(lista)) return null;
  const secretas = lista.filter(
    (k) =>
      k?.type === "secret" &&
      typeof k.api_key === "string" &&
      RE_CHAVE_SECRETA.test(k.api_key),
  );
  const secreta = secretas.find((k) => k.name === "default") ?? secretas[0];
  if (secreta) return { chave: secreta.api_key, tipo: "secreta" };
  const legada = lista.find(
    (k) =>
      k?.type === "legacy" &&
      k.name === "service_role" &&
      typeof k.api_key === "string" &&
      RE_CHAVE_JWT.test(k.api_key),
  );
  return legada ? { chave: legada.api_key, tipo: "jwt" } : null;
}

// ─── o cliente do Auth admin da loja ────────────────────────────────────────

const RE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RE_CODIGO_DO_AUTH = /^[a-z][a-z_]{0,63}$/;

/** O error_code do corpo de erro do Auth, só se for um identificador simples. */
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
 * O Auth da loja (https://<ref>.supabase.co/auth/v1/admin/users). Só duas
 * operações: criar a conta (já confirmada) e apagar uma conta pelo id. O host
 * sai do ref (20 letras), a chave só entra se tem a forma certa, e nenhuma
 * mensagem de erro leva chave, senha, e-mail ou corpo de resposta.
 *
 * @param {{ ref: string, chave: string, tipo: "secreta" | "jwt",
 *   fetch?: typeof fetch, prazoMs?: number }} opcoes
 */
export function criarClienteAuthAdmin({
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
    // a secreta não é JWT: só no apikey
    ...(tipo === "jwt" ? { authorization: `Bearer ${chave}` } : {}),
  });

  return {
    /** Cria a conta JÁ CONFIRMADA. Devolve { id }. */
    async criarUsuario({ email, senha }) {
      if (normalizarEmailDaDona(email) !== email) {
        throw new ErroDaDona("Auth da loja: e-mail fora da forma.", {
          codigo: "PEDIDO_INVALIDO",
        });
      }
      if (!senhaProvisoriaValida(senha)) {
        throw new ErroDaDona(
          "Auth da loja: senha fora da conferência de força.",
          {
            codigo: "PEDIDO_INVALIDO",
          },
        );
      }
      const onde = "POST /auth/v1/admin/users";
      const { status, texto } = await buscarComPrazo(
        fetchFn,
        base,
        {
          method: "POST",
          redirect: "manual",
          headers: { ...cabecalhos(), "content-type": "application/json" },
          body: JSON.stringify({ email, password: senha, email_confirm: true }),
        },
        prazoMs,
        onde,
      ).catch((e) => {
        // a mensagem do cliente de rede já é sem segredo; só troca o tipo
        if (e instanceof ErroDaGestao) {
          throw desconhecido(onde, "a conexão falhou ou estourou o prazo");
        }
        throw e;
      });
      if (status === 200 || status === 201) {
        let corpo = null;
        try {
          corpo = JSON.parse(texto);
        } catch {
          corpo = null;
        }
        if (
          corpo === null ||
          typeof corpo !== "object" ||
          typeof corpo.id !== "string" ||
          !RE_ID.test(corpo.id)
        ) {
          throw desconhecido(onde, `HTTP ${status} sem o id da conta no corpo`);
        }
        return { id: corpo.id };
      }
      const codigo = codigoDoAuth(texto);
      if (
        status === 422 &&
        ["email_exists", "user_already_exists"].includes(codigo)
      ) {
        throw new ErroDaDona(
          "o Auth da loja respondeu que já existe conta com esse e-mail (HTTP 422); nada foi alterado.",
          { codigo: "EXISTE", status },
        );
      }
      if (status === 422 && codigo === "weak_password") {
        throw new ErroDaDona(
          "o Auth da loja recusou a senha provisória pela política de senhas do projeto (HTTP 422, weak_password); nada foi criado. A senha não é impressa.",
          { codigo: "SENHA_FRACA", status },
        );
      }
      if (status === 401 || status === 403) {
        throw new ErroDaDona(
          `o Auth da loja recusou a chave de serviço (HTTP ${status}); nada foi criado.`,
          { codigo: "SEM_ACESSO", status },
        );
      }
      if (status === 429) {
        throw new ErroDaDona(
          "o Auth da loja respondeu HTTP 429 (limite de pedidos); nada foi criado. Espere e rode de novo.",
          { codigo: "LIMITE", status },
        );
      }
      if (status >= 500) {
        throw desconhecido(onde, `HTTP ${status}`);
      }
      throw new ErroDaDona(
        `o Auth da loja recusou o pedido (HTTP ${status}${codigo ? `, ${codigo}` : ""}); nada foi criado.`,
        { codigo: "RECUSADO", status },
      );
    },

    /** Apaga a conta de id `id` (só a que este comando acabou de criar). */
    async apagarUsuario(id) {
      if (typeof id !== "string" || !RE_ID.test(id)) {
        throw new ErroDaDona("Auth da loja: id de conta inválido.", {
          codigo: "PEDIDO_INVALIDO",
        });
      }
      const onde = "DELETE /auth/v1/admin/users/{id}";
      const { status } = await buscarComPrazo(
        fetchFn,
        `${base}/${id}`,
        { method: "DELETE", redirect: "manual", headers: cabecalhos() },
        prazoMs,
        onde,
      );
      // 404 = já não existe: o resultado que se queria
      if (status === 200 || status === 204 || status === 404) return;
      throw new ErroDaDona(
        `o Auth da loja respondeu HTTP ${status} ao apagar.`,
        {
          codigo: "RECUSADO",
          status,
        },
      );
    },
  };
}

// ─── o passo ────────────────────────────────────────────────────────────────

const PERGUNTA_1 = "Digite o e-mail da dona da loja e tecle Enter: ";
const PERGUNTA_2 =
  "Digite o MESMO e-mail outra vez, para conferir, e tecle Enter: ";

const nao = (mensagem) => ({ veredito: NAO, mensagem, mudou: false });
const incerto = (mensagem, mudou = false) => ({
  veredito: INCERTO,
  mensagem,
  mudou,
});

/** Nome do erro de baixo nível, só se for um identificador simples. */
function nomeSeguro(e) {
  const n = e?.name;
  return typeof n === "string" && /^[A-Za-z]{1,40}$/.test(n) ? n : "erro";
}

/** Erro da gestão/Auth → texto que pode ir à tela (sem segredo por
 * construção); qualquer outro vira só o nome. */
function textoSeguro(e) {
  if (e instanceof ErroDaGestao || e instanceof ErroDaDona) return e.message;
  return `falha do tipo ${nomeSeguro(e)} (detalhe não impresso)`;
}

/** O que sai na tela do dono: as DUAS mensagens do WhatsApp (criar-dona e
 * redefinir-dona). A senha vai sozinha na segunda, UMA vez: a lojista copia a
 * mensagem inteira, sem catar a senha no meio de um parágrafo. */
export function blocoDasDuasMensagens({
  titulo,
  abertura,
  instrucao,
  email,
  senha,
  endereco,
}) {
  return [
    "",
    `==== ${titulo}: aparece so esta vez, so nesta tela ====`,
    "Mande pelo WhatsApp para a dona da loja, em DUAS mensagens separadas:",
    "",
    "--- Mensagem 1 ---",
    abertura,
    `Endereço da loja: ${endereco}`,
    `E-mail: ${email}`,
    `A senha provisória vai na próxima mensagem. ${instrucao}`,
    "",
    "--- Mensagem 2 (só a senha) ---",
    senha,
    "",
    "A senha NAO foi gravada em lugar nenhum e nao sera mostrada de novo. Depois de copiar, limpe a tela (cls).",
    "=====================================================================",
    "",
  ].join("\n");
}

function blocoDaTela(email, senha, endereco) {
  return blocoDasDuasMensagens({
    titulo: "SENHA PROVISORIA DA DONA",
    abertura: "Sua loja foi criada.",
    instrucao:
      "Entre com ela e troque em Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha. Depois a IKCOUS avisa quando o painel da loja estiver liberado para você.",
    email,
    senha,
    endereco,
  });
}

const COMO_LIMPAR_A_CONTA =
  "apague a conta em Authentication > Users no painel do Supabase da loja (organização IKCOUS Lojas) e rode criar-dona de novo";

/**
 * Cria a conta da dona. Devolve { veredito, mensagem, mudou }: `mudou` = o
 * passo PODE ter deixado marca no Auth (só então o estado local o registra;
 * recusa sem efeito nunca rebaixa um SIM já gravado).
 *
 * @param {{
 *   gestao: { pedir: Function, consultarBanco: Function },
 *   ref: string,
 *   slug: string,
 *   endereco: string,  o endereço da loja que vai na mensagem (https://...)
 *   lerEntrada: (pergunta: string) => Promise<string>,
 *   fetch?: typeof fetch,
 *   aleatorio?: (n: number) => Uint8Array,
 *   gerarSenha?: () => string,
 *   tela: { interativa: boolean, escrever: (texto: string) => void },
 *   mascarar: (email: string) => string,
 *   jaCriadaAntes?: boolean,
 *   prazoMs?: number,
 * }} dep
 */
export async function criarDona(dep) {
  const {
    gestao,
    ref,
    slug,
    endereco,
    lerEntrada,
    fetch: fetchFn,
    aleatorio,
    gerarSenha,
    tela,
    mascarar,
    jaCriadaAntes = false,
    prazoMs,
  } = dep;

  // 0. a senha só aparece numa tela de terminal interativo
  if (
    tela === null ||
    typeof tela !== "object" ||
    tela.interativa !== true ||
    typeof tela.escrever !== "function"
  ) {
    return nao(
      "criar-dona só roda num terminal interativo, sem redirecionar a saída (nada de `2>`, `>` nem `|` do outro lado): a senha provisória aparece uma vez só, só na tela, e não pode cair em arquivo nem em log. Nada foi feito.",
    );
  }

  // 1. o e-mail, digitado duas vezes
  let email;
  try {
    const um = normalizarEmailDaDona(await lerEntrada(PERGUNTA_1));
    if (um === null) {
      return nao(
        "o e-mail digitado não tem forma de e-mail (uma linha, com @ e um domínio com ponto, sem espaço nem acento); o texto não é impresso. Nada foi feito.",
      );
    }
    const dois = normalizarEmailDaDona(await lerEntrada(PERGUNTA_2));
    if (dois === null) {
      return nao(
        "o segundo e-mail digitado não tem forma de e-mail; o texto não é impresso. Nada foi feito.",
      );
    }
    if (um !== dois) {
      return nao(
        "os dois e-mails digitados não são iguais (o texto não é impresso). Confira com a lojista e rode de novo. Nada foi feito.",
      );
    }
    email = um;
  } catch (e) {
    return nao(
      `não consegui ler o e-mail pela entrada (${nomeSeguro(e)}). Nada foi feito.`,
    );
  }

  // 2. a conta já existe nesta loja? Se existe, PARA sem tocar em nada
  let antes;
  try {
    antes = linhaDaConta(
      await gestao.consultarBanco(ref, sqlDaConta(email), {
        somenteLeitura: true,
      }),
    );
  } catch (e) {
    return incerto(
      `não consegui ler se já existe conta com esse e-mail: ${textoSeguro(e)} Nada foi criado.`,
    );
  }
  if (antes === null) {
    return incerto(
      "a leitura da conta voltou fora do formato esperado; nada foi criado.",
    );
  }
  if (antes.contas > 0) {
    return nao(
      jaCriadaAntes
        ? "já existe conta com esse e-mail nesta loja e o estado local diz que este comando a criou antes: nada foi alterado (nem a senha, nem a confirmação). A senha provisória não é guardada e não aparece de novo. Siga para primeira-admin."
        : "já existe conta com esse e-mail nesta loja: nada foi alterado (nem a senha, nem a confirmação). Se é a conta da dona, siga para primeira-admin; senão, confira o e-mail com a lojista.",
    );
  }

  // 3. a chave de serviço da loja, só na memória (nunca impressa)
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
    const mensagem = `não consegui ler a chave de serviço da loja: ${textoSeguro(e)}${semAcesso ? " A autorização da org central precisa do escopo secrets:read (ensaio M1)." : ""} Nada foi criado.`;
    return e?.codigo === ESTADO_DESCONHECIDO
      ? incerto(mensagem)
      : nao(mensagem);
  }
  if (servico === null) {
    return nao(
      "não achei a chave de serviço inteira da loja (a lista veio sem a secreta ou a service_role, ou só com a versão mascarada): a autorização da org central pode não ter o escopo secrets:read (ensaio M1). Nada foi criado.",
    );
  }

  // 4. a senha: forte ou nada
  let senha;
  try {
    senha = gerarSenha ? gerarSenha() : gerarSenhaProvisoria(aleatorio);
  } catch (e) {
    return nao(`${textoSeguro(e)} Nada foi criado.`);
  }
  if (!senhaProvisoriaValida(senha)) {
    senha = "";
    return nao(
      "a senha provisória gerada não passou na conferência de força (20 caracteres ou mais, 5 grupos, sem 0/O/1/l, com maiúscula, minúscula e dígito); ela não é impressa. Nada foi criado.",
    );
  }

  // 5. criar já confirmada
  let auth;
  let criado;
  try {
    auth = criarClienteAuthAdmin({
      ref,
      chave: servico.chave,
      tipo: servico.tipo,
      fetch: fetchFn,
      ...(prazoMs ? { prazoMs } : {}),
    });
    criado = await auth.criarUsuario({ email, senha });
  } catch (e) {
    senha = "";
    if (e?.codigo === "EXISTE") return nao(`${e.message}`);
    if (e?.codigo === ESTADO_DESCONHECIDO) {
      return incerto(
        `não sei se a conta foi criada (${textoSeguro(e)}) e NENHUMA senha foi mostrada. Rode criar-dona de novo: se a conta já existir, ele para sem alterar nada, e aí ${COMO_LIMPAR_A_CONTA}.`,
        true,
      );
    }
    return nao(textoSeguro(e));
  }

  // desfaz SÓ a conta que este comando criou agora (id devolvido pelo Auth)
  const desfazer = async (motivo) => {
    senha = "";
    try {
      await auth.apagarUsuario(criado.id);
    } catch {
      return incerto(
        `${motivo}, e não consegui apagar a conta que acabei de criar (ela pode estar sem senha conhecida): ${COMO_LIMPAR_A_CONTA}. Nenhuma senha foi mostrada.`,
        true,
      );
    }
    return nao(
      `${motivo}; apaguei a conta que este comando acabara de criar, e nada ficou. Nenhuma senha foi mostrada. Rode de novo.`,
    );
  };

  // 6. conferir pela releitura que ela é única, confirmada e tem senha
  let depois = null;
  try {
    depois = linhaDaConta(
      await gestao.consultarBanco(ref, sqlDaConta(email), {
        somenteLeitura: true,
      }),
    );
  } catch {
    depois = null;
  }
  if (
    depois !== null &&
    !(depois.contas === 1 && depois.confirmada && depois.com_senha)
  ) {
    return await desfazer(
      "a releitura mostrou que a conta não ficou única, confirmada e com senha (o Auth não marcou o e-mail como confirmado?)",
    );
  }

  // 7. a senha aparece UMA vez, só na tela
  try {
    tela.escrever(blocoDaTela(email, senha, endereco));
  } catch {
    return await desfazer("a tela não conseguiu mostrar a senha");
  }
  senha = "";

  const quem = typeof mascarar === "function" ? mascarar(email) : "a dona";
  if (depois === null) {
    return incerto(
      `a conta da dona (${quem}) foi criada na loja ${slug} e a senha provisória foi mostrada na tela, mas a releitura de conferência caiu: não afirmo que ela ficou confirmada. Rode primeira-admin (ele recusa conta não confirmada) e mande a senha pelo WhatsApp.`,
      true,
    );
  }
  return {
    veredito: SIM,
    mensagem: `a conta da dona (${quem}) foi criada JÁ CONFIRMADA na loja ${slug}, com senha provisória (conferido na releitura: 1 conta, confirmada, com senha). A senha foi mostrada UMA vez, só na tela do terminal, e não foi gravada em lugar nenhum. Mande o texto pelo WhatsApp; depois rode primeira-admin e definir-dono. Ela troca a senha em Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha.`,
    mudou: true,
  };
}
