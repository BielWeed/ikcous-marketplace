/**
 * org-ao-vivo.mjs — a conferência AO VIVO de que cada loja do inventário do
 * job está na org central do Supabase (01/12/2026, tarefa T6e da
 * SPEC-T6-FROTA-NO-JOB-01-12, §1.3 invariantes 2 e 15; atualizada em T54-05
 * para leitura paginada na Management API para escala 300+ lojas).
 *
 * POR QUE EXISTE: o job da frota atualiza todas as lojas com UM token, o da
 * org central (SUPABASE_ACCESS_TOKEN_LOJAS). O cadastro (lojas.json) DIZ que
 * a loja usa o segredo da org (inventario-do-job.mjs, T6d); só a API diz se
 * ela ESTÁ na org. Loja fora da org com o segredo da org é cadastro errado, e
 * o job não a toca.
 *
 * O QUE FAZ:
 *  - Caminho padrão de produção (`fetchImpl !== undefined ||
 *    executarArquivo === undefined`): pagina a Management API do Supabase
 *    (`GET https://api.supabase.com/v1/organizations/{slug}/projects?limit=100&offset=N`)
 *    com `Authorization: Bearer <token>`, `Accept: application/json`,
 *    `redirect: "error"`, prazo total compartilhado via `AbortController`,
 *    teto de corpo por página em streaming e guardas fail-closed de paginação
 *    (teto `MAX_PAGINAS_ORG = 50` e detecção de estagnação). Isso elimina o
 *    truncamento em 100 projetos do `GET /v1/projects`.
 *  - Caminho legado de CLI (apenas quando `executarArquivo` é injetado sem
 *    `fetchImpl`, preservando as suítes legadas sem rede): UMA leitura,
 *    `supabase projects list -o json`, pelo executor injetado com o ambiente
 *    de chaves EXATAS {PATH, HOME, SUPABASE_ACCESS_TOKEN} (invariante 15).
 *  - Com inventário vazio não lê nada (não há o que conferir).
 *
 * O QUE DEVOLVE:
 *   { ok: true, motivo: null, lojas, recusadas }
 *     lojas      as do inventário cujo ref aparece na lista, EXATO (campo
 *                `ref`, ou `id` quando o `ref` não vem), pertencente à org;
 *                na ordem da entrada;
 *     recusadas  [{ projeto, ref, motivo: FORA_DA_ORG, detalhe }]: as que
 *                não aparecem (ou, no caminho CLI, aparecem com o slug de
 *                outra org);
 *   { ok: false, motivo: INVENTARIO_INVALIDO, detalhe }  — SEM `lojas`.
 *
 * FALHA FECHADA (o que não se lê nunca vira "todas na org" nem "nenhuma"):
 * é INVENTARIO_INVALIDO a entrada torta (lojas que não são lista, ref fora
 * do formato ou repetido, sem slug, sem token, opções inválidas) — antes de
 * tocar rede ou CLI —; falha de rede/HTTP/redirect/URL divergente/prazo;
 * corpo acima do teto, não-JSON, fora do schema `{ projects: [...] }` (API)
 * ou array (CLI), item sem ref válido, `ref` e `id` que discordam, item de
 * outra org na rota escopada da org, item sem `organization_slug` sem URL
 * exata confirmada, paginação estagnada ou acima de `MAX_PAGINAS_ORG`; e a
 * lista em que NENHUMA loja do inventário (não vazio) aparece.
 *
 * NADA VAZA: o detalhe nunca leva o token, a URL, o corpo cru, o stderr nem
 * a mensagem/stack/cause de erros externos; só motivos fechados, códigos
 * seguros e os refs do inventário (que moram no repositório). Ref e slug de
 * projeto alheio nunca são impressos.
 *
 * O QUE NÃO É DAQUI: o filtro do cadastro (T6d), a checagem por filho do
 * transporte (TOKEN_FORA_DA_ORG, T3) e o alcance do token (que ele enxerga
 * SÓ a org: medir-token-da-org.cjs).
 */

import { execFile } from "node:child_process";

export const MOTIVOS_DA_ORG_AO_VIVO = Object.freeze({
  FORA_DA_ORG: "FORA_DA_ORG",
  INVENTARIO_INVALIDO: "INVENTARIO_INVALIDO",
});

