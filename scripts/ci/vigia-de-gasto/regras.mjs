// As REGRAS do vigia de gasto do Supabase (02/12/2026), em função pura: entram os
// números do ciclo, sai a lista de alarmes. Nenhuma rede, nenhum arquivo, nenhum
// relógio (o "hoje" vem de fora): é o que se testa sem tocar em loja real.
// O desenho está em DESENHO-VIGIA-DE-GASTO-SUPABASE-02-12.md (seções 2 e 4); o
// teste é tests/ci_vigia_de_gasto_regras_test.ts.
//
// POR QUE EXISTE: o dono desligou o teto de gasto (Spend Cap) da organização
// "IKCOUS Lojas". Sem o teto, um robô puxando fotos vira fatura. Este módulo é a
// rede de segurança: diz, uma vez por dia, se o gasto extra estimado passou do
// que o dono aceita (US$ 2 por loja), se o ritmo de saída de dados saiu do
// normal, se apareceu um adicional pago que ninguém contratou, e, acima de tudo,
// se o próprio vigia ficou cego. SILÊNCIO NUNCA VALE COMO "TUDO BEM".
//
// A CONTA (a cota do plano Pro é da ORGANIZAÇÃO, não de cada loja):
//   extra da org = soma, por item, de máx(0, uso da org - cota da org) x preço
//   alarme       = US$ 2 x N lojas (vermelho); metade disso (amarelo)
// Cotas e preços: página de preços do Supabase, lida em 02/12/2026.
//
// O QUE NÃO ESTÁ AQUI: ler a API, guardar estado, avisar o dono. Aqui só a
// decisão. Quem lê a API e normaliza as respostas é leitura.mjs; quem escreve a
// mensagem é mensagem.mjs; quem junta tudo é a coleta (tarefa seguinte).
//
// SUPOSIÇÕES (todas do desenho, nenhuma validada com a fatura real):
//  - 1 GB = 1e9 bytes. O vigia estima um PISO da saída de dados; o fator de
//    calibração (`fatorDeCalibracao`) corrige a razão contra a tela "Usage".
//  - com cache = resposta com cf_cache_status HIT; o resto é sem cache (quem
//    classifica é leitura.mjs, e o que não sabe vale sem cache, que é mais caro).
//  - os números 3x, 10 GB e 14 dias do ritmo são proposta, a calibrar nas
//    primeiras semanas (LIMITES). A comparação de dinheiro é em CENTAVOS.
//  - a ÚNICA computação esperada é `ci_micro` (ESPERADO_PADRAO); o chamador pode
//    trocar a lista pelo dado versionado.

/* eslint-disable security/detect-object-injection -- as chaves vêm de constantes e de refs/dias já validados pelo próprio módulo (RE_REF, AAAA-MM-DD), nunca de entrada solta. */
/** 1 GB = 1e9 bytes (ver SUPOSIÇÕES). */
export const BYTES_POR_GB = 1e9;

/** Cotas incluídas no plano Pro, por ORGANIZAÇÃO (o disco é por projeto). */
export const COTAS = Object.freeze({
  saidaSemCacheGb: 250,
  saidaComCacheGb: 250,
  usuariosAtivos: 100_000,
  storageGb: 100,
  funcoes: 2_000_000,
  discoPorLojaGb: 8,
});

/** Preço do EXCEDENTE, em dólar (a unidade está no nome). */
export const PRECOS = Object.freeze({
  saidaSemCacheGb: 0.09,
  saidaComCacheGb: 0.03,
  usuarioAtivo: 0.00325,
  storageGb: 0.0213,
  discoGb: 0.125,
  funcaoPorMilhao: 2,
});

/** Os limites do alarme. Os de ritmo são proposta, a calibrar com a Savy. */
export const LIMITES = Object.freeze({
  usdPorLoja: 2,
  fracaoAmarelo: 0.5,
  fatorDoRitmo: 3,
  pisoDoRitmoGb: 10,
  diasDaMediana: 14,
  diasDaProjecao: 3,
  culpadas: 3,
});

/** O adicional que NÃO é motivo de alarme: a computação do tamanho contratado. */
export const ESPERADO_PADRAO = Object.freeze({
  computacao: Object.freeze(["ci_micro"]),
});

const TIPO_COMPUTACAO = "compute_instance";
const RE_REF = /^[a-z]{20}$/;
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const MS_POR_DIA = 86_400_000;

// ---------- datas (UTC, "AAAA-MM-DD") ----------

