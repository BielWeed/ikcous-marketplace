// @ts-nocheck
// ============================================================================
// Checagem proativa da chave do Mercado Pago da loja (02/12/2026)
//
// O DEFEITO: a chave que a lojista colou em Ajustes pode deixar de valer (revogada
// ou renovada no painel do MP) e NINGUÉM era avisado: o cliente via "pagamento
// indisponível", a lojista não sabia e o vigia do dono só acendia por acaso (fila de
// conferência com pedido E todas as consultas falhando). Esta peça pergunta ao MP,
// a cada rodada da reconciliação, se a chave ainda vale — e avisa a lojista.
//
// A DECISÃO DO SÓCIO (02/12/2026), item por item:
//   * pergunta: `GET /users/me` com a chave já decifrada da loja (a mesma chamada do
//     "Testar conexão"), só leitura, rota fixa, sem redirecionamento;
//   * "CHAVE RECUSADA" só se o MP responder 401/403 DUAS VEZES SEGUIDAS na mesma
//     rodada (pausa curta entre elas). Timeout, 429, 5xx, rede, resposta torta,
//     qualquer outro status = "NÃO SEI": nada é marcado, nada é zerado;
//   * "SEM CHAVE" (loja que ainda não cadastrou a dela), "ilegível" (chave que não
//     decifra) e "da plataforma" NÃO são checados aqui: o que a rodada já faz com eles
//     continua igual (a etapa "pagamentos" segue falhando para os dois primeiros,
//     como hoje) — o novo sinal só distingue "recusada" dos demais;
//   * NÃO pausa o pagamento online sozinho (o "Testar conexão" da lojista já
//     desliga e religa);
//   * AVISO À LOJISTA (push aos admins, o MESMO mecanismo dos outros avisos) só depois
//     de 3 rodadas seguidas recusadas (~30 min) e no máximo UM por dia por loja.
//
// O CONTADOR (sem migration): `saude_da_reconciliacao.rodadas_degradadas_seguidas`
// NÃO serve — conta qualquer falha de qualquer etapa, e a tabela é fechada até ao
// service_role (só as duas funções da migration 20261500000000 a tocam; a leitura
// `saude_da_loja()` é só de anon/authenticated e nem diz qual etapa falhou). O contador
// mora numa linha PRÓPRIA de `app_settings` (tabela que já existe, só-servidor: REVOKE
// de anon/authenticated na 20261218000100): `{ seguidas, ultima_em }`. O limite de um
// aviso por dia usa a reserva que já existe (`reservar_aviso_ao_lojista`, atômica) com
// uma chave por dia.
//
// ESTADO — o que isto assume e garante:
//   * ordem: roda DEPOIS de todas as filas e ANTES de gravar o batimento; o chamador
//     (a rodada) o embrulha em try/catch + teto de tempo e nunca deixa mudar a resposta;
//   * idempotência: reaplicar a mesma rodada recusada soma 1 (é uma rodada a mais, de
//     fato); rodada "válida" apaga a linha (apagar o que não existe não erra);
//   * concorrência: duas rodadas simultâneas da mesma loja (o cron é de 10 em 10 min e o
//     pg_net espera 120 s, então não deveria) podem somar uma só — o contador é
//     leitura+escrita, não atômico. O pior caso é avisar uma rodada mais tarde; o LIMITE
//     de um aviso por dia é atômico (a reserva), então nunca avisa em dobro;
//   * sequência velha: a contagem só continua se a última rodada recusada foi há no
//     máximo 35 min (3 rodadas de 10 min com folga). Mais que isso (cron parado, ou
//     rodadas só "não sei") não é "seguida": recomeça do 1;
//   * se NÃO der para ler/gravar o contador, a rodada segue recusada para o vigia
//     do dono, mas nenhum aviso sai (sem contar não dá para saber que são 3);
//   * a linha existente de `pagamentos_mercado_pago` NUNCA é tocada.
//
// NADA DE SEGREDO: o token só vai ao header Authorization da pergunta; nenhum log,
// aviso ou linha do contador o carrega. O corpo da resposta do MP nunca é logado.
// ============================================================================
import { BASE_URL_PADRAO, fetchComTempo } from "./mercadopago.ts";
import { avisarAdminUmaVez, type Aviso } from "./aviso-ao-lojista.ts";
import { comTempoLimite } from "./webpush.ts";

