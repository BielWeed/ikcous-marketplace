import { supabase } from "@/lib/supabase";
import type { RealtimeChannel } from "@supabase/supabase-js";

/**
 * Saídas de canais Realtime ainda em andamento, indexadas pelo nome do canal
 * (`topic`).
 *
 * Por que em nível de módulo: no `@supabase/realtime-js`, `channel(nome)`
 * devolve o canal que ainda está na lista com o mesmo nome, `removeChannel` só
 * remove o canal quando a saída termina (`_onClose`), e `.subscribe()` vira
 * no-op em canal `"leaving"`. Se um componente desmonta (ou esconde) e outro
 * — ou o mesmo efeito remontado — reabre o canal antes da confirmação da saída,
 * o canal fica surdo.
 *
 * Guardar a promessa de saída por nome no módulo protege tanto trocas dentro do
 * mesmo efeito quanto desmonte + remonte rápido entre instâncias.
 */
const saidasEmCurso = new Map<string, Promise<void>>();

function ehThenable(valor: unknown): valor is PromiseLike<unknown> {
  return (
    valor !== null &&
    (typeof valor === "object" || typeof valor === "function") &&
    typeof (valor as PromiseLike<unknown>).then === "function"
  );
}

/**
 * Inicia `supabase.removeChannel(canal)` e registra a promessa de saída para
 * `nome` até ela concluir (resolvida ou rejeitada — nunca propaga rejeição).
 *
 * Se já existir uma saída anterior pendente para o mesmo `nome`, a nova entrada
 * só conclui quando ambas terminarem; no `finally`, remove do mapa somente se
 * ainda for a saída mais recente daquele `nome`.
 */
export function registrarSaidaDoCanal(
  nome: string,
  canal: RealtimeChannel,
): Promise<void> {
  const anterior = saidasEmCurso.get(nome);
  let resultado: unknown;
  try {
    resultado = supabase.removeChannel(canal);
  } catch {
    resultado = undefined;
  }

  // Mock síncrono que não devolve Promise e sem saída anterior pendente: a
  // remoção já terminou neste tick.
  if (!anterior && !ehThenable(resultado)) {
    return Promise.resolve();
  }

  const promessas: unknown[] = anterior ? [anterior, resultado] : [resultado];
  const estaSaida: Promise<void> = Promise.allSettled(promessas).then(() => {
    if (saidasEmCurso.get(nome) === estaSaida) {
      saidasEmCurso.delete(nome);
    }
  });

  saidasEmCurso.set(nome, estaSaida);
  return estaSaida;
}

/** Há saída pendente registrada para `nome` neste instante? */
export function temSaidaDoCanalEmCurso(nome: string): boolean {
  return saidasEmCurso.has(nome);
}

/**
 * Aguarda toda saída pendente de `nome` terminar (em `while`, caso outra saída
 * entre enquanto aguardava). Fail-safe: nunca rejeita.
 */
export async function aguardarSaidaDoCanal(nome: string): Promise<void> {
  let pendente = saidasEmCurso.get(nome);
  while (pendente) {
    try {
      await pendente;
    } catch {
      // `registrarSaidaDoCanal` já usa `allSettled`; defesa extra.
    }
    pendente = saidasEmCurso.get(nome);
  }
}

/**
 * Executa `abrir()` imediatamente se não houver saída em curso para `nome`;
 * havendo saída pendente, aguarda a fila esvaziar (`aguardarSaidaDoCanal`) e só
 * chama `abrir()` se `aindaAtivo()` continuar `true`.
 */
export function abrirAposSaidaDoCanal(
  nome: string,
  aindaAtivo: () => boolean,
  abrir: () => void,
): void {
  const tentarAbrir = () => {
    if (!aindaAtivo()) return;
    if (!saidasEmCurso.has(nome)) {
      abrir();
      return;
    }
    void aguardarSaidaDoCanal(nome).then(tentarAbrir);
  };
  tentarAbrir();
}
