// A MENSAGEM do vigia de gasto do Supabase (02/12/2026): transforma o resultado
// de `avaliar` (regras.mjs) em português simples, para o resumo do run e para a
// issue de aviso. Função pura: não escreve em arquivo, não fala com o GitHub.
// O teste é tests/ci_vigia_de_gasto_mensagem_test.ts.
//
// REGRAS DA MENSAGEM:
//  - fala o que aconteceu, quanto, e quem puxou, sem jargão solto (a "saída de
//    dados" é o que o Supabase chama de egress);
//  - só VERMELHO gera `corpoDaIssue` (o amarelo é só resumo, sem e-mail);
//  - loja aparece pelo `ref` (ou pelo rótulo que o chamador passar em `rotulos`),
//    nunca pelo nome: este módulo nem recebe o nome;
//  - o texto que vem da API (nome e tipo de adicional, descrição do preço) é dado
//    NÃO confiável e entra LIMPO: uma issue com "@alguém", HTML ou linha nova
//    vinda de fora notificaria gente ou quebraria a tabela;
//  - listas são cortadas (a issue do GitHub aceita 65.536 caracteres; 300 lojas
//    com adicional não podem estourá-la).

import { BYTES_POR_GB, LIMITES } from "./regras.mjs";

/* eslint-disable security/detect-object-injection -- as chaves vêm de constantes e de refs/dias já validados pelo próprio módulo (RE_REF, AAAA-MM-DD), nunca de entrada solta. */
const MAXIMO_NA_LISTA = 5;
const MAXIMO_DE_ADICIONAIS = 10;
const TAMANHO_DO_TEXTO = 60;

