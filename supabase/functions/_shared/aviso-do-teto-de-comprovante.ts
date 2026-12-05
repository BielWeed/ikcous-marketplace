// @ts-nocheck
/**
 * AVISO À LOJISTA: "os comprovantes por e-mail chegaram ao limite" (02/12/2026).
 *
 * O DEFEITO: o comprovante de pedido não pago tem um teto por loja a cada 24 h (o número mora no banco, em
 * `teto_diario_do_comprovante_na_loja()`; o limite de verdade é o do Gmail da loja). Passou do teto, a cliente
 * lia "a loja atingiu o limite de e-mails de hoje" e a lojista não sabia de nada: só ia para o log da função.
 *
 * O QUE ESTA PEÇA FAZ: depois de um comprovante recusado por teto (`teto_diario`), pergunta ao banco se o motivo foi o
 * teto da LOJA (`o_teto_do_comprovante_da_loja_foi_atingido`) e, só se foi, manda UM push por dia aos admins
 * (`avisarAdminUmaVez`, a mesma reserva de `avisos_ao_lojista` dos outros avisos; nenhuma tabela nova).
 *
 * POR QUE A PERGUNTA: a RPC de reserva devolve só `false` para dois motivos diferentes: o teto da loja e o teto de 10
 * comprovantes por e-mail de cliente (quem refaz o mesmo pedido várias vezes). Avisar a lojista de "limite da loja" no
 * segundo caso seria afirmar o que não se sabe. O texto nunca leva número: o número é do banco, num lugar só.
 *
 * O QUE ISTO ASSUME E GARANTE:
 *   - nunca lança e nunca atrasa a resposta além de `TETO_DO_AVISO_MS` (a pergunta e o push cabem no mesmo prazo);
 *   - banco sem a função (edge nova antes da migration 20261700000000): a pergunta falha, nada é avisado, o comprovante
 *     segue como estava (a migration vai ANTES da edge, mas a ordem trocada não derruba nada);
 *   - idempotência: UM aviso por dia (chave `comprovante-teto:<dia em Brasília>`); duas chamadas na mesma hora avisam
 *     uma vez (a reserva é atômica no banco). Falha da reserva NÃO avisa no escuro (senão "um por dia" viraria "um por
 *     pedido recusado");
 *   - push que não chega a ninguém libera a reserva: a próxima recusa tenta de novo.
 */
import { type Aviso, avisarAdminUmaVez, dispararPushContadoReal } from "./aviso-ao-lojista.ts";
import { comTempoLimite } from "./webpush.ts";

/** A pergunta e o push cabem juntos neste prazo; passou, segue sem avisar. */
export const TETO_DO_AVISO_MS = 5_000;
const FUSO_DE_BRASILIA_MS = 3 * 60 * 60_000;

/** Texto fixo, sem número, sem nome, sem e-mail e sem número de pedido. */
export const AVISO_DO_TETO_DE_COMPROVANTE: Aviso = {
  title: "Comprovantes por e-mail no limite",
  body:
    "A loja chegou ao limite de comprovantes por e-mail das últimas 24 horas. Os pedidos novos sem pagamento pelo app ficam sem e-mail até o limite abrir; quem paga pelo app continua recebendo. Os pedidos em si seguem normais.",
  url: "/admin-orders",
};

/** Um aviso por dia (calendário de Brasília, como o aviso da chave do Mercado Pago). */
export function chaveDoAvisoDoTeto(agoraMs: number): string {
  return `comprovante-teto:${new Date(agoraMs - FUSO_DE_BRASILIA_MS).toISOString().slice(0, 10)}`;
}

export type DesfechoDoAviso =
  | "avisou"
  | "nao_foi_o_teto_da_loja"
  | "pergunta_sem_resposta"
  | "sem_tempo";

/**
 * `deps` existe para o teste: o push real e o relógio. Em produção valem `dispararPushContadoReal` e `Date.now`.
 * Devolve o que aconteceu só para o teste e o log; quem chama ignora.
 */
export async function avisarSeOTetoDaLojaFoiAtingido(args: {
  supabase: any;
  rotulo?: string;
  deps?: {
    agora?: () => number;
    enviarPushContado?: (a: { supabase: any; aviso: Aviso }) => Promise<number>;
    tetoMs?: number;
  };
}): Promise<DesfechoDoAviso> {
  const { supabase } = args;
  const rotulo = args.rotulo ?? "send-order-confirmation";
  const agora = args.deps?.agora ?? Date.now;
  const enviarPushContado = args.deps?.enviarPushContado ??
    ((a: { supabase: any; aviso: Aviso }) => dispararPushContadoReal({ ...a, rotulo }));

  let desfecho: DesfechoDoAviso = "sem_tempo";
  try {
    const feito = (async (): Promise<DesfechoDoAviso> => {
      let foiOTeto: unknown;
      try {
        const { data, error } = await supabase.rpc("o_teto_do_comprovante_da_loja_foi_atingido");
        if (error) throw error;
        foiOTeto = data;
      } catch {
        console.error(`${rotulo}: não consegui perguntar se o teto da loja foi o motivo — nenhum aviso (não fatal)`);
        return "pergunta_sem_resposta";
      }
      // Só `true` avisa: o teto de 10 por cliente (ou qualquer resposta torta) não é "limite da loja".
      if (foiOTeto !== true) return "nao_foi_o_teto_da_loja";
      await avisarAdminUmaVez({
        supabase,
        enviarPushContado,
        chave: chaveDoAvisoDoTeto(agora()),
        aviso: AVISO_DO_TETO_DE_COMPROVANTE,
        // Falha da reserva NÃO avisa no escuro: senão o "um por dia" viraria "um por pedido recusado".
        exigirReserva: true,
        rotulo,
      });
      return "avisou";
    })();
    desfecho = (await comTempoLimite(feito, args.deps?.tetoMs ?? TETO_DO_AVISO_MS)) ?? "sem_tempo";
  } catch {
    console.error(`${rotulo}: aviso do teto de comprovantes falhou (não fatal)`);
  }
  return desfecho;
}
