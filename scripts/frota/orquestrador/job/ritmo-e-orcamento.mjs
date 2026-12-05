/**
 * ritmo-e-orcamento.mjs — o ritmo dos disparos e o orçamento da API do GitHub
 * quando a frota roda DENTRO de um job (01/12/2026, T6q da
 * SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO B4).
 *
 * RITMO (invariante 5, A1): `criarRitmoDoTransporte` = o `criarRitmo` da
 * disparar.mjs com 120 por minuto e 7.200 por hora, SEM a semente do diário.
 * O ritmo de 30/min e 400/h protegia a cota de dispatch do GitHub, que o
 * transporte local não usa; quem limita de verdade é o `emVoo` e o orçamento
 * de passos da loja.mjs. Passar `jaDisparados` lança: a semente do diário é
 * do modo antigo, não deste.
 *
 * ORÇAMENTO (invariante 6 refeita pelo B4): NÃO há contador próprio. O
 * `GITHUB_TOKEN` tem 1.000 requisições por hora POR REPOSITÓRIO, divididas
 * com o CI e outros jobs — um contador do processo não enxerga esse consumo.
 * Quem sabe quanto resta é o GitHub, no `x-ratelimit-remaining` de cada
 * resposta. Por isso:
 *   - `envolverApi(api)` embrulha a `api` da disparar.mjs (`apiPeloGh`, que
 *     já roda `gh api -i` e devolve { status, headers, corpo }): lê o
 *     `x-ratelimit-remaining`/`-reset` de TODA resposta, sem mudar nada do
 *     que ela devolve. Escolhemos este caminho, e não acrescentar `-i` às
 *     outras chamadas do gh: a `api` já traz os cabeçalhos, e mexer na saída
 *     de `gh run list`/`gh api` sem `-i` quebraria quem a lê;
 *   - `envolverGh(fn)` embrulha quem chama o gh SEM cabeçalho (o `rodarGh`
 *     da publicar-release.mjs, o `lerRun` da esperar.mjs): só a resposta de
 *     erro diz algo ali, então ele só olha o 403/429 de cota na mensagem;
 *   - abaixo do PISO (padrão 150 restantes) a janela fecha (ORCAMENTO_DA_API):
 *     sobra cota para as lojas em voo terminarem o passo e a ficha "a";
 *   - 403/429 de COTA (o `limiteDoGitHub` da esperar.mjs: remaining 0,
 *     retry-after, "rate limit" na mensagem, ou 429) fecham na hora. 403 de
 *     permissão e erro de rede NÃO são cota e não fecham nada aqui;
 *   - cota de outro recurso (`x-ratelimit-resource` search/graphql) não
 *     decide: a janela é da cota "core";
 *   - fechado fica fechado (o primeiro motivo vale), mesmo que o reset
 *     devolva a cota: nenhuma loja nova abre nesta execução.
 *
 * QUEM BATEU NA COTA: `acompanhar(fn)` roda `fn` num contexto próprio
 * (AsyncLocalStorage) e devolve { valor, erro, cota } — `cota` é o motivo se
 * uma chamada embrulhada FEITA POR ESTA EXECUÇÃO bateu na cota, mesmo com
 * várias lojas ao mesmo tempo. A janela (janela.mjs) usa isso para que o 403
 * de uma loja em voo vire fechamento da janela, e não PARADA daquela loja.
 * Limite: uma leitura em cache compartilhado que uma loja começou e outra
 * aguarda só marca a que começou.
 *
 * O RATE_LIMIT (T6p-b, revisão de 01/12): na fiação do job só o disparo passa
 * pela `api`; o `lerRun` e o `rodarGh` gastam cota sem trazer cabeçalho, e com
 * o CI do mesmo repo gastando junto o restante pode ir de 300 a 0 sem que
 * nenhuma resposta com cabeçalho mostre o piso. Por isso `lerRateLimit(api)`
 * lê `GET rate_limit` (`resources.core`: limit, remaining, reset) — a doc do
 * GitHub REST "Rate limit" (apiVersion 2022-11-28) diz: "Accessing this
 * endpoint does not count against your REST API rate limit"; o objeto `rate`
 * está sendo desligado, `core` é o que vale. Quem chama é a janela
 * (janela.mjs), dentro da leitura compartilhada de 60 s. Falha ao ler LANÇA e
 * não mexe na última leitura: quem decide o que é "cota desconhecida" é a
 * janela (a última leitura tem `em` e `fonte`).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { criarRitmo } from "../disparar.mjs";
import { codigoHttpDoErro, limiteDoGitHub } from "../esperar.mjs";

/** O ritmo do transporte local (A1): não é a cota de dispatch do GitHub. */
export const RITMO_DO_TRANSPORTE = Object.freeze({
  porMinuto: 120,
  porHora: 7200,
});
/** Abaixo disto (restantes na hora) a janela fecha. */
export const PISO_DA_API = 150;
export const MOTIVO_DO_ORCAMENTO = "ORCAMENTO_DA_API";

