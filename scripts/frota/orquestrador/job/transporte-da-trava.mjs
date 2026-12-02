/**
 * transporte-da-trava.mjs — o TRANSPORTE REAL do leitor de trava (01/12/2026,
 * lote "ligar o leitor de trava ao job da frota"): o `consultar` que o
 * leitor-de-trava.mjs recebe injetado, falando com a Management API do
 * Supabase, e a função que monta o leitor inteiro (`ligarLeitorDeTrava`).
 *
 * POR QUE EXISTE: sem ele o job nunca recebia um `lerTrava`, e todo apply
 * INCERTO ficava para decisão humana (lado seguro, mas com 150 a 300 lojas
 * isso trava a frota a cada disparo perdido). O leitor decide; este arquivo só
 * LEVA a pergunta até o banco da loja e TRAZ a resposta, sem interpretá-la.
 *
 * O QUE FAZ, UMA VEZ POR CONSULTA (sem retry; quem repete é o leitor, que lê
 * 2 vezes de propósito):
 *   POST https://api.supabase.com/v1/projects/{ref}/database/query/read-only
 *   corpo { query }, cabeçalho Authorization: Bearer <token da org>
 * o MESMO endpoint só-leitura do `chamarLeitura` do conferir-banco.cjs (papel
 * `supabase_read_only_user`). Duas travas por cima do papel do banco:
 *   - SÓ o SQL FIXO do leitor (`SQL_DA_TRAVA`) passa; qualquer outro texto é
 *     recusado antes da rede. Este transporte não sabe fazer outra pergunta;
 *   - o `ref` da URL sai do CADASTRO pelo `projeto` (`resolverRef`), e o pedido
 *     só segue se o `ref` pedido for esse mesmo.
 *
 * O ECO DO REF (o comentário do leitor pede "um transporte que ecoe o ref REAL
 * da URL"): `ref` devolvido = o ref lido da URL que de fato respondeu
 * (`resposta.url`, o endereço final que o fetch guarda), e, só se a resposta não
 * trouxer URL, o da que foi para o fetch. Nunca o `ref` do pedido. URL que não
 * seja EXATAMENTE `https://api.supabase.com/v1/projects/<ref>/database/query/
 * read-only` ecoa `ref: null` (o leitor lê como "loja diferente" e não lê).
 * `redirect: "error"`: o fetch nem segue redirecionamento.
 *
 * O TOKEN: vem de quem monta (`token`, o SUPABASE_ACCESS_TOKEN_LOJAS do job) e
 * mora só neste fechamento. Ele entra num lugar, o cabeçalho Authorization. O
 * erro que sai daqui é SEMPRE um código fixo (`transporte-da-trava: CODIGO`):
 * nunca a mensagem do fetch, nem o corpo da resposta (um 401 pode repetir o
 * cabeçalho), nem a URL. O leitor também não lê o texto de erro.
 *
 * PRAZO: próprio. O `timeoutMs` do pedido (1 a 120000, padrão 30000) corta a
 * chamada INTEIRA, inclusive a leitura do corpo, mesmo que o fetch ignore o
 * sinal; o `signal` do leitor também cancela. Resposta com mais de 64 KiB,
 * status fora de 2xx, corpo que não é um array JSON: erro.
 *
 * ORÇAMENTO: no máximo `porMinuto` chamadas (padrão 30; de 1 a 120) em janela
 * deslizante de 60 s. O limite da Management API é de 120/min por conta, e a
 * MESMA conta (o token da org) é usada pelos workflows de apply e de conferir;
 * por isso o padrão é um quarto do limite. A reserva é feita de forma SÍNCRONA
 * antes de qualquer espera, então chamadas ao mesmo tempo não furam o teto;
 * acima dele a chamada é recusada ANTES da rede (o leitor vê "não lida": o
 * INCERTO continua para humano e o próximo job tenta de novo). O ritmo de
 * 120/min do `ritmo-e-orcamento.mjs` é o do dispatch do GitHub, outro recurso.
 *
 * O QUE NÃO É DAQUI: decidir se a loja está livre (leitor-de-trava.mjs); a
 * regra de "nao-rodou" (resolver-incertos.mjs, T6l); quando o leitor liga (o
 * `montarDependenciasReais` do frota-no-job.mjs: só com token válido no env).
 */

