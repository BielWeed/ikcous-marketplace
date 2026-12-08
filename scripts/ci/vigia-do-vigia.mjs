// O "vigia do vigia": lê a resposta de GET /api/saude-publica do app de gestão
// (só a idade da última rodada do vigia e o estado do aviso ao celular do dono)
// e decide VERDE, VERMELHO ou DESLIGADO. Quem roda é
// .github/workflows/vigia-do-vigia.yml; o teste é tests/ci_vigia_do_vigia_test.ts.
//
// Contrato REAL (obterSaudePublica em gestao-assinantes-web/src/worker/avisos.mjs;
// a leitura tolera campos a mais):
//   { "ultimaRodadaHaSegundos": N | null, "aviso": "ligado|falhando|sem_chaves|sem_inscricao" }
//
// O contrato NÃO distingue "o dono nunca armou o aviso" de "armou e a inscrição
// sumiu" (a gestão apaga a inscrição quando o serviço de push devolve 404/410,
// e com ela some o `ultimo_ok`). Quem sabe é o dono: depois de armar o aviso ele
// liga a variável do repositório GESTAO_AVISO_ARMADO. Com ela, `sem_inscricao`
// é VERMELHO (o celular dele não recebe mais nada); sem ela, continua verde.
//
// FALHA FECHADA: resposta ausente, torta ou fora do contrato é VERMELHO. O
// único verde "sem prova" é o DESLIGADO (URL ainda não configurada), e ele diz
// que está desligado. A saída nunca traz a URL nem dado de loja: o log de um
// repositório público é público.
/* eslint-disable security/detect-non-literal-fs-filename -- os dois caminhos vêm do próprio workflow (argumento do passo e GITHUB_STEP_SUMMARY do runner), nunca de entrada externa. */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Passou disto (2 h) sem uma rodada nova, o vigia está parado. */
export const LIMITE_IDADE_SEGUNDOS = 7200;

/**
 * O `aviso` da gestão é TEXTO (estadoDoAviso em avisos.mjs). `falhando` é o único
 * que derruba; `sem_chaves` é o aviso ainda não armado pelo dono, não uma queda do
 * vigia. `sem_inscricao` é "desligado" só enquanto o dono não disse que armou
 * (GESTAO_AVISO_ARMADO); armado, é o celular que deixou de receber. Um Map, e não um objeto: "constructor" não pode
 * virar estado válido por herança.
 */
const ESTADO_DO_AVISO = new Map([
  ["ligado", "ok"],
  ["falhando", "quebrado"],
  ["sem_chaves", "desligado"],
  ["sem_inscricao", "sem_aparelho"],
]);

const verde = (frase) => ({ veredito: "verde", frase });
const vermelho = (frase) => ({ veredito: "vermelho", frase });
// Resposta que não dá para ler não prova que o vigia está vivo: é vermelho.
const ilegivel = (motivo) =>
  vermelho(
    `Não consegui ler a resposta da gestão (${motivo}). Sem prova de que o vigia está vivo, o alerta fica vermelho.`,
  );

/**
 * O texto da variável do repositório GESTAO_AVISO_ARMADO. Vazia = o dono ainda
 * não armou o aviso. Qualquer outro valor liga, exceto os "não" explícitos: um
 * erro de digitação ("true", "sim", "ok") falha FECHADO (cobra o aviso), não aberto.
 */
export function lerAvisoArmado(valor) {
  const v = String(valor ?? "")
    .trim()
    .toLowerCase();
  return v !== "" && !["0", "false", "nao", "não", "no"].includes(v);
}

function quanto(segundos) {
  const minutos = Math.floor(segundos / 60);
  if (minutos < 60) return `${minutos} minuto(s)`;
  return `${Math.floor(minutos / 60)} hora(s) e ${minutos % 60} minuto(s)`;
}

