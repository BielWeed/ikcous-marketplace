/**
 * ensaio-do-job.mjs — o ensaio que o job da frota monta sozinho, SEM a Vercel
 * (01/12/2026, tarefa T6f da SPEC-T6-FROTA-NO-JOB-01-12, D2 e D5, com a
 * decisão da hub de 01/12 sobre "só a loja que não responde fica de fora").
 *
 * O QUE É: o `ensaiar()` que `atualizarFrota` chama antes de tocar em loja. No
 * PC ele é o `publicarRelease` sem --promover; no job não há token da Vercel,
 * então o ensaio é montado aqui, com a forma do retorno do publicarRelease
 * ({ codigo, bloqueios, lojas, lojasForaDoAr }) para o `avaliarEnsaio` ler sem
 * mudar nada. Montagem PURA: não lê arquivo, não faz rede, não muda a entrada.
 *
 * ENTRADAS (todas já lidas por quem chama; a T6v as monta):
 *   sondagem            o retorno de inventariar(politica, { pedirVercel: false })
 *                       ({ sondas, ... }); só `sondas` é lido;
 *   politica            scripts/frota/politica.json;
 *   canais              scripts/frota/canais-de-backend.json (lerCanais);
 *   inventario          o do job, formato da T6d ({ lojas, canario, ... }):
 *                       `lojas` = o que o job leva, `canario` = o REF do
 *                       canário (fica fora de `lojas`);
 *   sha, shaAnterior    a release e o `sha_anterior` do disparo (40 hex);
 *   problemasDoContexto os `problemas` do contextoDaRelease ([{ alvo, motivo }],
 *                       p. ex. o topo do ramo não lido).
 *
 * SAÍDA: { ensaio, chavesPublicas, lojasDeFora }.
 *   ensaio           o objeto acima. É o que vai ao `avaliarEnsaio`;
 *   chavesPublicas   ref → chave que a vitrine serve (só as válidas, só das
 *                    lojas que passaram), FORA do ensaio como no PC: o ensaio
 *                    vai para o relatório e para o JSON, a chave não;
 *   lojasDeFora      [{ ref, alvo, motivo }]: as lojas do job que NÃO
 *                    responderam a este ensaio e por isso não abrem nesta
 *                    execução (não sondada, endereço que não serve a loja,
 *                    sondagem ilegível, banco fora do ar, sem endereço, sem
 *                    chave pública válida). A T6v TEM de listá-las no resumo
 *                    para o humano ver: "fora" não é "pronta". Loja
 *                    adormecida/encerrada POR DECISÃO (o porteiro provou) não
 *                    entra aqui: é `lojasForaDoAr`, como no PC.
 *
 * COMO A LOJA DE FORA APARECE PARA O `avaliarEnsaio` (decisão da hub): usa-se
 * o campo `ensaio.lojasForaDoAr`, que já existe na forma do publicarRelease e
 * é a única saída que o `avaliarEnsaio` lê para "esta loja não recebe": a loja
 * de fora vira `{ ref, estado: "FORA_DO_ENSAIO", dominios, motivo }` ali, NÃO
 * entra em `ensaio.lojas` e NÃO gera bloqueio. A `atualizarFrota` a marca
 * FORA_DO_AR e não a abre. (O texto genérico "fora do ar por decisão" que ela
 * escreve nesse caso é da frota.mjs; o motivo de verdade está em
 * `lojasDeFora`, e o resumo da T6v deve usá-lo.)
 *
 * O QUE CONTINUA BLOQUEIO GLOBAL (sem `origem`: o `avaliarEnsaio` só aceita
 * bloqueio de prontidão de loja do inventário, com `origem: "prontidao"`, e
 * este ensaio NUNCA traz prontidão — cada loja lê a sua pela loja.mjs): o
 * canário é a prova de tudo, então
 *   - canário fora do ar, sem sondagem, com problema de sondagem, servindo 2
 *     SHAs (ou nenhum), já na versão nova, ou servindo um SHA diferente do
 *     `sha_anterior` informado;
 *   - o inventário sem o ref do canário;
 *   - o que o contexto da release trouxe (`problemasDoContexto`);
 *   - a GUARDA SISTÊMICA: (a) o job tem N >= 1 lojas e NENHUMA respondeu (todas
 *     em `lojasDeFora`); ou (b) `lojasDeFora.length` ultrapassa o teto
 *     sistêmico (coerente com a política de quarentena: `max(tetoDeLojas,
 *     ceil(tetoPercentual % das lojas ativas do job))`, sempre ativo mesmo com
 *     `quarentena.ativa: false`; padrão 3 lojas ou 5%). Sem ela, uma queda de
 *     rede ou de sondagem que derrubasse 299 de 300 lojas viraria "PRONTA,
 *     código 0" calada. Job com 0 lojas desde o início não dispara a guarda.
 *     Lojas adormecidas/encerradas por decisão também não contam nem inflam o
 *     denominador: o porteiro respondeu, a loja está parada de propósito.
 *   - entrada torta LANÇA (o `ensaiar` que lança vira ENSAIO_VERMELHO).
 *
 * O QUE NÃO ENTRA, DE PROPÓSITO:
 *   - a Savy, a IKCOUS e qualquer loja fora do inventário do job: a sondagem é
 *     FILTRADA antes de classificar (só os endereços das lojas relevantes e o
 *     que serve o ref delas), loja por loja. A Savy no pior estado não deixa
 *     o ensaio vermelho: o job nunca a toca (fecha o achado do T5);
 *   - "inventário PARCIAL" e "lista da Vercel não lida" (D2): a lista da
 *     Vercel protege o promote do front, que continua no PC com o ensaio
 *     completo; aqui a completude é POR LOJA (de fora, ou guarda sistêmica);
 *   - bloqueio de prontidão (ver acima).
 *
 * D5 — O ENDEREÇO: sem a Vercel, o endereço de cada loja é o
 * `enderecoDeReserva` do canal dela, que tem de estar em
 * politica.json › enderecosDeReserva. Endereço de `enderecosEsperados` NÃO
 * serve: o inventário o ignora (é redirecionamento/manutenção, não loja).
 * `lojasDaOrgSemEndereco` é a conferência de consistência do REPOSITÓRIO
 * contra os arquivos (o teste a roda; hoje a org tem 0 lojas) e continua
 * vermelha quando uma loja da org fica sem endereço; ela não depende da
 * sondagem ao vivo.
 */