/** 1.234,56: ponto de milhar e vírgula decimal, sem depender do ICU do Node. */
function numero(valor, casas) {
  const [inteiro, decimal] = Math.abs(valor).toFixed(casas).split(".");
  let milhar = "";
  for (let i = 0; i < inteiro.length; i++) {
    if (i > 0 && (inteiro.length - i) % 3 === 0) milhar += ".";
    milhar += inteiro[i];
  }
  const sinal = valor < 0 ? "-" : "";
  return `${sinal}${milhar}${casas > 0 ? `,${decimal}` : ""}`;
}
export const formatarUsd = (valor) => `US$ ${numero(valor, 2)}`;
export const formatarGb = (gb) => `${numero(gb, 1)} GB`;
const gbDeBytes = (bytes) => bytes / BYTES_POR_GB;
/** Número das regras no texto: inteiro sem casa, decimal com vírgula. */
const enxuto = (n) => String(n).replace(".", ",");

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** Texto vindo da API: só letras, números e pontuação simples, numa linha, curto. */
function limpar(texto) {
  const unico = String(texto ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return unico
    .replace(/[^\p{L}\p{N} ._()+/,-]/gu, "?")
    .slice(0, TAMANHO_DO_TEXTO);
}

/** Como a loja aparece: o rótulo do chamador (limpo) ou o próprio ref. */
const nomeDaLoja = (ref, rotulos) => limpar(rotulos[ref] ?? ref);

/** "a, b, c e mais 2": corta a lista e diz quantos ficaram de fora. */
function lista(itens) {
  const aparece = itens.slice(0, MAXIMO_NA_LISTA).join(", ");
  const resto = itens.length - MAXIMO_NA_LISTA;
  return resto > 0 ? `${aparece} e mais ${resto}` : aparece;
}

function textoDoPreco(preco) {
  if (!preco || preco.valor === null || preco.valor === undefined) {
    return "preço não informado pela API";
  }
  const valor = `US$ ${numero(preco.valor, preco.valor >= 1 ? 2 : 5)}`;
  const quando =
    preco.intervalo === "monthly"
      ? " por mês"
      : preco.intervalo === "hourly"
        ? " por hora"
        : "";
  return `${valor}${quando}`;
}

function frasesDasCulpadas(culpadas, rotulos) {
  if (!Array.isArray(culpadas) || culpadas.length === 0) return null;
  const itens = culpadas.map(
    (c) => `${nomeDaLoja(c.ref, rotulos)} (${formatarGb(gbDeBytes(c.bytes))})`,
  );
  return `Lojas que mais puxaram saída de dados: ${itens.join(", ")}.`;
}

/**
 * O status vem de fora (da coleta, que o copia da resposta): só vale como código
 * de HTTP (inteiro de 100 a 599). Texto, objeto e número fora disso são "sem
 * resposta", nunca entram no texto da issue.
 */
function codigoHttp(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n >= 100 && n <= 599 ? n : null;
}

// Estas etapas são sinais gerados pela coleta (não leituras HTTP) e entram na lista
// de falhas: hoje só "saida-sem-bytes" (leitura.mjs, sinalDeSaidaSemBytes). Cada uma
// tem frase própria e não conta como "leitura que falhou".
const FRASES_DAS_ETAPAS_PROPRIAS = {
  "saida-sem-bytes":
    "Todas as lojas com visitas vieram com 0 bytes de saída de dados nos logs: o formato dos logs pode ter mudado, e a saída de dados medida está subestimada.",
};
const temFraseDaEtapa = (f) =>
  typeof f.etapa === "string" &&
  Object.hasOwn(FRASES_DAS_ETAPAS_PROPRIAS, f.etapa);

/** Por que a coleta nem chegou a ler (motivo é de uma lista fechada, nunca texto de fora). */
const FRASES_DA_COLETA = {
  "sem-token":
    "O segredo SUPABASE_ACCESS_TOKEN_VIGIA não está configurado neste repositório (ou está vazio). Sem ele o vigia não lê nada.",
  org: "O arquivo da organização (org-central.json) não tem o endereço (slug) da organização do Supabase.",
  projetos:
    "Não consegui ler a lista de projetos da organização (a resposta veio com erro ou incompleta).",
  configuracao:
    "Uma variável de configuração do vigia (VIGIA_CICLO_DIA ou VIGIA_LIMITE_USD_POR_LOJA) tem valor inválido.",
  historico:
    "O histórico do vigia (o estado da rodada anterior) não pôde ser baixado. A rodada parou sem ler nada e sem gravar estado novo, para a próxima partir do último estado bom.",
  inesperado: "A coleta parou por um erro inesperado.",
};

export function fraseDaColeta(motivo) {
  return typeof motivo === "string" && Object.hasOwn(FRASES_DA_COLETA, motivo)
    ? FRASES_DA_COLETA[motivo]
    : "A coleta não conseguiu rodar.";
}

function frasesDoCego(motivos) {
  const frases = [];
  const por = (tipo) => motivos.filter((m) => m.tipo === tipo);
  for (const m of por("coleta-falhou")) frases.push(fraseDaColeta(m.motivo));
  const todas = por("falha-de-leitura");
  const falhas = todas.filter((f) => !temFraseDaEtapa(f));
  for (const f of todas.filter(temFraseDaEtapa)) {
    const frase = FRASES_DAS_ETAPAS_PROPRIAS[f.etapa];
    if (!frases.includes(frase)) frases.push(frase);
  }
  if (falhas.length > 0) {
    const porStatus = new Map();
    for (const f of falhas) {
      const codigo = codigoHttp(f.status);
      const chave = codigo === null ? "sem resposta" : `HTTP ${codigo}`;
      porStatus.set(chave, (porStatus.get(chave) ?? 0) + 1);
    }
    const detalhe = [...porStatus]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([chave, n]) => `${chave}: ${n}`)
      .join(", ");
    frases.push(
      `${plural(falhas.length, "leitura falhou", "leituras falharam")} (${detalhe}).`,
    );
  }
  const dias = por("dia-faltando").map((m) => m.dia);
  if (dias.length > 0) {
    frases.push(
      `Faltam os dados de ${plural(dias.length, "dia", "dias")}: ${lista(dias)}.`,
    );
  }
  const semRegistro = por("sem-registro-do-dia").map((m) => m.ref);
  if (semRegistro.length > 0) {
    frases.push(
      `${plural(semRegistro.length, "loja ficou", "lojas ficaram")} sem registro de ontem: ${lista(semRegistro)}.`,
    );
  }
  const semAdicionais = por("sem-adicionais").map((m) => m.ref);
  if (semAdicionais.length > 0) {
    frases.push(
      `${plural(semAdicionais.length, "loja ficou", "lojas ficaram")} sem a leitura dos adicionais pagos: ${lista(semAdicionais)}.`,
    );
  }
  if (por("sem-lojas").length > 0) {
    frases.push("A lista de lojas da organização veio vazia.");
  }
  if (por("estado-ilegivel").length > 0) {
    frases.push("O arquivo de histórico do vigia está ilegível.");
  }
  return frases;
}