import { createRequire } from "node:module";
import { SQL_DA_TRAVA, criarLeitorDeTrava } from "./leitor-de-trava.mjs";

const require = createRequire(import.meta.url);
const lojasCjs = require("../../lojas.cjs");

/** A Management API. Fixa de propósito: nem env nem opção a troca (o token iria junto). */
const BASE = "https://api.supabase.com";
const RE_URL_DA_LEITURA =
  /^https:\/\/api\.supabase\.com\/v1\/projects\/([a-z]{20})\/database\/query\/read-only$/;
const RE_TOKEN = /^[\x21-\x7e]+$/;

export const PRAZO_PADRAO_MS = 30_000;
const PRAZO_MAXIMO_MS = 120_000;
export const POR_MINUTO_PADRAO = 30;
export const POR_MINUTO_MAXIMO = 120;
const JANELA_DO_ORCAMENTO_MS = 60_000;
const TAMANHO_MAXIMO_DA_RESPOSTA = 65_536;

/** O erro do transporte: só um código fixo, nunca texto de fora. */
const falha = (codigo) => new Error(`transporte-da-trava: ${codigo}`);

/** O ref lido de uma URL, só se for EXATAMENTE a da leitura; senão null. */
function refDaUrl(url) {
  if (typeof url !== "string") return null;
  const m = RE_URL_DA_LEITURA.exec(url);
  return m === null ? null : m[1];
}

/**
 * Cria o `consultar` do leitor de trava.
 *
 * @param {object} opcoes
 * @param {string} opcoes.token       o token da org (só no cabeçalho Authorization)
 * @param {Function} [opcoes.fetchImpl] o fetch (só muda em teste); padrão `fetch` global
 * @param {Function} [opcoes.resolverRef] (projeto) -> ref de 20 letras; padrão: o lojas.json
 * @param {Function} [opcoes.agora]   () -> ms; padrão Date.now (só muda em teste)
 * @param {number}   [opcoes.porMinuto] de 1 a 120 (padrão 30)
 * @returns {(pedido: object) => Promise<{ ref: string|null, projeto: string, linhas: object[] }>}
 */
