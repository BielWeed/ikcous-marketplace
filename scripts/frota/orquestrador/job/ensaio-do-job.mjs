/**
 * ensaio-do-job.mjs — o ensaio que o job da frota monta sozinho, SEM a Vercel
 * (01/12/2026, tarefa T6f da SPEC-T6-FROTA-NO-JOB-01-12, D2 e D5).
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
 * SAÍDA: { ensaio, chavesPublicas }. `ensaio` é o objeto acima; as chaves
 * públicas (ref → chave que a vitrine serve, só as válidas) vão FORA dele, como
 * no PC: o ensaio vai para o relatório e para o JSON, a chave não.
 *
 * O QUE VIRA BLOQUEIO (todos SEM `origem`: o `avaliarEnsaio` só aceita
 * bloqueio de prontidão de loja do inventário, com `origem: "prontidao"`, e
 * este ensaio NUNCA traz prontidão — cada loja lê a sua pela loja.mjs):
 *   - o canário: fora do ar, sem sondagem, servindo 2 SHAs (ou nenhum), já na
 *     versão nova, ou servindo um SHA diferente do `sha_anterior` informado;
 *   - cada loja do job: sem endereço de sondagem, não sondada (ausente,
 *     ilegível, banco fora do ar, endereço que serve outra loja) ou sem chave
 *     pública válida;
 *   - o que a sondagem diz de errado SOBRE essas lojas (a mesma loja ativa num
 *     endereço e fora do ar noutro, ...);
 *   - o que o contexto da release trouxe.
 * Loja do job adormecida/encerrada por decisão NÃO bloqueia: vai para
 * `lojasForaDoAr` e não recebe a release (igual ao ensaio do PC).
 *
 * O QUE NÃO ENTRA, DE PROPÓSITO:
 *   - a Savy, a IKCOUS e qualquer loja fora do inventário do job: a sondagem é
 *     FILTRADA antes de classificar (só os endereços das lojas relevantes e o
 *     que serve o ref delas). A Savy no pior estado não deixa o ensaio
 *     vermelho: o job nunca a toca (fecha o achado do T5);
 *   - "inventário PARCIAL" e "lista da Vercel não lida" (D2): a lista da
 *     Vercel protege o promote do front, que continua no PC com o ensaio
 *     completo; aqui a completude é POR LOJA (loja do job sem endereço ou não
 *     sondada = bloqueio);
 *   - bloqueio de prontidão (ver acima).
 *
 * D5 — O ENDEREÇO: sem a Vercel, o endereço de cada loja é o
 * `enderecoDeReserva` do canal dela, que tem de estar em
 * politica.json › enderecosDeReserva. Endereço de `enderecosEsperados` NÃO
 * serve: o inventário o ignora (é redirecionamento/manutenção, não loja).
 * `lojasDaOrgSemEndereco` é a conferência de consistência contra os arquivos
 * (o teste a roda; hoje a org tem 0 lojas).
 */

import { lojaForaDoAr, refDaLojaSondada } from "../../conferir-frota.mjs";
import { shaAnteriorDaFrota } from "../../orquestrar-release.mjs";
import { lojasDoInventario } from "../../publicar-release.mjs";
import { chavePublicaValida } from "../prova-de-boot.mjs";

const RE_SHA = /^[0-9a-f]{40}$/;
/** Os alvos dos bloqueios que o ensaio do PC já usa, para o texto ser o mesmo. */
export const ALVO_DO_SHA_ANTERIOR = "SHA anterior da frota";
export const ALVO_DA_CHAVE = "chave pública da vitrine";
const ALVO_DO_INVENTARIO = "inventário";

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
  const enderecos = new Set(
    [...relevantes.values()].map((e) => e.dominio).filter(Boolean),
  );

  // 2. só a sondagem que diz respeito a eles (o resto — a Savy, por exemplo —
  // nunca deixa o ensaio vermelho). A lista da Vercel e a "completude" do
  // inventário são do promote do front, que fica no PC (D2).
  const sondas = sondagem.sondas.filter((s) => {
    if (!ehObjeto(s)) return false;
    if (enderecos.has(s.dominio)) return true;
    const ref = refDaSonda(s);
    return ref !== null && relevantes.has(ref);
  });
  const { lojas, foraDoAr, bancoFora, chavesPorRef, problemas } =
    lojasDoInventario(
      { sondas, vercel: { ok: true }, completo: true },
      politica,
    );
  for (const p of problemas) bloquear(ALVO_DO_INVENTARIO, p);
  for (const p of problemasDoContexto)
    bloquear(
      typeof p?.alvo === "string" ? p.alvo : "contexto da release",
      String(p?.motivo ?? p),
    );

  // 3. o canário: o ÚNICO SHA que ele serve é o sha_anterior informado
  const foraDoArPorRef = new Map(foraDoAr.map((l) => [l.ref, l]));
  if (canario === null)
    bloquear(
      ALVO_DO_INVENTARIO,
      "o inventário do job não diz quem é o canário: sem ele não há SHA anterior para conferir",
    );
  else {
    const titulo = canalDe(canais, canario)?.nome;
    if (foraDoArPorRef.has(canario))
      bloquear(
        nomeDe(canario, titulo),
        `o canário está ${foraDoArPorRef.get(canario).estado}: a release não tem por onde começar`,
      );
    else {
      const anterior = shaAnteriorDaFrota({ lojas }, canario, sha);
      if (anterior.problema) {
        const dele = relevantes.get(canario);
        const porque = dele.problema
          ? ` (${dele.problema})`
          : bancoFora.includes(dele.dominio)
            ? ` (o banco dele está fora do ar em ${dele.dominio})`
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
    }
  }

  // 4. as lojas do job: sondada (ou fora do ar por decisão) e com chave pública
  const porRef = new Map(lojas.map((l) => [l.ref, l]));
  const chavesPublicas = new Map();
  for (const [ref, chave] of chavesPorRef)
    if (chavePublicaValida(chave)) chavesPublicas.set(ref, chave);
  for (const l of lojasDoJob) {
    if (foraDoArPorRef.has(l.ref)) continue;
    const alvo = nomeDe(l.ref, l.titulo);
    if (!porRef.has(l.ref)) {
      const dela = relevantes.get(l.ref);
      bloquear(
        alvo,
        dela.problema
          ? `não pode ser sondada sem a Vercel: ${dela.problema}`
          : bancoFora.includes(dela.dominio)
            ? `não foi sondada: o banco dela está fora do ar em ${dela.dominio} (o porteiro respondeu 503 banco-indisponivel)`
            : `não foi sondada: ${dela.dominio} não respondeu como a loja dela (ausente, ilegível, ou serve outra loja)`,
      );
    } else if (!chavesPublicas.has(l.ref))
      bloquear(
        ALVO_DA_CHAVE,
        `${alvo} sem chave pública válida na vitrine: a prova de boot não tem como chamar as functions`,
      );
  }

  return {
    ensaio: {
      codigo: bloqueios.length === 0 ? 0 : 1,
      bloqueios,
      lojas,
      lojasForaDoAr: foraDoAr,
    },
    chavesPublicas,
  };
}
