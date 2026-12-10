import { useCallback, useSyncExternalStore } from "react";

// `useSyncExternalStore`: o valor certo já sai na primeira pintura (com
// `useState` + `useEffect` a tela nascia estreita e pulava um instante depois).
// Sem `matchMedia` (jsdom, navegador antigo) a resposta é `false`.
export function useMediaQuery(query: string): boolean {
  const assinar = useCallback(
    (notificar: () => void) => {
      if (typeof globalThis.window?.matchMedia !== "function") return () => {};
      const consulta = globalThis.window.matchMedia(query);
      consulta.addEventListener?.("change", notificar);
      return () => consulta.removeEventListener?.("change", notificar);
    },
    [query],
  );

  return useSyncExternalStore(
    assinar,
    () =>
      typeof globalThis.window?.matchMedia === "function" &&
      globalThis.window.matchMedia(query).matches,
    () => false,
  );
}