function msDoDia(dia) {
  if (typeof dia !== "string" || !RE_DIA.test(dia)) {
    throw new TypeError("dia inválido: o formato é AAAA-MM-DD");
  }
  const ms = Date.parse(`${dia}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== dia) {
    throw new TypeError("dia inválido: essa data não existe");
  }
  return ms;
}
const paraDia = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Soma `n` dias (pode ser negativo) a um dia "AAAA-MM-DD". */
export const somarDias = (dia, n) => paraDia(msDoDia(dia) + n * MS_POR_DIA);

/** O mês civil que contém o dia: `{ inicio, fim }`, `fim` exclusivo. */
export function cicloDoMes(dia) {
  const d = new Date(msDoDia(dia));
  const ano = d.getUTCFullYear();
  const mes = d.getUTCMonth();
  return {
    inicio: paraDia(Date.UTC(ano, mes, 1)),
    fim: paraDia(Date.UTC(ano, mes + 1, 1)),
  };
}

/** Os dias de `de` a `ate`, inclusive; vazio se `de` vem depois de `ate`. */
function diasEntre(de, ate) {
  const fim = msDoDia(ate);
  const lista = [];
  for (let ms = msDoDia(de); ms <= fim; ms += MS_POR_DIA)
    lista.push(paraDia(ms));
  return lista;
}

// ---------- contas ----------

const centavos = (usd) => Math.round(usd * 100);
const arredondar = (usd) => Math.round(usd * 1e6) / 1e6;
const excesso = (usado, cota) => Math.max(0, usado - cota);
const soma = (lista) => lista.reduce((total, v) => total + v, 0);
const somaDeExcessos = (lista, cota) =>
  soma(lista.map((v) => excesso(v, cota)));

/** A mediana; lista vazia vale 0 (o piso do ritmo cobre o "sem histórico"). */
export function mediana(valores) {
  const n = valores.length;
  if (n === 0) return 0;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(n / 2);
  return n % 2 === 1
    ? ordenados[meio]
    : (ordenados[meio - 1] + ordenados[meio]) / 2;
}

/**
 * O extra em dólar da organização, item por item.
 * @param uso `{ saidaSemCacheBytes, saidaComCacheBytes, funcoes, usuariosAtivos,
 *   storageBytes, discoGbPorLoja }`; os três últimos aceitam `null` = "não medido"
 *   (ficam em `naoMedidos` e não entram na conta, que passa a ser um piso).
 * @param opcoes `{ fator }`: a razão de calibração, multiplica o total.
 */
export function calcularExtra(uso, { fator = 1 } = {}) {
  const itens = [];
  const naoMedidos = [];
  const somar = (item, unidade, usado, cota, excedente, precoPorUnidade) =>
    itens.push({
      item,
      unidade,
      usado,
      cota,
      excedente,
      usd: excedente * precoPorUnidade,
    });

  const semCacheGb = uso.saidaSemCacheBytes / BYTES_POR_GB;
  const comCacheGb = uso.saidaComCacheBytes / BYTES_POR_GB;
  somar(
    "saidaSemCache",
    "GB",
    semCacheGb,
    COTAS.saidaSemCacheGb,
    excesso(semCacheGb, COTAS.saidaSemCacheGb),
    PRECOS.saidaSemCacheGb,
  );
  somar(
    "saidaComCache",
    "GB",
    comCacheGb,
    COTAS.saidaComCacheGb,
    excesso(comCacheGb, COTAS.saidaComCacheGb),
    PRECOS.saidaComCacheGb,
  );
  somar(
    "funcoes",
    "milhão de chamadas",
    uso.funcoes / 1e6,
    COTAS.funcoes / 1e6,
    excesso(uso.funcoes, COTAS.funcoes) / 1e6,
    PRECOS.funcaoPorMilhao,
  );

  if (uso.usuariosAtivos === null) naoMedidos.push("usuariosAtivos");
  else {
    somar(
      "usuariosAtivos",
      "usuários",
      uso.usuariosAtivos,
      COTAS.usuariosAtivos,
      excesso(uso.usuariosAtivos, COTAS.usuariosAtivos),
      PRECOS.usuarioAtivo,
    );
  }
  if (uso.storageBytes === null) naoMedidos.push("storage");
  else {
    const gb = uso.storageBytes / BYTES_POR_GB;
    somar(
      "storage",
      "GB",
      gb,
      COTAS.storageGb,
      excesso(gb, COTAS.storageGb),
      PRECOS.storageGb,
    );
  }
  if (uso.discoGbPorLoja === null) naoMedidos.push("disco");
  else {
    somar(
      "disco",
      "GB",
      soma(uso.discoGbPorLoja),
      COTAS.discoPorLojaGb * uso.discoGbPorLoja.length,
      somaDeExcessos(uso.discoGbPorLoja, COTAS.discoPorLojaGb),
      PRECOS.discoGb,
    );
  }

  const totalUsd = arredondar(soma(itens.map((i) => i.usd)) * fator);
  return {
    itens: itens.map((i) => ({ ...i, usd: arredondar(i.usd) })),
    totalUsd,
    naoMedidos,
  };
}

// ---------- o que entra ----------

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const naoNegativo = (v) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

/**
 * Lê o arquivo de estado (um registro por dia e por loja). Falha FECHADA: um
 * estado torto vira `{ erro }`, nunca "dia sem uso". As chaves viram `Map`, e o
 * ref só vale com 20 letras, para uma chave `__proto__` nunca virar prototype.
 */
export function lerEstado(estado) {
  if (!ehObjeto(estado) || !ehObjeto(estado.dias)) {
    return { erro: "o estado não tem o objeto `dias`" };
  }
  const dias = new Map();
  for (const [dia, valor] of Object.entries(estado.dias)) {
    try {
      msDoDia(dia);
    } catch {
      return { erro: "o estado tem uma chave de dia que não é AAAA-MM-DD" };
    }
    if (!ehObjeto(valor) || !ehObjeto(valor.lojas)) {
      return { erro: "um dia do estado não tem o objeto `lojas`" };
    }
    const lojas = new Map();
    for (const [ref, r] of Object.entries(valor.lojas)) {
      const bom =
        RE_REF.test(ref) &&
        ehObjeto(r) &&
        naoNegativo(r.bytesSemCache) &&
        naoNegativo(r.bytesComCache) &&
        naoNegativo(r.funcoes);
      if (!bom)
        return { erro: "um registro de loja do estado está fora do formato" };
      lojas.set(ref, {
        semCache: r.bytesSemCache,
        comCache: r.bytesComCache,
        funcoes: r.funcoes,
      });
    }
    dias.set(dia, lojas);
  }
  const snapshots = new Map();
  if (estado.snapshots !== undefined) {
    if (!ehObjeto(estado.snapshots)) {
      return { erro: "o estado tem `snapshots` que não é um objeto" };
    }
    for (const [ref, s] of Object.entries(estado.snapshots)) {
      const bom =
        RE_REF.test(ref) &&
        ehObjeto(s) &&
        naoNegativo(s.usuariosAtivos) &&
        naoNegativo(s.storageBytes);
      if (!bom)
        return { erro: "um snapshot semanal do estado está fora do formato" };
      snapshots.set(ref, s);
    }
  }
  return { dias, snapshots };
}

/** A lista de lojas (refs únicos). Lista torta é erro do chamador: lança. */
function lerProjetos(projetos) {
  if (!Array.isArray(projetos))
    throw new TypeError("`projetos` tem de ser uma lista");
  const lojas = new Map();
  for (const p of projetos) {
    if (!ehObjeto(p) || typeof p.ref !== "string" || !RE_REF.test(p.ref)) {
      throw new TypeError("`projetos` tem item sem `ref` de 20 letras");
    }
    lojas.set(p.ref, p.discoGb);
  }
  return lojas;
}

function numeroOu(valor, padrao, nome) {
  const v = valor ?? padrao;
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new TypeError(`\`${nome}\` tem de ser um número`);
  }
  return v;
}