/** As frases de um alarme: [título curto, ...linhas de detalhe]. */
function descreverAlarme(a, rotulos) {
  if (a.regra === "dinheiro") {
    const porLoja = a.nLojas > 0 ? a.limiteUsd / a.nLojas : 0;
    const titulo =
      a.nivel === "vermelho"
        ? `Supabase: gasto extra estimado de ${formatarUsd(a.extraUsd)} passou do alarme de ${formatarUsd(a.limiteUsd)}`
        : `Supabase: gasto extra estimado de ${formatarUsd(a.extraUsd)}, mais da metade do alarme de ${formatarUsd(a.limiteUsd)}`;
    return [
      titulo,
      `O extra estimado deste ciclo de cobrança é ${formatarUsd(a.extraUsd)}. O alarme é ${formatarUsd(porLoja)} por loja, e hoje são ${plural(a.nLojas, "loja", "lojas")}: ${formatarUsd(a.limiteUsd)} no total.`,
      frasesDasCulpadas(a.culpadas, rotulos),
    ].filter(Boolean);
  }
  if (a.regra === "ritmo" && a.motivo === "pico") {
    return [
      `Supabase: a saída de dados de ontem foi de ${formatarGb(a.saidaOntemGb)}, bem acima do normal`,
      `A saída de dados (o que as lojas enviaram para quem as usa) de ontem foi de ${formatarGb(a.saidaOntemGb)}. O normal é até ${formatarGb(a.limiarGb)}: ${enxuto(LIMITES.fatorDoRitmo)} vezes a mediana dos ${enxuto(LIMITES.diasDaMediana)} dias anteriores (${formatarGb(a.medianaGb)}), ou ${enxuto(LIMITES.pisoDoRitmoGb)} GB no mínimo.`,
      frasesDasCulpadas(a.culpadas, rotulos),
    ].filter(Boolean);
  }
  if (a.regra === "ritmo") {
    return [
      `Supabase: no ritmo dos últimos dias o gasto extra do mês chega a ${formatarUsd(a.extraProjetadoUsd)} (alarme de ${formatarUsd(a.limiteUsd)})`,
      `Se o uso dos últimos ${enxuto(LIMITES.diasDaProjecao)} dias continuar pelos ${plural(a.diasQueFaltam, "dia que falta", "dias que faltam")} do ciclo, o gasto extra estimado chega a ${formatarUsd(a.extraProjetadoUsd)}, acima do alarme de ${formatarUsd(a.limiteUsd)}.`,
      frasesDasCulpadas(a.culpadas, rotulos),
    ].filter(Boolean);
  }
  if (a.regra === "adicional") {
    const quem = nomeDaLoja(a.ref, rotulos);
    const oQue = [limpar(a.nome), `${limpar(a.tipo)}/${limpar(a.id)}`]
      .filter((t) => t !== "" && t !== "/")
      .join(", ");
    return [
      "Supabase: adicional pago inesperado",
      `A loja ${quem} tem um adicional pago fora do esperado: ${oQue} (${textoDoPreco(a.preco)}).`,
    ];
  }
  // cego
  return [
    "Supabase: o vigia de gasto ficou cego",
    "O vigia não conseguiu ler tudo o que precisa, e por isso NÃO pode garantir que está tudo bem. Silêncio não vale como tudo certo.",
    ...frasesDoCego(a.motivos),
  ];
}

const ORDEM = ["dinheiro", "ritmo", "adicional", "cego"];
const porPrioridade = (a, b) => ORDEM.indexOf(a.regra) - ORDEM.indexOf(b.regra);

