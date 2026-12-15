import { pedirDevolucoesAbertas } from "@/lib/aviso-leva-a-devolucoes-solicitadas";
import { formatarInteiro, formatarMoeda } from "@/lib/crm";
import type { ResumoDePendencia } from "@/lib/pendencias-do-painel";
import {
  type TomDeEstado,
  classeDoIcone,
  classeDoTexto,
} from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import { variacoesEsgotadas } from "@/lib/variacoes-esgotadas";
import type { Product, View } from "@/types";
import type { PainelInicio } from "@/types/painel";
import { VISAO_ESTOQUE_BAIXO } from "@/utils/produtos-sem-custo";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  ChevronRight,
  Package,
  RotateCcw,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import {
  CARTAO_LISTA_INICIO,
  LINHA_INICIO,
  TileDoInicio,
  TituloDoInicio,
} from "./visualDoInicio";

/**
 * "Sem venda nas janelas que o painel lê". Mês e hoje zerados não bastam: no
 * dia 1 o mês volta a zero para loja antiga. Conta como venda a receita dos
 * mesmos dias do mês anterior (do dia 1 até o mesmo dia e hora de hoje,
 * migration 20261398000000) ou de algum dos últimos 14 dias. Loja PARADA, com
 * venda só antes dessas janelas, cai aqui também: o painel não traz histórico,
 * então quem usa isto fala de um jeito que vale para loja nova e para parada.
 */
export function lojaSemVendasAinda(painel: PainelInicio | null): boolean {
  return (
    painel?.mes?.pedidos === 0 &&
    painel.hoje?.pedidos === 0 &&
    !((painel.mes.receitaMesAnterior ?? 0) > 0) &&
    !painel.serie14d?.some((ponto) => ponto.receita > 0)
  );
}

/**
 * Só pendências conhecidas e o estado do caixa; desconhecido continua como —.
 * Cada linha: tile neutro com o glifo na cor do significado, título,
 * subtítulo e, à direita, a contagem na cor (vermelho = atraso, âmbar =
 * atenção, cinza = sem pendência).
 */