export type RespostaDaChave = "valida" | "recusada" | "nao_sei";
export type EstadoDaChave = RespostaDaChave | "sem_chave" | "ilegivel" | "da_plataforma";

/** Quantas rodadas SEGUIDAS de chave recusada antes de avisar a lojista (~30 min). */
export const RODADAS_ATE_AVISAR = 3;
/** Teto de UMA pergunta ao MP. */
export const TETO_DA_PERGUNTA_MS = 4_000;
/** Pausa entre a 1ª recusa e a 2ª pergunta (a recusa precisa se repetir). */
export const PAUSA_ENTRE_AS_DUAS_MS = 3_000;
/** Teto das perguntas juntas: 4 s + 3 s de pausa + 4 s = 11 s, com folga até 12 s. */
export const TETO_DAS_PERGUNTAS_MS = 12_000;
/** Teto do push do aviso (o mesmo dos outros avisos da rodada). */
export const TETO_DO_AVISO_MS = 5_000;
/** O que a rodada precisa ter de sobra para a etapa inteira (perguntas + contador + push). */
export const ORCAMENTO_DA_CHECAGEM_MS = TETO_DAS_PERGUNTAS_MS + TETO_DO_AVISO_MS;
/** A contagem só continua se a rodada recusada anterior foi há no máximo isto. */
export const JANELA_DA_SEQUENCIA_MS = 35 * 60_000;

/** Linha própria do contador em `app_settings` (chave primária `key`). */
export const CHAVE_DO_CONTADOR = "mp_chave_recusada_seguidas";
const FUSO_DE_BRASILIA_MS = 3 * 60 * 60_000;

/** Texto fixo: nunca carrega chave, dado de cliente nem número de pedido. */
export const AVISO_DA_CHAVE_RECUSADA: Aviso = {
  title: "Pagamento pelo app parado",
  body:
    "O Mercado Pago recusou a chave da sua loja; seus clientes não conseguem pagar pelo app. Toque em Testar conexão e depois cole a chave nova. Se o Mercado Pago continuar recusando, fale com o suporte dele: a conta pode estar bloqueada.",
  url: "/admin-settings?id=pagamentos",
};

/** O que a etapa "pagamentos" mostra quando a chave está recusada (a saúde da rodada). */
export const TEXTO_DA_ETAPA = "O Mercado Pago recusou a chave da loja.";

type Pergunta = "ok" | "recusa" | "incerta";

/** UMA pergunta. Só o STATUS vai ao log: nunca o token nem o corpo. */
async function umaPergunta(args: {
  token: string;
  fetchImpl: typeof fetch;
  tempoLimiteMs: number;
}): Promise<Pergunta> {
  let resposta: Response;
  try {
    resposta = await fetchComTempo(
      args.fetchImpl,
      `${BASE_URL_PADRAO}/users/me`,
      // `redirect: "manual"`: o Authorization nunca acompanha um redirecionamento.
      { method: "GET", headers: { Authorization: `Bearer ${args.token}` }, redirect: "manual" },
      args.tempoLimiteMs,
    );
  } catch {
    console.warn("checagem-da-chave-mp: users/me sem resposta (rede/timeout) — não sei");
    return "incerta";
  }
  if (resposta.status === 401 || resposta.status === 403) {
    console.warn("checagem-da-chave-mp: users/me recusou a chave", resposta.status);
    return "recusa";
  }
  if (resposta.status < 200 || resposta.status >= 300) {
    console.warn("checagem-da-chave-mp: users/me respondeu algo que não diz se a chave vale — não sei", resposta.status);
    return "incerta";
  }
  try {
    const corpo = await resposta.json();
    if (corpo && typeof corpo === "object" && !Array.isArray(corpo)) return "ok";
  } catch {
    // cai no log abaixo
  }
  console.warn("checagem-da-chave-mp: users/me com corpo ilegível — não sei");
  return "incerta";
}