/** O último dia do ciclo (o `fim` é exclusivo), para mostrar ao leitor. */
function ultimoDiaDoCiclo(fim) {
  return new Date(Date.parse(`${fim}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * @param resultado o retorno de `avaliar`.
 * @param opcoes `{ rotulos }`: `{ [ref]: texto }` para mostrar outra coisa que o
 *   ref (o chamador decide se um nome de loja pode aparecer onde vai a mensagem).
 * @returns `{ veredito, titulo, resumo, corpoDaIssue }`: `resumo` é markdown
 *   para o resumo do run (sempre); `corpoDaIssue` é markdown para a issue, e só
 *   existe no vermelho (senão `null`).
 */
export function formatarResultado(resultado, { rotulos = {} } = {}) {
  const alarmes = [...resultado.alarmes].sort(porPrioridade);
  const descritos = alarmes.map((a) => descreverAlarme(a, rotulos));
  const adicionais = alarmes.filter((a) => a.regra === "adicional");
  const lojasComAdicional = new Set(adicionais.map((a) => a.ref)).size;
  const veredito = resultado.veredito;

  const extraUsd = resultado.extra ? resultado.extra.totalUsd : null;
  const principal = descritos[0];
  const titulo = principal
    ? lojasComAdicional > 1 && alarmes[0].regra === "adicional"
      ? `Supabase: adicional pago inesperado em ${lojasComAdicional} lojas`
      : principal[0]
    : `Supabase: gasto sob controle (extra estimado de ${formatarUsd(extraUsd ?? 0)} no ciclo)`;

  // --- as linhas de cada alarme, com os adicionais cortados ---
  const blocos = [];
  let adicionaisMostrados = 0;
  for (let i = 0; i < alarmes.length; i++) {
    if (alarmes[i].regra === "adicional") {
      adicionaisMostrados += 1;
      if (adicionaisMostrados > MAXIMO_DE_ADICIONAIS) continue;
    }
    blocos.push(`- ${descritos[i].slice(1).join(" ")}`);
  }
  if (adicionais.length > MAXIMO_DE_ADICIONAIS) {
    blocos.push(
      `- E mais ${adicionais.length - MAXIMO_DE_ADICIONAIS} adicional(is) pago(s) inesperado(s) em outras lojas.`,
    );
  }

  const ciclo = resultado.ciclo;
  const tabela = [
    "| o quê | valor |",
    "| --- | --- |",
    `| dia avaliado (UTC) | ${resultado.ontem} |`,
    `| ciclo | ${ciclo.inicio} a ${ultimoDiaDoCiclo(ciclo.fim)} |`,
    `| lojas | ${resultado.nLojas} |`,
    `| extra estimado do ciclo | ${extraUsd === null ? "não calculado" : formatarUsd(extraUsd)} |`,
    `| alarme vermelho | ${formatarUsd(resultado.limiteUsd)} |`,
  ];
  if (resultado.saida) {
    tabela.push(
      `| saída de dados de ontem | ${formatarGb(resultado.saida.ontemGb)} (normal: até ${formatarGb(resultado.saida.limiarGb)}) |`,
    );
  }
  const naoMedidos = resultado.extra?.naoMedidos ?? [];
  const avisos = [
    "A estimativa é um piso: não enxerga a saída de Realtime e do pooler, e o fator de calibração contra a tela Usage do Supabase ainda é a conta do dono.",
  ];
  // posto pela coleta quando o primeiro dia com dado é depois do começo do ciclo
  if (resultado.contadoDesde) {
    avisos.push(
      `O total deste ciclo só soma a partir de ${resultado.contadoDesde}: dos dias anteriores o vigia não tem dado (os logs do Supabase duram cerca de 7 dias), e o primeiro dia somado pode estar incompleto. O gasto real é igual ou maior.`,
    );
  }
  if (naoMedidos.length > 0) {
    avisos.push(
      `Itens que não entraram na conta por falta de medida: ${naoMedidos.join(", ")}.`,
    );
  }

  const cabecalho =
    veredito === "vermelho"
      ? "### Vigia de gasto do Supabase: VERMELHO"
      : veredito === "amarelo"
        ? "### Vigia de gasto do Supabase: atenção (amarelo)"
        : "### Vigia de gasto do Supabase: tudo certo";
  const resumo = [
    cabecalho,
    "",
    titulo,
    "",
    ...tabela,
    "",
    ...(blocos.length > 0 ? [...blocos, ""] : []),
    ...avisos.map((t) => `_${t}_`),
    "",
  ].join("\n");

  const corpoDaIssue =
    veredito === "vermelho"
      ? [
          "O vigia diário de gasto do Supabase soou o alarme.",
          "",
          ...blocos,
          "",
          ...tabela,
          "",
          "**O que olhar:** a tela Usage da organização no Supabase, para conferir qual item pesa mais; a tabela acima é uma estimativa feita pelo vigia, não a fatura.",
          "",
          ...avisos.map((t) => `_${t}_`),
          "",
        ].join("\n")
      : null;

  return { veredito, titulo, resumo, corpoDaIssue };
}
