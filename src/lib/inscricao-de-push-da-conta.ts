import {
  esquecerAvisosLigados,
  esquecerTodosOsAvisosLigados,
} from "@/lib/avisos-ligados-do-aparelho";
import { supabase } from "@/lib/supabase";
import { comPrazo } from "@/utils/com-prazo";

// A inscrição de notificação push nasce no NAVEGADOR (um endpoint por
// navegador/aparelho) e é gravada em `push_subscriptions` com o `user_id` de
// quem estava logado. Quem sai da conta não leva a inscrição junto: ela fica
// no navegador, no nome dele. O push dirigido a ele (o aviso do pedido dele,
// o que o lojista mandar) passava a cair no celular de quem entrasse depois, e
// o aviso do lojista que saiu continuava chegando no aparelho dele.
//
// A RLS da tabela (`push_subscriptions_all_policy`: dono OU admin) deixa cada
// conta mexer só nas SUAS linhas — a conta nova não consegue assumir nem
// apagar a linha de quem saiu. Por isso a limpeza tem de acontecer enquanto a
// sessão de quem sai ainda existe (`cancelarInscricaoDaConta`, antes do
// `signOut`), e, quando já não há sessão (outra aba saiu, a sessão expirou, a
// conta mudou direto), o que sobra é desinscrever o navegador
// (`soltarInscricaoDoAparelho`): o endpoint morre, o provedor de push passa a
// responder 404/410 e o `send-push` apaga a linha órfã sozinho.
//
// Cancelar a inscrição só impede o que AINDA vai chegar: os avisos que já foram
// exibidos continuam na bandeja do aparelho, com o número, o valor e o nome do
// cliente ("Pedido novo", "Cliente cancelou o pedido"), à vista de quem pegar o
// celular emprestado sem entrar em conta nenhuma. Por isso o "Sair" também
// fecha todos eles (`fecharAvisosDaBandeja`), mesmo quando o navegador já não
// tem inscrição: a inscrição pode ter ido embora e o aviso, não.
//
// Nada daqui lança. Sair da conta nunca pode falhar nem demorar por causa de
// push.

/** Quanto o "Sair" espera, no máximo, pela limpeza do push. */
export const PRAZO_DO_PUSH_NO_LOGOUT_MS = 3000;

function temPush(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.serviceWorker !== undefined &&
    navigator.serviceWorker !== null &&
    typeof globalThis.PushManager !== "undefined"
  );
}

// `getRegistration()` e não `ready`: `ready` NUNCA resolve quando não há
// service worker ativo (aba nova, navegador que bloqueou), e o logout
// esperaria o prazo inteiro à toa. `getRegistration()` responde na hora.
async function registroDoNavegador(): Promise<ServiceWorkerRegistration | null> {
  try {
    if (!temPush()) return null;
    const container = navigator.serviceWorker;
    if (typeof container.getRegistration !== "function") return null;
    return (await container.getRegistration()) ?? null;
  } catch {
    return null;
  }
}

