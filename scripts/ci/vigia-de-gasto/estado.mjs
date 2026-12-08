// O ESTADO e o CICLO do vigia de gasto do Supabase (02/12/2026), em função pura:
// sem rede, sem arquivo, sem relógio. Quem lê e grava o arquivo é coletar.mjs; o
// teste é tests/ci_vigia_de_gasto_coletar_test.ts.
//
// O ESTADO é um JSON que viaja de uma rodada para a outra como artefato do GitHub
// Actions: `{ versao: 1, desde, dias: { [AAAA-MM-DD]: { lojas: { [ref]: {
// bytesSemCache, bytesComCache, funcoes } } } } }`. O formato dos dias é o que
// regras.mjs lê (`lerEstado`); `desde` é o primeiro dia em que o vigia esperava
// dado (os dias de antes de o vigia existir não são lacuna). No artefato ele vai
// CIFRADO (cofre.mjs, 08/12/2026: o repositório é público); aqui é sempre em claro.
//
// POR QUE O ESTADO GUARDA MAIS QUE 14 DIAS: o ritmo olha os 14 dias de antes de
// ontem, mas o EXTRA do ciclo soma o ciclo inteiro (até 31 dias). Cortar em 14
// faria o vigia enxergar só uma parte do mês e subestimar o gasto. Fica o que for
// mais antigo entre o início do ciclo e 14 dias antes de ontem.
//
// FALHA FECHADA: estado anterior que não se lê NÃO vira "primeira rodada" calada:
// `lerEstadoAnterior` devolve `{ erro }` e a coleta deixa o vigia cego.

import { LIMITES, lerEstado, somarDias } from "./regras.mjs";

/* eslint-disable security/detect-object-injection -- as chaves de `dias` são datas AAAA-MM-DD já validadas (RE_DIA, e `lerEstado` no estado anterior). */

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const MS_POR_DIA = 86_400_000;
const paraDia = (ms) => new Date(ms).toISOString().slice(0, 10);
const msDoDia = (dia) => Date.parse(`${dia}T00:00:00Z`);
/** "AAAA-MM-DD" de verdade: o formato certo E um dia que existe (30/02 não existe). */
const diaValido = (dia) =>
  typeof dia === "string" &&
  RE_DIA.test(dia) &&
  Number.isFinite(msDoDia(dia)) &&
  paraDia(msDoDia(dia)) === dia;

/**
 * O ciclo de cobrança que começa no `diaDoMes` (1 a 31) de cada mês e contém
 * `ontem`: `{ inicio, fim }`, `fim` exclusivo. Mês curto: o dia 31 vale o último
 * dia do mês. `diaDoMes` 1 é o mês civil (o padrão do vigia).
 */
export function cicloPorDia(diaDoMes, ontem) {
  if (!Number.isInteger(diaDoMes) || diaDoMes < 1 || diaDoMes > 31) {
    throw new TypeError("o dia do ciclo tem de ser um inteiro de 1 a 31");
  }
  if (!diaValido(ontem)) throw new TypeError("dia inválido");
  const d = new Date(msDoDia(ontem));
  const ano = d.getUTCFullYear();
  const mes = d.getUTCMonth();
  const inicioNoMes = (a, m) => {
    const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
    return Date.UTC(a, m, Math.min(diaDoMes, ultimo));
  };
  const noMesDeOntem = inicioNoMes(ano, mes);
  const inicio =
    noMesDeOntem <= msDoDia(ontem) ? noMesDeOntem : inicioNoMes(ano, mes - 1);
  const dIni = new Date(inicio);
  const fim = inicioNoMes(dIni.getUTCFullYear(), dIni.getUTCMonth() + 1);
  return { inicio: paraDia(inicio), fim: paraDia(fim) };
}

/**
 * Lê o texto do arquivo de estado da rodada anterior. Devolve `{ desde, dias }`
 * ou `{ erro }`. Confere o formato dos dias com a MESMA leitura que as regras
 * usam: um registro torto no arquivo não pode passar daqui e envenenar as
 * rodadas seguintes.
 */
export function lerEstadoAnterior(texto) {
  let bruto;
  try {
    bruto = JSON.parse(texto);
  } catch {
    return { erro: "o arquivo de estado não é um JSON válido" };
  }
  if (
    bruto === null ||
    typeof bruto !== "object" ||
    Array.isArray(bruto) ||
    bruto.versao !== 1 ||
    !diaValido(bruto.desde)
  ) {
    return { erro: "o arquivo de estado não tem `versao` 1 e `desde`" };
  }
  const lido = lerEstado({ dias: bruto.dias });
  if (lido.erro) return { erro: lido.erro };
  return { desde: bruto.desde, dias: bruto.dias };
}

/**
 * Os dias que esta rodada precisa ler: ontem (sempre, também numa repetição da
 * rodada do mesmo dia) e os dias que FALTAM no estado dentro da janela de
 * reposição, nunca antes de `desde`. O mais antigo primeiro.
 */
export function diasParaColetar({ ontem, desde, diasDoEstado, reposicao }) {
  const piso = Math.max(msDoDia(desde), msDoDia(somarDias(ontem, -reposicao)));
  const faltando = [];
  for (let ms = piso; ms < msDoDia(ontem); ms += MS_POR_DIA) {
    const dia = paraDia(ms);
    if (!Object.hasOwn(diasDoEstado, dia)) faltando.push(dia);
  }
  return [...faltando, ontem];
}

/**
 * O estado novo: o anterior mais os dias lidos agora, cortado no que ainda serve
 * (do início do ciclo, ou 14 dias antes de ontem, o que for mais antigo, até
 * ontem). Dia lido agora SUBSTITUI o dia do estado anterior. Não altera as
 * entradas.
 *
 * @param entrada `{ anterior: { desde, dias } | null, ontem, ciclo, lidos,
 *   comecoSemHistorico? }`; `lidos` é `{ [dia]: { [ref]: { bytesSemCache,
 *   bytesComCache, funcoes } } }`. Sem `anterior` (primeira rodada), `desde` é o
 *   `comecoSemHistorico` (o primeiro dia que os logs ainda tinham), ou ontem.
 */
export function mesclarEstado({
  anterior,
  ontem,
  ciclo,
  lidos,
  comecoSemHistorico = ontem,
}) {
  const desde = anterior ? anterior.desde : comecoSemHistorico;
  const corte = Math.min(
    msDoDia(ciclo.inicio),
    msDoDia(somarDias(ontem, -LIMITES.diasDaMediana)),
  );
  const dias = {};
  const juntar = (dia, lojas) => {
    const ms = msDoDia(dia);
    if (ms >= corte && ms <= msDoDia(ontem)) dias[dia] = { lojas };
  };
  for (const [dia, valor] of Object.entries(anterior?.dias ?? {})) {
    juntar(dia, valor.lojas);
  }
  for (const [dia, lojas] of Object.entries(lidos)) juntar(dia, lojas);
  const ordenados = Object.fromEntries(
    Object.entries(dias).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  );
  return { versao: 1, desde, dias: ordenados };
}