import {
  TETO_DE_LOJAS_MAXIMO,
  lojaForaDoAr,
  normalizarQuarentena,
  refDaLojaSondada,
} from "../../conferir-frota.mjs";
import { shaAnteriorDaFrota } from "../../orquestrar-release.mjs";
import { lojasDoInventario } from "../../publicar-release.mjs";
import { tetoDeParadas } from "../disjuntor-geral.mjs";
import { chavePublicaValida } from "../prova-de-boot.mjs";

const RE_SHA = /^[0-9a-f]{40}$/;
/** Os alvos dos bloqueios que o ensaio do PC já usa, para o texto ser o mesmo. */
export const ALVO_DO_SHA_ANTERIOR = "SHA anterior da frota";
export const ALVO_DA_CHAVE = "chave pública da vitrine";
const ALVO_DO_INVENTARIO = "inventário";
/** O `estado` da loja de fora em `ensaio.lojasForaDoAr` (as de decisão trazem adormecida/encerrada). */
export const ESTADO_DE_FORA = "FORA_DO_ENSAIO";

function exigir(condicao, mensagem) {
  if (!condicao) throw new Error(`ensaio-do-job: ${mensagem}`);
}

const ehObjeto = (x) => x !== null && typeof x === "object";

/** O canal do ref, ou null (`Object.hasOwn` recusa `__proto__` e afins). */
function canalDe(canais, ref) {
  const porRef = canais?.canais;
  // eslint-disable-next-line security/detect-object-injection -- `ref` passou por Object.hasOwn antes.
  return ehObjeto(porRef) && Object.hasOwn(porRef, ref) ? porRef[ref] : null;
}