export function ParaFazer({
  painel,
  desistenciasPorContato,
  reembolsosParados,
  produtosParaVoltar,
  aoTentarDeNovo,
  carregando,
  onNavigate,
  aoAbrirCancelados,
  preparoEmDestaque = false,
  produtos,
  catalogoCarregando,
  catalogoFalhou,
  aoRecarregarCatalogo,
}: Readonly<{
  painel: PainelInicio | null;
  /** `null` = a leitura falhou (a tela diz; nunca "zero"). */
  desistenciasPorContato?: number | null;
  reembolsosParados?: ResumoDePendencia | null;
  produtosParaVoltar?: ResumoDePendencia | null;
  aoTentarDeNovo?: () => void;
  carregando: boolean;
  onNavigate: (view: View, id?: string) => void;
  /** Pedidos no painel de cancelados; com o id, esse pedido em destaque. */
  aoAbrirCancelados?: (pedidoId?: string) => void;
  preparoEmDestaque?: boolean;
  produtos?: readonly Product[];
  catalogoCarregando?: boolean;
  catalogoFalhou?: boolean;
  aoRecarregarCatalogo?: () => void;
}>) {
  const [esgotadasExpandidas, setEsgotadasExpandidas] = useState(false);
  const esgotadas = variacoesEsgotadas(produtos);
  const catalogoPendente = catalogoCarregando || catalogoFalhou;
  const pend = painel?.pendencias;
  const preparar = pend?.pedidosParaPreparar ?? null;
  const devolucoes = pend?.devolucoesAbertas ?? null;
  const desistencias = Math.max(0, desistenciasPorContato ?? 0);
  const reembolsos = reembolsosParados?.total ?? 0;
  const aVoltar = produtosParaVoltar?.total ?? 0;
  // Sem os números na tela, o erro geral do Início já fala.
  const semLeitura = painel
    ? [
        desistenciasPorContato === null ? "desistências por contato" : null,
        reembolsosParados === null ? "reembolsos de devolução" : null,
        produtosParaVoltar === null ? "produtos a voltar" : null,
      ].filter((nome) => nome !== null)
    : [];
  // Um item só: direto nele. Vários: Notificações lista um por um.
  const atalho = (
    resumo: ResumoDePendencia | null | undefined,
    destino: View,
  ) =>
    resumo?.total === 1 && resumo.id
      ? { destino, alvo: resumo.id }
      : { destino: "admin-notifications" as const };
  const vencidas = painel?.contasVencidas ?? null;
  const estoque = pend?.estoqueBaixo ?? null;
  const caixaAberto = pend?.caixaAberto ?? false;
  // Dinheiro que a lojista ainda deve devolver (pedido pago e cancelado sem reembolso; a conta da lista "Devolver
  // agora" da tela de Pedidos). Só vale com valor E contagem conhecidos: banco sem o número (ausente) ou fora da
  // forma não vira "R$ 0,00 de N pedidos" — a linha simplesmente não aparece, como quando não há nada a devolver.
  const aDevolver = painel?.dinheiroADevolver;
  const valorADevolver = aDevolver?.valor ?? null;
  const pedidosADevolver =
    valorADevolver != null ? (aDevolver?.pedidos ?? 0) : 0;
  // Pedidos EM DÚVIDA (20261688000000): parte do dinheiro pode já ter saído e o valor do servidor já não a conta. Banco
  // sem o campo (ausente/null) = 0, a linha de sempre. Só com valor conhecido, como a contagem acima.
  const pedidosEmDuvida =
    valorADevolver != null ? (aDevolver?.pedidosEmDuvida ?? 0) : 0;
  const conferirNaFicha = `${formatarInteiro(pedidosEmDuvida)} ${pedidosEmDuvida === 1 ? "pedido para conferir na ficha" : "pedidos para conferir na ficha"}`;
  const itens: readonly {
    chave: string;
    icone: typeof Package;
    tomDoIcone: TomDeEstado;
    tomDoValor: TomDeEstado;
    tomDaDescricao: TomDeEstado;
    rotulo: string;
    titulo: string;
    descricao: string;
    contagem: number | null;
    pendente: boolean;
    destino: View;
    /** Aba/ficha com que a tela de destino abre (o `id` de `onNavigate`). */
    alvo?: string;
  }[] = [
    {
      chave: "preparar",
      icone: Package,
      tomDoIcone: "atencao",
      tomDoValor: "atencao",
      tomDaDescricao: "neutro",
      rotulo: "Pedidos para preparar",
      titulo: `${formatarInteiro(preparar)} ${preparar === 1 ? "pedido para preparar" : "pedidos para preparar"}`,
      descricao: "Abrir Pedidos",
      contagem: preparar,
      pendente: (preparar ?? 0) > 0,
      destino: "admin-orders",
    },
    {
      chave: "vencidas",
      icone: AlertTriangle,
      tomDoIcone: "negativo",
      tomDoValor: "negativo",
      tomDaDescricao: "negativo",
      rotulo: "Contas vencidas",
      titulo: `${formatarInteiro(vencidas)} ${vencidas === 1 ? "conta vencida" : "contas vencidas"}`,
      descricao: "Pagar em Financeiro",
      contagem: vencidas,
      pendente: (vencidas ?? 0) > 0,
      destino: "admin-financeiro",
      alvo: "previstos",
    },
    {
      chave: "devolucoes",
      icone: RotateCcw,
      tomDoIcone: "atencao",
      tomDoValor: "atencao",
      tomDaDescricao: "neutro",
      rotulo: "Devoluções abertas",
      titulo: `${formatarInteiro(devolucoes)} ${devolucoes === 1 ? "devolução aberta" : "devoluções abertas"}`,
      descricao: "Ver devoluções",
      contagem: devolucoes,
      pendente: (devolucoes ?? 0) > 0,
      destino: "admin-devolucoes",
    },
    {
      chave: "reembolso-parado",
      icone: Banknote,
      tomDoIcone: "negativo",
      tomDoValor: "negativo",
      tomDaDescricao: "negativo",
      rotulo: "Reembolsos não concluídos",
      titulo: `${formatarInteiro(reembolsos)} ${reembolsos === 1 ? "reembolso de devolução não concluído" : "reembolsos de devolução não concluídos"}`,
      descricao: "Conferir o reembolso",
      contagem: reembolsos,
      pendente: reembolsos > 0,
      ...atalho(reembolsosParados, "admin-devolucoes"),
    },
    {
      chave: "produto-voltar",
      icone: RotateCcw,
      tomDoIcone: "atencao",
      tomDoValor: "atencao",
      tomDaDescricao: "neutro",
      rotulo: "Produtos a voltar",
      titulo: `${formatarInteiro(aVoltar)} ${aVoltar === 1 ? "pedido cancelado esperando o produto voltar" : "pedidos cancelados esperando o produto voltar"}`,
      descricao: 'Toque em "O produto voltou" quando chegar',
      contagem: aVoltar,
      pendente: aVoltar > 0,
      ...atalho(produtosParaVoltar, "admin-orders"),
    },
    {
      chave: "desistencias",
      icone: RotateCcw,
      tomDoIcone: "atencao",
      tomDoValor: "atencao",
      tomDaDescricao: "neutro",
      rotulo: "Desistências por contato",
      titulo: `${formatarInteiro(desistencias)} ${desistencias === 1 ? "desistência por contato a conferir" : "desistências por contato a conferir"}`,
      descricao: "Conferir em Devoluções",
      contagem: desistencias,
      pendente: desistencias > 0,
      destino: "admin-devolucoes",
    },
    {
      chave: "devolver-dinheiro",
      icone: Banknote,
      tomDoIcone: "atencao",
      tomDoValor: "atencao",
      tomDaDescricao: pedidosEmDuvida > 0 ? "atencao" : "neutro",
      rotulo: "Dinheiro a devolver",
      // Tudo o que sobrou está em dúvida: nenhum valor é certo, então a linha não promete "R$ 0,00" e só manda conferir.
      titulo:
        pedidosADevolver > 0 || pedidosEmDuvida === 0
          ? `Dinheiro a devolver: ${formatarMoeda(valorADevolver)} de ${formatarInteiro(pedidosADevolver)} ${pedidosADevolver === 1 ? "pedido cancelado" : "pedidos cancelados"}`
          : "Dinheiro a devolver: confira antes de devolver",
      descricao:
        pedidosEmDuvida === 0
          ? "Devolver em Pedidos"
          : pedidosADevolver > 0
            ? // O pedido em dúvida que ainda tem saldo conta nos DOIS números do servidor (pedidos e pedidos_em_duvida,
              // 20261688000000), e o servidor não diz quantos são os mesmos: uma segunda contagem aqui fazia UM pedido
              // parecer dois ("de 1 pedido cancelado · 1 pedido para conferir"). Sem número, só o aviso (LOTE-782).
              "Devolver em Pedidos · confira na ficha antes de devolver"
            : conferirNaFicha,
      // Conhecido e zero (ou desconhecido): `contagem` 0 não é `null`, então a linha some sem virar "—".
      contagem: pedidosADevolver > 0 ? pedidosADevolver : pedidosEmDuvida,
      pendente: pedidosADevolver > 0 || pedidosEmDuvida > 0,
      destino: "admin-orders",
    },
    {
      chave: "caixa",
      icone: Wallet,
      tomDoIcone: caixaAberto ? "atencao" : "neutro",
      tomDoValor: "neutro",
      tomDaDescricao: "neutro",
      rotulo: "Caixa",
      titulo: !painel
        ? "Caixa —"
        : caixaAberto
          ? "Caixa aberto"
          : "Caixa fechado",
      descricao: caixaAberto
        ? "Feche no fim do dia · Financeiro"
        : "Abra para conferir o dinheiro da gaveta · Financeiro",
      contagem: null,
      pendente: caixaAberto,
      destino: "admin-financeiro",
      alvo: "caixa",
    },
    {
      chave: "estoque",
      icone: Package,
      tomDoIcone: "atencao",
      tomDoValor: "atencao",
      tomDaDescricao: "neutro",
      rotulo: "Produtos com estoque baixo",
      titulo: `${formatarInteiro(estoque)} ${estoque === 1 ? "produto com estoque baixo" : "produtos com estoque baixo"}`,
      descricao: "Repor em Produtos",
      contagem: estoque,
      pendente: (estoque ?? 0) > 0,
      destino: "admin-products",
      alvo: VISAO_ESTOQUE_BAIXO,
    },
  ];
  // Sem vendas nas janelas lidas: o Início mostra "Próximo passo da sua loja"
  // acima, então dizer "Tudo em dia" aqui contradiz a tela.
  const semPedidosAinda = lojaSemVendasAinda(painel);
  const esqueleto = carregando && !painel;
  // Com o cartão de pedidos a preparar já acima, a linha "preparar" sai da lista
  // (`preparoEmDestaque`): ela também sai da contagem do cabeçalho e do "Tudo
  // em dia", que têm de falar só do que a lista mostra.
  const preparoSoNoCartaoDeCima = preparoEmDestaque && (preparar ?? 0) > 0;
  const visiveis = itens.filter(
    (item) =>
      !(item.chave === "preparar" && preparoSoNoCartaoDeCima) &&
      (item.pendente || item.chave === "caixa" || item.contagem == null),
  );
  const pendentes = visiveis.filter((item) => item.pendente).length;

  return (
    <section
      aria-labelledby="inicio-para-fazer-titulo"
      aria-busy={esqueleto}
      className="min-w-0"
    >
      <TituloDoInicio
        id="inicio-para-fazer-titulo"
        lateral={
          painel && pendentes > 0 ? (
            <span className="text-xs font-semibold text-zinc-400">
              {pendentes} {pendentes === 1 ? "pendência" : "pendências"}
            </span>
          ) : null
        }
      >
        Para fazer
      </TituloDoInicio>
      <div className={cn(CARTAO_LISTA_INICIO, esqueleto && "py-4")}>
        {esqueleto ? (
          <div className="space-y-3" aria-hidden="true">
            <div className="premium-shimmer h-5 w-3/4 rounded-lg" />
            <div className="premium-shimmer h-5 w-2/3 rounded-lg" />
            <p className="text-sm text-zinc-400">
              Aguardando os dados. Zero só após confirmar.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-admin-border">
            {painel &&
            !catalogoPendente &&
            semLeitura.length === 0 &&
            pendentes === 0 &&
            esgotadas.length === 0 ? (
              <li className="flex items-center gap-3 py-3">
                <TileDoInicio icone={CheckCircle2} tom="positivo" />
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-base font-semibold",
                      classeDoTexto("positivo"),
                    )}
                  >
                    {preparoSoNoCartaoDeCima
                      ? "Nada mais para resolver"
                      : semPedidosAinda
                        ? "Sem pedidos novos por enquanto"
                        : "Tudo em dia"}
                  </p>
                  <p className="mt-0.5 text-sm text-zinc-400">
                    {preparoSoNoCartaoDeCima
                      ? "Falta só preparar os pedidos, no cartão acima."
                      : semPedidosAinda
                        ? "Quando chegar um pedido, ele aparece aqui."
                        : "Nenhuma pendência para resolver."}
                  </p>
                </div>
              </li>
            ) : null}
            {visiveis.map((item) => (
              <li key={item.chave}>
                <button
                  type="button"
                  onClick={() => {
                    if (item.chave === "devolucoes" && item.pendente) {
                      pedirDevolucoesAbertas();
                    }
                    // Os botões que resolvem estas duas linhas moram no painel
                    // de cancelados, não na ficha do pedido.
                    if (
                      item.chave === "devolver-dinheiro" &&
                      aoAbrirCancelados
                    ) {
                      aoAbrirCancelados();
                    } else if (
                      item.chave === "produto-voltar" &&
                      aoAbrirCancelados
                    ) {
                      aoAbrirCancelados(item.alvo);
                    } else if (item.alvo) {
                      onNavigate(item.destino, item.alvo);
                    } else {
                      onNavigate(item.destino);
                    }
                  }}
                  aria-label={`${item.rotulo}: ${item.titulo}. ${item.descricao}`}
                  className={cn(LINHA_INICIO, "hover:bg-white/[0.02]")}
                >
                  <TileDoInicio icone={item.icone} tom={item.tomDoIcone} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold leading-snug text-white">
                      {item.titulo}
                    </span>
                    <span
                      className={cn(
                        "mt-0.5 block text-sm",
                        classeDoTexto(item.tomDaDescricao),
                      )}
                    >
                      {item.descricao}
                    </span>
                  </span>
                  {item.chave !== "caixa" ? (
                    <span
                      className={cn(
                        "shrink-0 text-base font-bold tabular-nums",
                        classeDoIcone(
                          item.pendente ? item.tomDoValor : "neutro",
                        ),
                      )}
                    >
                      {formatarInteiro(item.contagem)}
                    </span>
                  ) : null}
                  <ChevronRight
                    className="size-5 shrink-0 text-zinc-400"
                    aria-hidden="true"
                  />
                </button>
              </li>
            ))}
            {(esgotadasExpandidas ? esgotadas : esgotadas.slice(0, 3)).map(
              (aviso) => (
                <li key={aviso.id}>
                  <button
                    type="button"
                    className={`${LINHA_INICIO} text-sm text-zinc-400`}
                    onClick={() =>
                      onNavigate("admin-product-form", aviso.produtoId)
                    }
                  >
                    {aviso.texto} ({aviso.detalhe})
                  </button>
                </li>
              ),
            )}
            {esgotadas.length > 3 ? (
              <li>
                <button
                  type="button"
                  aria-expanded={esgotadasExpandidas}
                  onClick={() => setEsgotadasExpandidas((aberta) => !aberta)}
                  className={cn(
                    LINHA_INICIO,
                    "justify-between text-sm font-medium text-zinc-300",
                  )}
                >
                  {esgotadasExpandidas ? (
                    <span>Mostrar menos</span>
                  ) : (
                    <>
                      <span>{`e mais ${esgotadas.length - 3}`}</span>
                      <span className="shrink-0 text-xs font-semibold text-white">
                        Ver todas
                      </span>
                    </>
                  )}
                </button>
              </li>
            ) : null}
          </ul>
        )}
        {!esqueleto && semLeitura.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 border-t border-admin-border py-3 text-sm text-zinc-400">
            <p role="alert">Não deu para conferir: {semLeitura.join(", ")}</p>
            {aoTentarDeNovo ? (
              <button
                type="button"
                className="min-h-11 text-white underline"
                onClick={aoTentarDeNovo}
              >
                Tentar de novo
              </button>
            ) : null}
          </div>
        ) : null}
        {catalogoPendente ? (
          <div className="flex flex-wrap items-center gap-x-3 border-t border-admin-border py-3 text-sm text-zinc-400">
            <p role={catalogoCarregando ? "status" : "alert"}>
              {catalogoCarregando
                ? "Conferindo variações…"
                : "Não foi possível conferir as variações"}
            </p>
            {!catalogoCarregando && aoRecarregarCatalogo ? (
              <button
                type="button"
                className="min-h-11 text-white underline"
                onClick={aoRecarregarCatalogo}
              >
                Tentar de novo
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
