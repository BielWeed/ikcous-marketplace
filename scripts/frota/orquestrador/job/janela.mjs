/**
 * janela.mjs — a janela do job da frota: até quando uma loja NOVA pode abrir,
 * e quando as que estão em voo param (01/12/2026, T6p da
 * SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO B1 e B4).
 *
 * A frota.mjs já fecha a própria janela na 1ª loja que não fica PRONTA. Dentro
 * de um job, há mais quatro motivos para fechar, e eles moram AQUI, num
 * embrulho de `atualizarLoja` (a frota.mjs e a loja.mjs ficam intactas):
 *   JANELA_DO_JOB   passaram 270 min do início do processo (invariante 4):
 *                   o job tem 330 de tempo-limite e precisa de folga para o
 *                   refresco e para gravar o livro;
 *   RAMO_ANDOU      o topo do ramo não é mais o `sha` da release (inv. 7);
 *   SINAL_DE_PARAR  existe a tag `frota-parar-<sha12>` (inv. 8, D6): é assim
 *                   que um humano para o job sem cancelar o run;
 *   ORCAMENTO_DA_API  o orçamento da API (ritmo-e-orcamento.mjs) fechou:
 *                   restam menos que o piso, ou veio um 403/429 de cota.
 * E dois de FALHA FECHADA (invariante 1): LEITURA_DO_TOPO_FALHOU e
 * LEITURA_DA_TAG_FALHOU — a leitura lançou ou voltou torta (topo que não é
 * sha de 40, tag que não é true/false). O que não se lê nunca vira "segue".
 * Fechada fica fechada: o primeiro motivo vale até o fim do processo.
 *
 * TOPO E TAG (B4): lidos no máximo UMA vez a cada `cacheMs` (60 s), numa
 * leitura compartilhada por todas as lojas — quem chega com a leitura em
 * curso espera a mesma. A 10 lojas/min, ler por loja gastaria ~1.200
 * chamadas/h só disso, numa cota de 1.000/h dividida com o CI. 403/429 de
 * COTA numa dessas leituras fecha com ORCAMENTO_DA_API (não é a leitura que
 * falhou, é a cota que acabou).
 *
 * A COTA NA MESMA LEITURA (T6p-b): junto com topo e tag, `GET rate_limit`
 * pela `api` embrulhada (não gasta cota; ritmo-e-orcamento.mjs). O `lerRun` e
 * o `rodarGh` não trazem cabeçalho, então sem isto a cota podia acabar sem o
 * piso aparecer. Falhar o rate_limit não fecha sozinho (é só uma fonte), mas
 * fica em `estadoDaCota().ultimaFalha`; a cota é DESCONHECIDA quando a última
 * leitura (rate_limit ou cabeçalho) tem mais de `idadeMaximaDaCotaMs` (2 min),
 * e `leiturasSemCotaParaFechar` (3) leituras de 60 s SEGUIDAS com a cota
 * desconhecida fecham com ORCAMENTO_DA_API — falha fechada para cota que não
 * se sabe, ~3 min sem fonte. Uma leitura com cota fresca zera a contagem.
 *
 * PRAZO DA LEITURA (T6p-b): tag, topo e rate_limit correm juntos, cada um com
 * `prazoDaLeituraMs` (180 s, o mesmo do `rodar` da publicar-release.mjs).
 * Estourou = tag/topo fecham (LEITURA_DA_TAG_FALHOU / LEITURA_DO_TOPO_FALHOU);
 * o rate_limit conta como leitura sem cota. `antesDaLoja` nunca espera para
 * sempre. O `temporizador(ms)` → { promessa, cancelar } é o setTimeout real
 * (cancelado quando a leitura responde, para não segurar o processo); os
 * testes passam um que anda com o relógio falso.
 *
 * O EMBRULHO (`envolverAtualizarLoja`) tem a assinatura de `atualizarLoja`:
 *   - antes da loja, `antesDaLoja()`; com motivo, a loja NÃO é chamada e
 *     volta { estado: "PARADA", motivo, daJanela: true, passos: [] } — a
 *     frota.mjs vê uma loja não PRONTA e fecha a dela também;
 *   - com a janela aberta, a loja roda com `deveParar` COMPOSTO: o da frota
 *     OU o da janela. O `deveParar` é síncrono (a loja.mjs o chama antes de
 *     cada passo); ele confere o prazo e o orçamento na hora, e, com a
 *     leitura do topo/tag vencida, dispara UMA releitura em fundo (a mesma
 *     compartilhada) — é assim que a tag criada com as últimas lojas em voo
 *     chega a elas, mesmo sem loja nova abrindo;
 *   - 403 de COTA numa loja em voo (B4): o orçamento diz se foi ESTA loja que
 *     bateu na cota (`acompanhar`). Se foi, e ela parou por um motivo que a
 *     cota explica (MOTIVOS_QUE_A_COTA_EXPLICA, ou lançou), o resultado vira
 *     PARADA com motivo ORCAMENTO_DA_API e `daJanela: true` — fechamento da
 *     janela, não falha da loja; o que a loja disse fica em
 *     `evidencia.daLoja`. Motivo que diz que algo PODE ter rodado
 *     (RUN_INCERTO, PRAZO, DISPARO_INCERTO…) nunca é trocado: esconder isso
 *     seria pior que culpar a cota. PRONTA continua PRONTA.
 *
 * FIM (B1): `prazoDeFim()` é verdadeiro a partir de `fimMs` (315 min): o job
 * encerra o transporte, grava livro + resumo + manifesto e sai antes dos 330.
 *
 * Só leitura: `lerTopo()` → o sha do topo do ramo; `lerTag(nome)` → true/false
 * (a tag existe). Quem as monta (o job) passa as chamadas pelo orçamento.
 */

