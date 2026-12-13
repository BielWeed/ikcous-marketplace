// Anotação interna e código de rastreio DIGITADOS e ainda não salvos, por
// pedido. A ficha fecha (toque na aba "Pedidos") ou passa a outro pedido sem
// perguntar, e o texto ficava só no estado dela. SÓ EM MEMÓRIA: é dado de
// cliente, nada vai para o `localStorage`; sair ou trocar de conta apaga tudo.
import { registrarLimpadorDeCachesDeAdmin } from "@/utils/admin-cache-generation";

interface RascunhoDaNota {
  texto: string;
  /** Anotação salva que ela via ao digitar. */
  base: string;
  /** Carimbo dessa anotação: é ele que impede sobrescrever outro aparelho. */
  versao: string | null;
}

interface RascunhoDoRastreio {
  texto: string;
  /** Código salvo que ela via ao digitar. */
  base: string;
}

export const rascunhosDaNota = new Map<string, RascunhoDaNota>();
export const rascunhosDoRastreio = new Map<string, RascunhoDoRastreio>();

export function esquecerRascunhosDoPedido(pedidoId: string) {
  rascunhosDaNota.delete(pedidoId);
  rascunhosDoRastreio.delete(pedidoId);
}

registrarLimpadorDeCachesDeAdmin(() => {
  rascunhosDaNota.clear();
  rascunhosDoRastreio.clear();
});
