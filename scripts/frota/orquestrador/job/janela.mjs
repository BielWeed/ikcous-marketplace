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
 * chamadas/h só disso, numa cota de 1.000/h dividida com o CI.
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

/** Do início do processo até aqui, lojas novas abrem (invariante 4). */
export const JANELA_DO_JOB_MS = 270 * 60_000;
/** A partir daqui o job encerra e grava (B1; tempo-limite do job: 330). */
export const PRAZO_DE_FIM_MS = 315 * 60_000;
/** Topo e tag: no máximo uma leitura por este intervalo (B4). */
export const CACHE_DAS_LEITURAS_MS = 60_000;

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
 * `orcamento` = criarOrcamentoDaApi(); `sha` = o da release. Uso errado lança
 * antes de qualquer leitura. Devolve { antesDaLoja, deveParar,
 * envolverAtualizarLoja, prazoDeFim, motivo }.
 */
export function criarJanela({
  inicioMs,
  relogio,
  lerTopo,
  lerTag,
  orcamento,
  sha,
  janelaMs = JANELA_DO_JOB_MS,
  fimMs = PRAZO_DE_FIM_MS,
  cacheMs = CACHE_DAS_LEITURAS_MS,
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
      typeof orcamento?.acompanhar === "function",
    "sem orçamento (criarOrcamentoDaApi)",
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
  const tag = nomeDaTagDeParar(sha);

  /** O primeiro motivo de fechar (null = aberta). */
  let fechamento = null;
  /** Quando a última leitura de topo/tag COMEÇOU (null = nunca). */
  let lidoEm = null;
  /** A leitura em curso, compartilhada (null = nenhuma). */
  let emCurso = null;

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

  /** Lê a tag e o topo UMA vez; nunca rejeita (a falha fecha a janela). */
  const ler = async () => {
    let existe;
    try {
      existe = await lerTag(tag);
    } catch (e) {
      fechar(
        "LEITURA_DA_TAG_FALHOU",
        `não deu para ler a tag ${tag}: ${resumo(e)}`,
      );
      return;
    }
    if (existe !== true && existe !== false) {
      fechar(
        "LEITURA_DA_TAG_FALHOU",
        `a leitura da tag ${tag} não disse sim nem não (${resumo(JSON.stringify(existe) ?? String(existe))})`,
      );
      return;
    }
    if (existe) {
      fechar(
        "SINAL_DE_PARAR",
        `a tag ${tag} existe: um humano mandou parar; nenhuma loja nova abre`,
      );
      return;
    }
    let topo;
    try {
      topo = await lerTopo();
    } catch (e) {
      fechar(
        "LEITURA_DO_TOPO_FALHOU",
        `não deu para ler o topo do ramo: ${resumo(e)}`,
      );
      return;
    }
    if (typeof topo !== "string" || !RE_SHA.test(topo)) {
      fechar(
        "LEITURA_DO_TOPO_FALHOU",
        `o topo do ramo voltou torto (${resumo(JSON.stringify(topo) ?? String(topo))})`,
      );
      return;
    }
    if (topo !== sha)
      fechar(
        "RAMO_ANDOU",
        `o topo do ramo é ${topo}, não ${sha} (a release): nenhuma loja nova abre`,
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
