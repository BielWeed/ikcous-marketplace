/**
 * loja.mjs — leva o banco de UMA loja até a release, um passo seguro por vez
 * (29/11/2026, tarefa 10 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * A CORRENTE é a do portão, sem reescrever nada dela: a cada volta lê a
 * prontidão SÓ do banco (prontidaoDaLoja com `partes: ["banco"]`, que roda
 * decidirLote em cada lote) e pega o PRIMEIRO passo de passosDeConserto. Para
 * cada migration nova isso dá: ficha "a" NEGATIVA → ficha "b" (e as
 * conferências de antes do apply) POSITIVA → apply → ficha "a" POSITIVA, um
 * lote por vez, na ordem dos lotes (todo apply no banco vence a evidência
 * anterior: a ficha "a" de um lote já pronto é conferida de novo depois do
 * apply do lote seguinte, como o portão exige). Cada
 * disparo: anotar no diário (diario.mjs) → disparar (disparar.mjs) → anotar o
 * run → esperar (esperar.mjs) → anotar o fim; a conclusão é lida na volta
 * seguinte, pela prontidão — o mesmo leitor de evidência do portão.
 *
 * O APPLY só sai quando, além do decidirLote ter dito APLICAR:
 *   - o lote é `aplicarSozinho: true` (D-2 do sócio; senão PARA com "apply
 *     manual pendente" e o disparo pronto na evidência);
 *   - a trava de texto passa no SQL dos arquivos que o run vai aplicar, lidos
 *     no topo do ramo (o commit que o run roda);
 *   - nenhum apply desses arquivos já foi disparado nesta execução (diário):
 *     apply nunca se repete, nem quando a prova volta a pedir.
 *
 * O QUE DEVOLVE ({ estado, ref, motivo?, detalhe?, passo?, evidencia?, passos }):
 *   PRONTA    a prontidão do banco diz pronto E as functions publicáveis do
 *             SHA estão no ar com o código e o verify_jwt da release
 *             (conferidas, nunca só o banco); `passos` = o que rodou;
 *   PAUSA_POS_CANARIO  banco pronto, as functions com prova de boot saíram e
 *             foram provadas, e `manuais` lista as sem chamada inofensiva
 *             (motivo SEM_PROVA_DE_BOOT): um humano publica e prova;
 *   RECUSADA  LOJA_DE_TESTE (Almeida, Brand Meliz, Space): nada é lido;
 *   PARADA    a loja parou, e só um humano a destrava. `motivo`:
 *     RESOLVER_A_MAO   o diário tem disparo INCERTO/LIMITE ou caído sem id;
 *     FALHA_ANTERIOR   o diário tem run desta loja que falhou ou foi recusado
 *                      (D-1: falha não repete sozinha);
 *     (os dois se destravam pelo `orquestrar-release.mjs --resolver <id>`, que
 *     o detalhe traz com o id; o que ele prova que não rodou — nao-rodou,
 *     falhou-corrigido — sai do diário que esta loja lê: semEfeito)
 *     PORTAO_PAROU     o portão não dá comando (prova contrária, diagnóstico
 *                      com o dono, topo diferente da release, sem topo…);
 *     BACKFILL_MANUAL  o próximo passo grava o ledger: fora desta corrente;
 *     BANCO_NAO_PRONTO o banco não está pronto e não há passo (ledger não
 *                      lido, migration sem lote declarado…);
 *     LEITURA_FALHOU   a prontidão lançou;
 *     APPLY_MANUAL / TRAVA_DE_TEXTO / REAPLICAR   as travas do apply acima;
 *     RUN_ALHEIO       a prova lida depois do conferir não é a do run que
 *                      esta loja disparou (ou o run lido é outro);
 *     RAMO_ANDOU       o run nasceu noutro commit que o topo da release;
 *     DISPARO_INCERTO / DISPARO_RECUSADO / LIMITE   o dispatch (disparar.mjs);
 *     RUN_FALHOU / PRAZO / RUN_INCERTO   a espera (esperar.mjs);
 *     SEM_PROGRESSO    o mesmo conferir voltaria sem apply no meio, ou a
 *                      corrente passou do número de passos que ela pode ter;
 *     DIARIO_RECUSOU   o diário não aceitou anotar o disparo;
 *     FROTA_PAROU      `deveParar()` (a janela do frota.mjs fechou): o passo
 *                      em curso terminou e o próximo disparo não saiu (a
 *                      pergunta se faz antes da vez e de novo depois dela,
 *                      antes de anotar a intenção: o que esperava na fila
 *                      não deixa registro — só a 2ª tentativa, já anotada,
 *                      fecha no diário como NAO_SAIU) — a
 *                      exceção são os conferir depois de um apply desta loja,
 *                      até a ficha "a" do lote aplicado (nenhum apply sem a
 *                      prova dele; o apply vem do diário, inclusive de uma
 *                      execução anterior).
 *   `passo` = { etapa, consulta, nota } do passo do portão (ou null);
 *   `evidencia` = o que sustenta a parada (run, conclusão, achados…).
 *
 * RETOMADA: antes de ler o banco, o diário. Run desta loja em voo é ESPERADO
 * (o mesmo id; nunca se dispara de novo); INCERTO/LIMITE sem resolução ou
 * disparo caído sem id PARA em "resolver à mão"; run que falhou PARA.
 *
 * FUNCTIONS (tarefa 11): SÓ depois do banco PRONTO, o functions.mjs lê o
 * que ESTA loja tem no ar e publica as publicáveis do SHA que não estão como
 * a release (o "anterior" é por loja: a que parou numa release recebe as
 * functions dela na seguinte) — no canário (`loja.canario` true, ou sem a
 * marca), uma por disparo; na loja comum (`canario: false`), as com prova
 * num disparo só e as do login uma por vez (01/12/2026) — cada uma com o verify_jwt do
 * config.toml conferido no ar, a version anotada no diário (a âncora da
 * retomada), o código no ar conferido e a prova de boot (prova-de-boot.mjs);
 * qualquer problema PARA com `function` e `comandoDeVolta` (nunca
 * executado). Motivos dessa parte: FORA_DO_CANAL, TOPO_DIFERENTE,
 * NAO_PUBLICADA, VERIFY_JWT, CODIGO_DIFERENTE,
 * FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO, LEITURA_FALHOU e os da prova (BOOT,
 * GATEWAY, SEGREDO_AUSENTE…). Os passos do
 * portão de functions continuam sem ser olhados: a corrente do banco só
 * dispara os dois workflows do banco (WORKFLOWS_DA_LOJA). Nada aqui promove
 * ou faz deploy do front. As leituras (`deps`) são as do portão; cada volta
 * passa um `agora` novo, e é isso que renova as janelas de runs que o leitor
 * real guarda em cache.
 */

