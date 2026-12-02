// A LEITURA das respostas da API de gestão do Supabase para o vigia de gasto
// (02/12/2026): transforma o que chega de fora no formato que regras.mjs entende.
// Função pura, sem rede: quem faz o GET é a coleta (tarefa seguinte), que passa o
// JSON já lido para cá. O teste é tests/ci_vigia_de_gasto_leitura_test.ts.
//
// FALHA FECHADA: resposta que não dá para entender vira `{ erro }`, nunca zero e
// nunca exceção; a coleta registra o erro como falha de leitura e o vigia fica
// cego (regra 4), em vez de achar que "não houve gasto". A mensagem de erro é uma
// frase fixa: NUNCA carrega pedaço do corpo (o log de um repositório é lido por
// quem tem acesso a ele, e o corpo pode ter dado de loja).
//
// FONTE dos formatos: OpenAPI oficial https://api.supabase.com/api/v1-json, lida
// em 02/12/2026.
//  - GET /v1/organizations/{slug}/projects (limit até 100, offset):
//    { projects: [{ ref, name, status, databases: [{ type,
//      disk_volume_size_gb? }] }], pagination: { count, limit, offset } }
//  - GET /v1/projects/{ref}/billing/addons:
//    { selected_addons: [{ type, variant: { id, name, price: { type, interval,
//      amount, description } } }], available_addons: [...] }
//  - GET /v1/projects/{ref}/analytics/endpoints/logs (SQL, janela de até 24 h):
//    { result: [linhas], error?: texto | objeto }
//  - POST /v1/projects/{ref}/database/query/read-only: lista de linhas.
//
// CONTRATO DE COLUNAS das consultas SQL (a coleta escreve o SQL com estes nomes):
//  - saída de dados: uma linha por cf_cache_status, colunas `cf_cache_status`,
//    `bytes` (soma de response.headers.content_length) e `pedidos` (contagem);
//  - funções: UMA linha com a coluna `chamadas`;
//  - medida semanal: UMA linha com `usuarios_ativos` e `storage_bytes`.
// O ClickHouse devolve inteiros grandes como TEXTO ("123456"): texto numérico é
// aceito. (Se a soma de `bytes` bate com a saída cobrada é NÃO VERIFICADO: ela não
// vê Realtime nem o pooler; por isso é piso, e o fator de calibração a corrige.)

const RE_REF = /^[a-z]{20}$/;
const RE_INTEIRO_EM_TEXTO = /^\d+$/;
const RE_DECIMAL_EM_TEXTO = /^\d+\.\d+$/;
const numeroEmTexto = (v) =>
  RE_INTEIRO_EM_TEXTO.test(v) || RE_DECIMAL_EM_TEXTO.test(v);

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const textoOuNulo = (v) => (typeof v === "string" ? v : null);
const inteiroNaoNegativo = (v) => Number.isInteger(v) && v >= 0;

/** Número não negativo, vindo como número ou como texto; o resto é `null`. */
function lerNumero(v) {
  let n = v;
  if (typeof v === "string") {
    if (!numeroEmTexto(v.trim())) return null;
    n = Number(v);
  }
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}
/** Como `lerNumero`, mas o que não veio (null ou ausente) vale zero. */
const lerNumeroOuZero = (v) =>
  v === null || v === undefined ? 0 : lerNumero(v);

/** Lê o texto de uma resposta como JSON. Não ecoa o corpo no erro. */
export function lerJson(texto) {
  if (typeof texto !== "string") {
    return { erro: "a resposta não veio como texto (corpo não impresso)" };
  }
  try {
    return { valor: JSON.parse(texto) };
  } catch {
    return { erro: "a resposta não é um JSON válido (corpo não impresso)" };
  }
}

// ---------- projetos da organização ----------

/**
 * Uma página da lista de projetos. Devolve `{ projetos: [{ ref, status,
 * discoGb }], total, limite, offset }` ou `{ erro }`. O NOME da loja não sai
 * daqui, de propósito (não deve ir parar em log). `discoGb` é a soma do disco
 * provisionado dos bancos do projeto, e só vale se TODOS informam o tamanho
 * (senão `null` = não medido).
 */
