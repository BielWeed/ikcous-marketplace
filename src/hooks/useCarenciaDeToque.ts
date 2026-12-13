import { useCallback, useLayoutEffect, useRef } from "react";

/** Quanto o botão que confirma ignora o dedo depois de aparecer. */
export const CARENCIA_DO_TOQUE_MS = 450;

/**
 * A confirmação nasce sob o dedo: o segundo toque de um toque duplo caía no
 * botão que confirma. A função devolvida responde `true` (e cancela o evento,
 * o que também impede a janela de fechar) para toque ou clique de ponteiro que
 * chega logo depois de o componente montar ou de `chave` mudar.
 *
 * `detail` 0 é teclado ou leitor de tela: nunca é ignorado. Olhar só
 * `detail > 1` não basta: passados uns 350 ms o navegador já manda 1.
 */
export function useCarenciaDeToque(chave?: unknown) {
  const desde = useRef(0);
  useLayoutEffect(() => {
    desde.current = performance.now();
  }, [chave]);
  return useCallback(
    (evento?: { detail: number; preventDefault: () => void }) => {
      // Sem evento é chamada por código, não dedo.
      if (
        !evento?.detail ||
        performance.now() - desde.current >= CARENCIA_DO_TOQUE_MS
      ) {
        return false;
      }
      evento.preventDefault();
      return true;
    },
    [],
  );
}
