import { CARTAO_INICIO } from "@/components/admin/inicio/visualDoInicio";
import { useStore } from "@/contexts/StoreContext";
import {
  cepCompleto,
  entregaComAlcanceCurto,
  prefixoDoCepDaLoja,
  textoDaEntregaAlcanceCurtoNaoConfirmada,
} from "@/lib/loja-pronta";
import {
  fatosDoPedidoPossivel,
  lojaAindaNaoRecebePedido,
} from "@/lib/loja-se-preparando";
import { usePagamentoPeloApp } from "@/lib/pagamento-pelo-app-no-painel";
import { AlertCircle } from "lucide-react";

export const FRASE_LOJA_NAO_ACEITA_PEDIDOS =
  "Sua loja ainda não aceita pedidos.";

/**
 * O que a faixa diz (lote 746, 29/11/2026): o que falta e ONDE se resolve. O
 * "Confirme a entrega e o pagamento abaixo" de antes mandava procurar o que não
 * estava na tela — as boas-vindas só mostram o 1º passo pendente, e a entrega
 * só se confirma com o CEP da loja. As confirmações ("Está certo") moram em
 * "Ver os seis passos", no cartão Sua loja do próprio Início; sem CEP, o que
 * falta antes é o endereço, em Minha loja; com CEP de rua e alcance vazio
 * (`entregaComAlcanceCurto`), o passo não tem botão "Está certo" e a confirmação
 * acontece em Entrega e frete. `null` = a loja recebe pedido.
 *
 * Cada pendência é a MESMA regra do carrinho (`lojaAindaNaoRecebePedido`) com
 * a outra metade dada como resolvida — nenhuma regra escrita de novo aqui.
 */
export function textoDaFaixaLojaNaoAceitaPedidos(
  config: Parameters<typeof fatosDoPedidoPossivel>[0] & {
    readonly originCep?: string | null;
    readonly localCepRange?: string | null;
    readonly localDeliveryEnabled?: boolean | null;
  },
  pagamentoPeloApp: boolean,
  opcoes?: Parameters<typeof fatosDoPedidoPossivel>[2],
): string | null {
  const fatos = fatosDoPedidoPossivel(config, pagamentoPeloApp, opcoes);
  if (!lojaAindaNaoRecebePedido(fatos)) return null;
  const faltaPagamento = lojaAindaNaoRecebePedido({
    ...fatos,
    entregaLocalLiberada: true,
  });
  const faltaEntrega = lojaAindaNaoRecebePedido({
    ...fatos,
    pagamentoNaEntregaLiberado: true,
  });
  const faltaCep = faltaEntrega && !cepCompleto(config.originCep);
  const faltaAlcanceDaEntrega =
    faltaEntrega && !faltaCep && entregaComAlcanceCurto(config);
  const aConfirmar = [
    ...(faltaPagamento ? ["“Como você recebe”"] : []),
    ...(faltaEntrega && !faltaCep && !faltaAlcanceDaEntrega
      ? ["“Como você entrega”"]
      : []),
  ];
  return [
    FRASE_LOJA_NAO_ACEITA_PEDIDOS,
    ...(faltaCep ? ["Cadastre o endereço da loja em Minha loja."] : []),
    ...(faltaAlcanceDaEntrega
      ? [
          textoDaEntregaAlcanceCurtoNaoConfirmada(
            prefixoDoCepDaLoja(config.originCep),
          ),
        ]
      : []),
    ...(aConfirmar.length > 0
      ? [
          `Em Sua loja, aqui no Início, toque em “Ver os seis passos” e confirme ${aConfirmar.join(" e ")}.`,
        ]
      : []),
  ].join(" ");
}

/**
 * Topo do Início (28/11/2026, migration 20261655000000): a loja nova que ainda
 * não confirmou o pagamento na entrega ou a entrega na cidade e que, por isso,
 * não tem como receber pedido NENHUM pelo site (a mesma regra do aviso do
 * carrinho, `lojaAindaNaoRecebePedido`). O texto diz o que falta e onde
 * (`textoDaFaixaLojaNaoAceitaPedidos`). Config ainda carregando não afirma nada.
 */
export function FaixaLojaNaoAceitaPedidos({
  transportadoraLigada,
}: Readonly<{ transportadoraLigada?: boolean | null }> = {}) {
  const { config, isLoaded } = useStore();
  const pagamentoPeloApp = usePagamentoPeloApp();
  const texto = isLoaded
    ? textoDaFaixaLojaNaoAceitaPedidos(config, pagamentoPeloApp, {
        transportadoraLigada,
      })
    : null;
  if (texto === null) return null;
  return (
    <div
      role="status"
      className={`inicio-aviso ${CARTAO_INICIO} flex items-start gap-3`}
    >
      <AlertCircle
        className="mt-0.5 size-5 shrink-0 text-amber-400"
        aria-hidden="true"
      />
      <p className="text-base font-semibold text-white">{texto}</p>
    </div>
  );
}