/**
 * @param {{ urlConfigurada: boolean, corpo: string | null, avisoArmado?: boolean }} entrada
 *   `corpo` é o texto da resposta, ou null se a gestão não respondeu;
 *   `avisoArmado` é o que o dono declarou em GESTAO_AVISO_ARMADO (padrão: não).
 * @returns {{ veredito: "verde" | "vermelho" | "desligado", frase: string }}
 */
export function decidir({ urlConfigurada, corpo, avisoArmado = false }) {
  if (!urlConfigurada) {
    return {
      veredito: "desligado",
      frase:
        "vigia-do-vigia desligado: falta GESTAO_URL_PUBLICA (variável do repositório). Nada foi conferido.",
    };
  }
  if (corpo === null || corpo === undefined) {
    return vermelho(
      "A gestão não respondeu (fora do ar, lenta demais ou com erro). Sem resposta, não dá para saber se o vigia está vivo.",
    );
  }

  let dados;
  try {
    dados = JSON.parse(corpo);
  } catch {
    return ilegivel("não é um JSON válido");
  }
  if (dados === null || typeof dados !== "object" || Array.isArray(dados)) {
    return ilegivel("o formato não é o esperado");
  }

  // `null` é o vigia que nunca rodou: não prova vida, então é vermelho também.
  const idade = dados.ultimaRodadaHaSegundos;
  if (typeof idade !== "number" || !Number.isFinite(idade) || idade < 0) {
    return ilegivel("o vigia nunca rodou ou falta a idade da última rodada");
  }
  const estadoBruto = dados.aviso;
  if (typeof estadoBruto !== "string") {
    return ilegivel("falta o estado do aviso");
  }
  const estado = ESTADO_DO_AVISO.get(estadoBruto.trim().toLowerCase());
  if (estado === undefined) {
    return ilegivel("o estado do aviso é desconhecido");
  }

  const problemas = [];
  if (idade > LIMITE_IDADE_SEGUNDOS) {
    problemas.push(
      `O vigia está parado: a última rodada foi há ${quanto(idade)} (o limite é ${quanto(LIMITE_IDADE_SEGUNDOS)}).`,
    );
  }
  if (estado === "quebrado") {
    problemas.push(
      "O aviso ao celular do dono está quebrado: um alerta do vigia não chegaria.",
    );
  }
  if (estado === "sem_aparelho" && avisoArmado) {
    problemas.push(
      "O celular do dono não está recebendo avisos: o aparelho foi desconectado (celular trocado ou app limpo) e nenhum alerta de loja chega mais. Para rearmar, abra o painel da gestão no celular e toque para ativar os avisos.",
    );
  }
  if (problemas.length > 0) return vermelho(problemas.join(" "));

  let aviso = "";
  if (estado === "desligado") {
    aviso =
      " O aviso ao celular ainda não foi armado (sem chaves ou sem aparelho).";
  } else if (estado === "sem_aparelho") {
    // Só chega aqui sem armar: o job não cobra o celular até o dono declarar que armou.
    aviso =
      " O aviso ao celular ainda não foi armado (sem aparelho). Depois de ativar os avisos no painel da gestão, no GitHub, em Settings > Secrets and variables > Actions > aba Variables > New repository variable, crie GESTAO_AVISO_ARMADO com o valor 1 para que a perda do aparelho fique vermelha.";
  }
  return verde(`Tudo certo: o vigia rodou há ${quanto(idade)}.${aviso}`);
}

// ---------- o vigia diário de gasto do Supabase (02/12/2026) ----------
//
// O vigia de gasto (.github/workflows/vigia-de-gasto.yml) roda uma vez por dia, e
// "silêncio nunca vale como tudo bem": se ele parar (agendamento desligado pelo
// GitHub, workflow apagado, segredo que sumiu, minutos acabados), ninguém é avisado
// do gasto. Este passo confere que ele teve uma rodada BEM-SUCEDIDA nas últimas 36
// horas (um dia de agenda, mais o atraso que o GitHub costuma ter, mais uma folga).
// Uma rodada vermelha de gasto, com issue aberta, ainda conta como bem-sucedida: o
// vigia rodou e avisou. A entrada é uma lista `[{ "createdAt": ... }]` que o
// workflow monta com o `gh run list` das rodadas agendadas e das disparadas à mão
// (nunca as de PR), e a falha em obtê-la é VERMELHO (não dá para provar que ele
// está vivo).

