// A MENSAGEM do vigia de gasto do Supabase (02/12/2026): transforma o resultado
// de `avaliar` (regras.mjs) em português simples, para o resumo do run e para a
// issue de aviso. Função pura: não escreve em arquivo, não fala com o GitHub.
// O teste é tests/ci_vigia_de_gasto_mensagem_test.ts.
//
// O REPOSITÓRIO É PÚBLICO (08/12/2026): tudo o que sai daqui é lido por qualquer
// um. Por isso:
//  - diz SÓ O TIPO do alarme (gasto, ritmo, adicional pago, vigia cego) e manda
//    abrir a tela Usage da organização no Supabase;
//  - nenhum valor, contagem, data, ref ou nome de loja, e nenhum texto vindo da
//    API; a única coisa com número é o código da falha de leitura (HTTP 429);
//  - as frases são fixas: do resultado só se usa QUAIS alarmes e motivos há.
// Só VERMELHO gera `corpoDaIssue` (o amarelo é só resumo, sem e-mail).

/* eslint-disable security/detect-object-injection -- as chaves vêm de constantes (os tipos e as etapas conferidas com Object.hasOwn), nunca de entrada solta. */
const ORDEM = ["dinheiro", "ritmo", "adicional", "cego"];

const TITULOS = {
  dinheiro: "Supabase: o gasto extra passou do limite do vigia",
  ritmo: "Supabase: o ritmo de gasto saiu do normal",
  adicional: "Supabase: apareceu um adicional pago inesperado",
  cego: "Supabase: o vigia de gasto ficou cego",
};

const FRASES = {
  dinheiro:
    "**Gasto:** o gasto extra estimado deste ciclo de cobrança passou do limite combinado.",
  ritmo:
    "**Ritmo:** o uso recente está bem acima do normal e pode fazer a conta passar do limite.",
  adicional:
    "**Adicional pago:** há um item pago ligado no Supabase que o vigia não esperava.",
  cego: "**Vigia cego:** o vigia não conseguiu ler tudo o que precisa, e por isso NÃO pode garantir que está tudo bem. Silêncio não vale como tudo certo.",
};

const FRASE_AMARELA =
  "**Atenção:** o gasto extra estimado está chegando perto do limite. Ainda não é alarme.";

export const ONDE_OLHAR =
  '**Onde olhar:** abra o Supabase, entre na organização "IKCOUS Lojas" e clique em Usage (uso). Os valores e o nome da loja não são publicados aqui porque este repositório é aberto.';

/**
 * O status vem de fora (da coleta, que o copia da resposta): só vale como código
 * de HTTP (inteiro de 100 a 599). Texto, objeto e número fora disso são "sem
 * resposta", nunca entram no texto da issue.
 */
function codigoHttp(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n >= 100 && n <= 599 ? n : null;
}
const rotuloDaFalha = (f) => {
  const codigo = codigoHttp(f.status);
  return codigo === null ? "sem resposta" : `HTTP ${codigo}`;
};

// Estas etapas são sinais gerados pela própria coleta (não leituras HTTP) e entram
// na lista de falhas. Cada uma tem frase própria e não conta como "leitura que
// falhou".
const FRASES_DAS_ETAPAS_PROPRIAS = {
  "saida-sem-bytes":
    "As lojas com visitas vieram sem nenhum byte de saída de dados nos logs: o formato dos logs pode ter mudado, e a saída medida está por baixo.",
  prazo:
    "A rodada passou do tempo interno e parou de ler antes de terminar (o Supabase pode estar recusando por excesso de pedidos).",
};
const temFraseDaEtapa = (f) =>
  typeof f.etapa === "string" &&
  Object.hasOwn(FRASES_DAS_ETAPAS_PROPRIAS, f.etapa);