import {
  ehLojaDeTeste,
  loteAplicaSozinho,
  normalizarSqlDaTrava,
  passosDeConserto,
  prontidaoDaLoja,
  travaDeTextoDoLote,
} from "../publicar-release.mjs";
import { COMOS_DO_RESOLVER, semEfeito } from "./diario.mjs";
import { dispararRun } from "./disparar.mjs";
import { criarDisjuntor, esperarRun } from "./esperar.mjs";
import { functionsForaDoCanal, publicarFunctionsDaLoja } from "./functions.mjs";

/** Os únicos workflows que a corrente do banco de uma loja dispara. */
export const WORKFLOWS_DA_LOJA = Object.freeze([
  "conferir-banco-da-loja.yml",
  "aplicar-migrations.yml",
]);
/**
 * O orçamento de passos de um TRECHO da corrente (do começo, ou de um apply,
 * até o apply seguinte), por lote pendente no início do trecho. Todo apply no
 * banco vence a evidência de TODOS os lotes anteriores (regra do portão), e o
 * lote k custa a(neg), b, apply e k fichas "a" refeitas: a corrente inteira é
 * 3n + n(n+1)/2, quadrática. Por trecho, porém, é pouco: as fichas "a" a
 * refazer (uma por lote) mais a, b e apply do lote seguinte — no máximo m + 3
 * para m lotes pendentes. O orçamento recomeça depois de cada apply; a conta
 * total continua finita porque o mesmo apply nunca se repete (REAPLICAR) e o
 * mesmo conferir não volta sem apply no meio.
 */
export const PASSOS_POR_LOTE = 5;

const RE_REF = /^[a-z]{20}$/;
const RE_SHA = /^[0-9a-f]{40}$/;
const ETAPAS_QUE_DISPARAM = new Set(["conferir", "aplicar"]);
const FINS_QUE_PARAM = new Set(["FALHOU", "RECUSADO"]);
/** A etapa do passo de conserto → a etapa (o prazo) do esperarRun. */
const ESPERA_DA_ETAPA = new Map([
  ["conferir", "conferir"],
  ["backfill", "conferir"],
  ["aplicar", "aplicar"],
  ["publicar-functions", "functions"],
  ["functions", "functions"],
]);

