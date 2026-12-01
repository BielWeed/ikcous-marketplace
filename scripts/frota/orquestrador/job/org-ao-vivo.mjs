/**
 * org-ao-vivo.mjs — a conferência AO VIVO de que cada loja do inventário do
 * job está na org central do Supabase (01/12/2026, tarefa T6e da
 * SPEC-T6-FROTA-NO-JOB-01-12, §1.3 invariantes 2 e 15).
 *
 * POR QUE EXISTE: o job da frota atualiza todas as lojas com UM token, o da
 * org central (SUPABASE_ACCESS_TOKEN_LOJAS). O cadastro (lojas.json) DIZ que
 * a loja usa o segredo da org (inventario-do-job.mjs, T6d); só a API diz se
 * ela ESTÁ na org. Loja fora da org com o segredo da org é cadastro errado, e
 * o job não a toca.
 *
 * O QUE FAZ: UMA leitura, `supabase projects list -o json`, pelo executor
 * INJETADO (execFile sem shell no job; dublê nos testes), com o ambiente de
 * chaves EXATAS {PATH, HOME, SUPABASE_ACCESS_TOKEN} (invariante 15): nada do
 * GH_TOKEN, do SUPABASE_ACCESS_TOKEN_LOJAS nem de outra variável do job chega
 * ao CLI. Com inventário vazio não lê nada (não há o que conferir).
 *
 * A SAÍDA DO CLI (supabase/cli 3.0.0, a versão dos workflows,
 * apps/cli/src/commands/projects/list/list.handler.ts e SIDE_EFFECTS.md,
 * lidos em 01/12/2026): com `-o json`, o stdout é a lista crua do
 * GET /v1/projects, cada item com `id` (o ref; nome obsoleto), `ref`,
 * `organization_slug`, `name`, `database.host`… mais o `linked` do CLI. O
 * aviso "Cannot find project ref" vai para o stderr, que não se lê. Sai 1 em
 * erro de login, de API ou de rede.
 *
 * O QUE DEVOLVE:
 *   { ok: true, motivo: null, lojas, recusadas }
 *     lojas      as do inventário cujo ref aparece na lista, EXATO (campo
 *                `ref`, ou `id` quando o `ref` não vem), com o
 *                `organization_slug` da org; na ordem da entrada;
 *     recusadas  [{ projeto, ref, motivo: FORA_DA_ORG, detalhe }]: as que
 *                não aparecem, ou aparecem com o slug de outra org;
 *   { ok: false, motivo: INVENTARIO_INVALIDO, detalhe }  — SEM `lojas`.
 *
 * FALHA FECHADA (o que não se lê nunca vira "todas na org" nem "nenhuma"):
 * é INVENTARIO_INVALIDO a entrada torta (lojas que não são lista, ref fora
 * do formato ou repetido, sem slug, sem token, sem PATH/HOME) — antes de
 * chamar o CLI —; o CLI que falha, sai != 0 ou estoura o prazo; o stdout que
 * não é JSON, não é lista ou traz item sem ref/slug legível, `ref` e `id`
 * que discordam, o mesmo ref em duas orgs; e a lista em que NENHUMA loja do
 * inventário (não vazio) aparece. Este último caso inclui a lista vazia: o
 * token da org que não enxerga nenhuma das lojas que o cadastro põe na org é
 * token trocado, revogado ou lista incompleta — um defeito da LEITURA, não N
 * lojas fora da org. Recusar todas como FORA_DA_ORG daria ao job 0 lojas, e
 * 0 lojas é PRONTA, código 0: o "nada a fazer" calado que a invariante 1
 * proíbe.
 *
 * NADA VAZA: o detalhe nunca leva o token, o stdout, o stderr nem a mensagem
 * do erro do execFile (que cita a linha de comando e o stderr); só o código
 * de saída, se é número ou nome em maiúsculas, e os refs do inventário (que
 * moram no repositório). Ref e slug de projeto alheio nunca são impressos.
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

/** A leitura, sempre a mesma: o formato JSON da lista de projetos. */
export const ARGS_DA_LISTA = Object.freeze(["projects", "list", "-o", "json"]);

/** Prazo da leitura (o mesmo do `respondeu` do orquestrar-release.mjs). */
export const TEMPO_LIMITE_DA_LISTA_MS = 60_000;

const RE_REF = /^[a-z]{20}$/;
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
function entradaTorta({ lojas, slug, token, ambiente }) {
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
  if (!texto(token))
    return "o token da org não chegou ao job (o valor não é impresso)";
  if (!texto(ambiente?.PATH) || !texto(ambiente?.HOME))
    return "o ambiente do job não tem PATH e HOME para o supabase";
  return null;
}

const invalido = (detalhe) => ({
  ok: false,
  motivo: MOTIVOS_DA_ORG_AO_VIVO.INVENTARIO_INVALIDO,
  detalhe,
});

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
 * ambiente por quem chama), `ambiente` = de onde saem PATH e HOME.
 */
export async function conferirOrgAoVivo({
  lojas,
  slug,
  token,
  ambiente = process.env,
  executarArquivo = executorDoCli(),
  comando = "supabase",
  tempoLimiteMs = TEMPO_LIMITE_DA_LISTA_MS,
}) {
  const torta = entradaTorta({ lojas, slug, token, ambiente });
  if (torta) return invalido(torta);
  if (lojas.length === 0)
    return { ok: true, motivo: null, lojas: [], recusadas: [] };

  // chaves EXATAS (invariante 15): objeto novo, nunca o ambiente do processo
  const env = {
    PATH: ambiente.PATH,
    HOME: ambiente.HOME,
    SUPABASE_ACCESS_TOKEN: token,
  };
  const lida = await lerLista({ executarArquivo, comando, env, tempoLimiteMs });
  if (lida.falha)
    return invalido(
      `supabase projects list não se leu (${lida.falha}): nenhuma loja se confirma na org`,
    );
  const porRef = refsDaLista(lida.stdout);
  if (!porRef)
    return invalido(
      "supabase projects list devolveu uma lista ilegível (fora da forma JSON de projetos; a saída não é impressa)",
    );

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
          ? `${l.projeto} (${l.ref}) não aparece no supabase projects list do token da org ${slug}: o job não a toca`
          : `${l.projeto} (${l.ref}) aparece no supabase projects list, mas em outra org (o nome dela não é impresso), não na ${slug}: o job não a toca`,
    });
  }
  if (confirmadas.length === 0)
    return invalido(
      `nenhuma das ${lojas.length} loja(s) do inventário aparece na org ${slug} no supabase projects list (${porRef.size} projeto(s) na lista): token trocado ou lista incompleta, nunca "todas fora"`,
    );
  return { ok: true, motivo: null, lojas: confirmadas, recusadas };
}