/** Passou disto (36 h) sem uma rodada bem-sucedida do vigia de gasto, ele está parado. */
export const LIMITE_GASTO_SEGUNDOS = 36 * 3600;
/** Relógio de runner adiantado até 1 h não é erro; mais que isso, a data não é confiável. */
const TOLERANCIA_DE_RELOGIO_SEGUNDOS = 3600;

const ilegivelGasto = () =>
  vermelho(
    "Não consegui ler a lista de rodadas do vigia de gasto do Supabase. Sem prova de que ele está rodando, o alerta fica vermelho.",
  );

/**
 * @param {{ corpo: string | null, agora: number }} entrada `corpo` é o texto do
 *   `gh run list` (ou null se o gh falhou) e `agora` é `Date.now()`.
 * @returns {{ veredito: "verde" | "vermelho", frase: string }}
 */
export function decidirGasto({ corpo, agora }) {
  if (typeof corpo !== "string") {
    return vermelho(
      "Não consegui consultar as rodadas do vigia de gasto do Supabase (o GitHub não respondeu). Sem isso, não dá para saber se ele está rodando.",
    );
  }
  let rodadas;
  try {
    rodadas = JSON.parse(corpo);
  } catch {
    return ilegivelGasto();
  }
  if (!Array.isArray(rodadas)) return ilegivelGasto();
  if (rodadas.length === 0) {
    return vermelho(
      "O vigia de gasto do Supabase nunca teve uma rodada bem-sucedida. Sem ele, o gasto extra da organização não está sendo vigiado.",
    );
  }
  const datas = [];
  for (const r of rodadas) {
    const texto = r !== null && typeof r === "object" ? r.createdAt : undefined;
    if (typeof texto !== "string") return ilegivelGasto();
    const ms = Date.parse(texto);
    if (!Number.isFinite(ms)) return ilegivelGasto();
    datas.push(ms);
  }
  const recente = Math.max(...datas);
  const idade = Math.floor((agora - recente) / 1000);
  if (idade < -TOLERANCIA_DE_RELOGIO_SEGUNDOS) return ilegivelGasto();
  if (idade > LIMITE_GASTO_SEGUNDOS) {
    return vermelho(
      `O vigia de gasto do Supabase está parado: a última rodada bem-sucedida foi há ${quanto(idade)} (o limite é ${quanto(LIMITE_GASTO_SEGUNDOS)}).`,
    );
  }
  return verde(
    `Tudo certo: o vigia de gasto do Supabase rodou há ${quanto(Math.max(idade, 0))}.`,
  );
}

function main(argv, env) {
  const gasto = argv[0] === "--gasto";
  const arquivo = gasto ? argv[1] : argv[0];
  const corpo =
    arquivo && existsSync(arquivo) ? readFileSync(arquivo, "utf8") : null;
  const { veredito, frase } = gasto
    ? decidirGasto({ corpo, agora: Date.now() })
    : decidir({
        urlConfigurada: (env.GESTAO_URL_PUBLICA ?? "").trim() !== "",
        corpo,
        avisoArmado: lerAvisoArmado(env.GESTAO_AVISO_ARMADO),
      });

  if (veredito === "vermelho") console.log(`::error::${frase}`);
  else console.log(frase);
  if (env.GITHUB_STEP_SUMMARY) {
    const sujeito = gasto
      ? "Vigia do vigia (vigia de gasto)"
      : "Vigia do vigia";
    const titulo =
      veredito === "verde"
        ? `${sujeito}: tudo certo`
        : veredito === "desligado"
          ? `${sujeito}: desligado`
          : `${sujeito}: ATENÇÃO`;
    appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${titulo}\n\n${frase}\n`);
  }
  return veredito === "vermelho" ? 1 : 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