export function criarConsultarDaManagementApi(opcoes) {
  const o = opcoes ?? {};
  if (typeof o.token !== "string" || !RE_TOKEN.test(o.token))
    throw new TypeError(
      "criarConsultarDaManagementApi: token precisa ser texto ASCII imprimível sem espaço",
    );
  if (o.fetchImpl !== undefined && typeof o.fetchImpl !== "function")
    throw new TypeError(
      "criarConsultarDaManagementApi: fetchImpl precisa ser uma função",
    );
  if (o.resolverRef !== undefined && typeof o.resolverRef !== "function")
    throw new TypeError(
      "criarConsultarDaManagementApi: resolverRef precisa ser uma função",
    );
  if (o.agora !== undefined && typeof o.agora !== "function")
    throw new TypeError(
      "criarConsultarDaManagementApi: agora precisa ser uma função",
    );
  const porMinuto = o.porMinuto === undefined ? POR_MINUTO_PADRAO : o.porMinuto;
  if (
    !Number.isInteger(porMinuto) ||
    porMinuto < 1 ||
    porMinuto > POR_MINUTO_MAXIMO
  )
    throw new RangeError(
      `criarConsultarDaManagementApi: porMinuto precisa ser um inteiro de 1 a ${POR_MINUTO_MAXIMO}`,
    );

  const token = o.token;
  const buscar = o.fetchImpl ?? ((...a) => globalThis.fetch(...a));
  const agora = o.agora ?? Date.now;
  let refsDoCadastro = null;
  const resolverRef =
    o.resolverRef ??
    ((projeto) => {
      refsDoCadastro ??= lojasCjs.refsPorProjeto();
      return Object.hasOwn(refsDoCadastro, projeto)
        ? // eslint-disable-next-line security/detect-object-injection -- `projeto` já passou por RE_PROJETO e por `Object.hasOwn` no cadastro
          refsDoCadastro[projeto]
        : undefined;
    });

  // o orçamento: janela deslizante de 60 s, reservada SEM await no meio
  const carimbos = [];
  const reservar = () => {
    const t = agora();
    while (carimbos.length > 0 && t - carimbos[0] >= JANELA_DO_ORCAMENTO_MS)
      carimbos.shift();
    if (carimbos.length >= porMinuto) return false;
    carimbos.push(t);
    return true;
  };

  return async function consultar(pedido) {
    const p = pedido !== null && typeof pedido === "object" ? pedido : {};
    const { ref, projeto, query, timeoutMs, signal } = p;
    if (typeof ref !== "string" || !lojasCjs.RE_REF.test(ref))
      throw falha("PEDIDO_TORTO");
    if (typeof projeto !== "string" || !lojasCjs.RE_PROJETO.test(projeto))
      throw falha("PEDIDO_TORTO");
    if (query !== SQL_DA_TRAVA) throw falha("SQL_FORA_DA_LEITURA");
    if (resolverRef(projeto) !== ref) throw falha("LOJA_FORA_DO_CADASTRO");
    if (signal?.aborted === true) throw falha("ABORTADO");
    const prazo =
      Number.isInteger(timeoutMs) &&
      timeoutMs >= 1 &&
      timeoutMs <= PRAZO_MAXIMO_MS
        ? timeoutMs
        : PRAZO_PADRAO_MS;
    if (!reservar()) throw falha("ORCAMENTO");

    const url = `${BASE}/v1/projects/${ref}/database/query/read-only`;
    const controle = new AbortController();
    const aoAbortarDeFora = () => controle.abort();
    if (signal !== undefined && signal !== null)
      signal.addEventListener("abort", aoAbortarDeFora, { once: true });
    let temporizador;
    const estouro = new Promise((_, rejeitar) => {
      temporizador = setTimeout(() => {
        rejeitar(falha("PRAZO")); // antes do abort: é o motivo que vale
        controle.abort();
      }, prazo);
    });
    const abortado = new Promise((_, rejeitar) => {
      controle.signal.addEventListener(
        "abort",
        () => rejeitar(falha("ABORTADO")),
        {
          once: true,
        },
      );
    });
    const chamada = (async () => {
      let r;
      try {
        r = await buscar(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ query }),
          signal: controle.signal,
          redirect: "error",
        });
      } catch {
        // o erro do fetch NÃO é lido: pode trazer cabeçalho ou URL
        throw falha("REDE");
      }
      const status = r?.status;
      if (!Number.isInteger(status) || status < 200 || status > 299)
        throw falha("STATUS");
      let texto;
      try {
        texto = await r.text();
      } catch {
        throw falha("CORPO");
      }
      if (
        typeof texto !== "string" ||
        texto.length > TAMANHO_MAXIMO_DA_RESPOSTA
      )
        throw falha("CORPO");
      let linhas;
      try {
        linhas = JSON.parse(texto);
      } catch {
        throw falha("JSON");
      }
      if (!Array.isArray(linhas)) throw falha("FORMA");
      // o eco: de onde a resposta de fato veio, nunca o ref pedido
      const urlReal = typeof r.url === "string" && r.url !== "" ? r.url : url;
      return { ref: refDaUrl(urlReal), projeto, linhas };
    })();
    try {
      return await Promise.race([chamada, estouro, abortado]);
    } finally {
      clearTimeout(temporizador);
      if (signal !== undefined && signal !== null)
        signal.removeEventListener("abort", aoAbortarDeFora);
      // quem perdeu a corrida não pode virar rejeição sem dono
      chamada.catch(() => {});
      estouro.catch(() => {});
      abortado.catch(() => {});
    }
  };
}

