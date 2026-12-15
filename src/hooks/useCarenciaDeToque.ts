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

/** Quando a última janela, folha ou painel fechou. */
let fechouEm = Number.NEGATIVE_INFINITY;

/** Quem fecha avisa aqui, para `toqueAtravessouJanela` contar o prazo. */
export function useAvisarQueFechou(aberta: boolean) {
  useLayoutEffect(() => {
    if (!aberta) return;
    return () => {
      fechouEm = performance.now();
    };
  }, [aberta]);
}

/**
 * O outro lado do toque duplo: o 1º toque fecha a janela e o 2º acerta o botão
 * que estava por baixo. Para botão de baixo que grava com um toque; teclado e
 * leitor de tela (`detail` 0) passam.
 */
export function toqueAtravessouJanela(evento: {
  detail: number;
  preventDefault: () => void;
}) {
  if (!evento.detail) return false;
  const passou = performance.now() - fechouEm;
  // Negativo só com relógio trocado (teste): não é toque logo depois.
  if (passou < 0 || passou >= CARENCIA_DO_TOQUE_MS) return false;
  evento.preventDefault();
  return true;
}