/**
 * O endereço pelo qual esta loja é sondada sem a Vercel (D5): o
 * `enderecoDeReserva` do canal, na reserva da política e fora de
 * `enderecosEsperados`. → { dominio, problema }: um dos dois é null.
 */
export function enderecoDeSondagem(canal, politica) {
  const dominio = canal?.enderecoDeReserva;
  if (typeof dominio !== "string" || dominio === "")
    return {
      dominio: null,
      problema: "o canal não declara enderecoDeReserva (texto)",
    };
  if (!(politica?.enderecosDeReserva ?? []).includes(dominio))
    return {
      dominio: null,
      problema: `${dominio} (enderecoDeReserva do canal) não está em politica.json enderecosDeReserva: o ensaio do job não sonda esse endereço`,
    };
  if ((politica?.enderecosEsperados ?? []).some((e) => e?.dominio === dominio))
    return {
      dominio: null,
      problema: `${dominio} está em politica.json enderecosEsperados (endereço que NÃO é loja): o inventário o ignora, e a loja nunca seria sondada`,
    };
  return { dominio, problema: null };
}

/**
 * D5, a conferência de consistência: toda loja da ORG (assinante com o
 * segredo da org, `orgCentral.segredoDoGitHub`) tem um endereço de sondagem
 * (`enderecoDeSondagem`). → as linhas de problema, uma por loja ([] = ok).
 * Mais larga que o inventário do job de propósito: pega também a loja da org
 * que o inventário recusaria por falta de canal.
 */
export function lojasDaOrgSemEndereco({
  cadastro,
  canais,
  politica,
  orgCentral,
}) {
  const segredo = orgCentral?.segredoDoGitHub;
  // sem o nome, `undefined === undefined` casaria com toda loja sem segredo
  exigir(
    typeof segredo === "string" && segredo !== "",
    "org-central sem segredoDoGitHub (o nome do segredo da org)",
  );
  const problemas = [];
  for (const [nome, l] of Object.entries(cadastro?.lojas ?? {})) {
    if (l?.classe !== "assinante" || l.segredoDoToken !== segredo) continue;
    const { problema } = enderecoDeSondagem(canalDe(canais, l.ref), politica);
    if (problema)
      problemas.push(`${l.projeto ?? nome} (${l.ref}): ${problema}`);
  }
  return problemas;
}

/** O ref que a sonda identifica (loja ativa ou fora do ar por decisão), ou null. */
const refDaSonda = (s) =>
  refDaLojaSondada(s?.ficha) ?? lojaForaDoAr(s)?.ref ?? null;

/**
 * Monta o ensaio do job. Uso errado LANÇA (o `ensaiar` que lança vira
 * ENSAIO_VERMELHO na atualizarFrota): nada aqui vira "verde" por falta de
 * dado.
 */