/** A leitura CLI legada, sempre a mesma: o formato JSON da lista de projetos. */
export const ARGS_DA_LISTA = Object.freeze(["projects", "list", "-o", "json"]);

/** Prazo total da leitura (o mesmo do `respondeu` do orquestrar-release.mjs). */
export const TEMPO_LIMITE_DA_LISTA_MS = 60_000;

/** Tamanho fixo de página na Management API `/v1/organizations/{slug}/projects`. */
export const TAMANHO_PAGINA_ORG = 100;

/** Teto de páginas (até 5.000 projetos); atingir cheio falha fechado, nunca trunca. */
export const MAX_PAGINAS_ORG = 50;

/** Teto de corpo por página em bytes (2 MiB), aplicado em streaming. */
export const MAX_BYTES_PAGINA_ORG = 2 * 1024 * 1024;

/** Base fixa da Management API: nunca vem de env nem opção (o token iria junto). */
const API_BASE_SUPABASE = "https://api.supabase.com";
const RE_REF = /^[a-z]{20}$/;
const RE_TOKEN = /^[\x21-\x7e]+$/;
const RE_DIGITOS = /^\d+$/;
const RE_SLUG_SEPARADOR = /[/\\?#]/;
const ENCODER = new TextEncoder();
const texto = (v) => typeof v === "string" && v.length > 0;

/**
 * O executor real: execFile como promessa, SEM shell, com as opções tais
 * como vieram (o `env` é o de chaves exatas; o execFile não o completa com o
 * do processo). → { stdout }; erro do execFile (saída != 0, prazo, ENOENT)
 * REJEITA. `execFileImpl` só muda em teste.
 */
export function executorDoCli(execFileImpl = execFile) {
  return (comando, args, opcoes) =>
    new Promise((ok, falhou) => {
      execFileImpl(
        comando,
        args,
        { ...opcoes, shell: false },
        (erro, stdout) => {
          if (erro) falhou(erro);
          else ok({ stdout });
        },
      );
    });
}

/** Só o código de saída do erro, se for número ou nome (ENOENT) — nunca a
 * mensagem, que cita a linha de comando e o stderr. */
function codigoSeguro(erro) {
  const c = erro?.code;
  if (typeof c === "number") return String(c);
  return typeof c === "string" && /^[A-Z]{1,20}$/.test(c) ? c : "?";
}

/**
 * Os refs da lista e o slug de cada um, do stdout do CLI. → Map ref → slug,
 * ou null se a lista não se lê (nada do stdout sai daqui).
 */
function refsDaLista(stdout) {
  if (typeof stdout !== "string") return null;
  let lista;
  try {
    lista = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  if (!Array.isArray(lista)) return null;
  const porRef = new Map();
  for (const p of lista) {
    if (p === null || typeof p !== "object" || Array.isArray(p)) return null;
    const temRef = p.ref !== undefined;
    const ref = temRef ? p.ref : p.id;
    if (typeof ref !== "string" || !RE_REF.test(ref)) return null;
    // `id` é o nome obsoleto do mesmo ref: se os dois vêm, têm de bater
    if (temRef && p.id !== undefined && p.id !== ref) return null;
    if (!texto(p.organization_slug)) return null;
    const visto = porRef.get(ref);
    if (visto !== undefined && visto !== p.organization_slug) return null;
    porRef.set(ref, p.organization_slug);
  }
  return porRef;
}

/** A entrada; → o motivo da recusa (texto) ou null. Não chama nada. */
function entradaTorta({
  lojas,
  slug,
  token,
  ambiente,
  usarApi,
  fetchImpl,
  executarArquivo,
  tempoLimiteMs,
}) {
  if (fetchImpl !== undefined && typeof fetchImpl !== "function")
    return "fetchImpl precisa ser uma função";
  if (!usarApi && typeof executarArquivo !== "function")
    return "executarArquivo precisa ser uma função";
  if (
    typeof tempoLimiteMs !== "number" ||
    !Number.isFinite(tempoLimiteMs) ||
    tempoLimiteMs <= 0
  )
    return "tempoLimiteMs precisa ser um número positivo";
  if (!Array.isArray(lojas)) return "o inventário não é uma lista";
  const refs = new Set();
  for (const l of lojas) {
    if (
      l === null ||
      typeof l !== "object" ||
      typeof l.ref !== "string" ||
      !RE_REF.test(l.ref)
    )
      return "loja do inventário sem ref de 20 letras";
    if (refs.has(l.ref))
      return `o ref ${l.ref} aparece duas vezes no inventário`;
    refs.add(l.ref);
  }
  if (lojas.length === 0) return null;
  if (!texto(slug))
    return "a org central não tem slug: não há org para conferir";
  if (
    usarApi &&
    (slug === "." ||
      slug === ".." ||
      !RE_TOKEN.test(slug) ||
      RE_SLUG_SEPARADOR.test(slug))
  )
    return "o slug da org central está fora do formato";
  if (!texto(token))
    return "o token da org não chegou ao job (o valor não é impresso)";
  if (usarApi && !RE_TOKEN.test(token))
    return "o token da org contém caracteres inválidos para cabeçalho HTTP (o valor não é impresso)";
  if (!usarApi && (!texto(ambiente?.PATH) || !texto(ambiente?.HOME)))
    return "o ambiente do job não tem PATH e HOME para o supabase";
  return null;
}

const invalido = (detalhe) => ({
  ok: false,
  motivo: MOTIVOS_DA_ORG_AO_VIVO.INVENTARIO_INVALIDO,
  detalhe,
});

async function cancelarCorpo(resposta) {
  try {
    if (typeof resposta?.body?.cancel === "function") {
      await resposta.body.cancel();
    }
  } catch {
    /* corpo já encerrado ou cancelado */
  }
}

/**
 * Classifica erro de redirect (ex.: Node 24/undici lança TypeError("fetch failed")
 * com cause Error("unexpected redirect")) sem nunca copiar texto do erro.
 */
function ehErroDeRedirect(erro) {
  const msg = typeof erro?.message === "string" ? erro.message : "";
  const msgCausa =
    typeof erro?.cause?.message === "string" ? erro.cause.message : "";
  return /redirect/i.test(msg) || /redirect/i.test(msgCausa);
}

/**
 * Lê o corpo HTTP em streaming até `MAX_BYTES_PAGINA_ORG`, cancelando o
 * stream imediatamente se ultrapassar o teto (sem materializar payloads
 * gigantes). Retorna `{ texto }` ou `{ falha }` (mensagem fixa e segura).
 */
async function lerCorpoLimitado(
  resposta,
  { aoAbrirLeitor, aoFecharLeitor, estaExpirado, tempoLimiteMs },
) {
  let tamanhoDeclarado = null;
  try {
    if (typeof resposta?.headers?.get === "function") {
      tamanhoDeclarado = resposta.headers.get("content-length");
    }
  } catch {
    await cancelarCorpo(resposta);
    return { falha: "cabeçalhos da resposta ilegíveis" };
  }
  if (tamanhoDeclarado !== null && tamanhoDeclarado !== undefined) {
    const limpo = String(tamanhoDeclarado).trim();
    if (limpo !== "") {
      if (!RE_DIGITOS.test(limpo) || Number(limpo) > MAX_BYTES_PAGINA_ORG) {
        await cancelarCorpo(resposta);
        return { falha: "corpo acima do limite de tamanho" };
      }
    }
  }

  if (
    resposta.body !== null &&
    resposta.body !== undefined &&
    typeof resposta.body.getReader === "function"
  ) {
    if (estaExpirado()) {
      await cancelarCorpo(resposta);
      return { falha: `prazo de ${tempoLimiteMs} ms vencido` };
    }
    let reader;
    try {
      reader = resposta.body.getReader();
    } catch {
      await cancelarCorpo(resposta);
      return { falha: "falha ao ler o corpo" };
    }
    aoAbrirLeitor(reader);
    const decodificador = new TextDecoder("utf-8", { fatal: true });
    let totalBytes = 0;
    let acumulado = "";
    try {
      for (
        let passo = await reader.read();
        !passo.done;
        passo = await reader.read()
      ) {
        if (estaExpirado()) {
          await reader.cancel().catch(() => {});
          return { falha: `prazo de ${tempoLimiteMs} ms vencido` };
        }
        const chunk = passo.value;
        if (!ArrayBuffer.isView(chunk)) {
          await reader.cancel().catch(() => {});
          return { falha: "corpo ilegível" };
        }
        totalBytes += chunk.byteLength;
        if (totalBytes > MAX_BYTES_PAGINA_ORG) {
          await reader.cancel().catch(() => {});
          return { falha: "corpo acima do limite de tamanho" };
        }
        acumulado += decodificador.decode(chunk, { stream: true });
      }
      acumulado += decodificador.decode();
      return { texto: acumulado };
    } catch {
      await reader.cancel().catch(() => {});
      return estaExpirado()
        ? { falha: `prazo de ${tempoLimiteMs} ms vencido` }
        : { falha: "falha ao ler o corpo" };
    } finally {
      aoFecharLeitor();
      try {
        reader.releaseLock();
      } catch {
        /* leitor já liberado ou cancelado */
      }
    }
  }

  if (typeof resposta.text === "function") {
    let corpoTexto;
    try {
      corpoTexto = await resposta.text();
    } catch {
      return estaExpirado()
        ? { falha: `prazo de ${tempoLimiteMs} ms vencido` }
        : { falha: "falha ao ler o corpo" };
    }
    if (typeof corpoTexto !== "string") return { falha: "corpo ilegível" };
    if (ENCODER.encode(corpoTexto).byteLength > MAX_BYTES_PAGINA_ORG)
      return { falha: "corpo acima do limite de tamanho" };
    return { texto: corpoTexto };
  }

  return { falha: "resposta sem corpo legível" };
}

/**
 * Lê UMA página de `/v1/organizations/{slug}/projects` respeitando o saldo
 * restante de prazo (`restanteMs`), `redirect: "error"`, conferência de
 * `response.url` e teto de corpo streaming. Nunca lança e nunca vaza segredo.
 */
async function lerPaginaDaApi({
  buscar,
  slug,
  token,
  offset,
  restanteMs,
  tempoLimiteMs,
}) {
  const urlEsperada = `${API_BASE_SUPABASE}/v1/organizations/${encodeURIComponent(slug)}/projects?limit=${TAMANHO_PAGINA_ORG}&offset=${offset}`;
  const controle = new AbortController();
  let estourou = false;
  let temporizador;
  let leitorAtivo = null;

  const estouro = new Promise((ok) => {
    temporizador = setTimeout(() => {
      estourou = true;
      controle.abort();
      if (leitorAtivo !== null) {
        leitorAtivo.cancel().catch(() => {});
      }
      ok({ falha: `prazo de ${tempoLimiteMs} ms vencido` });
    }, restanteMs);
  });

  const leitura = (async () => {
    let resposta;
    try {
      resposta = await buscar(urlEsperada, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        redirect: "error",
        signal: controle.signal,
      });
    } catch (erro) {
      if (estourou) return { falha: `prazo de ${tempoLimiteMs} ms vencido` };
      return ehErroDeRedirect(erro)
        ? { falha: "redirecionamento recusado" }
        : { falha: "falha de rede" };
    }

    if (estourou) {
      await cancelarCorpo(resposta);
      return { falha: `prazo de ${tempoLimiteMs} ms vencido` };
    }
    if (resposta === null || typeof resposta !== "object") {
      return { falha: "resposta inválida da API" };
    }

    let redirected;
    let urlResposta;
    let status;
    try {
      redirected = resposta.redirected === true;
      urlResposta = resposta.url;
      status = resposta.status;
    } catch {
      await cancelarCorpo(resposta);
      return { falha: "resposta inválida da API" };
    }

    if (redirected) {
      await cancelarCorpo(resposta);
      return { falha: "redirecionamento recusado" };
    }
    const temUrl = urlResposta !== undefined && urlResposta !== "";
    if (temUrl && urlResposta !== urlEsperada) {
      await cancelarCorpo(resposta);
      return { falha: "URL da resposta diverge da esperada" };
    }
    const urlConfirmada = urlResposta === urlEsperada;

    if (status !== 200) {
      await cancelarCorpo(resposta);
      const codigoHttp =
        Number.isInteger(status) && status >= 100 && status <= 599
          ? String(status)
          : "?";
      return { falha: `HTTP ${codigoHttp}` };
    }

    const corpo = await lerCorpoLimitado(resposta, {
      aoAbrirLeitor: (r) => {
        leitorAtivo = r;
      },
      aoFecharLeitor: () => {
        leitorAtivo = null;
      },
      estaExpirado: () => estourou,
      tempoLimiteMs,
    });
    if (corpo.falha) return corpo;

    let dados;
    try {
      dados = JSON.parse(corpo.texto);
    } catch {
      return { falha: "corpo não é JSON válido" };
    }
    if (
      dados === null ||
      typeof dados !== "object" ||
      Array.isArray(dados) ||
      !Array.isArray(dados.projects)
    ) {
      return { falha: "resposta fora do contrato { projects: [...] }" };
    }
    return { projetos: dados.projects, urlConfirmada };
  })();

  try {
    return await Promise.race([leitura, estouro]);
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * Pagina `GET /v1/organizations/{slug}/projects` até `pagina.length < 100`,
 * com prazo total `tempoLimiteMs`, teto `MAX_PAGINAS_ORG` e detector de
 * estagnação. → `{ porRef: Map<ref, slug> }` ou `{ falha }` (texto seguro).
 */
async function lerListaDaApi({ buscar, slug, token, tempoLimiteMs }) {
  const prazoFinalMs = performance.now() + tempoLimiteMs;
  const porRef = new Map();
  let offset = 0;

  for (let pagina = 0; pagina < MAX_PAGINAS_ORG; pagina++) {
    const restanteMs = Math.ceil(prazoFinalMs - performance.now());
    if (restanteMs <= 0) {
      return { falha: `prazo de ${tempoLimiteMs} ms vencido` };
    }
    const lida = await lerPaginaDaApi({
      buscar,
      slug,
      token,
      offset,
      restanteMs,
      tempoLimiteMs,
    });
    if (lida.falha) return lida;

    let novosNaPagina = 0;
    for (const p of lida.projetos) {
      if (p === null || typeof p !== "object" || Array.isArray(p))
        return { falha: "item de projeto fora do formato" };
      const temRef = p.ref !== undefined;
      const ref = temRef ? p.ref : p.id;
      if (typeof ref !== "string" || !RE_REF.test(ref))
        return { falha: "item de projeto sem ref válido" };
      // `id` é o nome obsoleto do mesmo ref: se os dois vêm, têm de bater
      if (temRef && p.id !== undefined && p.id !== ref)
        return { falha: "item de projeto com ref e id divergentes" };
      if (p.organization_slug !== undefined) {
        if (
          typeof p.organization_slug !== "string" ||
          p.organization_slug !== slug
        )
          return { falha: "item de projeto fora da org esperada" };
      } else if (!lida.urlConfirmada) {
        return {
          falha: "item sem organization_slug em resposta sem URL confirmada",
        };
      }
      if (!porRef.has(ref)) {
        porRef.set(ref, slug);
        novosNaPagina++;
      }
    }

    if (lida.projetos.length < TAMANHO_PAGINA_ORG) {
      return { porRef };
    }
    if (novosNaPagina === 0) {
      return {
        falha: "paginação estagnada (página cheia sem projetos novos)",
      };
    }
    if (pagina === MAX_PAGINAS_ORG - 1) {
      return {
        falha: `limite de ${MAX_PAGINAS_ORG} páginas atingido sem fim da lista`,
      };
    }
    offset += TAMANHO_PAGINA_ORG;
  }

  return {
    falha: `limite de ${MAX_PAGINAS_ORG} páginas atingido sem fim da lista`,
  };
}

/**
 * Roda o executor com prazo PRÓPRIO além do do execFile: o executor que não
 * volta também fecha a leitura. → { stdout } ou { falha } (texto seguro).
 */
async function lerLista({ executarArquivo, comando, env, tempoLimiteMs }) {
  let relogio;
  const prazo = new Promise((ok) => {
    relogio = setTimeout(
      () => ok({ falha: `prazo de ${tempoLimiteMs} ms vencido` }),
      tempoLimiteMs,
    );
  });
  const leitura = Promise.resolve()
    .then(() =>
      executarArquivo(comando, [...ARGS_DA_LISTA], {
        env,
        shell: false,
        windowsHide: true,
        timeout: tempoLimiteMs,
        killSignal: "SIGKILL",
        maxBuffer: 8 * 1024 * 1024,
      }),
    )
    .then(
      (r) => {
        const codigo = r?.codigo ?? r?.code;
        if (r === null || typeof r !== "object")
          return { falha: "o executor não devolveu a saída" };
        if (codigo !== undefined && codigo !== null && codigo !== 0)
          return { falha: `saiu ${codigoSeguro({ code: codigo })}` };
        return { stdout: r.stdout };
      },
      (e) =>
        e?.killed
          ? { falha: "prazo vencido (o processo foi morto)" }
          : { falha: `saiu ${codigoSeguro(e)}` },
    );
  try {
    return await Promise.race([leitura, prazo]);
  } finally {
    clearTimeout(relogio);
  }
}

/**
 * A conferência. `lojas` = as do inventário do job (montarInventarioDoJob),
 * `slug` = o da org central, `token` = o VALOR do segredo da org (lido do
 * ambiente por quem chama), `ambiente` = de onde saem PATH e HOME (apenas no
 * caminho legado CLI). Em produção (`executarArquivo` omitido) ou quando
 * `fetchImpl` é informado, lê a lista paginada pela Management API.
 */
export async function conferirOrgAoVivo(opcoes) {
  if (opcoes === null || typeof opcoes !== "object")
    return invalido("as opções da conferência da org estão ausentes");
  const {
    lojas,
    slug,
    token,
    ambiente = process.env,
    executarArquivo,
    comando = "supabase",
    tempoLimiteMs = TEMPO_LIMITE_DA_LISTA_MS,
    fetchImpl,
  } = opcoes;

  const usarApi = fetchImpl !== undefined || executarArquivo === undefined;
  const torta = entradaTorta({
    lojas,
    slug,
    token,
    ambiente,
    usarApi,
    fetchImpl,
    executarArquivo,
    tempoLimiteMs,
  });
  if (torta) return invalido(torta);
  if (lojas.length === 0)
    return { ok: true, motivo: null, lojas: [], recusadas: [] };

  let porRef;
  let fonte;
  if (usarApi) {
    if (fetchImpl === undefined && typeof globalThis.fetch !== "function")
      return invalido("fetch indisponível para consultar a API do Supabase");
    const buscar = fetchImpl ?? ((...a) => globalThis.fetch(...a));
    const lida = await lerListaDaApi({ buscar, slug, token, tempoLimiteMs });
    if (lida.falha)
      return invalido(
        `API de projetos da org não se leu (${lida.falha}): nenhuma loja se confirma na org`,
      );
    porRef = lida.porRef;
    fonte = "na API de projetos da org";
  } else {
    // chaves EXATAS (invariante 15): objeto novo, nunca o ambiente do processo
    const env = {
      PATH: ambiente.PATH,
      HOME: ambiente.HOME,
      SUPABASE_ACCESS_TOKEN: token,
    };
    const lida = await lerLista({
      executarArquivo,
      comando,
      env,
      tempoLimiteMs,
    });
    if (lida.falha)
      return invalido(
        `supabase projects list não se leu (${lida.falha}): nenhuma loja se confirma na org`,
      );
    porRef = refsDaLista(lida.stdout);
    if (!porRef)
      return invalido(
        "supabase projects list devolveu uma lista ilegível (fora da forma JSON de projetos; a saída não é impressa)",
      );
    fonte = "no supabase projects list";
  }

  const confirmadas = [];
  const recusadas = [];
  for (const l of lojas) {
    const orgDaLoja = porRef.get(l.ref);
    if (orgDaLoja === slug) {
      confirmadas.push(l);
      continue;
    }
    recusadas.push({
      projeto: l.projeto,
      ref: l.ref,
      motivo: MOTIVOS_DA_ORG_AO_VIVO.FORA_DA_ORG,
      detalhe:
        orgDaLoja === undefined
          ? `${l.projeto} (${l.ref}) não aparece ${fonte} do token da org ${slug}: o job não a toca`
          : `${l.projeto} (${l.ref}) aparece ${fonte}, mas em outra org (o nome dela não é impresso), não na ${slug}: o job não a toca`,
    });
  }
  if (confirmadas.length === 0)
    return invalido(
      `nenhuma das ${lojas.length} loja(s) do inventário aparece na org ${slug} ${fonte} (${porRef.size} projeto(s) na lista): token trocado ou lista incompleta, nunca "todas fora"`,
    );
  return { ok: true, motivo: null, lojas: confirmadas, recusadas };
}