/** A loja (ou o canal dela) é uma das lojas de teste? Mesma regra do inventário. */
function lojaDeTeste(loja, canal) {
  return [
    loja.projeto,
    loja.apelido,
    loja.titulo,
    canal?.nome,
    canal?.migrations,
  ]
    .map((n) => String(n ?? "").replace(/[-_.]+/g, " "))
    .some((n) => ehLojaDeTeste(n));
}

const arquivosDoApply = (inputs) =>
  String(inputs?.migracoes ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);

const RE_MIGRATION_DO_TOPO = /^(\d{13,14})_[^/]+\.sql$/;

/**
 * As migrations do `topo` de versão MENOR que a maior do lote, para a trava
 * de texto perguntar se uma SECURITY DEFINER de CREATE OR REPLACE já existia:
 * [{ arquivo, sql }] lidos NO SHA do topo (o mesmo de onde sai o SQL do
 * lote), nunca da pasta local — uma migration local não juntada liberaria o
 * que o topo não tem. Só lê quando o lote tem SECURITY DEFINER; leitura que
 * falha → null, e a trava trata null como "não sei" (exige o REVOKE).
 */
async function migrationsAnterioresNoTopo(deps, topo, textos) {
  const temDefiner = textos.some((t) =>
    /\bSECURITY\s+DEFINER\b/i.test(normalizarSqlDaTrava(t.sql).texto ?? ""),
  );
  if (!temDefiner) return null;
  const versoes = textos
    .map((t) => RE_MIGRATION_DO_TOPO.exec(t.arquivo)?.[1])
    .filter(Boolean)
    .sort();
  const maior = versoes.at(-1);
  if (!maior) return null;
  try {
    const nomes = await deps.listarMigrationsNoSha(topo);
    if (!Array.isArray(nomes)) return null;
    const disco = [];
    for (const arquivo of nomes) {
      const v = RE_MIGRATION_DO_TOPO.exec(arquivo)?.[1];
      if (!v || v >= maior) continue;
      const sql = await deps.lerArquivoNoSha(
        topo,
        `supabase/migrations/${arquivo}`,
      );
      if (typeof sql !== "string") return null;
      disco.push({ arquivo, sql });
    }
    return disco;
  } catch {
    return null;
  }
}

function exigir(condicao, mensagem) {
  if (!condicao) throw new Error(`atualizarBancoDaLoja: ${mensagem}`);
}

/**
 * Leva o banco da `loja` até a release, e depois as functions. `release` =
 * { sha, canais, contexto, functions, shaAnterior } (contexto =
 * contextoDaRelease; functions = os nomes de functionsDaRelease, a lista da
 * FROTA, [] = nenhuma — só decide a trava FORA_DO_CANAL: o que cada loja
 * publica sai do que ela tem no ar; shaAnterior = o SHA de onde o comando de
 * volta republica); `deps` = as leituras do portão (com function: também
 * listarFuncoes, que traz version/updated_at, baixarFuncao e
 * lerArquivoNoSha); `provaDeBoot` = { chamar, lerLogs?, esperaDosLogsMs? }
 * (prova-de-boot.mjs; exigido quando há function); `diario` =
 * abrirDiario().diario; `api`/`ritmo`/`repo` vão ao dispararRun; `lerRun`/
 * `disjuntor` ao esperarRun; `relogio` = { agora(), dormir(ms) }. Uso errado
 * lança antes de qualquer leitura.
 */
