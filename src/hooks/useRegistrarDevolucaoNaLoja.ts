// "Registrar devolução" na loja (migration 20261716000000). O único lugar do app
// que chama `admin_devolucao_registrar_na_loja`. Itens, prazos e política vêm
// de `devolucao_elegibilidade`: a tela não refaz conta de dinheiro nem de prazo.
// O erro sobe CRU; quem traduz é `mensagemDaFalhaDoRegistroNaLoja`.

import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { lerElegibilidade, lerResultadoSolicitacao } from "@/lib/devolucao";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import type {
  ElegibilidadeDevolucao,
  MotivoDevolucao,
  ResolucaoDevolucao,
  ResultadoSolicitacao,
} from "@/types/devolucao";
import { useCallback } from "react";

export interface DadosDaDevolucaoNaLoja {
  readonly itens: readonly { order_item_id: string; quantidade: number }[];
  readonly motivo: MotivoDevolucao;
  readonly detalhe: string;
  readonly resolucao: ResolucaoDevolucao;
}

export function useRegistrarDevolucaoNaLoja(): {
  readonly conferirPedido: (orderId: string) => Promise<ElegibilidadeDevolucao>;
  readonly registrar: (
    orderId: string,
    dados: DadosDaDevolucaoNaLoja,
  ) => Promise<ResultadoSolicitacao>;
} {
  const conferirPedido = useCallback(async (orderId: string) => {
    const resposta = await aguardarComPrazo(
      Promise.resolve(
        supabase.rpc("devolucao_elegibilidade", { p_order_id: orderId }),
      ),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      () => new Error("A conferência não respondeu a tempo."),
    );
    if (resposta.error) throw resposta.error;
    const lida = lerElegibilidade(resposta.data);
    if (!lida) throw new Error("Resposta inesperada ao conferir o pedido.");
    return lida;
  }, []);

  const registrar = useCallback(
    async (orderId: string, dados: DadosDaDevolucaoNaLoja) => {
      // Recarregar o app com a chamada no ar deixaria a lojista sem saber se a
      // devolução foi registrada.
      const desmarcar = marcarOperacaoSensivel("devolucao-registrada-na-loja");
      try {
        // Estourar o prazo NÃO prova que nada foi gravado; repetir é seguro (o
        // banco recusa a segunda devolução aberta do mesmo pedido).
        const resposta = await aguardarComPrazo(
          Promise.resolve(
            supabase.rpc("admin_devolucao_registrar_na_loja", {
              p_order_id: orderId,
              p_itens: [...dados.itens],
              p_motivo: dados.motivo,
              p_detalhe: dados.detalhe,
              p_resolucao: dados.resolucao,
            }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          () => new Error("O registro não respondeu a tempo."),
        );
        if (resposta.error) throw resposta.error;
        const resultado = lerResultadoSolicitacao(resposta.data);
        if (!resultado) throw new Error("Resposta inesperada ao registrar.");
        return resultado;
      } finally {
        desmarcar();
      }
    },
    [],
  );

  return { conferirPedido, registrar };
}