const RE_INTEIRO = /^\d+$/;
const RE_LIMITE_NO_TEXTO = /\brate limit|abuse detection/i;

/**
 * O erro lançado (gh sem resposta legível) é o LIMITE do GitHub? Com código
 * HTTP, o `limiteDoGitHub` da esperar.mjs decide; sem código, a mensagem
 * ("rate limit", "abuse detection") — do lado seguro: fecha.
 */
export function ehErroDeCota(e, agoraMs) {
  const http = codigoHttpDoErro(e);
  const mensagem = String(e?.message ?? e);
  if (http === null) return RE_LIMITE_NO_TEXTO.test(mensagem);
  return (
    limiteDoGitHub({ status: http, headers: e?.headers, mensagem }, agoraMs) !==
    null
  );
}

/** O ritmo do job: 120/min e 7.200/h, sem a semente do diário. */
export function criarRitmoDoTransporte(opcoes = {}) {
  const { relogio } = opcoes ?? {};
  if (Object.hasOwn(opcoes ?? {}, "jaDisparados"))
    throw new Error(
      "criarRitmoDoTransporte: o ritmo do transporte não usa a semente do diário (A1)",
    );
  if (
    typeof relogio?.agora !== "function" ||
    typeof relogio?.dormir !== "function"
  )
    throw new Error("criarRitmoDoTransporte: sem relógio ({ agora, dormir })");
  return criarRitmo({ relogio, ...RITMO_DO_TRANSPORTE });
}

/**
 * O orçamento da API, lido do GitHub. `piso` = restantes abaixo dos quais a
 * janela fecha; `relogio` = { agora() ms } (para o reset do limite).
 * Devolve { motivo(), ultimaLeitura(), envolverApi(api), envolverGh(fn),
 * acompanhar(fn) }.
 */