export async function atualizarBancoDaLoja({
  loja,
  canal,
  release,
  deps,
  provaDeBoot,
  diario,
  api,
  ritmo,
  lerRun,
  relogio,
  disjuntor = criarDisjuntor(),
  repo,
  deveParar = () => false,
  // o portão de passos de conserto (publicar-release.mjs); só o teste troca:
  // sem passar nada vale o import, e a produção não muda
  passosDeConserto: passosDoPortao = passosDeConserto,
}) {
  exigir(RE_REF.test(String(loja?.ref)), `ref inválido ${loja?.ref}`);
  exigir(
    canal !== null && typeof canal === "object" && canal.migrations,
    "canal sem migrations",
  );
  exigir(RE_SHA.test(String(release?.sha)), "release sem sha");
  exigir(release?.canais && release?.contexto, "release sem canais/contexto");
  // a lista vem SEMPRE explícita: esquecê-la não pode virar "nenhuma function"
  exigir(
    Array.isArray(release?.functions),
    "release sem a lista de functions ([] = nenhuma)",
  );
  // functions: as da lista da frota, ou qualquer publicável do canal no SHA
  // (cada loja publica o que ELA não tem no ar como a release), ou as fora do
  // canal que se conferem no ar (R2: nunca PRONTA com uma delas velha)
  const publicaveis = new Set(canal.functionsPublicaveis ?? []);
  if (
    release.functions.length ||
    (release.contexto.funcoesDoSha ?? []).some((n) => publicaveis.has(n)) ||
    functionsForaDoCanal({ canal, release }).length
  ) {
    exigir(RE_SHA.test(String(release.shaAnterior)), "release sem shaAnterior");
    // a chamada é obrigatória; os logs, opcionais (a resposta é a prova)
    exigir(
      typeof provaDeBoot?.chamar === "function" &&
        (provaDeBoot.lerLogs === undefined ||
          typeof provaDeBoot.lerLogs === "function") &&
        (provaDeBoot.listarSegredos === undefined ||
          typeof provaDeBoot.listarSegredos === "function"),
      "sem provaDeBoot (chamar; lerLogs e listarSegredos, se vierem, são funções)",
    );
    exigir(typeof deps?.listarFuncoes === "function", "sem deps.listarFuncoes");
    exigir(typeof deps?.baixarFuncao === "function", "sem deps.baixarFuncao");
    exigir(
      typeof deps?.lerArquivoNoSha === "function",
      "sem deps.lerArquivoNoSha",
    );
    exigir(
      typeof diario?.anotarPublicacao === "function",
      "diário sem anotarPublicacao",
    );
  }
  exigir(typeof diario?.anotarDisparo === "function", "sem diário");
  exigir(typeof api === "function", "sem api");
  exigir(typeof lerRun === "function", "sem lerRun");
  exigir(typeof relogio?.agora === "function", "sem relógio");
  exigir(typeof deveParar === "function", "deveParar precisa ser uma função");
  exigir(
    typeof passosDoPortao === "function",
    "passosDeConserto precisa ser uma função",
  );
  const ref = loja.ref;
  const { sha, canais, contexto } = release;
  const passos = [];

  if (lojaDeTeste(loja, canal))
    return {
      estado: "RECUSADA",
      ref,
      motivo: "LOJA_DE_TESTE",
      detalhe: `${loja.titulo ?? ref} é loja de teste (Almeida, Brand Meliz, Space): não entra em nada automático`,
      passos,
    };

  const parar = (motivo, detalhe, { passo = null, evidencia = {} } = {}) => ({
    estado: "PARADA",
    ref,
    motivo,
    detalhe,
    passo: passo
      ? { etapa: passo.etapa, consulta: passo.consulta, nota: passo.nota }
      : null,
    evidencia,
    passos,
  });
  // O que não deixou efeito (NAO_SAIU, ou um humano provou pelo --resolver
  // que não rodou / que falhou e refaz) sai daqui: não é apply feito
  // (REAPLICAR), nem falha anterior, nem apply a provar.
  const doDiario = () =>
    // eslint-disable-next-line security/detect-object-injection -- `ref` passou por RE_REF (20 letras) no começo.
    (diario.estado().lojas?.[ref]?.disparos ?? []).filter((d) => !semEfeito(d));
  /** O projeto (input) de um disparo do diário; sem ele o aviso vale para o workflow inteiro. */
  const projetoDoDisparo = (id) =>
    // eslint-disable-next-line security/detect-object-injection -- `ref` passou por RE_REF (20 letras) no começo.
    (diario.estado().lojas?.[ref]?.disparos ?? []).find((d) => d.id === id)
      ?.inputs?.projeto;
  /** O comando que destrava o disparo `id` (só anota no diário; nada dispara). */
  const comoResolver = (id) =>
    `node scripts/frota/orquestrar-release.mjs --resolver ${id} --como-foi <${COMOS_DO_RESOLVER.join("|")}> --motivo "<o que foi conferido no Actions>" --sha ${sha} --saida "<a pasta desta execução>"`;

  /**
   * Avisa o leitor da lista de runs do GitHub (deps.invalidarRuns, a lista
   * compartilhada entre as lojas) de que o robô acabou de criar ou de terminar
   * um run deste workflow e projeto: a lista lida antes disso não vale mais para
   * quem pergunta por ele (a próxima volta tem de ver o run, e um apply novo
   * nunca pode ficar de fora da prova). Sem o projeto, vale para o workflow
   * inteiro. Dublês sem leitor compartilhado não têm o que avisar.
   */
  const avisarOLeitorDeRuns = (workflow, projeto) =>
    deps?.invalidarRuns?.({ workflow, projeto });

  /** Espera o run `runId` do disparo `id` do diário e anota o fim. */
  const esperarEAnotar = async (
    id,
    runId,
    etapa,
    { workflow, projeto } = {},
  ) => {
    let w;
    try {
      w = await esperarRun({
        id: runId,
        etapa,
        lerRun,
        relogio,
        disjuntor,
      });
    } finally {
      avisarOLeitorDeRuns(workflow, projeto);
    }
    diario.anotarFim(id, {
      estado: w.estado,
      motivo: w.motivo ?? null,
      conclusao: w.conclusao ?? null,
    });
    return w;
  };
  const pararPelaEspera = (w, passo, runId) =>
    parar(
      w.estado === "FALHOU"
        ? "RUN_FALHOU"
        : w.motivo === "PRAZO"
          ? "PRAZO"
          : w.motivo === "OUTRO_RUN"
            ? "RUN_ALHEIO"
            : "RUN_INCERTO",
      `o run ${runId} (${passo.etapa}) terminou ${w.estado}${w.motivo ? `/${w.motivo}` : ""}${w.conclusao ? ` (${w.conclusao})` : ""}: a loja para e nada se repete sozinho`,
      {
        passo,
        evidencia: {
          runId,
          estado: w.estado,
          motivo: w.motivo ?? null,
          conclusao: w.conclusao ?? null,
          url: w.run?.url ?? null,
        },
      },
    );

  /**
   * A FROTA PAROU (deveParar, a janela do frota.mjs): o passo em curso
   * terminou; o próximo disparo não sai. A exceção: depois de um apply desta
   * loja, os conferir (só leitura) seguem até a ficha "a" do lote aplicado —
   * nenhum apply fica sem a prova dele.
   */
  let aProvarDepoisDoApply = null;
  const frotaParou = (passo) =>
    deveParar() &&
    !(aProvarDepoisDoApply !== null && passo.etapa === "conferir");

  // ---------------------------------------------------------- retomada
  const pendentes = diario.pendentes().filter((p) => p.loja === ref);
  const aMao = pendentes.filter((p) => p.oQueFazer !== "ESPERAR");
  if (aMao.length)
    return parar(
      "RESOLVER_A_MAO",
      `o diário tem disparo desta loja sem desfecho provado (${aMao.map((p) => `${p.id} ${p.workflow} ${p.oQueFazer}${p.resultado ? ` ${p.resultado.estado}/${p.resultado.motivo ?? "-"}` : ""}`).join("; ")}): um run pode ter nascido — resolver à mão antes de qualquer disparo: conferir o Actions e anotar como foi (rodar a frota de novo sem resolver só repete esta parada): ${aMao.map((p) => comoResolver(p.id)).join(" ; ")}`,
      { evidencia: { pendentes: aMao, resolver: aMao.map((p) => p.id) } },
    );
  // a falha que um humano já resolveu (--resolver) não para mais
  const falhou = doDiario().find(
    (d) =>
      d.situacao === "TERMINOU" &&
      FINS_QUE_PARAM.has(d.resultado?.estado) &&
      !d.resolucao,
  );
  if (falhou)
    return parar(
      "FALHA_ANTERIOR",
      `o disparo ${falhou.id} (${falhou.workflow}, run ${falhou.runId ?? "sem id"}) terminou ${falhou.resultado.estado} nesta execução: falha não repete sozinha — ver o erro, consertar e resolver (rodar a frota de novo sem resolver só repete esta parada): ${comoResolver(falhou.id)}`,
      { evidencia: { disparo: falhou, resolver: [falhou.id] } },
    );
  for (const p of pendentes) {
    const passo = { etapa: p.etapa, consulta: p.consulta, nota: "retomada" };
    if (!ESPERA_DA_ETAPA.has(p.etapa))
      return parar(
        "RESOLVER_A_MAO",
        `o diário tem o run ${p.runId} em voo numa etapa que esta loja não sabe esperar (${p.etapa}): resolver à mão`,
        { passo, evidencia: { pendentes: [p] } },
      );
    const w = await esperarEAnotar(
      p.id,
      p.runId,
      ESPERA_DA_ETAPA.get(p.etapa),
      { workflow: p.workflow, projeto: projetoDoDisparo(p.id) },
    );
    passos.push({
      etapa: p.etapa,
      consulta: p.consulta,
      workflow: p.workflow,
      runId: p.runId,
      estado: w.estado,
      retomado: true,
    });
    if (w.estado !== "SUCESSO") return pararPelaEspera(w, passo, p.runId);
  }
  // O apply desta loja cuja ficha "a" ainda não foi provada vem do DIÁRIO
  // (já com os runs da retomada terminados): o último apply SUCESSO sem um
  // conferir SUCESSO da mesma consulta depois dele — também o de uma
  // execução anterior cujo conferir caiu em LIMITE/INCERTO.
  for (const d of doDiario()) {
    if (d.situacao !== "TERMINOU" || d.resultado?.estado !== "SUCESSO")
      continue;
    if (d.workflow === "aplicar-migrations.yml")
      aProvarDepoisDoApply = d.consulta;
    else if (
      d.workflow === "conferir-banco-da-loja.yml" &&
      d.consulta === aProvarDepoisDoApply
    )
      aProvarDepoisDoApply = null;
  }

  // ------------------------------------------------------- um disparo
  /** Anota, dispara, espera. Devolve { runId, id } (id = o do diário) ou { parada }. */
  const disparar = async (passo, disparo) => {
    if (frotaParou(passo))
      return {
        parada: parar(
          "FROTA_PAROU",
          `a frota parou (outra loja parou ou a janela fechou): o passo em curso terminou e o próximo (${passo.etapa} ${disparo.workflow}) não sai — rodar a frota de novo continua daqui`,
          { passo },
        ),
        naoDisparou: true,
      };
    // A INTENÇÃO vai ao diário DEPOIS da vez no ritmo (até uma hora com a
    // cota esgotada), logo antes do POST (antesDoPost): o Ctrl+C na fila não
    // deixa um DISPARANDO falso, que pararia a loja em "resolver à mão" sem
    // run nenhum. A frota pode ter parado na fila: a pergunta vem antes.
    let id = null;
    let recusaDoDiario = null;
    const antesDoPost = () => {
      if (frotaParou(passo)) return true;
      if (id !== null) return false; // a 2ª tentativa (limite primário)
      try {
        id = diario.anotarDisparo(ref, {
          etapa: passo.etapa,
          consulta: disparo.inputs.consulta ?? passo.consulta,
          disparo,
        });
        return false;
      } catch (e) {
        recusaDoDiario = e;
        return true; // sem a intenção no disco, o POST não sai
      }
    };
    let d;
    try {
      d = await dispararRun({
        disparo,
        api,
        relogio,
        ritmo,
        repo,
        antesDoPost,
      });
    } catch (e) {
      // sem intenção anotada: o uso errado lançou antes de qualquer chamada;
      // com ela, lançou no POST ou depois — um run pode ter nascido
      if (id === null)
        return {
          parada: parar("DISPARO_RECUSADO", String(e?.message ?? e), { passo }),
        };
      diario.anotarFim(id, { estado: "INCERTO", motivo: "ERRO_INESPERADO" });
      return {
        parada: parar("DISPARO_INCERTO", String(e?.message ?? e), { passo }),
      };
    } finally {
      // com resposta ou com erro, o run pode ter nascido (o POST saiu): a
      // lista de runs lida antes não o tem
      avisarOLeitorDeRuns(disparo.workflow, disparo.inputs?.projeto);
    }
    if (recusaDoDiario)
      return {
        parada: parar(
          "DIARIO_RECUSOU",
          String(recusaDoDiario?.message ?? recusaDoDiario),
          { passo },
        ),
      };
    if (d.estado === "NAO_SAIU") {
      // nada foi chamado: sem intenção anotada (1ª tentativa) não há o que
      // fechar; anotada (a 2ª, depois do limite), fecha com o estado próprio
      // (não é falha nem incerteza — a próxima execução dispara de novo)
      if (id !== null)
        diario.anotarFim(id, { estado: "NAO_SAIU", motivo: d.motivo ?? null });
      return {
        parada: parar(
          "FROTA_PAROU",
          `a frota parou enquanto ${disparo.workflow} esperava a vez no ritmo: o disparo não saiu — rodar a frota de novo continua daqui`,
          { passo },
        ),
        naoDisparou: true,
      };
    }
    if (Number.isSafeInteger(d.runId) && d.runId > 0)
      diario.anotarRun(id, d.runId);
    const registro = {
      etapa: passo.etapa,
      consulta: disparo.inputs.consulta ?? passo.consulta,
      workflow: disparo.workflow,
      runId: d.runId,
    };
    if (d.estado !== "DISPARADO") {
      diario.anotarFim(id, { estado: d.estado, motivo: d.motivo ?? null });
      passos.push({ ...registro, estado: d.estado });
      const motivo =
        d.estado === "INCERTO"
          ? ["RUN_ALHEIO", "RAMO_ANDOU"].includes(d.motivo)
            ? d.motivo
            : "DISPARO_INCERTO"
          : d.estado === "RECUSADO"
            ? "DISPARO_RECUSADO"
            : "LIMITE";
      return {
        parada: parar(
          motivo,
          `o dispatch de ${disparo.workflow} deu ${d.estado}${d.motivo ? `/${d.motivo}` : ""}: ${d.detalhe ?? ""}`.trim(),
          {
            passo,
            evidencia: {
              estado: d.estado,
              motivo: d.motivo ?? null,
              runId: d.runId,
              http: d.http ?? null,
              esperarMs: d.esperarMs ?? null,
            },
          },
        ),
      };
    }
    const w = await esperarEAnotar(
      id,
      d.runId,
      ESPERA_DA_ETAPA.get(passo.etapa) ?? passo.etapa,
      { workflow: disparo.workflow, projeto: disparo.inputs?.projeto },
    );
    passos.push({ ...registro, estado: w.estado });
    if (w.estado !== "SUCESSO")
      return { parada: pararPelaEspera(w, passo, d.runId) };
    return { runId: d.runId, id };
  };

  // ---------------------------------------------------------- a corrente
  const conferidosDesdeOApply = new Set();
  let provaConferida = null; // { consulta, runId } do último conferir da ficha "a"
  let limite = null;
  for (let volta = 0; ; volta++) {
    let pront;
    try {
      pront = await prontidaoDaLoja(loja, canal, {
        sha,
        deps,
        requeridas: contexto.requeridas,
        funcoesDoSha: contexto.funcoesDoSha,
        verifyJwt: contexto.verifyJwt,
        canais,
        agora: relogio.agora(),
        topo: contexto.topo,
        partes: ["banco"],
      });
    } catch (e) {
      return parar(
        "LEITURA_FALHOU",
        `a prontidão do banco não foi lida: ${String(e?.message ?? e)}`,
      );
    }
    // A prova que esta loja acabou de conferir tem de ser a do run dela: outro
    // run com o mesmo título, mais novo, decidiria no lugar dele.
    if (provaConferida) {
      const l = pront.lotes.find((x) => x.consulta === provaConferida.consulta);
      const lido = l?.prova?.run?.databaseId ?? null;
      if (l && lido !== provaConferida.runId)
        return parar(
          "RUN_ALHEIO",
          `a ficha ${provaConferida.consulta} lida depois do conferir é do run ${lido ?? "nenhum"}, não do run ${provaConferida.runId} que esta loja disparou`,
          {
            evidencia: {
              runDisparado: provaConferida.runId,
              runLido: lido,
              prova: l.prova,
            },
          },
        );
      provaConferida = null;
    }
    if (pront.bancoPronto) {
      // banco → functions: só agora, e uma por vez
      const parada = await publicarFunctionsDaLoja({
        loja,
        canal,
        release,
        deps,
        provaDeBoot,
        diario,
        relogio,
        disparar,
        parar,
        passos,
      });
      return parada ?? { estado: "PRONTA", ref, passos };
    }

    const doBanco = passosDoPortao(
      loja,
      pront,
      canal,
      contexto.ctxConserto,
    ).filter((p) => p.parte !== "functions");
    if (!doBanco.length)
      return parar(
        "BANCO_NAO_PRONTO",
        `o banco não está pronto e o portão não dá passo: ${pront.problemas.join("; ") || "(sem problema descrito)"}`,
        { evidencia: { problemas: pront.problemas } },
      );
    // qualquer passo sem disparo (ou que grava o ledger) para a loja inteira
    const travado = doBanco.find((p) => !ETAPAS_QUE_DISPARAM.has(p.etapa));
    if (travado)
      return parar(
        travado.etapa === "backfill" ? "BACKFILL_MANUAL" : "PORTAO_PAROU",
        travado.nota,
        {
          passo: travado,
          evidencia: {
            problemas: pront.problemas,
            disparos: travado.disparos,
          },
        },
      );
    // o orçamento deste trecho (até o próximo apply), pelos lotes pendentes agora
    limite ??=
      volta +
      PASSOS_POR_LOTE *
        Math.max(1, new Set(doBanco.map((p) => p.consulta)).size);
    if (volta >= limite)
      return parar(
        "SEM_PROGRESSO",
        `${volta} passos e o banco ainda não está pronto: a corrente não anda`,
        { passo: doBanco[0], evidencia: { problemas: pront.problemas } },
      );

    const passo = doBanco[0];
    const fora = passo.disparos.find(
      (d) =>
        !WORKFLOWS_DA_LOJA.includes(d.workflow) ||
        Object.hasOwn(d.inputs, "gravar_ledger"),
    );
    if (fora)
      return parar(
        "PORTAO_PAROU",
        `passo ${passo.etapa} com disparo fora da corrente do banco (${fora.workflow})`,
        { passo, evidencia: { disparos: passo.disparos } },
      );

    if (passo.etapa === "aplicar") {
      const [disparo] = passo.disparos;
      const arquivos = arquivosDoApply(disparo.inputs);
      // apply nunca se repete: nem o mesmo arquivo em outro apply desta execução
      // (o que NAO_SAIU nunca chegou à API: não é apply feito)
      const repetido = doDiario().find(
        (d) =>
          d.workflow === "aplicar-migrations.yml" &&
          d.resultado?.estado !== "NAO_SAIU" &&
          arquivosDoApply(d.inputs).some((a) => arquivos.includes(a)),
      );
      if (repetido)
        return parar(
          "REAPLICAR",
          `o portão pede aplicar ${arquivos.join(", ")} de novo, mas o disparo ${repetido.id} (run ${repetido.runId ?? "sem id"}, ${repetido.resultado?.estado ?? repetido.situacao}) já aplicou nesta execução: apply nunca se repete — diagnóstico com o dono`,
          { passo, evidencia: { disparo: repetido } },
        );
      const lote = pront.lotes.find((l) => l.consulta === passo.consulta);
      if (!lote || !loteAplicaSozinho(lote.lote))
        return parar(
          "APPLY_MANUAL",
          `apply manual pendente: o lote ${passo.consulta} não é aplicarSozinho (D-2) — as fichas já provam o lote ausente; o disparo vai na evidência para um humano rodar`,
          { passo, evidencia: { disparos: passo.disparos } },
        );
      const textos = [];
      for (const arquivo of arquivos) {
        const sql = await deps.lerArquivoNoSha(
          contexto.topo,
          `supabase/migrations/${arquivo}`,
        );
        if (typeof sql !== "string")
          return parar(
            "TRAVA_DE_TEXTO",
            `o SQL de ${arquivo} não foi lido no topo ${contexto.topo}: sem ler, a trava de texto não libera o apply`,
            { passo, evidencia: { arquivo } },
          );
        textos.push({ arquivo, sql });
      }
      const disco = await migrationsAnterioresNoTopo(
        deps,
        contexto.topo,
        textos,
      );
      const trava = travaDeTextoDoLote(textos, {
        lerMigrationsDoDisco: () => disco,
      });
      if (!trava.ok)
        return parar(
          "TRAVA_DE_TEXTO",
          `a trava de texto recusa o apply automático do lote ${passo.consulta}: ${trava.achados.map((a) => `${a.arquivo} linha ${a.linha} (${a.termo})`).join("; ")} — esse lote se aplica à mão`,
          { passo, evidencia: { achados: trava.achados } },
        );
      const r = await disparar(passo, disparo);
      if (r.parada) return r.parada;
      aProvarDepoisDoApply = passo.consulta;
      conferidosDesdeOApply.clear();
      // o apply venceu as fichas de todos os lotes anteriores: orçamento novo
      limite = null;
      continue;
    }

    // conferir: só leitura, um disparo por consulta, em série
    for (const disparo of passo.disparos) {
      const chave = JSON.stringify([disparo.workflow, disparo.inputs]);
      if (conferidosDesdeOApply.has(chave))
        return parar(
          "SEM_PROGRESSO",
          `o portão pede ${disparo.inputs.consulta} de novo sem nenhum apply desde o último: a ficha não anda`,
          { passo, evidencia: { disparos: passo.disparos } },
        );
      conferidosDesdeOApply.add(chave);
      const r = await disparar(passo, disparo);
      if (r.parada) return r.parada;
      if (disparo.inputs.consulta === passo.consulta)
        provaConferida = { consulta: passo.consulta, runId: r.runId };
      if (disparo.inputs.consulta === aProvarDepoisDoApply)
        aProvarDepoisDoApply = null;
    }
  }
}