function ehEsperado(adicional, esperado) {
  return (
    adicional?.tipo === TIPO_COMPUTACAO &&
    esperado.computacao.includes(adicional.id)
  );
}

/** As lojas que mais contribuíram: maior primeiro, empate pelo ref, só quem > 0. */
function topLojas(bytesPorLoja) {
  return [...bytesPorLoja]
    .filter(([, bytes]) => bytes > 0)
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, LIMITES.culpadas)
    .map(([ref, bytes]) => ({ ref, bytes }));
}

const somaDaLoja = (r) => r.semCache + r.comCache;
const totalDoDia = (lojas) => soma([...lojas.values()].map(somaDaLoja));

// ---------- a avaliação ----------

/**
 * Aplica as quatro regras e devolve o resultado.
 *
 * @param entrada
 *  - `hoje`: "AAAA-MM-DD" (UTC). O dia FECHADO que se avalia é o de ontem.
 *  - `estado`: `{ dias: { [dia]: { lojas: { [ref]: { bytesSemCache,
 *    bytesComCache, funcoes } } } }, snapshots?: { [ref]: { usuariosAtivos,
 *    storageBytes } } }`. Toda loja ativa tem registro (com zeros) em cada dia.
 *  - `projetos`: `[{ ref, discoGb? }]`, a lista das lojas da org (dá o N).
 *  - `adicionais`: `{ [ref]: [{ tipo, id, nome, preco }] }` (leitura.mjs).
 *  - `falhas`: `[{ ref, etapa, status }]` das leituras que não deram certo; TODA
 *    entrada conta como falha, qualquer que seja o `status` (null = sem resposta).
 *  - `esperado?`: `{ computacao: [ids] }`; `ciclo?`: `{ inicio, fim }` (fim
 *    exclusivo; o padrão é o mês civil de ontem, mas o Supabase cobra pelo ciclo
 *    da assinatura); `desde?`: o primeiro dia em que há dado esperado (padrão: o
 *    início do ciclo); `fatorDeCalibracao?` (padrão 1); `limiteUsdPorLoja?`
 *    (padrão 2; informar valor menor, até negativo, força o vermelho).
 *
 * Erro de quem chama (data inválida, lista torta) LANÇA. Dado de fora que não
 * se lê (estado corrompido) NÃO lança: vira alarme de vigia cego.
 *
 * Não altera a entrada, e rodar duas vezes dá o mesmo resultado.
 * @returns `{ veredito, hoje, ontem, ciclo, nLojas, limiteUsd, extra, saida,
 *   alarmes }`; `veredito` é "verde", "amarelo" ou "vermelho".
 */
