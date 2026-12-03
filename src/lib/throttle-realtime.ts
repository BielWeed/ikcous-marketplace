export const THROTTLE_REALTIME_MS = 1000;

export interface ThrottleLeadingTrailing<TArgs extends unknown[]> {
  disparar: (...args: TArgs) => void;
  cancelar: () => void;
}

/**
 * Throttle leading + trailing para eventos de tempo real:
 * - fora da janela, o 1º evento dispara imediatamente (leading) e abre a janela;
 * - eventos 2..N dentro da janela marcam pendência (combinando argumentos via
 *   `combinarPendente`, se informado) e disparam no máximo 1 vez ao fim (trailing);
 * - `cancelar()` limpa o timer pendente no cleanup da assinatura.
 */
export function criarThrottleLeadingTrailing<TArgs extends unknown[]>(
  executar: (...args: TArgs) => void,
  intervaloMs = THROTTLE_REALTIME_MS,
  combinarPendente?: (atual: TArgs, proximo: TArgs) => TArgs,
): ThrottleLeadingTrailing<TArgs> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendente = false;
  let argsPendentes: TArgs | null = null;
  let cancelado = false;

  const agendar = () => {
    timer = setTimeout(() => {
      timer = null;
      if (cancelado || !pendente) return;
      const proxArgs = argsPendentes as TArgs;
      pendente = false;
      argsPendentes = null;
      executar(...proxArgs);
      if (!cancelado) {
        agendar();
      }
    }, intervaloMs);
  };

  return {
    disparar(...args: TArgs) {
      if (cancelado) return;
      if (timer === null) {
        pendente = false;
        argsPendentes = null;
        executar(...args);
        if (!cancelado) {
          agendar();
        }
        return;
      }
      if (!pendente || argsPendentes === null) {
        argsPendentes = args;
      } else if (combinarPendente) {
        argsPendentes = combinarPendente(argsPendentes, args);
      } else {
        argsPendentes = args;
      }
      pendente = true;
    },
    cancelar() {
      cancelado = true;
      pendente = false;
      argsPendentes = null;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