/**
 * Pergunta ao MP se a chave ainda vale. 401/403 só vira "recusada" na SEGUNDA
 * pergunta, depois da pausa. Qualquer outra coisa na 1ª pergunta (200, 429, 5xx,
 * rede...) encerra ali; na 2ª, só outra recusa mantém a recusa.
 */
export async function perguntarSeAChaveValeu(args: {
  token: string;
  fetchImpl?: typeof fetch;
  tempoLimiteDaChamadaMs?: number;
  pausaEntreAsDuasMs?: number;
}): Promise<RespostaDaChave> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const tempoLimiteMs = args.tempoLimiteDaChamadaMs ?? TETO_DA_PERGUNTA_MS;
  const primeira = await umaPergunta({ token: args.token, fetchImpl, tempoLimiteMs });
  if (primeira === "ok") return "valida";
  if (primeira === "incerta") return "nao_sei";
  const pausa = args.pausaEntreAsDuasMs ?? PAUSA_ENTRE_AS_DUAS_MS;
  if (pausa > 0) await new Promise((resolver) => setTimeout(resolver, pausa));
  const segunda = await umaPergunta({ token: args.token, fetchImpl, tempoLimiteMs });
  if (segunda === "recusa") return "recusada";
  if (segunda === "ok") return "valida";
  return "nao_sei";
}

export type DepsDaChecagemDaChave = {
  /** Desliga a checagem (teste de uma rodada que não é sobre ela). */
  desligada?: boolean;
  /** Dublê da pergunta ao MP. */
  perguntar?: typeof perguntarSeAChaveValeu;
  tempoLimiteDaChamadaMs?: number;
  pausaEntreAsDuasMs?: number;
  /** Relógio em milissegundos de calendário (o da rodada pode ser relativo). */
  agora?: () => number;
  /** Teto da etapa inteira (o teste o encurta). */
  orcamentoMs?: number;
};

type Contador = { seguidas: number; ultima_em: number };
type Supabase = any;

/** `null` = não deu para ler (erro); `{seguidas: 0}` = não existe ou veio ilegível. */
async function lerContador(supabase: Supabase): Promise<Contador | null> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", CHAVE_DO_CONTADOR)
    .maybeSingle();
  if (error) throw error;
  const vazio = { seguidas: 0, ultima_em: 0 };
  if (!data?.value) return vazio;
  try {
    const lido = JSON.parse(data.value);
    if (
      lido && typeof lido === "object" && Number.isInteger(lido.seguidas) && lido.seguidas >= 0 &&
      Number.isFinite(lido.ultima_em)
    ) {
      return { seguidas: lido.seguidas, ultima_em: lido.ultima_em };
    }
  } catch {
    // linha ilegível vale como zero e é reescrita
  }
  return vazio;
}

async function gravarContador(supabase: Supabase, contador: Contador, agoraMs: number): Promise<void> {
  const { error } = await supabase.from("app_settings").upsert(
    {
      key: CHAVE_DO_CONTADOR,
      value: JSON.stringify(contador),
      description: "Vigia da chave do Mercado Pago: rodadas seguidas em que o MP recusou a chave (não editar).",
      updated_at: new Date(agoraMs).toISOString(),
    },
    { onConflict: "key" },
  );
  if (error) throw error;
}

async function zerarContador(supabase: Supabase): Promise<void> {
  const { error } = await supabase.from("app_settings").delete().eq("key", CHAVE_DO_CONTADOR);
  if (error) throw error;
}

/** O dia (AAAA-MM-DD) em Brasília, que não tem horário de verão desde 2019. */
export function diaEmBrasilia(agoraMs: number): string {
  return new Date(agoraMs - FUSO_DE_BRASILIA_MS).toISOString().slice(0, 10);
}

