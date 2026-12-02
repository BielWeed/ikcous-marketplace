/**
 * alerta-ao-dono.mjs — o bloco "ATENÇÃO — precisa de você" que abre o resumo
 * da frota quando o disjuntor geral fechou a janela, ou quando sobram lojas em
 * quarentena (LOTE Q, tarefa Q4, 02/12/2026).
 *
 * O dono não é programador: o bloco diz, em português simples e nesta ordem,
 * O QUE parou (quantas lojas e quais), POR QUÊ (uma frase por causa do
 * disjuntor), O QUE JÁ FOI FEITO e O QUE FAZER AGORA. E diz, sempre, que o app
 * novo NÃO foi promovido. O canal do aviso é o único que já existe: o job sai
 * com código 1 e o GitHub manda o e-mail de run vermelho (este módulo não muda
 * código de saída nem fala com serviço nenhum).
 *
 * `montarAlertaAoDono({ disjuntorGeral, quarentena, parada, lojas, retomada,
 * esc, cod })` → as linhas do bloco (Markdown), ou `null` quando não há o que
 * avisar: sem disjuntor aberto (`disjuntorGeral.aberto === true`) e sem loja em
 * quarentena, NADA é dito (o resumo fica igual ao de hoje).
 *   disjuntorGeral  o `resultado.disjuntorGeral` do frota.mjs (ou null);
 *   quarentena      o `resultado.quarentena` (lojas que pararam e a frota
 *                   deixou para trás);
 *   parada          o `resultado.parada`: a loja que fechou a janela (abrindo o
 *                   disjuntor, ou terminando com erro inesperado sem ele);
 *   lojas           o `resultado.lojas` (nome e estado de cada uma);
 *   retomada        a linha de rodar de novo, JÁ segura para um bloco de código;
 *   esc, cod        como o chamador escapa texto de fora e mostra um código
 *                   (o resumo do job escapa Markdown; o padrão é texto simples).
 * Só as 10 primeiras lojas entram na lista, com "… e mais N": o alerta nunca
 * cresce com a frota (o resumo tem teto de tamanho, e o alerta é a 1ª coisa).
 * Pura: não lê nada e não altera a entrada.
 */

export const MAXIMO_DE_LOJAS_NO_ALERTA = 10;
export const RUNBOOK_DA_FROTA = "docs/runbooks/frota-parou-no-meio.md";

/** Uma frase por causa do disjuntor (a `causa` vem do disjuntor-geral.mjs e do frota.mjs). */
const POR_QUE = Object.freeze({
  MESMO_ERRO:
    "o mesmo erro apareceu em 2 ou mais lojas. Isso é sinal de problema geral (da versão nova ou do ambiente), não de uma loja só.",
  PROTEGIDA:
    "parou uma loja protegida (o canário, a IKCOUS ou a Savy). Qualquer falha nelas fecha a frota.",
  SISTEMICO:
    "a falha não é de uma loja só: é de um tipo que atinge a frota inteira (por exemplo o limite de disparos do GitHub ou uma trava da versão).",
  DESCONHECIDO:
    "a falha é de um tipo que o sistema ainda não sabe classificar. Por segurança ele a trata como problema geral.",
});
const POR_QUE_SEGURANCA =
  "a proteção automática não conseguiu decidir com segurança se a falha era só de uma loja. Por segurança a frota parou.";
const POR_QUE_INESPERADO =
  "uma loja falhou de um jeito que a proteção automática não cobre (erro inesperado). Por segurança a frota parou.";
const POR_QUE_TETO =
  "Quando param mais lojas que o limite, o problema deixa de parecer de uma loja só.";

const textoPuro = (t) =>
  String(t ?? "")
    .replace(/\s+/g, " ")
    .trim();
const codigoPuro = (t) =>
  `\`${String(t ?? "-").replace(/[^A-Za-z0-9_.#:/=-]/g, "?")}\``;

const ehLista = (x) => Array.isArray(x);
const ehObjeto = (x) =>
  x !== null && typeof x === "object" && !Array.isArray(x);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/**
 * A frase do POR QUÊ: a do disjuntor, se ele abriu; a do erro inesperado, se a
 * janela fechou sem ele (`parou`); e a da quarentena só se a frota seguiu.
 */
function porQue(disjuntorGeral, quantas, parou) {
  if (!ehObjeto(disjuntorGeral) || disjuntorGeral.aberto !== true)
    return parou
      ? POR_QUE_INESPERADO
      : quantas === 1
        ? "o problema é só dela: o sistema a deixou de lado e seguiu com as outras, porque o número de lojas paradas está dentro do limite."
        : "o problema é só de cada uma delas: o sistema as deixou de lado e seguiu com as outras, porque o número de lojas paradas está dentro do limite.";
  const { causa, locais, teto } = disjuntorGeral;
  if (typeof causa === "string" && Object.hasOwn(POR_QUE, causa))
    // eslint-disable-next-line security/detect-object-injection -- `causa` passou por Object.hasOwn na tabela fechada acima.
    return POR_QUE[causa];
  if (causa === "NAO_CONSULTADO") return POR_QUE_INESPERADO;
  if (causa === "TETO")
    return Number.isSafeInteger(locais) && Number.isSafeInteger(teto)
      ? `pararam ${locais} lojas, mais que o limite de ${teto}. ${POR_QUE_TETO}`
      : `pararam mais lojas que o limite aceito. ${POR_QUE_TETO}`;
  return POR_QUE_SEGURANCA;
}