export function lerPaginaDeProjetos(corpo) {
  if (!ehObjeto(corpo) || !Array.isArray(corpo.projects)) {
    return {
      erro: "a lista de projetos não tem `projects` (corpo não impresso)",
    };
  }
  const pag = corpo.pagination;
  if (
    !ehObjeto(pag) ||
    !inteiroNaoNegativo(pag.count) ||
    !inteiroNaoNegativo(pag.limit) ||
    !inteiroNaoNegativo(pag.offset)
  ) {
    return {
      erro: "a lista de projetos não tem `pagination` legível (corpo não impresso)",
    };
  }
  const projetos = [];
  for (const p of corpo.projects) {
    if (!ehObjeto(p) || typeof p.ref !== "string" || !RE_REF.test(p.ref)) {
      return {
        erro: "a lista de projetos tem um item sem `ref` válido (corpo não impresso)",
      };
    }
    const bancos = Array.isArray(p.databases) ? p.databases : [];
    const temDisco = (b) =>
      typeof b?.disk_volume_size_gb === "number" &&
      lerNumero(b.disk_volume_size_gb) !== null;
    const completo = bancos.length > 0 && bancos.every(temDisco);
    const discoGb = completo
      ? bancos.reduce((total, b) => total + b.disk_volume_size_gb, 0)
      : null;
    const status = textoOuNulo(p.status);
    projetos.push({ ref: p.ref, status, discoGb });
  }
  return { projetos, total: pag.count, limite: pag.limit, offset: pag.offset };
}

/**
 * Junta as páginas lidas por `lerPaginaDeProjetos` e confere que a lista está
 * COMPLETA: o total é o mesmo em todas, nenhum ref se repete e a contagem bate
 * com o total. Lista pela metade deixaria projeto sem vigia, por isso é erro.
 */
export function juntarPaginasDeProjetos(paginas) {
  if (!Array.isArray(paginas) || paginas.length === 0) {
    return { erro: "nenhuma página de projetos foi lida" };
  }
  const comErro = paginas.find((p) => !ehObjeto(p) || p.erro !== undefined);
  if (comErro) return { erro: comErro.erro ?? "página de projetos ilegível" };
  const total = paginas[0].total;
  if (paginas.some((p) => p.total !== total)) {
    return { erro: "o total de projetos mudou no meio da leitura" };
  }
  const projetos = [];
  const vistos = new Set();
  for (const pagina of paginas) {
    for (const p of pagina.projetos) {
      if (vistos.has(p.ref))
        return { erro: "um projeto apareceu em duas páginas" };
      vistos.add(p.ref);
      projetos.push(p);
    }
  }
  if (projetos.length !== total) {
    return {
      erro: "a lista de projetos está incompleta (menos que o total informado)",
    };
  }
  return { projetos };
}

// ---------- logs ----------

/** O envelope do analytics: `{ linhas }` ou `{ erro }`. */
function lerEnvelopeDeLogs(corpo) {
  if (!ehObjeto(corpo))
    return { erro: "a resposta de logs não é um objeto (corpo não impresso)" };
  if (corpo.error !== undefined && corpo.error !== null) {
    return { erro: "a consulta de logs devolveu erro (mensagem não impressa)" };
  }
  if (!Array.isArray(corpo.result)) {
    return { erro: "a resposta de logs não tem `result` (corpo não impresso)" };
  }
  return { linhas: corpo.result };
}

/** Saída com cache = resposta servida do cache da CDN (HIT). O resto é sem cache. */
function ehComCache(rotulo) {
  const normalizado = String(rotulo).trim().toUpperCase();
  return normalizado === "HIT";
}

/**
 * Soma a saída de dados de UM dia de UM projeto. Devolve `{ bytesComCache,
 * bytesSemCache, pedidos }` ou `{ erro }`. Linha sem `cf_cache_status` conta SEM
 * cache (o preço mais alto: errar para cima é o lado seguro de um alarme); bytes
 * ausentes contam zero. Resultado vazio é uma loja sem tráfego, não erro.
 */
export function lerLogsDeSaida(corpo) {
  const env = lerEnvelopeDeLogs(corpo);
  if (env.erro) return env;
  const total = { bytesComCache: 0, bytesSemCache: 0, pedidos: 0 };
  for (const linha of env.linhas) {
    if (!ehObjeto(linha))
      return { erro: "uma linha de logs não é um objeto (corpo não impresso)" };
    const rotulo = linha.cf_cache_status;
    if (rotulo !== undefined && rotulo !== null && typeof rotulo !== "string") {
      return {
        erro: "uma linha de logs tem `cf_cache_status` fora do formato",
      };
    }
    const bytes = lerNumeroOuZero(linha.bytes);
    const pedidos = lerNumeroOuZero(linha.pedidos);
    if (bytes === null || pedidos === null) {
      return {
        erro: "uma linha de logs tem número fora do formato (corpo não impresso)",
      };
    }
    if (ehComCache(rotulo ?? "")) total.bytesComCache += bytes;
    else total.bytesSemCache += bytes;
    total.pedidos += pedidos;
  }
  return total;
}

