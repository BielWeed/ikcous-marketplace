import "@/components/admin/inicio/inicio-desktop.css";
import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { LojaProntaEEstoqueBaixo } from "@/components/admin/dashboard/LojaProntaEEstoqueBaixo";
import { AtalhosDoInicio } from "@/components/admin/inicio/AtalhosDoInicio";
import { CartaoDaAssinatura } from "@/components/admin/inicio/CartaoDaAssinatura";
import { CartaoDeAvisosDoAparelho } from "@/components/admin/inicio/CartaoDeAvisosDoAparelho";
import { DataDeHoje } from "@/components/admin/inicio/DataDeHoje";
import { DinheiroNasContas } from "@/components/admin/inicio/DinheiroNasContas";
import { EstadoDaConexao } from "@/components/admin/inicio/EstadoDaConexao";
import { FaixaLojaNaoAceitaPedidos } from "@/components/admin/inicio/FaixaLojaNaoAceitaPedidos";
import { HojeNaLoja } from "@/components/admin/inicio/HojeNaLoja";
import { NumerosDoMes } from "@/components/admin/inicio/NumerosDoMes";
import {
  ParaFazer,
  lojaSemVendasAinda,
} from "@/components/admin/inicio/ParaFazer";
import { PerfilDaLoja } from "@/components/admin/inicio/PerfilDaLoja";
import { SerieDe14Dias } from "@/components/admin/inicio/SerieDe14Dias";
import {
  BOTAO_INICIO,
  CARTAO_INICIO,
  CARTAO_LISTA_INICIO,
  FalhaDoInicio,
  TituloDoInicio,
} from "@/components/admin/inicio/visualDoInicio";
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import { buildIdentity } from "@/config/buildIdentity";
import { chavePublicaMercadoPago } from "@/config/configuracaoDaLoja";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePainelInicio } from "@/hooks/usePainelInicio";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import {
  type RecomendadosLidos,
  useRecomendadosDaLoja,
} from "@/hooks/useRecomendadosDaLoja";
import { useRevalidarAoVoltar } from "@/hooks/useRevalidarAoVoltar";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import { pedirPedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";
import { pedirPainelDeCancelados } from "@/lib/aviso-leva-aos-cancelados";
import { formasPagamentoNaEntregaValidas } from "@/lib/formas-de-pagamento-na-entrega";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import {
  useChaveDoPixPeloApp,
  usePagamentoPeloApp,
} from "@/lib/pagamento-pelo-app-no-painel";
import { pendentesRecomendados } from "@/lib/passos-recomendados";
import { pixConfiguradoNoBuild } from "@/lib/pix-configurado-no-build";
import { relerPagamentoPeloAppNoPainel } from "@/lib/reler-pagamento-pelo-app";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import { AlertCircle, HelpCircle, RefreshCw } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

interface AdminDashboardViewProps {
  onNavigate: (view: View, id?: string) => void;
  active?: boolean;
}

/**
 * Ponte entre os dados vivos (useStore) e o componente PURO
 * LojaProntaEEstoqueBaixo. Separada do corpo do Início e SEMPRE renderizada
 * dentro de um <LocalErrorBoundary>: useStore lança se chamado fora de um
 * StoreProvider, e isolar a chamada aqui garante que essa falha derrube só
 * este cartão — nunca o Início inteiro.
 *
 * O número de "estoque baixo" vem de `painel_inicio().pendencias` (a mesma
 * leitura que alimenta o "Para fazer") — o Início não chama mais a RPC de
 * analytics do dashboard antigo, que foi para a aba Visão geral do CRM.
 */
function SecaoLojaProntaEEstoqueBaixo({
  estoqueBaixo,
  estoqueCarregando,
  onNavigate,
  onTentarDeNovo,
  somenteBoasVindas,
  recomendadosLidos,
  abrirListaGatilho,
}: Readonly<{
  estoqueBaixo: number | null;
  estoqueCarregando: boolean;
  onNavigate: (view: View, id?: string) => void;
  onTentarDeNovo: () => void;
  somenteBoasVindas?: boolean;
  recomendadosLidos?: RecomendadosLidos;
  abrirListaGatilho?: number;
}>) {
  const {
    config,
    isLoaded,
    products,
    loadingProducts,
    catalogoErro,
    configIndisponivel,
    refresh,
    fetchProducts,
    updateConfig,
  } = useStore();
  // Leitura que FALHOU não é loja vazia. Sem cópia no aparelho, a lista de
  // produtos fica [] e a configuração fica a de fábrica: lidas como estão, o
  // cartão mandaria "Cadastrar um produto ativo" a quem já tem produtos (e
  // "Cadastrar nome e logo" a quem já cadastrou). Com a leitura falha, os
  // passos ficam em "Conferindo" e o aviso abaixo oferece tentar de novo.
  // `=== true`: contexto sem o campo (dublê, versão antiga) lê como "não falhou".
  const configFalhou = configIndisponivel === true;
  const produtosFalharam = catalogoErro === true && products.length === 0;
  const configCarregando = !isLoaded || configFalhou;
  const tentarLerDeNovo = () => {
    if (configFalhou) void refresh({ onlyConfig: true });
    if (produtosFalharam) void fetchProducts();
  };
  // O MESMO estado que Ajustes e Frete leem: ligar ou pausar o PIX em Ajustes
  // vale aqui na hora (o retrato do boot ficaria velho até recarregar).
  const ligado = usePagamentoPeloApp();
  const chaveDoEco = useChaveDoPixPeloApp();
  const chaveOk =
    chaveDoEco ?? pixConfiguradoNoBuild(chavePublicaMercadoPago() ?? undefined);

  const cartao = (recomendados?: ReturnType<typeof pendentesRecomendados>) => (
    <LojaProntaEEstoqueBaixo
      stats={estoqueBaixo == null ? null : { inventoryAlerts: estoqueBaixo }}
      config={config}
      ligado={ligado}
      chaveOk={chaveOk}
      // Mesma normalização de AdminSettingsView e CheckoutView: ausente ou
      // corrompido cai no padrão das três formas.
      formasNaEntrega={formasPagamentoNaEntregaValidas(
        config.formasPagamentoEntrega,
      )}
      produtos={products}
      configCarregando={configCarregando}
      produtosCarregando={loadingProducts || produtosFalharam}
      estoqueCarregando={estoqueCarregando}
      recomendados={recomendados}
      onNavigate={onNavigate}
      onTentarDeNovo={onTentarDeNovo}
      somenteBoasVindas={somenteBoasVindas}
      abrirListaGatilho={abrirListaGatilho}
      // "Está certo" do que veio de fábrica (20261652000000): grava a confirmação
      // pela mesma porta das telas de Frete e Pagamentos; o passo vira feito com a
      // config que o updateConfig devolve.
      onConfirmar={(chave) =>
        updateConfig(
          chave === "entrega"
            ? { entregaConfirmada: true }
            : { pagamentoConfirmado: true },
        )
      }
    />
  );

  // Boas-vindas só mostra o próximo passo dos seis: os recomendados (e-mail e
  // transportadora) não entram neste cartão.
  if (somenteBoasVindas) return cartao();
  const recomendados = recomendadosLidos
    ? pendentesRecomendados({
        email: recomendadosLidos.email,
        pixOk: ligado && chaveOk,
        pagamentoPeloAppLigado: ligado,
        nomesLigados: recomendadosLidos.nomesLigados,
        config,
        configCarregando,
      })
    : undefined;
  return (
    <>
      {cartao(recomendados)}
      {configFalhou || produtosFalharam ? (
        <section aria-label="Leitura da loja" className="py-3">
          <FalhaDoInicio onTentarDeNovo={tentarLerDeNovo}>
            {configFalhou && produtosFalharam
              ? "Não foi possível carregar os dados da loja nem a lista de produtos agora."
              : configFalhou
                ? "Não foi possível carregar os dados da loja agora."
                : "Não foi possível carregar a lista de produtos agora."}{" "}
            Os passos ficam em “Conferindo” até a leitura funcionar.
          </FalhaDoInicio>
        </section>
      ) : null}
    </>
  );
}

/**
 * Mesma ideia da ponte acima: `useStore` isolado atrás do boundary.
 *
 * A imagem é o ÍCONE DO APP (papel `icon_192`, o mesmo do pin do mapa em
 * "Sobre a loja" e da tela inicial do celular), não a logo larga do
 * cabeçalho: pedido do dono (28/09), porque a logo-palavra "SAVY",
 * transparente e escura, sumia no quadrado escuro deste cartão. O ícone vem
 * quadrado, com fundo próprio e por loja — `buildIdentity` é a ficha que o
 * porteiro escreve para o host aberto (`icon_192` é obrigatório nela). Se a
 * imagem falhar, o `PerfilDaLoja` mostra a inicial.
 */
function PerfilDaLojaComDados({
  responsavel,
}: Readonly<{ responsavel: string | null }>) {
  const { config } = useStore();
  return (
    <PerfilDaLoja
      nome={nomeDaLoja(config)}
      logoUrl={buildIdentity.localUrls.icon_192}
      cidade={config.storeCity ?? null}
      uf={config.storeState ?? null}
      responsavel={responsavel}
    />
  );
}

/**
 * O cartão da assinatura com o nome e o endereço desta loja, para o botão de
 * suporte dizer de qual loja vem o chamado. `useStore` fica aqui, atrás do
 * boundary: se ele lançar, o cartão volta SEM os dados (mensagem genérica) —
 * nunca some por causa de um texto de WhatsApp.
 */
function CartaoDaAssinaturaDaLoja(
  props: Parameters<typeof CartaoDaAssinatura>[0],
) {
  const { config } = useStore();
  return (
    <CartaoDaAssinatura
      {...props}
      loja={{
        nome: nomeDaLoja(config),
        endereco: typeof window === "undefined" ? null : window.location.host,
      }}
    />
  );
}

/** Usa o catálogo já carregado, isolando o contexto no boundary do cartão. */
function ParaFazerComProdutos(props: Parameters<typeof ParaFazer>[0]) {
  const { products, catalogoErro, loadingProducts, fetchProducts } = useStore();
  const [recarregando, setRecarregando] = useState(false);
  const recarregarCatalogo = async () => {
    setRecarregando(true);
    try {
      await fetchProducts();
    } finally {
      setRecarregando(false);
    }
  };

  return (
    <ParaFazer
      {...props}
      produtos={products}
      catalogoCarregando={loadingProducts || recarregando}
      catalogoFalhou={catalogoErro && products.length === 0}
      aoRecarregarCatalogo={recarregarCatalogo}
    />
  );
}

/**
 * Início do painel (rota `admin-dashboard`, a porta do painel): o perfil da
 * loja, o dinheiro de hoje e do mês, o que está pendente, a assinatura e os
 * dois botões grandes — Dashboard CRM (onde mora o dashboard de métricas que
 * era esta tela, intacto, na aba Visão geral) e Financeiro.
 */
export const AdminDashboardView = memo(function AdminDashboardView({
  onNavigate,
  active,
}: Readonly<AdminDashboardViewProps>) {
  const ativo = active ?? false;
  const { profile } = useAuth();
  const isOffline = useOnlineStatus();
  const { ref: viewRef } = useScrollRestoration("admin-dashboard", ativo);
  const { prefetchView } = usePrefetchOnHover();
  const {
    painel,
    assinatura,
    assinaturaLida,
    situacaoDasVendas,
    desistenciasPorContato,
    reembolsosParados,
    produtosParaVoltar,
    carregando,
    erro,
    erroAssinatura,
    releituraFalhou,
    desatualizado,
    atualizar,
  } = usePainelInicio(ativo);
  const [mostrarAjuda, setMostrarAjuda] = useState(false);
  const recomendadosLidos = useRecomendadosDaLoja(active);
  useRevalidarAoVoltar(ativo, relerPagamentoPeloAppNoPainel, () => !isOffline);
  const transportadoraLigada =
    recomendadosLidos.nomesLigados === null
      ? null
      : recomendadosLidos.nomesLigados.length > 0;

  // Toda saída do Início passa por aqui. Quem toca num atalho para Pedidos
  // ("Ver pedidos em aberto", a linha do Para fazer) quer ver os pedidos em
  // aberto, não o filtro e a busca que ficaram salvos da última visita à tela:
  // o recado faz Pedidos abrir limpa (o menu tem o seu próprio caminho e só
  // pede isso com o selo de Pedidos positivo). Com `id`, é a ficha de um
  // pedido, que não é lista. A aridade é preservada: `onNavigate(view)` sem
  // segundo argumento.
  const irPara = useCallback(
    (view: View, id?: string) => {
      if (view === "admin-orders" && id === undefined) {
        pedirPedidosSemFiltroAntigo();
      }
      if (id === undefined) onNavigate(view);
      else onNavigate(view, id);
    },
    [onNavigate],
  );

  const responsavel =
    typeof profile?.full_name === "string" && profile.full_name.trim() !== ""
      ? profile.full_name.trim()
      : null;

  // Voltou a conexão com a tela aberta: busca de novo (mesmo gesto do
  // dashboard antigo).
  const estavaOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (estavaOfflineRef.current && !isOffline && ativo) {
      toast.success("Conexão restabelecida. Atualizando o Início...", {
        icon: "⚡",
      });
      void atualizar();
      void relerPagamentoPeloAppNoPainel();
    }
    estavaOfflineRef.current = isOffline;
  }, [isOffline, ativo, atualizar]);

  // O cartão de avisos se fecha com o foco do teclado dentro dele: o foco vai
  // para o título do Início, e não para o corpo da página.
  const focarNoTitulo = useCallback(() => {
    const titulo = viewRef.current?.querySelector("h1");
    if (titulo instanceof HTMLElement) {
      titulo.tabIndex = -1;
      // Título já à vista: o foco não deve rolar a página (um pulo à toa). Fora
      // da tela, deixa o navegador trazê-lo para onde a pessoa possa ver.
      const caixa = titulo.getBoundingClientRect();
      const aVista = caixa.top >= 0 && caixa.bottom <= window.innerHeight;
      titulo.focus(aVista ? { preventScroll: true } : undefined);
    }
  }, [viewRef]);

  // "Confirmar agora" da faixa do topo: abre os seis passos do cartão Sua loja.
  const [seisPassosGatilho, setSeisPassosGatilho] = useState(0);
  const verSeisPassos = useCallback(
    () => setSeisPassosGatilho((n) => n + 1),
    [],
  );

  const semNumeros = carregando && !painel;
  // Pedido esperando preparo não é loja parada: aí o dia vem primeiro.
  const semVendas = Boolean(
    painel &&
      lojaSemVendasAinda(painel) &&
      painel.pendencias.pedidosParaPreparar === 0,
  );
  // Irmã das colunas nas duas posições, com `key`: quando `semVendas` vira
  // (leitura do painel, primeira venda) o React só move a seção, sem remontar —
  // a lista aberta, os avisos em voo e o endereço copiado continuam.
  const secaoSuaLoja = (
    <section
      key="inicio-sua-loja"
      aria-labelledby="inicio-sua-loja-titulo"
      data-sem-vendas={semVendas ? "true" : undefined}
      className="inicio-sua-loja min-w-0"
    >
      <TituloDoInicio id="inicio-sua-loja-titulo">Sua loja</TituloDoInicio>
      <div
        className={`inicio-loja-conteudo ${CARTAO_LISTA_INICIO} divide-y divide-admin-border`}
      >
        <div className="inicio-loja-perfil">
          <LocalErrorBoundary
            fallback={
              <PerfilDaLoja
                nome={nomeDaLoja(null)}
                logoUrl={null}
                cidade={null}
                uf={null}
                responsavel={responsavel}
              />
            }
          >
            <PerfilDaLojaComDados responsavel={responsavel} />
          </LocalErrorBoundary>
        </div>
        <div className="inicio-loja-servicos divide-y divide-admin-border">
          <LocalErrorBoundary
            fallback={
              <CartaoDaAssinatura
                assinatura={assinatura}
                situacaoDasVendas={situacaoDasVendas}
                lida={assinaturaLida}
                carregando={carregando}
                erro={erroAssinatura}
                onTentarDeNovo={() => void atualizar()}
              />
            }
          >
            <CartaoDaAssinaturaDaLoja
              assinatura={assinatura}
              situacaoDasVendas={situacaoDasVendas}
              lida={assinaturaLida}
              carregando={carregando}
              erro={erroAssinatura}
              onTentarDeNovo={() => void atualizar()}
            />
          </LocalErrorBoundary>
          {/* Montar só à vista preserva a releitura da permissão do aparelho. */}
          {ativo ? (
            <LocalErrorBoundary>
              <CartaoDeAvisosDoAparelho aoFechar={focarNoTitulo} />
            </LocalErrorBoundary>
          ) : null}
        </div>
        <div className="inicio-loja-preparo divide-y divide-admin-border">
          <LocalErrorBoundary>
            <SecaoLojaProntaEEstoqueBaixo
              estoqueBaixo={painel?.pendencias.estoqueBaixo ?? null}
              estoqueCarregando={semNumeros}
              onNavigate={irPara}
              onTentarDeNovo={() => void atualizar()}
              recomendadosLidos={recomendadosLidos}
              abrirListaGatilho={seisPassosGatilho}
            />
          </LocalErrorBoundary>
        </div>
      </div>
    </section>
  );

  return (
    <div
      ref={viewRef}
      className="inicio-desktop pb-admin h-auto bg-admin-bg text-white selection:bg-emerald-500/30 lg:pb-12"
    >
      <div className="inicio-cabecalho flex items-start justify-between gap-3 px-5 pt-6">
        <div className="min-w-0 [&_h1]:text-[2rem] [&_h1]:font-bold [&_h1]:normal-case [&_h1]:tracking-tight [&_h1_span]:not-italic">
          <AdminPageHeader titulo={NOMES_DO_PAINEL["admin-dashboard"]} />
          <DataDeHoje className="mt-1.5 text-sm text-zinc-400" />
        </div>
        <div className="inicio-acoes-topo contents">
          <AtalhosDoInicio
            ativa={ativo}
            onNavigate={irPara}
            aoPrepararDestino={prefetchView}
          />
          <div className="inicio-estado flex shrink-0 flex-col items-end gap-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={carregando || isOffline}
                onClick={() => {
                  void atualizar();
                  void relerPagamentoPeloAppNoPainel();
                }}
                className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50"
                aria-label="Sincronizar os números do Início"
                title="Sincronizar os números do Início"
              >
                <span
                  aria-hidden="true"
                  className="flex size-10 items-center justify-center rounded-full border border-admin-border bg-admin-raised text-zinc-200"
                >
                  <RefreshCw
                    className={cn(
                      "size-5",
                      carregando && "animate-spin motion-reduce:animate-none",
                    )}
                  />
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMostrarAjuda(true)}
                className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                title="Como ler o Início"
                aria-label="Como ler o Início"
              >
                <span
                  aria-hidden="true"
                  className="flex size-10 items-center justify-center rounded-full border border-admin-border bg-admin-raised text-zinc-200"
                >
                  <HelpCircle className="size-5" aria-hidden="true" />
                </span>
              </button>
            </div>
            <EstadoDaConexao
              offline={isOffline}
              carregando={carregando}
              falhou={erro !== null || desatualizado}
            />
          </div>
        </div>
      </div>

      <div className="inicio-conteudo space-y-6 px-5 pt-6">
        {/* 20261655000000: a loja nova que ainda não tem como receber pedido
            nenhum diz isso no topo; o que destrava está na Loja pronta. */}
        <LocalErrorBoundary>
          <FaixaLojaNaoAceitaPedidos
            transportadoraLigada={transportadoraLigada}
            onNavigate={irPara}
            onVerPassos={verSeisPassos}
          />
        </LocalErrorBoundary>
        {erro && !carregando ? (
          <div
            role="alert"
            className={`inicio-falha ${CARTAO_INICIO} space-y-3`}
          >
            <div className="flex items-start gap-3">
              <AlertCircle
                className="mt-1 size-5 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-base font-bold text-white">
                  Não foi possível ler os números
                </p>
                <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                  {erro}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void atualizar()}
              className={BOTAO_INICIO}
            >
              <RefreshCw className="size-5" aria-hidden="true" />
              Tentar de novo
            </button>
          </div>
        ) : null}

        {semVendas ? secaoSuaLoja : null}

        {/* Uma árvore só: as pilhas continuam no celular; a grade local organiza o desktop. */}
        <div className="inicio-colunas space-y-6">
          <div className="inicio-coluna min-w-0 space-y-6">
            {painel && semVendas ? (
              <div className="inicio-boas-vindas">
                <LocalErrorBoundary>
                  <SecaoLojaProntaEEstoqueBaixo
                    estoqueBaixo={painel.pendencias.estoqueBaixo}
                    estoqueCarregando={semNumeros}
                    onNavigate={irPara}
                    onTentarDeNovo={() => void atualizar()}
                    somenteBoasVindas
                  />
                </LocalErrorBoundary>
              </div>
            ) : null}
            <div className="inicio-hoje">
              <LocalErrorBoundary>
                <HojeNaLoja
                  hoje={painel?.hoje ?? null}
                  carregando={semNumeros}
                  paraPreparar={painel?.pendencias.pedidosParaPreparar ?? null}
                  onPreparar={() => irPara("admin-orders")}
                />
              </LocalErrorBoundary>
            </div>
            <div className="inicio-tarefas">
              <LocalErrorBoundary>
                <ParaFazerComProdutos
                  painel={painel}
                  desistenciasPorContato={desistenciasPorContato}
                  reembolsosParados={reembolsosParados}
                  produtosParaVoltar={produtosParaVoltar}
                  aoTentarDeNovo={atualizar}
                  carregando={semNumeros}
                  onNavigate={irPara}
                  aoAbrirCancelados={(pedidoId) => {
                    pedirPainelDeCancelados(pedidoId);
                    onNavigate("admin-orders");
                  }}
                  preparoEmDestaque
                />
              </LocalErrorBoundary>
            </div>
          </div>
          <div className="inicio-coluna min-w-0 space-y-6">
            <div className="inicio-resultados">
              <LocalErrorBoundary>
                <NumerosDoMes painel={painel} carregando={semNumeros}>
                  <div className="inicio-serie">
                    <LocalErrorBoundary>
                      <SerieDe14Dias
                        serie={painel?.serie14d ?? []}
                        carregando={carregando || (!painel && erro === null)}
                        falhou={erro !== null || releituraFalhou}
                        onTentarDeNovo={() => void atualizar()}
                      />
                    </LocalErrorBoundary>
                  </div>
                </NumerosDoMes>
              </LocalErrorBoundary>
            </div>
          </div>
          <div className="inicio-coluna min-w-0 space-y-6">
            <div className="inicio-contas">
              <LocalErrorBoundary>
                <DinheiroNasContas
                  painel={painel}
                  carregando={semNumeros}
                  onNavigate={irPara}
                />
              </LocalErrorBoundary>
            </div>
          </div>
        </div>
        {!semVendas ? secaoSuaLoja : null}
      </div>
      <AdminHelpModal
        fecharAoVoltar
        isOpen={mostrarAjuda}
        onClose={() => setMostrarAjuda(false)}
        title="Como ler o Início"
      >
        <div className="space-y-4 text-xs leading-relaxed text-zinc-400">
          <p>
            O Início resume as vendas e as pendências da sua loja — app e balcão
            juntos.
          </p>
          <ul className="list-inside list-disc space-y-2">
            <li>
              <strong className="text-white">
                Vendas pagas hoje e no mês:
              </strong>{" "}
              sem pedidos cancelados ou devolvidos. O total de hoje mostra
              quanto veio do app e do balcão e compara com o mesmo dia da semana
              passada até esta mesma hora.
            </li>
            <li>
              <strong className="text-white">Lucro estimado:</strong> o
              resultado do Financeiro no mês — o que entrou, menos estornos e
              devoluções, o custo cadastrado dos produtos vendidos e as despesas
              lançadas (mesmo as ainda não pagas). Produto sem custo cadastrado
              conta custo zero.
            </li>
            <li>
              <strong className="text-white">
                Saldo em contas e a receber:
              </strong>{" "}
              vêm do Financeiro (caixa, banco e Mercado Pago).
            </li>
            <li>
              <strong className="text-white">Para fazer:</strong> cada linha
              leva direto à tela que resolve a pendência.
            </li>
            <li>
              <strong className="text-white">Assinatura:</strong> o plano é
              administrado fora do app; aqui ele só é exibido.
            </li>
          </ul>
          <p>
            As métricas completas (o antigo Dashboard, clientes, canais e funil)
            ficam no botão{" "}
            <strong className="text-white">
              {NOMES_DO_PAINEL["admin-crm"]}
            </strong>
            .
          </p>
        </div>
      </AdminHelpModal>
    </div>
  );
});