/**
 * A rodada de checagem desta loja. Só a chave do LOJISTA é perguntada; os outros
 * três casos devolvem o estado SEM tocar em rede, banco nem push.
 *
 * Lança se a PERGUNTA lançar (dublê); todo o resto que falha (contador, reserva,
 * push) só vai ao log e deixa o estado normal. Quem chama embrulha em try/catch.
 */
export async function conferirAChaveDaLoja(args: {
  supabase: Supabase;
  /** `origem` de `resolverCredenciaisMp`: "lojista" | "ambiente" | "indisponivel". */
  origem: string | null;
  token: string | null;
  fetchImpl?: typeof fetch;
  deps?: DepsDaChecagemDaChave;
  enviarPushContado: (a: { supabase: Supabase; aviso: Aviso }) => Promise<number>;
  rotulo?: string;
}): Promise<{ estado: EstadoDaChave }> {
  const deps = args.deps ?? {};
  if (deps.desligada) return { estado: "nao_sei" };
  if (!args.token) {
    // Sem token: ou a loja não cadastrou chave (origem ambiente, sem MP_ACCESS_TOKEN) ou a
    // dela não decifra (origem indisponível). A rodada já trata os dois como falha; aqui só
    // fica claro que NÃO são "recusada" e que nada é perguntado.
    return { estado: args.origem === "ambiente" ? "sem_chave" : "ilegivel" };
  }
  if (args.origem !== "lojista") return { estado: "da_plataforma" };

  const rotulo = args.rotulo ?? "reconciliar-pagamentos";
  const agora = deps.agora ?? Date.now;
  const perguntar = deps.perguntar ?? perguntarSeAChaveValeu;
  const resposta = await perguntar({
    token: args.token,
    fetchImpl: args.fetchImpl,
    tempoLimiteDaChamadaMs: deps.tempoLimiteDaChamadaMs,
    pausaEntreAsDuasMs: deps.pausaEntreAsDuasMs,
  });

  if (resposta === "nao_sei") return { estado: "nao_sei" };

  if (resposta === "valida") {
    try {
      await zerarContador(args.supabase);
    } catch {
      console.error(`${rotulo}: checagem da chave — não consegui zerar o contador (não fatal)`);
    }
    return { estado: "valida" };
  }

  // Recusada: soma uma rodada seguida e, na 3ª, avisa a lojista (no máximo um por dia).
  let seguidas: number;
  const agoraMs = agora();
  try {
    const atual = await lerContador(args.supabase);
    const continua = atual.seguidas > 0 && agoraMs - atual.ultima_em >= 0 &&
      agoraMs - atual.ultima_em <= JANELA_DA_SEQUENCIA_MS;
    seguidas = (continua ? atual.seguidas : 0) + 1;
    await gravarContador(args.supabase, { seguidas, ultima_em: agoraMs }, agoraMs);
  } catch {
    console.error(`${rotulo}: checagem da chave — não consegui ler/gravar o contador; nenhum aviso nesta rodada (não fatal)`);
    return { estado: "recusada" };
  }
  console.warn(`${rotulo}: o Mercado Pago recusou a chave da loja (rodada seguida ${seguidas} de ${RODADAS_ATE_AVISAR})`);

  if (seguidas >= RODADAS_ATE_AVISAR) {
    try {
      await comTempoLimite(
        avisarAdminUmaVez({
          supabase: args.supabase,
          enviarPushContado: args.enviarPushContado,
          chave: `mp-chave-recusada:${diaEmBrasilia(agoraMs)}`,
          aviso: AVISO_DA_CHAVE_RECUSADA,
          // Falha da reserva NÃO avisa no escuro: senão o "um por dia" viraria "um por rodada".
          exigirReserva: true,
          rotulo,
        }),
        TETO_DO_AVISO_MS,
      );
    } catch {
      console.error(`${rotulo}: aviso da chave recusada falhou (não fatal)`);
    }
  }
  return { estado: "recusada" };
}