export function montarEnsaioDoJob({
  sondagem,
  politica,
  canais,
  inventario,
  sha,
  shaAnterior,
  problemasDoContexto = [],
  tetoDeLojas,
  tetoPercentual,
}) {
  exigir(RE_SHA.test(String(sha)), "sha precisa ter 40 hex");
  exigir(
    RE_SHA.test(String(shaAnterior)) && shaAnterior !== sha,
    "shaAnterior precisa ter 40 hex e ser diferente do sha",
  );
  exigir(Array.isArray(sondagem?.sondas), "sem a sondagem (sondas)");
  exigir(
    Array.isArray(politica?.enderecosDeReserva) &&
      Array.isArray(politica?.enderecosEsperados),
    "política sem enderecosDeReserva/enderecosEsperados",
  );
  exigir(ehObjeto(canais?.canais), "sem os canais");
  exigir(
    ehObjeto(inventario) && Array.isArray(inventario.lojas),
    "sem o inventário do job",
  );
  exigir(
    Array.isArray(problemasDoContexto),
    "problemasDoContexto precisa ser uma lista",
  );
  if (tetoDeLojas !== undefined) {
    exigir(
      Number.isInteger(tetoDeLojas) &&
        tetoDeLojas >= 1 &&
        tetoDeLojas <= TETO_DE_LOJAS_MAXIMO,
      `tetoDeLojas precisa ser um inteiro de 1 a ${TETO_DE_LOJAS_MAXIMO}`,
    );
  }
  if (tetoPercentual !== undefined) {
    exigir(
      typeof tetoPercentual === "number" &&
        Number.isFinite(tetoPercentual) &&
        tetoPercentual > 0 &&
        tetoPercentual <= 100,
      "tetoPercentual precisa ser um número maior que 0 e até 100",
    );
  }
  const baseQuarentena = normalizarQuarentena(politica?.quarentena);
  const limites = {
    tetoDeLojas: tetoDeLojas ?? baseQuarentena.tetoDeLojas,
    tetoPercentual: tetoPercentual ?? baseQuarentena.tetoPercentual,
  };

  const canario =
    typeof inventario.canario === "string" ? inventario.canario : null;
  const lojasDoJob = inventario.lojas;
  const bloqueios = [];
  const bloquear = (alvo, motivo) => bloqueios.push({ alvo, motivo });
  const nomeDe = (ref, titulo) => `${titulo ?? ref} (${ref})`;

  // 1. quem importa: o canário e as lojas do job, cada um pelo seu endereço
  const relevantes = new Map();
  if (canario)
    relevantes.set(
      canario,
      enderecoDeSondagem(canalDe(canais, canario), politica),
    );
  for (const l of lojasDoJob)
    relevantes.set(l.ref, enderecoDeSondagem(canalDe(canais, l.ref), politica));

  // 2. a sondagem de CADA um: só o endereço declarado dele e o que serve o ref
  // dele. Assim o que a sondagem diz de errado cai na loja certa (e a Savy, que
  // não está aqui, nunca deixa o ensaio vermelho). A lista da Vercel e a
  // "completude" do inventário são do promote do front, que fica no PC (D2).
  const grupos = new Map([...relevantes.keys()].map((ref) => [ref, []]));
  for (const s of sondagem.sondas) {
    if (!ehObjeto(s)) continue;
    const refDela = refDaSonda(s);
    for (const [ref, endereco] of relevantes)
      if (endereco.dominio === s.dominio || refDela === ref)
        grupos.get(ref).push(s);
  }
  const lerDe = (ref) =>
    lojasDoInventario(
      { sondas: grupos.get(ref), vercel: { ok: true }, completo: true },
      politica,
    );

  for (const p of problemasDoContexto)
    bloquear(
      typeof p?.alvo === "string" ? p.alvo : "contexto da release",
      String(p?.motivo ?? p),
    );

  // 3. o canário: a prova de tudo. O ÚNICO SHA que ele serve é o sha_anterior.
  const lojas = [];
  if (canario === null)
    bloquear(
      ALVO_DO_INVENTARIO,
      "o inventário do job não diz quem é o canário: sem ele não há SHA anterior para conferir",
    );
  else {
    const titulo = canalDe(canais, canario)?.nome;
    const dele = lerDe(canario);
    const eleForaDoAr = dele.foraDoAr.find((l) => l.ref === canario);
    for (const p of dele.problemas) bloquear(nomeDe(canario, titulo), p);
    if (eleForaDoAr)
      bloquear(
        nomeDe(canario, titulo),
        `o canário está ${eleForaDoAr.estado}: a release não tem por onde começar`,
      );
    else {
      const anterior = shaAnteriorDaFrota({ lojas: dele.lojas }, canario, sha);
      const endereco = relevantes.get(canario);
      if (anterior.problema) {
        const porque = endereco.problema
          ? ` (${endereco.problema})`
          : dele.bancoFora.includes(endereco.dominio)
            ? ` (o banco dele está fora do ar em ${endereco.dominio})`
            : "";
        bloquear(
          ALVO_DO_SHA_ANTERIOR,
          `${titulo ?? canario}: ${anterior.problema}${porque}`,
        );
      } else if (anterior.sha !== shaAnterior)
        bloquear(
          ALVO_DO_SHA_ANTERIOR,
          `o canário ${nomeDe(canario, titulo)} serve ${anterior.sha}, e o sha_anterior informado é ${shaAnterior}: o disparo diz de onde as functions voltam e a frota diz outro — conferir o que está no ar antes`,
        );
      lojas.push(...dele.lojas.filter((l) => l.ref === canario));
    }
  }

  // 4. as lojas do job, UMA POR UMA: respondeu (sondada, com chave pública),
  // está parada por decisão, ou fica DE FORA com o motivo — sem bloquear as outras
  const chavesPublicas = new Map();
  const lojasForaDoAr = [];
  const lojasDeFora = [];
  let adormecidasPorDecisao = 0;
  const deixarDeFora = (l, motivo, dominios = []) => {
    lojasDeFora.push({ ref: l.ref, alvo: nomeDe(l.ref, l.titulo), motivo });
    lojasForaDoAr.push({
      ref: l.ref,
      estado: ESTADO_DE_FORA,
      dominios,
      motivo,
    });
  };
  for (const l of lojasDoJob) {
    const dela = lerDe(l.ref);
    const endereco = relevantes.get(l.ref);
    const paradaPorDecisao = dela.foraDoAr.find((x) => x.ref === l.ref);
    const entrada = dela.lojas.find((x) => x.ref === l.ref);
    if (dela.problemas.length) deixarDeFora(l, dela.problemas.join("; "));
    else if (paradaPorDecisao) {
      adormecidasPorDecisao += 1;
      lojasForaDoAr.push(paradaPorDecisao);
    } else if (!entrada)
      deixarDeFora(
        l,
        endereco.problema
          ? `não pode ser sondada sem a Vercel: ${endereco.problema}`
          : dela.bancoFora.includes(endereco.dominio)
            ? `não foi sondada: o banco dela está fora do ar em ${endereco.dominio} (o porteiro respondeu 503 banco-indisponivel)`
            : `não foi sondada: ${endereco.dominio} não respondeu como a loja dela (ausente, ilegível, ou serve outra loja)`,
      );
    else if (!chavePublicaValida(dela.chavesPorRef.get(l.ref)))
      deixarDeFora(
        l,
        `sem chave pública válida na vitrine (${ALVO_DA_CHAVE}): a prova de boot não tem como chamar as functions`,
        entrada.dominios,
      );
    else {
      lojas.push(entrada);
      chavesPublicas.set(l.ref, dela.chavesPorRef.get(l.ref));
    }
  }

  // 5. a guarda sistêmica:
  //    (a) 100% das lojas do job ficaram de fora = rede ou sondagem caída;
  //    (b) mais lojas de fora do que o teto sistêmico (coerente com a política
  //        de quarentena: max(tetoDeLojas, ceil(tetoPercentual % das lojas
  //        ativas do job)), sempre ativo mesmo com quarentena desligada).
  const lojasAtivas = lojasDoJob.length - adormecidasPorDecisao;
  const teto = lojasAtivas > 0 ? tetoDeParadas(limites, lojasAtivas) : 0;
  if (lojasDoJob.length >= 1 && lojasDeFora.length === lojasDoJob.length)
    bloquear(
      ALVO_DO_INVENTARIO,
      `nenhuma loja do job respondeu (${lojasDoJob.length} de ${lojasDoJob.length} ficaram de fora): falha de rede ou de sondagem, não 0 lojas a fazer`,
    );
  else if (lojasAtivas >= 1 && lojasDeFora.length > teto)
    bloquear(
      ALVO_DO_INVENTARIO,
      `${lojasDeFora.length} de ${lojasAtivas} lojas ativas do job ficaram de fora (teto sistêmico de ${teto}: ${limites.tetoDeLojas} lojas ou ${limites.tetoPercentual}%): falha de rede ou de sondagem`,
    );

  return {
    ensaio: {
      codigo: bloqueios.length === 0 ? 0 : 1,
      bloqueios,
      lojas,
      lojasForaDoAr,
    },
    chavesPublicas,
    lojasDeFora,
  };
}