export function montarAlertaAoDono({
  disjuntorGeral,
  quarentena,
  parada,
  lojas,
  retomada,
  esc = textoPuro,
  cod = codigoPuro,
} = {}) {
  const aberto = ehObjeto(disjuntorGeral) && disjuntorGeral.aberto === true;
  const deLado = ehLista(quarentena) ? quarentena.filter(ehObjeto) : [];
  if (!aberto && deLado.length === 0) return null;

  const doResumo = ehLista(lojas) ? lojas.filter(ehObjeto) : [];
  const nomeDe = (ref) => doResumo.find((l) => l.ref === ref)?.titulo;

  // a JANELA fechou? Existe `parada` (a loja que a fechou), com ou sem o
  // disjuntor: o texto "a frota não parou" só vale sem ela
  const parou = aberto || ehObjeto(parada);

  // as lojas que PARARAM, sem repetir nenhuma: a que fechou a janela (PRIMEIRO:
  // o corte de 10 não pode esconder a que causou a parada), as da quarentena e
  // as que falharam ao mesmo tempo (o resumo `lojas`); as que só pararam por
  // ordem da janela (FROTA_PAROU) não são "as que quebraram"
  const daParada = ehObjeto(parada)
    ? (deLado.find((q) => q.ref === parada.ref) ?? parada)
    : null;
  const quebradas = daParada
    ? [daParada, ...deLado.filter((q) => q !== daParada)]
    : [...deLado];
  const jaTem = (ref) => quebradas.some((q) => q.ref === ref);
  const NAO_FALHOU = new Set([
    "PRONTA",
    "NAO_ABERTA",
    "FORA_DO_AR",
    "RECUSADA",
  ]);
  for (const l of doResumo)
    if (
      !NAO_FALHOU.has(l.estado) &&
      l.motivo !== "FROTA_PAROU" &&
      !jaTem(l.ref)
    )
      quebradas.push(l);

  const contar = (fn) => doResumo.filter(fn).length;
  const prontas = contar((l) => l.estado === "PRONTA");
  const naoAbertas = contar((l) => l.estado === "NAO_ABERTA");
  const emVoo = contar(
    (l) => l.estado === "PARADA" && l.motivo === "FROTA_PAROU",
  );

  const L = [
    "## ATENÇÃO — precisa de você",
    "",
    "**O app novo NÃO foi promovido.** Isso só acontece quando todas as lojas terminam bem; por isso este job fica vermelho de propósito: é o aviso.",
    "",
    `**O que parou:** ${plural(quebradas.length, "loja parou", "lojas pararam")}:`,
    "",
  ];
  for (const q of quebradas.slice(0, MAXIMO_DE_LOJAS_NO_ALERTA)) {
    const nome = nomeDe(q.ref);
    L.push(
      `- ${cod(q.ref)}${nome ? ` (${esc(nome)})` : ""} — ${esc(q.motivo ?? q.estado ?? "parou")}${q.detalhe ? `: ${esc(String(q.detalhe).slice(0, 200))}` : ""}`,
    );
  }
  if (quebradas.length > MAXIMO_DE_LOJAS_NO_ALERTA)
    L.push(`- … e mais ${quebradas.length - MAXIMO_DE_LOJAS_NO_ALERTA}`);
  L.push("", `**Por quê:** ${porQue(disjuntorGeral, quebradas.length, parou)}`);
  if (aberto && typeof disjuntorGeral.motivo === "string")
    L.push(
      "",
      `**Detalhe técnico:** ${esc(disjuntorGeral.motivo.slice(0, 300))}`,
    );

  if (parou) {
    const partes = [
      prontas === 0
        ? "nenhuma loja tinha terminado com o app novo"
        : `${plural(prontas, "loja já tinha", "lojas já tinham")} terminado com o app novo`,
    ];
    if (naoAbertas > 0)
      partes.push(
        `${naoAbertas} ${naoAbertas === 1 ? "nem chegou a ser aberta e continua como estava" : "nem chegaram a ser abertas e continuam como estavam"}`,
      );
    if (emVoo > 0)
      partes.push(
        `${emVoo} ${emVoo === 1 ? "que estava em andamento parou" : "que estavam em andamento pararam"} no próximo ponto seguro`,
      );
    L.push(
      "",
      `**O que já foi feito:** A frota parou de abrir lojas novas. ${partes.join("; ")}.`,
    );
  } else {
    L.push(
      "",
      `**O que já foi feito:** A frota não parou: as outras lojas seguiram. ${prontas === 1 ? "1 loja terminou" : `${prontas} lojas terminaram`} com o app novo. ${quebradas.length === 1 ? "A loja acima ficou" : "As lojas acima ficaram"} de lado, na versão em que ${quebradas.length === 1 ? "estava" : "estavam"} (a linha "Versão" de cada uma, mais abaixo, diz qual).`,
    );
  }

  L.push(
    "",
    "**O que fazer agora:**",
    "",
    "1. Abrir, mais abaixo neste resumo, a parte de cada loja que parou: ela traz o comando de conserto dessa loja.",
    `2. Seguir o passo a passo: ${RUNBOOK_DA_FROTA}`,
    "3. Depois do conserto, rodar de novo (continua de onde parou):",
  );
  if (typeof retomada === "string" && retomada !== "")
    L.push("", "```", retomada, "```");
  L.push("", "---", "");
  return L;
}