import { ehErroDeCota } from "./ritmo-e-orcamento.mjs";

/** Do início do processo até aqui, lojas novas abrem (invariante 4). */
export const JANELA_DO_JOB_MS = 270 * 60_000;
/** A partir daqui o job encerra e grava (B1; tempo-limite do job: 330). */
export const PRAZO_DE_FIM_MS = 315 * 60_000;
/** Topo e tag: no máximo uma leitura por este intervalo (B4). */
export const CACHE_DAS_LEITURAS_MS = 60_000;
/** Cada leitura (tag, topo, rate_limit) responde até aqui, ou estourou. */
export const PRAZO_DA_LEITURA_MS = 180_000;
/** Leitura da cota mais velha que isto = cota desconhecida. */
export const IDADE_MAXIMA_DA_COTA_MS = 2 * 60_000;
/** Tantas leituras seguidas com a cota desconhecida fecham a janela. */
export const LEITURAS_SEM_COTA_PARA_FECHAR = 3;

/** O temporizador real: { promessa, cancelar } (sem segurar o processo). */
export function temporizadorReal(ms) {
  let id;
  const promessa = new Promise((ok) => {
    id = setTimeout(ok, ms);
  });
  return { promessa, cancelar: () => clearTimeout(id) };
}

/**
 * Os motivos de PARADA que um 403 de cota explica sozinho (nada foi criado,
 * ou a loja só parou porque a janela fechou). Fora desta lista, o motivo da
 * loja fica.
 */
export const MOTIVOS_QUE_A_COTA_EXPLICA = Object.freeze([
  "LIMITE",
  "LEITURA_FALHOU",
  "PORTAO_PAROU",
  "FROTA_PAROU",
  "ERRO",
]);

const RE_SHA = /^[0-9a-f]{40}$/;
const MOTIVO_DO_ORCAMENTO = "ORCAMENTO_DA_API";

/** A tag que para o job desta release (D6). */
export function nomeDaTagDeParar(sha) {
  if (!RE_SHA.test(String(sha)))
    throw new Error(`nomeDaTagDeParar: sha inválido (${String(sha)})`);
  return `frota-parar-${sha.slice(0, 12)}`;
}

const resumo = (e) =>
  String(e?.message ?? e)
    .replace(/\s+/g, " ")
    .slice(0, 300);

/**
 * A janela do job. `inicioMs` = o início do processo; `relogio` = { agora() };
 * `orcamento` = criarOrcamentoDaApi(); `api` = a `api` JÁ embrulhada pelo
 * orçamento (para o rate_limit); `sha` = o da release. Uso errado lança
 * antes de qualquer leitura. Devolve { antesDaLoja, deveParar,
 * envolverAtualizarLoja, prazoDeFim, motivo, estadoDaCota }.
 */