/** Por que a coleta nem chegou a ler (motivo é de uma lista fechada, nunca texto de fora). */
const FRASES_DA_COLETA = {
  "sem-token":
    "O segredo SUPABASE_ACCESS_TOKEN_VIGIA não está configurado neste repositório (ou está vazio). Sem ele o vigia não lê nada.",
  "sem-chave":
    "O segredo VIGIA_CHAVE_ESTADO não está configurado neste repositório (ou não está no formato certo). Sem ele o vigia não consegue guardar o histórico sem publicar números, e não leu nada.",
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

/** Os motivos do vigia cego que têm frase fixa, sem dizer quantas nem quais lojas. */
const FRASES_DOS_MOTIVOS = [
  ["dia-faltando", "Faltam dados de ao menos um dia no histórico do vigia."],
  ["sem-registro-do-dia", "Ao menos uma loja ficou sem o registro de ontem."],
  [
    "sem-adicionais",
    "Ao menos uma loja ficou sem a leitura dos adicionais pagos.",
  ],
  ["sem-lojas", "A lista de lojas da organização veio vazia."],
  [
    "estado-ilegivel",
    "O histórico guardado do vigia não pôde ser aberto (a chave do vigia mudou, o arquivo foi alterado ou está num formato antigo). O vigia recomeça com o que os logs ainda têm, e o total do ciclo pode ficar por baixo.",
  ],
];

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
    const codigos = [...new Set(falhas.map(rotuloDaFalha))].sort();
    frases.push(`Houve leitura que falhou (${codigos.join(", ")}).`);
  }
  for (const [tipo, frase] of FRASES_DOS_MOTIVOS) {
    if (por(tipo).length > 0) frases.push(frase);
  }
  return frases;
}

/**
 * @param resultado o retorno de `avaliar`.
 * @returns `{ veredito, titulo, resumo, corpoDaIssue }`: `resumo` é markdown
 *   para o resumo do run (sempre); `corpoDaIssue` é markdown para a issue, e só
 *   existe no vermelho (senão `null`).
 */
export function formatarResultado(resultado) {
  const veredito = resultado.veredito;
  const vermelhos = resultado.alarmes.filter((a) => a.nivel === "vermelho");
  const tipos = ORDEM.filter((t) => vermelhos.some((a) => a.regra === t));
  const amarelo = resultado.alarmes.some((a) => a.nivel === "amarelo");
  const titulo =
    tipos.length > 0
      ? TITULOS[tipos[0]]
      : amarelo
        ? "Supabase: o gasto extra está chegando perto do limite"
        : "Supabase: gasto sob controle";

  const blocos = tipos.map((tipo) => {
    if (tipo !== "cego") return `- ${FRASES[tipo]}`;
    const motivos = vermelhos
      .filter((a) => a.regra === "cego")
      .flatMap((a) => a.motivos);
    return `- ${[FRASES.cego, ...frasesDoCego(motivos)].join(" ")}`;
  });
  if (amarelo) blocos.push(`- ${FRASE_AMARELA}`);

  const avisos = [
    "A conta do vigia é uma estimativa por baixo; o que vale é a tela e a fatura do Supabase.",
  ];
  // posto pela coleta quando o primeiro dia com dado é depois do começo do ciclo
  if (resultado.contadoDesde) {
    avisos.push(
      "O histórico do vigia ainda não cobre o ciclo inteiro: o gasto real é igual ou maior.",
    );
  }

  const cabecalho =
    veredito === "vermelho"
      ? "### Vigia de gasto do Supabase: VERMELHO"
      : veredito === "amarelo"
        ? "### Vigia de gasto do Supabase: atenção (amarelo)"
        : "### Vigia de gasto do Supabase: tudo certo";
  const detalhe = blocos.length > 0 ? [...blocos, "", ONDE_OLHAR, ""] : [];
  const rodape = [...avisos.map((t) => `_${t}_`), ""];
  const resumo = [cabecalho, "", titulo, "", ...detalhe, ...rodape].join("\n");

  const corpoDaIssue =
    veredito === "vermelho"
      ? [
          "O vigia diário de gasto do Supabase soou o alarme.",
          "",
          ...detalhe,
          ...rodape,
        ].join("\n")
      : null;

  return { veredito, titulo, resumo, corpoDaIssue };
}