export function avaliar(entrada) {
  const ontem = somarDias(entrada.hoje, -1);
  const limiteUsdPorLoja = numeroOu(
    entrada.limiteUsdPorLoja,
    LIMITES.usdPorLoja,
    "limiteUsdPorLoja",
  );
  const fator = numeroOu(entrada.fatorDeCalibracao, 1, "fatorDeCalibracao");
  if (fator <= 0) {
    // fator 0 ou negativo zeraria a conta em silêncio
    throw new TypeError("`fatorDeCalibracao` tem de ser maior que zero");
  }
  const esperado = entrada.esperado ?? ESPERADO_PADRAO;
  if (!Array.isArray(esperado.computacao)) {
    throw new TypeError("`esperado.computacao` tem de ser uma lista");
  }
  const lojas = lerProjetos(entrada.projetos);
  const refs = [...lojas.keys()];
  const nLojas = refs.length;
  const ciclo = entrada.ciclo ?? cicloDoMes(ontem);
  if (
    !(
      msDoDia(ciclo.inicio) <= msDoDia(ontem) &&
      msDoDia(ontem) < msDoDia(ciclo.fim)
    )
  ) {
    throw new TypeError("o dia fechado (ontem) tem de estar dentro do ciclo");
  }
  const desde = entrada.desde ?? ciclo.inicio;
  msDoDia(desde);
  if (!Array.isArray(entrada.falhas)) {
    // sem a lista não dá para saber se alguma leitura falhou: não é "nenhuma falha"
    throw new TypeError("`falhas` tem de ser uma lista (vazia se nada falhou)");
  }
  const falhas = entrada.falhas;

  const base = {
    hoje: entrada.hoje,
    ontem,
    ciclo: { inicio: ciclo.inicio, fim: ciclo.fim },
    nLojas,
    limiteUsd: limiteUsdPorLoja * nLojas,
  };
  const lido = lerEstado(entrada.estado);
  if (lido.erro) {
    return {
      ...base,
      veredito: "vermelho",
      extra: null,
      saida: null,
      alarmes: [
        {
          regra: "cego",
          nivel: "vermelho",
          motivos: [{ tipo: "estado-ilegivel", detalhe: lido.erro }],
        },
      ],
    };
  }
  const { dias, snapshots } = lido;
  const alarmes = [];
  const limiteVermelho = centavos(limiteUsdPorLoja * nLojas);
  const limiteAmarelo = centavos(
    limiteUsdPorLoja * LIMITES.fracaoAmarelo * nLojas,
  );

  // --- o uso do ciclo até ontem ---
  const diasDoCiclo = diasEntre(ciclo.inicio, ontem).filter((d) => dias.has(d));
  const somarRegistros = (dia) => {
    const total = { semCache: 0, comCache: 0, funcoes: 0 };
    for (const r of dia) {
      total.semCache += r.semCache;
      total.comCache += r.comCache;
      total.funcoes += r.funcoes;
    }
    return total;
  };
  const usoDoCiclo = { semCache: 0, comCache: 0, funcoes: 0 };
  const bytesDoCicloPorLoja = new Map();
  for (const d of diasDoCiclo) {
    const t = somarRegistros(dias.get(d).values());
    usoDoCiclo.semCache += t.semCache;
    usoDoCiclo.comCache += t.comCache;
    usoDoCiclo.funcoes += t.funcoes;
    for (const [ref, r] of dias.get(d)) {
      bytesDoCicloPorLoja.set(
        ref,
        (bytesDoCicloPorLoja.get(ref) ?? 0) + somaDaLoja(r),
      );
    }
  }

  // --- o que o vigia não mede por dia: usuários, armazenamento e disco ---
  const temSnapshotDeTodas =
    refs.length > 0 && refs.every((r) => snapshots.has(r));
  const discos = refs.map((r) => lojas.get(r));
  const usoMedido = {
    usuariosAtivos: temSnapshotDeTodas
      ? soma(refs.map((r) => snapshots.get(r).usuariosAtivos))
      : null,
    storageBytes: temSnapshotDeTodas
      ? soma(refs.map((r) => snapshots.get(r).storageBytes))
      : null,
    discoGbPorLoja:
      discos.length > 0 && discos.every(naoNegativo) ? discos : null,
  };
  const extra = calcularExtra(
    {
      saidaSemCacheBytes: usoDoCiclo.semCache,
      saidaComCacheBytes: usoDoCiclo.comCache,
      funcoes: usoDoCiclo.funcoes,
      ...usoMedido,
    },
    { fator },
  );

  // --- regra 1: dinheiro ---
  const extraUsd = extra.totalUsd;
  let dinheiroVermelho = false;
  if (centavos(extraUsd) > limiteVermelho) {
    dinheiroVermelho = true;
    alarmes.push({
      regra: "dinheiro",
      nivel: "vermelho",
      extraUsd,
      limiteUsd: limiteVermelho / 100,
      nLojas,
      culpadas: topLojas(bytesDoCicloPorLoja),
    });
  } else if (centavos(extraUsd) > limiteAmarelo) {
    alarmes.push({
      regra: "dinheiro",
      nivel: "amarelo",
      extraUsd,
      limiteUsd: limiteVermelho / 100,
      nLojas,
      culpadas: topLojas(bytesDoCicloPorLoja),
    });
  }

  // --- regra 2a: o pico de saída de ontem ---
  let saida = null;
  if (dias.has(ontem)) {
    const saidaOntemBytes = totalDoDia(dias.get(ontem));
    const historico = diasEntre(
      somarDias(ontem, -LIMITES.diasDaMediana),
      somarDias(ontem, -1),
    )
      .filter((d) => dias.has(d))
      .map((d) => totalDoDia(dias.get(d)));
    const medianaBytes = mediana(historico);
    const pisoBytes = LIMITES.pisoDoRitmoGb * BYTES_POR_GB;
    const limiarBytes = Math.max(
      LIMITES.fatorDoRitmo * medianaBytes,
      pisoBytes,
    );
    saida = {
      ontemGb: saidaOntemBytes / BYTES_POR_GB,
      medianaGb: medianaBytes / BYTES_POR_GB,
      limiarGb: limiarBytes / BYTES_POR_GB,
    };
    if (saidaOntemBytes > limiarBytes) {
      const ontemPorLoja = new Map(
        [...dias.get(ontem)].map(([ref, r]) => [ref, somaDaLoja(r)]),
      );
      alarmes.push({
        regra: "ritmo",
        motivo: "pico",
        nivel: "vermelho",
        saidaOntemGb: saida.ontemGb,
        medianaGb: saida.medianaGb,
        limiarGb: saida.limiarGb,
        culpadas: topLojas(ontemPorLoja),
      });
    }
  }

  // --- regra 2b: a projeção do ciclo (média dos últimos 3 dias x dias que faltam) ---
  const diasQueFaltam = diasEntre(
    entrada.hoje,
    somarDias(ciclo.fim, -1),
  ).length;
  const ultimos = diasEntre(
    somarDias(ontem, 1 - LIMITES.diasDaProjecao),
    ontem,
  ).filter((d) => dias.has(d));
  if (diasQueFaltam > 0 && !dinheiroVermelho && ultimos.length > 0) {
    const recentes = ultimos.map((d) => somarRegistros(dias.get(d).values()));
    const media = (campo) =>
      soma(recentes.map((t) => t[campo])) / recentes.length;
    const projetado = calcularExtra(
      {
        saidaSemCacheBytes:
          usoDoCiclo.semCache + media("semCache") * diasQueFaltam,
        saidaComCacheBytes:
          usoDoCiclo.comCache + media("comCache") * diasQueFaltam,
        funcoes: usoDoCiclo.funcoes + media("funcoes") * diasQueFaltam,
        ...usoMedido,
      },
      { fator },
    );
    const extraProjetadoUsd = projetado.totalUsd;
    if (centavos(extraProjetadoUsd) > limiteVermelho) {
      const recentesPorLoja = new Map();
      for (const d of ultimos) {
        for (const [ref, r] of dias.get(d)) {
          recentesPorLoja.set(
            ref,
            (recentesPorLoja.get(ref) ?? 0) + somaDaLoja(r),
          );
        }
      }
      alarmes.push({
        regra: "ritmo",
        motivo: "projecao",
        nivel: "vermelho",
        extraProjetadoUsd,
        limiteUsd: limiteVermelho / 100,
        diasQueFaltam,
        culpadas: topLojas(recentesPorLoja),
      });
    }
  }

  // --- regra 3: adicional pago que ninguém contratou ---
  const adicionais = ehObjeto(entrada.adicionais) ? entrada.adicionais : {};
  for (const ref of refs) {
    const lista = Object.hasOwn(adicionais, ref) ? adicionais[ref] : null;
    if (!Array.isArray(lista)) continue;
    for (const a of lista) {
      if (ehEsperado(a, esperado)) continue;
      alarmes.push({
        regra: "adicional",
        nivel: "vermelho",
        ref,
        tipo: a?.tipo ?? null,
        id: a?.id ?? null,
        nome: a?.nome ?? null,
        preco: ehObjeto(a?.preco) ? { ...a.preco } : null,
      });
    }
  }

  // --- regra 4: vigia cego ---
  const motivos = [];
  if (nLojas === 0) motivos.push({ tipo: "sem-lojas" });
  // O dia fechado (ontem) é SEMPRE esperado: um `desde` depois dele (ou fora do
  // ciclo) não o dispensa, senão uma loja sem nenhum dia no estado viraria verde.
  const primeiroEsperado = desde > ciclo.inicio ? desde : ciclo.inicio;
  for (const dia of diasEntre(
    primeiroEsperado > ontem ? ontem : primeiroEsperado,
    ontem,
  )) {
    if (!dias.has(dia)) motivos.push({ tipo: "dia-faltando", dia });
  }
  if (dias.has(ontem)) {
    for (const ref of refs) {
      if (!dias.get(ontem).has(ref))
        motivos.push({ tipo: "sem-registro-do-dia", ref });
    }
  }
  // TODA entrada de `falhas` é uma falha: quem põe a entrada na lista está dizendo
  // que a leitura não deu certo, e o `status` é só informação (um 2xx ali é uma
  // resposta que a coleta não conseguiu entender, não "tudo bem"). Entrada que
  // nem é objeto também vale: lista torta não pode virar silêncio.
  for (const f of falhas) {
    const entrada = ehObjeto(f) ? f : {};
    motivos.push({
      tipo: "falha-de-leitura",
      ref: entrada.ref ?? null,
      etapa: entrada.etapa ?? null,
      status: entrada.status ?? null,
    });
  }
  for (const ref of refs) {
    const jaFalhou = falhas.some(
      (f) => ehObjeto(f) && f.ref === ref && f.etapa === "addons",
    );
    if (!Array.isArray(adicionais[ref]) && !jaFalhou) {
      motivos.push({ tipo: "sem-adicionais", ref });
    }
  }
  if (motivos.length > 0)
    alarmes.push({ regra: "cego", nivel: "vermelho", motivos });

  const veredito = alarmes.some((a) => a.nivel === "vermelho")
    ? "vermelho"
    : alarmes.some((a) => a.nivel === "amarelo")
      ? "amarelo"
      : "verde";
  return { ...base, veredito, extra, saida, alarmes };
}
