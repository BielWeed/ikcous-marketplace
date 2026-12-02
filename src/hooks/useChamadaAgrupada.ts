import { useCallback, useEffect, useRef } from "react";

import {
  type ChamadaAgrupada,
  ESPACO_MINIMO_DO_RESUMO_MS,
  criarChamadaAgrupada,
} from "@/lib/chamada-agrupada";

/**
 * `criarChamadaAgrupada` presa à vida do componente: devolve um `pedir`
 * estável que agrupa a rajada (no máximo 1 chamada em voo, espaçamento
 * mínimo) e sempre chama a versão MAIS NOVA de `executar`. Ao desmontar,
 * cancela o que estava agendado — nada de buscar para tela fechada.
 *
 * A chamada nasce e morre no efeito (não no render): no StrictMode o efeito
 * monta, desmonta e monta de novo, e a segunda montagem ganha uma nova.
 */
export function useChamadaAgrupada(
  executar: () => unknown,
  espacoMinimoMs: number = ESPACO_MINIMO_DO_RESUMO_MS,
): () => void {
  const executarRef = useRef(executar);
  useEffect(() => {
    executarRef.current = executar;
  }, [executar]);

  const chamadaRef = useRef<ChamadaAgrupada | null>(null);
  useEffect(() => {
    const chamada = criarChamadaAgrupada(
      () => executarRef.current(),
      espacoMinimoMs,
    );
    chamadaRef.current = chamada;
    return () => {
      chamada.cancelar();
      if (chamadaRef.current === chamada) chamadaRef.current = null;
    };
  }, [espacoMinimoMs]);

  return useCallback(() => {
    chamadaRef.current?.pedir();
  }, []);
}