/**
 * O leitor de trava INTEIRO, pronto para o `deps.lerTrava` do job: o leitor
 * (leitor-de-trava.mjs, que decide) em cima do transporte real (este arquivo,
 * que leva a pergunta). `opcoes.token` é obrigatório; o resto só muda em teste
 * e passa direto ao leitor ou ao transporte. Lança na ligação se algo for
 * inválido (erro de quem monta, nunca um "não sei" por loja).
 */
export function ligarLeitorDeTrava(opcoes) {
  const o = opcoes ?? {};
  const consultar = criarConsultarDaManagementApi({
    token: o.token,
    fetchImpl: o.fetchImpl,
    resolverRef: o.resolverRef,
    agora: o.agora,
    porMinuto: o.porMinuto,
  });
  return criarLeitorDeTrava({
    consultar,
    resolverRef: o.resolverRef,
    dormir: o.dormir,
    leituras: o.leituras,
    esperaEntreLeiturasMs: o.esperaEntreLeiturasMs,
    timeoutMs: o.timeoutMs,
    diagnostico: o.diagnostico,
  });
}

/** O código fechado de um motivo (PRAZO, CONSULTA_FALHOU, RESPOSTA_TORTA...). */
const RE_CODIGO_DO_MOTIVO = /^[A-Z][A-Z0-9_]{0,39}$/;
/** O que o leitor também conta pelo `diagnostico`, mas NÃO é falha de leitura. */
const DESFECHOS_SEM_FALHA = new Set(["LIVRE", "TRAVA_PRESENTE"]);

/**
 * O `diagnostico` do leitor de trava para o log do job: UMA linha curta por
 * falha de leitura, para quem lê o log saber que a trava NÃO foi lida (sem
 * ele, o token da org sem `database_read` vira 403 em toda loja e cada INCERTO
 * sai "sem decisão do ledger" sem dizer por quê).
 *
 * SEGREDO: a linha leva só o CÓDIGO do motivo e o ref/projeto da loja, e cada
 * um só se tiver a forma conhecida (o resto vira `MOTIVO_FORA_DA_FORMA` ou
 * `-`). Nunca o token, a URL, o corpo da resposta nem a mensagem de erro do
 * fetch: o leitor já não os repassa, e aqui nada de fora entra no texto.
 *
 * RUÍDO: uma linha por (código, ref) por execução (por `criarDiagnosticoDaTrava`
 * criado). Uma loja que falha em 300 leituras ocupa UMA linha; uma causa nova
 * na mesma loja (PRAZO depois de CONSULTA_FALHOU) ou outra loja ganha a sua.
 * `LIVRE` e `TRAVA_PRESENTE` não são falha e não escrevem nada.
 * Nunca lança: `escrever` que falha não muda o resultado da leitura.
 *
 * @param {(linha: string) => void} escrever  o log do job (uma linha por chamada)
 */
export function criarDiagnosticoDaTrava(escrever) {
  if (typeof escrever !== "function")
    throw new TypeError(
      "criarDiagnosticoDaTrava: escrever precisa ser uma função",
    );
  const jaDito = new Set();
  return (info) => {
    try {
      const motivo =
        typeof info?.motivo === "string" &&
        RE_CODIGO_DO_MOTIVO.test(info.motivo)
          ? info.motivo
          : "MOTIVO_FORA_DA_FORMA";
      if (DESFECHOS_SEM_FALHA.has(motivo)) return;
      const ref =
        typeof info?.ref === "string" && lojasCjs.RE_REF.test(info.ref)
          ? info.ref
          : "-";
      const projeto =
        typeof info?.projeto === "string" &&
        lojasCjs.RE_PROJETO.test(info.projeto)
          ? info.projeto
          : "-";
      const chave = `${motivo} ${ref}`;
      if (jaDito.has(chave)) return;
      jaDito.add(chave);
      escrever(
        `frota-no-job: a trava de migration nao foi lida (${motivo}): ref=${ref} projeto=${projeto}`,
      );
    } catch {
      /* quem escuta não muda o resultado da leitura */
    }
  };
}
