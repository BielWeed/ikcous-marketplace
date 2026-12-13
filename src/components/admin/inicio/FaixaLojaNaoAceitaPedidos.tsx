import {
  BOTAO_INICIO,
  CARTAO_INICIO,
} from "@/components/admin/inicio/visualDoInicio";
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
import type { View } from "@/types";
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
 *
 * `acao` é o PRIMEIRO bloqueio do texto, o que o botão da faixa resolve.
 */
function bloqueioDaFaixa(
  config: Parameters<typeof fatosDoPedidoPossivel>[0] & {
    readonly originCep?: string | null;
    readonly localCepRange?: string | null;
    readonly localDeliveryEnabled?: boolean | null;
  },
  pagamentoPeloApp: boolean,
  opcoes?: Parameters<typeof fatosDoPedidoPossivel>[2],
): { texto: string; acao: "endereco" | "entrega" | "confirmar" } | null {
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
  const texto = [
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
  const acao = faltaCep
    ? "endereco"
    : faltaAlcanceDaEntrega
      ? "entrega"
      : "confirmar";
  return { texto, acao };
}

/** O texto da faixa, sozinho. `null` = a loja recebe pedido. */
export function textoDaFaixaLojaNaoAceitaPedidos(
  ...args: Parameters<typeof bloqueioDaFaixa>
): string | null {
  return bloqueioDaFaixa(...args)?.texto ?? null;
}

const ROTULO_DO_BOTAO = new Map([
  ["endereco", "Cadastrar o endereço"],
  ["entrega", "Abrir Entrega e frete"],
  ["confirmar", "Confirmar agora"],
]);

/**
 * Topo do Início (28/11/2026, migration 20261655000000): a loja nova que ainda
 * não confirmou o pagamento na entrega ou a entrega na cidade e que, por isso,
 * não tem como receber pedido NENHUM pelo site (a mesma regra do aviso do
 * carrinho, `lojaAindaNaoRecebePedido`). O texto diz o que falta e onde
 * (`textoDaFaixaLojaNaoAceitaPedidos`). Config ainda carregando não afirma nada.
 *
 * O botão (12/12/2026) leva ao primeiro bloqueio do texto: o endereço em Minha
 * loja, Entrega e frete, ou os seis passos aqui no Início (`onVerPassos`), onde
 * mora o "Está certo". Sem quem navegue, a faixa fica só com o texto.
 */
export function FaixaLojaNaoAceitaPedidos({
  transportadoraLigada,
  onNavigate,
  onVerPassos,
}: Readonly<{
  transportadoraLigada?: boolean | null;
  onNavigate?: (view: View) => void;
  onVerPassos?: () => void;
}> = {}) {
  const { config, isLoaded } = useStore();
  const pagamentoPeloApp = usePagamentoPeloApp();
  const bloqueio = isLoaded
    ? bloqueioDaFaixa(config, pagamentoPeloApp, { transportadoraLigada })
    : null;
  if (bloqueio === null) return null;
  const { texto, acao } = bloqueio;
  const resolver =
    acao === "confirmar"
      ? onVerPassos
      : onNavigate &&
        (() =>
          onNavigate(
            acao === "endereco" ? "admin-about-store" : "admin-shipping",
          ));
  return (
    <div
      role="status"
      className={`inicio-aviso ${CARTAO_INICIO} flex items-start gap-3`}
    >
      <AlertCircle
        className="mt-0.5 size-5 shrink-0 text-amber-400"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 space-y-3">
        <p className="text-base font-semibold text-white">{texto}</p>
        {resolver ? (
          <button type="button" onClick={resolver} className={BOTAO_INICIO}>
            {ROTULO_DO_BOTAO.get(acao)}
          </button>
        ) : null}
      </div>
    </div>
  );
}