export function criarOrcamentoDaApi({ piso = PISO_DA_API, relogio } = {}) {
  if (!Number.isSafeInteger(piso) || piso <= 0)
    throw new Error(
      `criarOrcamentoDaApi: piso precisa ser um inteiro positivo (veio ${JSON.stringify(piso)})`,
    );
  if (typeof relogio?.agora !== "function")
    throw new Error("criarOrcamentoDaApi: sem relógio ({ agora })");

  const contexto = new AsyncLocalStorage();
  /** O primeiro motivo de fechar (null = aberto). */
  let fechamento = null;
  /** A última leitura do cabeçalho: { restante, limite, resetMs, em }. */
  let ultima = null;

  const fechar = (motivo) => {
    fechamento ??= Object.freeze(motivo);
    return fechamento;
  };

  /** A cota recusou (403/429 de limite): fecha e marca quem chamou. */
  const bateuNaCota = ({ http, mensagem, headers }) => {
    const restante = headers?.get?.("x-ratelimit-remaining") ?? null;
    const evento = Object.freeze({
      motivo: MOTIVO_DO_ORCAMENTO,
      cota: true,
      http,
      restante:
        restante !== null && RE_INTEIRO.test(String(restante).trim())
          ? Number(String(restante).trim())
          : null,
      detalhe: `o GitHub recusou por limite de requisições (${http ? `HTTP ${http}` : "sem código"}): ${String(
        mensagem ?? "",
      )
        .replace(/\s+/g, " ")
        .slice(0, 200)}`,
    });
    fechar(evento);
    const marca = contexto.getStore();
    if (marca) marca.cota ??= evento;
  };

  /** O que a resposta diz da cota "core" (cabeçalhos em minúsculas). */
  const lerCabecalhos = (headers) => {
    const h = (nome) => {
      const v = headers?.get?.(nome);
      return typeof v === "string" ? v.trim() : null;
    };
    const recurso = h("x-ratelimit-resource");
    if (recurso !== null && recurso !== "core") return;
    const restante = h("x-ratelimit-remaining");
    if (restante === null || !RE_INTEIRO.test(restante)) return;
    const limite = h("x-ratelimit-limit");
    const reset = h("x-ratelimit-reset");
    registrar({
      restante: Number(restante),
      limite:
        limite !== null && RE_INTEIRO.test(limite) ? Number(limite) : null,
      resetMs:
        reset !== null && RE_INTEIRO.test(reset) ? Number(reset) * 1000 : null,
      fonte: "cabecalho",
    });
  };

  /** Uma leitura da cota "core" (de cabeçalho ou do rate_limit). */
  const registrar = ({ restante, limite, resetMs, fonte }) => {
    ultima = Object.freeze({
      restante,
      limite,
      resetMs,
      em: relogio.agora(),
      fonte,
    });
    if (ultima.restante < piso)
      fechar({
        motivo: MOTIVO_DO_ORCAMENTO,
        cota: false,
        http: null,
        restante: ultima.restante,
        detalhe: `restam ${ultima.restante}${ultima.limite !== null ? ` de ${ultima.limite}` : ""} requisições da API do GitHub, abaixo do piso de ${piso}${ultima.resetMs !== null ? `; a cota volta em ${new Date(ultima.resetMs).toISOString()}` : ""}`,
      });
  };

  /** Uma resposta { status, headers, corpo } da `api`. */
  const observarResposta = (r) => {
    const status = Number(r?.status);
    if (
      limiteDoGitHub(
        { status, headers: r?.headers, mensagem: r?.corpo?.message },
        relogio.agora(),
      )
    )
      bateuNaCota({
        http: status,
        mensagem: r?.corpo?.message,
        headers: r?.headers,
      });
    lerCabecalhos(r?.headers);
  };

  /** Um erro lançado (gh sem resposta legível): só a cota interessa. */
  const observarErro = (e) => {
    if (ehErroDeCota(e, relogio.agora()))
      bateuNaCota({
        http: codigoHttpDoErro(e),
        mensagem: String(e?.message ?? e),
        headers: e?.headers,
      });
  };

  const exigirFuncao = (fn, nome) => {
    if (typeof fn !== "function")
      throw new Error(`${nome}: precisa de uma função (veio ${typeof fn})`);
  };

  return {
    /** null (aberto) ou { motivo: "ORCAMENTO_DA_API", cota, http, restante, detalhe }. */
    motivo: () => fechamento,
    /** A última leitura da cota "core" ({ restante, limite, resetMs, em, fonte }), ou null. */
    ultimaLeitura: () => ultima,
    /**
     * Lê `GET rate_limit` pela `api` (a embrulhada) e registra
     * `resources.core`. Resposta que não é 200 ou corpo torto LANÇA, sem
     * mexer na última leitura nem fechar (é só uma fonte).
     */
    async lerRateLimit(api) {
      exigirFuncao(api, "lerRateLimit");
      const r = await api({ metodo: "GET", caminho: "rate_limit" });
      const core = r?.corpo?.resources?.core;
      const inteiro = (v) => Number.isSafeInteger(v) && v >= 0;
      if (
        r?.status !== 200 ||
        !inteiro(core?.remaining) ||
        !inteiro(core?.reset)
      )
        throw new Error(
          `rate_limit ilegível (HTTP ${String(r?.status)}): ${String(JSON.stringify(r?.corpo ?? null)).slice(0, 200)}`,
        );
      registrar({
        restante: core.remaining,
        limite: inteiro(core.limit) ? core.limit : null,
        resetMs: core.reset * 1000,
        fonte: "rate_limit",
      });
      return ultima;
    },
    /** A `api` ({ metodo, caminho, corpo } → { status, headers, corpo }), igual por fora. */
    envolverApi(api) {
      exigirFuncao(api, "envolverApi");
      return async (pedido) => {
        let r;
        try {
          r = await api(pedido);
        } catch (e) {
          observarErro(e);
          throw e;
        }
        observarResposta(r);
        return r;
      };
    },
    /** Quem chama o gh sem cabeçalho (rodarGh, lerRun): igual por fora. */
    envolverGh(fn) {
      exigirFuncao(fn, "envolverGh");
      return async (...args) => {
        try {
          return await fn(...args);
        } catch (e) {
          observarErro(e);
          throw e;
        }
      };
    },
    /**
     * Roda `fn` num contexto próprio → { valor, erro, cota }: `cota` = o
     * motivo, se uma chamada embrulhada desta execução bateu na cota.
     * Nunca lança: o erro de `fn` volta em `erro`.
     */
    async acompanhar(fn) {
      exigirFuncao(fn, "acompanhar");
      const marca = { cota: null };
      try {
        const valor = await contexto.run(marca, fn);
        return { valor, erro: null, cota: marca.cota };
      } catch (erro) {
        return { valor: undefined, erro, cota: marca.cota };
      }
    },
  };
}