export function criarJanela({
  inicioMs,
  relogio,
  lerTopo,
  lerTag,
  orcamento,
  api,
  sha,
  janelaMs = JANELA_DO_JOB_MS,
  fimMs = PRAZO_DE_FIM_MS,
  cacheMs = CACHE_DAS_LEITURAS_MS,
  prazoDaLeituraMs = PRAZO_DA_LEITURA_MS,
  idadeMaximaDaCotaMs = IDADE_MAXIMA_DA_COTA_MS,
  leiturasSemCotaParaFechar = LEITURAS_SEM_COTA_PARA_FECHAR,
  temporizador = temporizadorReal,
}) {
  const exigir = (ok, msg) => {
    if (!ok) throw new Error(`criarJanela: ${msg}`);
  };
  exigir(Number.isFinite(inicioMs), "sem inicioMs (o início do processo, ms)");
  exigir(typeof relogio?.agora === "function", "sem relógio ({ agora })");
  exigir(typeof lerTopo === "function", "lerTopo precisa ser uma função");
  exigir(typeof lerTag === "function", "lerTag precisa ser uma função");
  exigir(
    typeof orcamento?.motivo === "function" &&
      typeof orcamento?.acompanhar === "function" &&
      typeof orcamento?.lerRateLimit === "function" &&
      typeof orcamento?.ultimaLeitura === "function",
    "sem orçamento (criarOrcamentoDaApi)",
  );
  exigir(
    typeof api === "function",
    "sem api (a do orçamento, para o rate_limit)",
  );
  exigir(
    typeof temporizador === "function",
    "temporizador precisa ser uma função",
  );
  exigir(RE_SHA.test(String(sha)), `sha inválido (${String(sha)})`);
  exigir(
    Number.isFinite(janelaMs) && janelaMs > 0,
    `janelaMs inválido (${String(janelaMs)})`,
  );
  exigir(
    Number.isFinite(fimMs) && fimMs > janelaMs,
    `fimMs precisa passar de janelaMs (${String(fimMs)})`,
  );
  exigir(
    Number.isFinite(cacheMs) && cacheMs > 0,
    `cacheMs inválido (${String(cacheMs)})`,
  );
  exigir(
    Number.isFinite(prazoDaLeituraMs) && prazoDaLeituraMs > 0,
    `prazoDaLeituraMs inválido (${String(prazoDaLeituraMs)})`,
  );
  exigir(
    Number.isFinite(idadeMaximaDaCotaMs) && idadeMaximaDaCotaMs > 0,
    `idadeMaximaDaCotaMs inválido (${String(idadeMaximaDaCotaMs)})`,
  );
  exigir(
    Number.isSafeInteger(leiturasSemCotaParaFechar) &&
      leiturasSemCotaParaFechar >= 1,
    `leiturasSemCotaParaFechar precisa ser inteiro >= 1 (${String(leiturasSemCotaParaFechar)})`,
  );
  const tag = nomeDaTagDeParar(sha);

  /** O primeiro motivo de fechar (null = aberta). */
  let fechamento = null;
  /** Quando a última leitura de topo/tag COMEÇOU (null = nunca). */
  let lidoEm = null;
  /** A leitura em curso, compartilhada (null = nenhuma). */
  let emCurso = null;
  /** Leituras seguidas com a cota desconhecida, e a última falha do rate_limit. */
  let leiturasSemCota = 0;
  let ultimaFalhaDaCota = null;

  const fechar = (motivo, detalhe) => {
    fechamento ??= Object.freeze({ motivo, detalhe });
    return fechamento;
  };

  /** Prazo e orçamento: o que se confere sem ler nada. */
  const conferirNaHora = () => {
    if (fechamento) return fechamento;
    const passou = relogio.agora() - inicioMs;
    if (passou >= janelaMs)
      return fechar(
        "JANELA_DO_JOB",
        `passaram ${Math.floor(passou / 60_000)} min do início do job (a janela é de ${Math.floor(janelaMs / 60_000)}): nenhuma loja nova abre`,
      );
    const o = orcamento.motivo();
    if (o)
      return fechar(
        MOTIVO_DO_ORCAMENTO,
        String(o.detalhe ?? "o orçamento da API fechou"),
      );
    return null;
  };

  const leituraVencida = () =>
    lidoEm === null || relogio.agora() - lidoEm >= cacheMs;

  /**
   * Uma leitura com prazo → { ok: true, valor } ou { ok: false, erro,
   * estourou }. Nunca rejeita; o temporizador é cancelado ao responder.
   */
  const comPrazo = async (fn) => {
    const t = temporizador(prazoDaLeituraMs);
    try {
      return await Promise.race([
        Promise.resolve()
          .then(fn)
          .then(
            (valor) => ({ ok: true, valor }),
            (erro) => ({ ok: false, erro, estourou: false }),
          ),
        t.promessa.then(() => ({
          ok: false,
          erro: new Error(
            `sem resposta em ${Math.round(prazoDaLeituraMs / 1000)} s`,
          ),
          estourou: true,
        })),
      ]);
    } finally {
      t.cancelar();
    }
  };

  /** A leitura que falhou: cota (ORCAMENTO_DA_API) ou a própria leitura. */
  const fecharPelaFalha = (motivoDaLeitura, oQue, r) => {
    if (!r.estourou && ehErroDeCota(r.erro, relogio.agora()))
      fechar(
        MOTIVO_DO_ORCAMENTO,
        `o GitHub recusou por limite de requisições ao ler ${oQue}: ${resumo(r.erro)}`,
      );
    else fechar(motivoDaLeitura, `não deu para ler ${oQue}: ${resumo(r.erro)}`);
  };

  /** A cota que se sabe agora: a última leitura com menos de 2 min. */
  const cotaFresca = () => {
    const u = orcamento.ultimaLeitura();
    return (
      u !== null &&
      Number.isFinite(u?.em) &&
      relogio.agora() - u.em <= idadeMaximaDaCotaMs
    );
  };

  /**
   * Lê tag, topo e rate_limit JUNTOS, cada um com prazo; nunca rejeita (a
   * falha fecha a janela, menos a do rate_limit, que só conta).
   */
  const ler = async () => {
    const [rTag, rTopo, rCota] = await Promise.all([
      comPrazo(() => lerTag(tag)),
      comPrazo(() => lerTopo()),
      comPrazo(() => orcamento.lerRateLimit(api)),
    ]);
    // a ordem decide o motivo que fica: o sinal de parar, depois o ramo
    if (!rTag.ok)
      fecharPelaFalha("LEITURA_DA_TAG_FALHOU", `a tag ${tag}`, rTag);
    else if (rTag.valor !== true && rTag.valor !== false)
      fechar(
        "LEITURA_DA_TAG_FALHOU",
        `a leitura da tag ${tag} não disse sim nem não (${resumo(JSON.stringify(rTag.valor) ?? String(rTag.valor))})`,
      );
    else if (rTag.valor)
      fechar(
        "SINAL_DE_PARAR",
        `a tag ${tag} existe: um humano mandou parar; nenhuma loja nova abre`,
      );
    if (!rTopo.ok)
      fecharPelaFalha("LEITURA_DO_TOPO_FALHOU", "o topo do ramo", rTopo);
    else if (typeof rTopo.valor !== "string" || !RE_SHA.test(rTopo.valor))
      fechar(
        "LEITURA_DO_TOPO_FALHOU",
        `o topo do ramo voltou torto (${resumo(JSON.stringify(rTopo.valor) ?? String(rTopo.valor))})`,
      );
    else if (rTopo.valor !== sha)
      fechar(
        "RAMO_ANDOU",
        `o topo do ramo é ${rTopo.valor}, não ${sha} (a release): nenhuma loja nova abre`,
      );
    if (!rCota.ok) {
      ultimaFalhaDaCota = resumo(rCota.erro);
      if (!rCota.estourou && ehErroDeCota(rCota.erro, relogio.agora()))
        fechar(
          MOTIVO_DO_ORCAMENTO,
          `o GitHub recusou por limite de requisições ao ler o rate_limit: ${ultimaFalhaDaCota}`,
        );
    }
    leiturasSemCota = cotaFresca() ? 0 : leiturasSemCota + 1;
    if (leiturasSemCota >= leiturasSemCotaParaFechar)
      fechar(
        MOTIVO_DO_ORCAMENTO,
        `cota da API desconhecida há ${leiturasSemCota} leituras seguidas (nenhuma leitura da cota com menos de ${Math.round(idadeMaximaDaCotaMs / 1000)} s; última falha do rate_limit: ${ultimaFalhaDaCota ?? "nenhuma"}): falha fechada`,
      );
  };

  /** A leitura compartilhada: começa uma se vencida e nenhuma em curso. */
  const atualizarLeituras = () => {
    if (emCurso) return emCurso;
    if (fechamento || !leituraVencida()) return Promise.resolve();
    lidoEm = relogio.agora();
    emCurso = ler()
      .catch((e) =>
        fechar("LEITURA_DO_TOPO_FALHOU", `leitura quebrou: ${resumo(e)}`),
      )
      .finally(() => {
        emCurso = null;
      });
    return emCurso;
  };

  /** null (aberta) ou { motivo, detalhe }. */
  const antesDaLoja = async () => {
    if (conferirNaHora()) return fechamento;
    await atualizarLeituras();
    conferirNaHora();
    return fechamento;
  };

  /** Síncrono (a loja.mjs pergunta antes de cada passo). */
  const deveParar = () => {
    if (conferirNaHora()) return true;
    if (leituraVencida()) void atualizarLeituras();
    return fechamento !== null;
  };

  /** A loja que não chegou a abrir (ou que a cota parou). */
  const paradaDaJanela = (ref, motivo, extra = {}) => ({
    estado: "PARADA",
    ref,
    motivo: motivo.motivo,
    detalhe: motivo.detalhe,
    daJanela: true,
    passo: null,
    evidencia: { janela: motivo.motivo },
    passos: [],
    ...extra,
  });

  return {
    antesDaLoja,
    deveParar,
    /** null (aberta) ou { motivo, detalhe } (o prazo e o orçamento, na hora). */
    motivo: () => conferirNaHora(),
    /** { leiturasSemCota, ultimaFalha } — o registro das leituras da cota. */
    estadoDaCota: () => ({ leiturasSemCota, ultimaFalha: ultimaFalhaDaCota }),
    /** O job encerra e grava (B1). */
    prazoDeFim: () => relogio.agora() - inicioMs >= fimMs,
    envolverAtualizarLoja(atualizarLoja) {
      if (typeof atualizarLoja !== "function")
        throw new Error(
          "envolverAtualizarLoja: atualizarLoja precisa ser uma função",
        );
      return async (args) => {
        const ref = args?.loja?.ref ?? null;
        const antes = await antesDaLoja();
        if (antes) return paradaDaJanela(ref, antes);
        const daFrota =
          typeof args?.deveParar === "function" ? args.deveParar : () => false;
        const composto = () => Boolean(daFrota()) || deveParar();
        const { valor, erro, cota } = await orcamento.acompanhar(() =>
          atualizarLoja({ ...args, deveParar: composto }),
        );
        // a cota que esta loja (ou outra) gastou fecha a janela já
        conferirNaHora();
        if (cota) {
          const daLoja = erro
            ? { estado: "ERRO", motivo: "ERRO", detalhe: resumo(erro) }
            : {
                estado: valor?.estado ?? null,
                motivo: valor?.motivo ?? null,
                detalhe: valor?.detalhe ?? null,
              };
          const explicada =
            erro ||
            ((daLoja.estado === "PARADA" || daLoja.estado === "ERRO") &&
              MOTIVOS_QUE_A_COTA_EXPLICA.includes(daLoja.motivo));
          if (explicada)
            return paradaDaJanela(
              ref,
              {
                motivo: MOTIVO_DO_ORCAMENTO,
                detalhe: String(cota.detalhe ?? "o GitHub recusou por cota"),
              },
              {
                passo: valor?.passo ?? null,
                evidencia: { janela: MOTIVO_DO_ORCAMENTO, daLoja },
                passos: Array.isArray(valor?.passos) ? valor.passos : [],
              },
            );
        }
        if (erro) throw erro;
        return valor;
      };
    },
  };
}
