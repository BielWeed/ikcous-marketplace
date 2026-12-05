/**
 * Utilitário para feedback háptico (vibração) no navegador.
 * Focado em melhorar a sensação de interação premium no mobile.
 */

function vibrar(padrao: VibratePattern): void {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(padrao);
    }
  } catch {
    /* WebView/navegador restritivo */
  }
}

export const haptic = {
  /**
   * Vibração leve e curta para cliques normais ou seleção.
   */
  light: () => {
    vibrar(10);
  },

  /**
   * Vibração média para ações significativas (adicionar ao carrinho).
   */
  medium: () => {
    vibrar(20);
  },

  /**
   * Vibração forte para ações críticas ou erros.
   */
  heavy: () => {
    vibrar([30, 50, 30]);
  },

  /**
   * Padrão de sucesso (duas vibrações rápidas).
   */
  success: () => {
    vibrar([20, 30, 20]);
  },

  /**
   * Padrão de erro (vibração longa seguido de pausa e vibração curta).
   */
  error: () => {
    vibrar([100, 50, 100]);
  },
};
