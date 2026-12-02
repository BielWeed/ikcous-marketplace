/**
 * Espaçamento mínimo entre dois inícios do resumo de Pedidos
 * (`get_admin_analytics_v2`) pedidos por evento ao vivo. Num pico, o número
 * chega até ~2 s depois; fora dele, o primeiro evento busca na hora.
 */
export const ESPACO_MINIMO_DO_RESUMO_MS = 2000;

export interface ChamadaAgrupada {
  /** "Preciso de um número novo": busca já, ou UMA vez assim que puder. */
  pedir: () => void;
  /** Descarta o que estava agendado e ignora pedidos seguintes (desmontar). */
  cancelar: () => void;
}

/**
 * Agrupa pedidos de uma chamada cara que chegam em rajada (ex.: um recálculo
 * de resumo por evento de tempo real). Antes, a tela de Pedidos recalculava o
 * resumo a CADA evento ao vivo: com 50 pedidos/h, ~200 recálculos/h por aba.
 *
 * - No máximo UMA chamada em voo.
 * - Pedido que chega durante a chamada marca "precisa de outra"; ao terminar
 *   (com sucesso ou erro), sai UMA só, não uma por pedido.
 * - Entre dois inícios há pelo menos `espacoMinimoMs` (debounce com teto: a
 *   espera nunca passa do espaçamento, então o número não fica velho).
 * - Sem chamada recente, o pedido sai na hora.
 */
export function criarChamadaAgrupada(
  executar: () => unknown,
  espacoMinimoMs: number = ESPACO_MINIMO_DO_RESUMO_MS,
): ChamadaAgrupada {
  let emVoo = false;
  let pendente = false;
  let cancelada = false;
  let ultimoInicio = Number.NEGATIVE_INFINITY;
  let agendada: ReturnType<typeof setTimeout> | null = null;

  const disparar = () => {
    agendada = null;
    if (cancelada) return;
    emVoo = true;
    pendente = false;
    ultimoInicio = Date.now();
    let resultado: unknown;
    try {
      resultado = executar();
    } catch {
      // Falha síncrona conta como chamada terminada.
    }
    void Promise.resolve(resultado)
      .catch(() => {
        // Quem chama já trata o próprio erro; aqui só não trava a fila.
      })
      .finally(() => {
        emVoo = false;
        if (pendente) agendar();
      });
  };

  const agendar = () => {
    if (cancelada || emVoo || agendada !== null) return;
    const espera = ultimoInicio + espacoMinimoMs - Date.now();
    if (espera <= 0) disparar();
    else agendada = setTimeout(disparar, espera);
  };

  return {
    pedir() {
      if (cancelada) return;
      pendente = true;
      agendar();
    },
    cancelar() {
      cancelada = true;
      pendente = false;
      if (agendada !== null) {
        clearTimeout(agendada);
        agendada = null;
      }
    },
  };
}