/**
 * O SINAL de que o campo de tamanho sumiu dos logs. `lerLogsDeSaida` conta zero
 * quando `bytes` não vem (a estimativa é um piso), e isso é certo para UMA loja
 * (uma resposta sem corpo tem tamanho zero), mas suspeito para todas: se TODAS as
 * lojas que tiveram visitas somam zero byte, o mais provável é que o Supabase
 * mudou o formato dos logs, e o vigia daria verde medindo nada.
 *
 * @param saidas `[{ ref, bytesComCache, bytesSemCache, pedidos }]`, uma por loja
 *   (o que `lerLogsDeSaida` devolve, com o `ref`).
 * @returns `{ ref: null, etapa: "saida-sem-bytes", status: null }`, uma entrada
 *   pronta para a lista `falhas` das regras (cego), ou `null` se não há sinal.
 *   Loja sem visitas não conta como "com tráfego"; se ninguém teve visita não há
 *   o que dizer sobre bytes (`null`).
 */
export function sinalDeSaidaSemBytes(saidas) {
  if (!Array.isArray(saidas)) {
    throw new TypeError("`saidas` tem de ser uma lista");
  }
  const comVisitas = saidas.filter((s) => s.pedidos > 0);
  const todasSemBytes =
    comVisitas.length > 0 &&
    comVisitas.every((s) => s.bytesSemCache + s.bytesComCache === 0);
  return todasSemBytes
    ? { ref: null, etapa: "saida-sem-bytes", status: null }
    : null;
}

/**
 * A contagem de chamadas de função de UM dia de UM projeto: uma linha com
 * `chamadas`. Uma contagem sempre devolve uma linha; sem linha (ou com mais de
 * uma) a consulta não fez o que se pensava, e isso é erro, não zero.
 */
export function lerLogsDeFuncoes(corpo) {
  const env = lerEnvelopeDeLogs(corpo);
  if (env.erro) return env;
  const { linhas } = env;
  if (linhas.length !== 1) {
    return {
      erro: "a contagem de funções devia vir em uma linha (corpo não impresso)",
    };
  }
  const funcoes = ehObjeto(linhas[0]) ? lerNumero(linhas[0].chamadas) : null;
  if (funcoes === null) {
    return {
      erro: "a contagem de funções não tem `chamadas` numérico (corpo não impresso)",
    };
  }
  return { funcoes };
}

// ---------- adicionais pagos ----------

/**
 * Os adicionais CONTRATADOS (`selected_addons`) de um projeto, normalizados:
 * `[{ tipo, id, nome, preco: { tipo, intervalo, valor, descricao } | null }]`.
 * Tipo que o Supabase criar amanhã NÃO é erro de leitura: tem de chegar às regras
 * e alarmar (um erro aqui o esconderia atrás de "vigia cego"). Preço ausente vira
 * `null`; só falta de `type` ou de `variant.id` é erro.
 */
export function lerAdicionais(corpo) {
  if (!ehObjeto(corpo) || !Array.isArray(corpo.selected_addons)) {
    return {
      erro: "a resposta de adicionais não tem `selected_addons` (corpo não impresso)",
    };
  }
  const adicionais = [];
  for (const a of corpo.selected_addons) {
    if (!ehObjeto(a) || typeof a.type !== "string" || a.type === "") {
      return { erro: "um adicional não tem `type` (corpo não impresso)" };
    }
    const v = a.variant;
    if (!ehObjeto(v) || typeof v.id !== "string" || v.id === "") {
      return { erro: "um adicional não tem `variant.id` (corpo não impresso)" };
    }
    const p = v.price;
    adicionais.push({
      tipo: a.type,
      id: v.id,
      nome: textoOuNulo(v.name),
      preco: ehObjeto(p)
        ? {
            tipo: textoOuNulo(p.type),
            intervalo: textoOuNulo(p.interval),
            valor: Number.isFinite(p.amount) ? p.amount : null,
            descricao: textoOuNulo(p.description),
          }
        : null,
    });
  }
  return { adicionais };
}

// ---------- medida semanal ----------

/**
 * A consulta SQL semanal de UM projeto (usuários com login no ciclo e bytes de
 * `storage.objects`): uma linha com `usuarios_ativos` e `storage_bytes`.
 * Devolve `{ usuariosAtivos, storageBytes }` ou `{ erro }`.
 */
export function lerMedidaSemanal(corpo) {
  if (!Array.isArray(corpo) || corpo.length !== 1 || !ehObjeto(corpo[0])) {
    return {
      erro: "a medida semanal devia vir em uma linha (corpo não impresso)",
    };
  }
  const usuariosAtivos = lerNumero(corpo[0].usuarios_ativos);
  const storageBytes = lerNumero(corpo[0].storage_bytes);
  if (usuariosAtivos === null || storageBytes === null) {
    return {
      erro: "a medida semanal tem coluna ausente ou fora do formato (corpo não impresso)",
    };
  }
  return { usuariosAtivos, storageBytes };
}