async function inscricaoDoRegistro(
  registro: ServiceWorkerRegistration,
): Promise<PushSubscription | null> {
  try {
    return (await registro.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

// `getNotifications` não existe em todo navegador (iOS e navegadores antigos),
// por isso a detecção antes de chamar. Cada aviso é fechado no seu próprio
// try: um que não fecha (já foi dispensado, o sistema recusou) não deixa os
// outros abertos. Nunca lança.
async function fecharAvisosDaBandeja(
  registro: ServiceWorkerRegistration,
): Promise<void> {
  try {
    if (typeof registro.getNotifications !== "function") return;
    const avisos = await registro.getNotifications();
    for (const aviso of avisos) {
      try {
        aviso.close();
      } catch {
        // Um aviso rebelde não segura o Sair nem os demais.
      }
    }
  } catch (erro) {
    console.warn("[push] Não foi possível fechar os avisos da bandeja:", erro);
  }
}

async function desinscreverNoNavegador(
  inscricao: PushSubscription,
): Promise<void> {
  try {
    await inscricao.unsubscribe();
  } catch (erro) {
    console.warn("[push] Não foi possível desinscrever o navegador:", erro);
  }
}

async function apagarLinhaDaConta(
  endpoint: string,
  userId: string,
): Promise<void> {
  try {
    // `user_id` no filtro além da RLS: o admin enxerga (e poderia apagar) a
    // linha de qualquer conta, e aqui só interessa a da conta que está saindo.
    const { error } = await (supabase.from("push_subscriptions" as any) as any)
      .delete()
      .eq("endpoint", endpoint)
      .eq("user_id", userId);
    if (error) {
      console.warn("[push] Não foi possível apagar a inscrição:", error);
    }
  } catch (erro) {
    console.warn("[push] Não foi possível apagar a inscrição:", erro);
  }
}

/**
 * Desinscreve o navegador, SEM falar com o servidor. Para quando a sessão já
 * acabou (ou já é de outra conta) e a linha da conta anterior não é mais
 * nossa para apagar.
 */
export async function soltarInscricaoDoAparelho(): Promise<void> {
  // Soltar é de propósito: ninguém deste aparelho é religado sozinho depois.
  esquecerTodosOsAvisosLigados();
  const registro = await registroDoNavegador();
  if (!registro) return;
  // Os avisos da conta anterior que ficaram na bandeja saem junto, com ou sem
  // inscrição. Nos dois caminhos que passam por aqui (a sessão acabou em
  // outra aba ou venceu; a conta mudou direto) o chamador não espera: é
  // disparar-e-esquecer, e nada daqui lança. No "Sair" feito neste aparelho a
  // bandeja já foi esvaziada por `cancelarInscricaoDaConta`; fechar de novo é
  // inofensivo (a bandeja volta vazia).
  await Promise.allSettled([
    fecharAvisosDaBandeja(registro),
    (async () => {
      const inscricao = await inscricaoDoRegistro(registro);
      if (inscricao) await desinscreverNoNavegador(inscricao);
    })(),
  ]);
}

/**
 * Cancela a inscrição DESTE aparelho para a conta que está saindo: apaga a
 * linha dela no servidor (a sessão ainda vale — chame ANTES do `signOut`) e
 * desinscreve o navegador. As duas coisas andam em paralelo e uma não depende
 * da outra: o servidor com rede ruim não segura o navegador, e o navegador
 * desinscrito já basta para o push parar de chegar. Fecha também os avisos que
 * já estão na bandeja do aparelho, com ou sem inscrição.
 *
 * Volta em, no máximo, `prazoMs`. Passado o prazo o trabalho que ficou no ar
 * segue sozinho e ninguém o espera.
 */
export async function cancelarInscricaoDaConta(
  userId: string,
  prazoMs: number = PRAZO_DO_PUSH_NO_LOGOUT_MS,
): Promise<void> {
  // Sair é de propósito: esta conta não é religada sozinha no próximo login.
  // Antes de qualquer espera, para o prazo do Sair não deixá-lo para trás.
  esquecerAvisosLigados(userId);
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<void>((resolve) => {
    relogio = setTimeout(resolve, prazoMs);
  });
  const trabalho = (async () => {
    const registro = await registroDoNavegador();
    if (!registro) return;
    // A bandeja e a inscrição andam em paralelo: uma que demore não segura a
    // outra, e os avisos saem da tela mesmo sem inscrição nenhuma.
    await Promise.allSettled([
      fecharAvisosDaBandeja(registro),
      (async () => {
        const inscricao = await inscricaoDoRegistro(registro);
        if (!inscricao) return;
        await Promise.allSettled([
          apagarLinhaDaConta(inscricao.endpoint, userId),
          desinscreverNoNavegador(inscricao),
        ]);
      })(),
    ]);
  })().catch(() => {});
  try {
    await Promise.race([trabalho, prazo]);
  } finally {
    clearTimeout(relogio);
  }
}

type InscricaoDesteAparelho =
  | { situacao: "inscrito"; endpoint: string }
  | { situacao: "sem-inscricao" }
  | { situacao: "desconhecida" };

// Diferente de `registroDoNavegador` + `inscricaoDoRegistro` (que devolvem
// `null` tanto para "não há" quanto para "falhou"), aqui os dois são separados:
// quem apaga as linhas dos OUTROS aparelhos só pode tratar "não há inscrição"
// como "apague todas" quando tem certeza de que não há. Navegador sem push,
// sem service worker ou sem inscrição = "sem-inscricao"; qualquer exceção ao
// perguntar = "desconhecida".
async function inscricaoDesteAparelho(): Promise<InscricaoDesteAparelho> {
  try {
    if (!temPush()) return { situacao: "sem-inscricao" };
    const container = navigator.serviceWorker;
    if (typeof container.getRegistration !== "function") {
      return { situacao: "sem-inscricao" };
    }
    const registro = await container.getRegistration();
    if (!registro) return { situacao: "sem-inscricao" };
    const inscricao = await registro.pushManager.getSubscription();
    return inscricao
      ? { situacao: "inscrito", endpoint: inscricao.endpoint }
      : { situacao: "sem-inscricao" };
  } catch {
    return { situacao: "desconhecida" };
  }
}

/**
 * Apaga, no servidor, as inscrições de push da conta `userId` que NÃO são deste
 * aparelho. Para depois de trocar a senha: derrubar a sessão do celular
 * perdido não para o aviso dele (Web Push não usa sessão), e com o app fechado
 * ele seguiria mostrando, no bloqueio de tela, o nome da cliente e o valor de
 * cada pedido novo. Efeito aceito: o PC do balcão perde o aviso até religar.
 *
 * - A inscrição DESTE aparelho fica (`neq endpoint`). Se este aparelho não tem
 *   inscrição, saem todas as da conta. Se não dá para saber (o navegador
 *   falhou ao responder), NADA é apagado: não se destrói o que não se sabe.
 * - `user_id` sempre no filtro, além da RLS: o admin enxerga as linhas de
 *   qualquer conta, e um delete sem esse filtro limparia a frota inteira.
 *   Sem `userId`, não faz nada.
 *
 * Nunca lança: a senha JÁ foi trocada, e falha de push não desfaz a troca.
 */
export async function apagarInscricoesDosOutrosAparelhos(
  userId: string | null | undefined,
): Promise<void> {
  if (!userId) return;
  try {
    const desteAparelho = await inscricaoDesteAparelho();
    if (desteAparelho.situacao === "desconhecida") {
      console.warn(
        "[push] Não foi possível saber a inscrição deste aparelho; as dos outros não foram apagadas.",
      );
      return;
    }
    let consulta = (supabase.from("push_subscriptions" as any) as any)
      .delete()
      .eq("user_id", userId);
    if (desteAparelho.situacao === "inscrito") {
      consulta = consulta.neq("endpoint", desteAparelho.endpoint);
    }
    const { error } = await consulta;
    if (error) {
      console.warn(
        "[push] Não foi possível apagar as inscrições dos outros aparelhos:",
        error.message ?? error,
      );
    }
  } catch (erro) {
    console.warn(
      "[push] Não foi possível apagar as inscrições dos outros aparelhos:",
      erro instanceof Error ? erro.message : erro,
    );
  }
}

export type DonoDaInscricao = "esta-conta" | "outra-conta" | "desconhecido";

/**
 * De quem é a inscrição que este navegador tem, do ponto de vista da conta
 * `userId`. A RLS esconde a linha das outras contas, então "nenhuma linha
 * minha" vale como "não é minha" (de outra conta, ou já apagada — nos dois
 * casos esta conta não recebe nada por ela). Só afirma "outra-conta" quando
 * a consulta FOI feita com a sessão desta conta e voltou sem erro: sem isso
 * a consulta iria como anônima, voltaria vazia, e uma inscrição boa seria
 * destruída. Na dúvida, "desconhecido" (não se destrói o que não se sabe).
 */
const PRAZO_CONFERENCIA_DE_DONO_MS = 20_000;

export async function dequemEAInscricao(
  endpoint: string,
  userId: string,
): Promise<DonoDaInscricao> {
  try {
    const { data: sessao } = await comPrazo(
      Promise.resolve(supabase.auth.getSession()),
      PRAZO_CONFERENCIA_DE_DONO_MS,
    );
    if (sessao?.session?.user?.id !== userId) return "desconhecido";
    const { data, error } = await comPrazo(
      Promise.resolve(
        (supabase.from("push_subscriptions" as any) as any)
          .select("user_id")
          .eq("endpoint", endpoint),
      ),
      PRAZO_CONFERENCIA_DE_DONO_MS,
    );
    if (error || !Array.isArray(data)) return "desconhecido";
    return data.some((linha: { user_id?: unknown }) => linha.user_id === userId)
      ? "esta-conta"
      : "outra-conta";
  } catch {
    return "desconhecido";
  }
}
