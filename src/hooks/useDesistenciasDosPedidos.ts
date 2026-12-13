import {
  type DesistenciaNoPedido,
  lerDesistenciasDosPedidos,
} from "@/lib/desistencias-do-painel";
import { aguardarComPrazo } from "@/lib/prazo-da-requisicao";
import { useCallback, useEffect, useState } from "react";

const EVENTO_RECONTAR_AVISOS = "admin:recontar-avisos";

/** Troca o que se sabe dos pedidos perguntados, mantendo o mesmo objeto
 * quando nada mudou (o cartão é `memo`). */
function juntar(
  atual: ReadonlyMap<string, DesistenciaNoPedido>,
  perguntados: readonly string[],
  lidas: readonly DesistenciaNoPedido[],
) {
  const novo = new Map(atual);
  for (const id of perguntados) novo.delete(id);
  for (const lida of lidas) {
    const antiga = atual.get(lida.pedido_id);
    const igual =
      antiga?.status === lida.status && antiga.protocolo === lida.protocolo;
    novo.set(lida.pedido_id, igual ? antiga : lida);
  }
  return novo;
}

/**
 * Desistências localizadas nos pedidos que estão na tela. O que já se sabe só
 * sai com uma resposta do banco: leitura que falha vira `falha`, nunca "não há".
 * Loja sem a função nova fica como antes (sem aviso e sem erro).
 */
export function useDesistenciasDosPedidos(
  ids: readonly string[],
  ativo: boolean,
  /** Abrir uma ficha relê, mesmo que o pedido já estivesse na lista. */
  pedidoAberto: string | null,
) {
  const chave = [...new Set(ids)].sort().join(",");
  const [porPedido, setPorPedido] = useState<
    ReadonlyMap<string, DesistenciaNoPedido>
  >(() => new Map());
  const [falha, setFalha] = useState(false);
  const [rodada, setRodada] = useState(0);
  const tentarDeNovo = useCallback(() => setRodada((r) => r + 1), []);

  useEffect(() => {
    if (!ativo || !chave) return;
    const pedidos = chave.split(",");
    let vivo = true;
    // Resposta atrasada de uma leitura mais velha não escreve por cima.
    let leituraAtual = 0;
    const ler = async () => {
      const minha = ++leituraAtual;
      try {
        const lidas = await aguardarComPrazo(
          lerDesistenciasDosPedidos(pedidos),
          15_000,
          () => new Error("Sem resposta ao conferir as desistências."),
        );
        if (!vivo || minha !== leituraAtual) return;
        setFalha(false);
        if (lidas) setPorPedido((atual) => juntar(atual, pedidos, lidas));
      } catch {
        if (vivo && minha === leituraAtual) setFalha(true);
      }
    };
    const reler = () => void ler();
    const aoVoltar = () => {
      if (document.visibilityState === "visible") reler();
    };
    reler();
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("online", reler);
    window.addEventListener(EVENTO_RECONTAR_AVISOS, reler);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("online", reler);
      window.removeEventListener(EVENTO_RECONTAR_AVISOS, reler);
    };
  }, [chave, ativo, pedidoAberto, rodada]);

  return { porPedido, falha, tentarDeNovo };
}
