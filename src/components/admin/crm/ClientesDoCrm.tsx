import { DebouncedSearchInput } from "@/components/admin/DebouncedSearchInput";
import { MetricasDoPainel } from "@/components/admin/MetricasDoPainel";
import { PaginacaoAdmin } from "@/components/admin/PaginacaoAdmin";
import { ExplicacaoDoRelatorio } from "@/components/admin/crm/ExplicacaoDoRelatorio";
import {
  CLICAVEL_DO_CRM,
  CartaoDoCrm,
  EstadoVazioDoCrm,
  FOCO_DO_CRM,
} from "@/components/admin/crm/PecasDoCrm";
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import { useStore } from "@/contexts/StoreContext";
import { useCrmClientes } from "@/hooks/useCrm";
import {
  FAIXAS_DE_SEGMENTOS_DO_CRM,
  classesDoTom,
  faixaApareceNaGrade,
  formatarData,
  formatarInteiro,
  formatarMoeda,
  infoDoSegmento,
  linkWhatsappDoCrm,
  mensagemDoSegmento,
  rotuloCurtoDoSegmento,
  rotuloDaReceita,
  rotuloDeUltimaAtividade,
  rotuloDoCanal,
  textoDaReceitaDoCliente,
  textoDeUltimaAtividade,
  textoDoFiltroDeSegmento,
  textoDoValorDoBlocoDeSegmento,
} from "@/lib/crm";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { primeiraLetra } from "@/lib/primeira-letra";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import type { ClienteDoCrm, ResumoDoSegmento, SegmentoCrm } from "@/types/crm";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Filter,
  LayoutGrid,
  RefreshCw,
  Search,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const POR_PAGINA = 20;
const GRUPOS_PRIORITARIOS: readonly SegmentoCrm[] = [
  "pediu_nao_pagou",
  "em_risco",
  "campeoes",
  "novos",
];

/** Colunas da lista, compartilhadas entre o cabeçalho e cada linha no desktop. */
const COLUNAS_DA_LISTA =
  "xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1.1fr)_minmax(70px,0.5fr)_minmax(80px,0.8fr)_minmax(100px,0.8fr)_minmax(90px,0.95fr)_minmax(0,1.45fr)]";

function CrachaDoSegmento({
  segmento,
}: Readonly<{ segmento: SegmentoCrm | null }>) {
  if (!segmento) {
    return (
      <span className="inline-flex items-center rounded-full border border-admin-border px-2 py-0.5 text-[11px] font-bold text-zinc-400">
        Sem segmento
      </span>
    );
  }
  const info = infoDoSegmento(segmento);
  const classes = classesDoTom(info.tom);
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold",
        classes.cracha,
      )}
    >
      <span
        className={cn("size-1.5 shrink-0 rounded-full", classes.marca)}
        aria-hidden="true"
      />
      {/* Rótulo CURTO aqui (achado 4, revisão de risco): "Cadastrado, nunca
          comprou" espremia o nome no celular e truncava até no desktop — a
          faixa "Ainda não compraram" já dá o contexto. O bloco da grade
          continua com o rótulo longo. */}
      <span className="min-w-0 whitespace-normal">
        {rotuloCurtoDoSegmento(segmento)}
      </span>
    </span>
  );
}

/**
 * Um segmento RFM na grade: ponto de cor, rótulo, número grande, receita e o
 * ícone de filtro. Escolhido ganha anel dourado e check; com 0 clientes fica
 * em tom secundário, mas continua clicável (`aria-pressed` faz o toggle).
 */
function BlocoDeSegmento({
  segmento,
  resumo,
  carregando,
  segmentosDisponiveis,
  selecionado,
  aoSelecionar,
}: Readonly<{
  segmento: SegmentoCrm;
  resumo: ResumoDoSegmento | undefined;
  carregando: boolean;
  segmentosDisponiveis: boolean;
  selecionado: boolean;
  aoSelecionar: () => void;
}>) {
  const info = infoDoSegmento(segmento);
  const classes = classesDoTom(info.tom);
  const zerado = !carregando && (resumo?.clientes ?? 0) === 0;
  const valorDoBloco = textoDoValorDoBlocoDeSegmento(
    segmento,
    resumo?.receita ?? 0,
  );

  return (
    <button
      type="button"
      aria-pressed={selecionado}
      onClick={aoSelecionar}
      className={cn(
        // Compacto no celular (alvo ~64–72 px: rótulo numa linha, número +
        // receita na outra) — no desktop (`sm:`) volta ao cartão maior de
        // antes, com o número em destaque na própria linha.
        "relative flex min-h-[68px] flex-col justify-between gap-1 rounded-xl p-2 text-left",
        CLICAVEL_DO_CRM,
        selecionado &&
          "border-solid border-foreground bg-admin-hover ring-1 ring-foreground hover:border-foreground",
      )}
    >
      <span className="flex items-start gap-1.5">
        {/* Contraste AA (N3 da re-revisão): a opacidade de "segmento sem
            cliente" ficava no BOTÃO inteiro, dimmerizando também a receita
            em texto (~3,2:1, abaixo do mínimo AA). Ela fica só no ponto de
            cor — um elemento gráfico, não texto — igual ao que já foi
            feito em CanaisDoCrm. */}
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            classes.marca,
            zerado && "opacity-60",
          )}
          aria-hidden="true"
        />
        <span className="min-w-0 text-[11px] font-bold leading-[14px] text-zinc-200">
          {segmento === "nunca_comprou"
            ? rotuloCurtoDoSegmento(segmento)
            : info.rotulo}
        </span>
        <Filter
          className="ml-auto size-3 shrink-0 text-zinc-500 sm:size-3.5"
          aria-hidden="true"
        />
      </span>
      {carregando && !resumo ? (
        <span
          className="premium-shimmer h-5 w-16 rounded-md sm:h-6 sm:w-12"
          aria-hidden="true"
        />
      ) : (
        <span className="flex items-baseline justify-between gap-1.5 sm:block">
          {/* "Zero não compete com dado" (spec, princípio 4): o número do
              segmento vazio sai em cinza (zinc-400, ainda AA), e o que tem
              cliente fica branco. */}
          <span
            className={cn(
              "text-base font-black tabular-nums sm:block sm:text-xl",
              zerado ? "text-zinc-400" : "text-white",
            )}
          >
            {formatarInteiro(
              segmentosDisponiveis ? (resumo?.clientes ?? 0) : null,
            )}
          </span>
          {/* `nunca_comprou` não tem valor possível — `null` não desenha
              linha nenhuma (achado 6, revisão de risco: "R$ 0,00" sugeriria
              um valor medido que não existe). */}
          {valorDoBloco != null ? (
            <span className="min-w-0 break-words text-[11px] tabular-nums text-zinc-400 sm:mt-0.5 sm:block">
              {segmentosDisponiveis ? valorDoBloco : "—"}
            </span>
          ) : null}
        </span>
      )}
      {selecionado ? (
        <span
          aria-hidden="true"
          className="absolute right-2 top-2 flex size-4 items-center justify-center rounded-full bg-foreground text-background"
        >
          <Check className="size-3" strokeWidth={3} />
        </span>
      ) : null}
    </button>
  );
}

function GradeDeSegmentos({
  segmentos,
  carregando,
  segmentosDisponiveis,
  selecionado,
  aoSelecionar,
  contagemFiltrada,
  aoRecolher,
}: Readonly<{
  segmentos: readonly ResumoDoSegmento[];
  carregando: boolean;
  segmentosDisponiveis: boolean;
  selecionado: SegmentoCrm | null;
  aoSelecionar: (segmento: SegmentoCrm | null) => void;
  /**
   * Total já filtrado pela busca (`lista.total`) — substitui o bruto do
   * segmento quando há um termo digitado, senão "Mostrando: Podem não voltar · 14"
   * continuava mostrando o total do segmento inteiro mesmo com a lista
   * abaixo filtrada para 1 ou 2 nomes. `undefined` quando não há busca
   * ativa (usa o bruto do segmento, comportamento de sempre). `null` quando
   * a contagem da busca ainda não é conhecida.
   */
  contagemFiltrada?: number | null;
  aoRecolher: () => void;
}>) {
  const porSegmento = new Map(segmentos.map((s) => [s.segmento, s]));
  const segmentosPresentes = new Set(porSegmento.keys());
  const resumoSelecionado =
    contagemFiltrada !== undefined
      ? contagemFiltrada
      : segmentosDisponiveis && selecionado
        ? (porSegmento.get(selecionado)?.clientes ?? 0)
        : null;
  const textoDoFiltro = selecionado
    ? textoDoFiltroDeSegmento(selecionado, resumoSelecionado)
    : null;
  // RPC antiga (banco ainda na 78): crm_visao nunca manda as 2 linhas novas
  // — a faixa "Ainda não compraram" não desenha nesse caso, em vez de
  // mostrar "0" (dado inventado, achado 1 da revisão de risco).
  const faixasParaMostrar = FAIXAS_DE_SEGMENTOS_DO_CRM.filter((faixa) =>
    faixaApareceNaGrade(faixa, segmentosPresentes, carregando),
  );

  return (
    <CartaoDoCrm
      id="crm-segmentos"
      titulo="Grupos de clientes"
      descricao="Os valores dos grupos de quem já comprou somam os últimos 24 meses."
      acao={
        <button
          type="button"
          onClick={aoRecolher}
          className="text-admin-text min-h-11 rounded-xl bg-admin-raised px-3 text-xs font-bold"
        >
          Recolher
        </button>
      }
    >
      <div className="space-y-4">
        {faixasParaMostrar.map((faixa) => (
          <div key={faixa.titulo}>
            <h3 className="mb-2 text-[11px] font-black uppercase tracking-[0.18em] text-zinc-400">
              {faixa.titulo}
            </h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
              {faixa.segmentos.map((segmento) => {
                const ativo = selecionado === segmento;
                return (
                  <BlocoDeSegmento
                    key={segmento}
                    segmento={segmento}
                    resumo={porSegmento.get(segmento)}
                    carregando={carregando}
                    segmentosDisponiveis={segmentosDisponiveis}
                    selecionado={ativo}
                    aoSelecionar={() => aoSelecionar(ativo ? null : segmento)}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {textoDoFiltro ? (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-admin-gold/20 bg-admin-gold/[0.06] px-3 py-2">
          <p className="min-w-0 text-xs font-semibold text-admin-gold">
            {textoDoFiltro}
          </p>
          <button
            type="button"
            onClick={() => aoSelecionar(null)}
            className={cn(
              "flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-black uppercase tracking-wider text-admin-gold transition-colors hover:bg-admin-gold/10",
              FOCO_DO_CRM,
            )}
          >
            <X className="size-3.5" aria-hidden="true" />
            Limpar
          </button>
        </div>
      ) : null}
    </CartaoDoCrm>
  );
}

/**
 * Os 4 campos de sempre (Pedidos/Receita ou Em aberto/Última compra ou
 * Último pedido/Canal) — extraído para reaproveitar tanto na linha normal
 * (grade 2×2 no celular) quanto na linha enxuta de `nunca_comprou` (só
 * desktop, achado do dono na revisão de risco).
 */
function CamposDoPedidoEDaAtividade({
  cliente,
}: Readonly<{ cliente: ClienteDoCrm }>) {
  const receitaTexto = textoDaReceitaDoCliente(cliente);
  // Achado B (re-revisão de front): a coluna "Receita / Em aberto" da
  // TABELA desktop é estreita (~85px a 1024px) — "R$ 12.345,67" por extenso
  // (~96px) transbordava e encostava em "Última compra". No celular (grade
  // 2×2, célula com metade da largura do cartão) o valor por extenso cabe
  // numa linha só; só a versão `lg` troca para o compacto.
  const receitaTextoCompacto = textoDaReceitaDoCliente(cliente, {
    compacto: true,
  });
  // "—" (não sei) e "Sem valor em aberto" (zero medido) não são um dado em
  // destaque como uma receita de verdade — ficam discretos (achado 7,
  // revisão de risco), do mesmo jeito que o "0" do segmento zerado na
  // grade já fica em zinc-400 em vez de branco.
  const receitaEhDestaque =
    receitaTexto !== "—" && receitaTexto !== "Sem valor em aberto";

  return (
    <>
      <div className="hidden min-w-0 xl:block">
        <p className="text-[11px] uppercase tracking-wider text-zinc-400 xl:sr-only">
          Pedidos
        </p>
        <p className="font-bold tabular-nums text-white">
          {formatarInteiro(cliente.pedidos)}
        </p>
      </div>

      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-zinc-400 xl:sr-only">
          {rotuloDaReceita(cliente.segmento)}
        </p>
        {/* Sem `truncate` (achado 2, revisão de risco): cortava "R$
            134,80 em ab…" antes do rótulo virar "Em aberto". No celular o
            valor por extenso cabe (célula com metade da largura do
            cartão); no `lg` a coluna é estreita (~85px a 1024px) — troca
            para `formatarMoedaCompacta` (achado B, re-revisão de front:
            "R$ 12.345,67" por extenso encostava em "Última compra", já que
            o `Intl` usa espaço NÃO separável entre número e símbolo — a
            string não quebra linha sozinha, só transborda). `title` aqui é
            só para quem passa o MOUSE (um `<p>` não é focável nem lido de
            forma confiável por leitor de tela via `title`) — o texto que o
            leitor de tela de fato lê é o conteúdo visível do `<p>`, que em
            todas as larguras já é um valor em dinheiro completo (só a
            forma compacta ou por extenso muda, nunca corta um dígito). */}
        <p
          title={receitaTexto}
          className={cn(
            "font-bold tabular-nums xl:hidden",
            receitaEhDestaque ? "text-white" : "text-zinc-400",
          )}
        >
          {receitaTexto}
        </p>
        <p
          title={receitaTexto}
          className={cn(
            "hidden font-bold tabular-nums xl:block",
            receitaEhDestaque ? "text-white" : "text-zinc-400",
          )}
        >
          {receitaTextoCompacto}
        </p>
      </div>

      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-zinc-400 xl:sr-only">
          {rotuloDeUltimaAtividade(cliente.segmento)}
        </p>
        <p className="tabular-nums text-zinc-300">
          {textoDeUltimaAtividade(cliente)}
        </p>
      </div>

      <div className="hidden min-w-0 xl:block">
        <p className="text-[11px] uppercase tracking-wider text-zinc-400 xl:sr-only">
          Canal
        </p>
        <p className="text-zinc-300">
          {cliente.canalPreferido ? rotuloDoCanal(cliente.canalPreferido) : "—"}
        </p>
      </div>
    </>
  );
}

function LinhaDoCliente({
  cliente,
  loja,
  acoesDesabilitadas,
  onNavigate,
}: Readonly<{
  cliente: ClienteDoCrm;
  loja: string;
  acoesDesabilitadas: boolean;
  onNavigate: (view: View, id?: string) => void;
}>) {
  const AcaoWhatsapp = acoesDesabilitadas ? "button" : "a";
  const nome = cliente.nome ?? "Cliente sem nome";
  const whatsapp = linkWhatsappDoCrm(
    cliente.whatsapp,
    mensagemDoSegmento(cliente.segmento, {
      nome: cliente.nome,
      loja,
      valorEmAberto: cliente.valorEmAberto,
    }),
  );
  // Quem nunca comprou não tem NENHUM dos 4 campos preenchido — repetir
  // "Pedidos 0 / Receita — / Última compra Nunca / Canal —" por pessoa
  // vira uma tela enorme de nada com 8+ pessoas no celular (achado do
  // dono, revisão de risco). O celular mostra só nome + crachá + a data de
  // cadastro; o desktop mantém as 4 colunas de sempre (discretas), porque
  // lá elas não competem por espaço vertical.
  const semDadoDeCompra = cliente.segmento === "nunca_comprou";

  return (
    <li
      className={cn(
        "grid min-h-[166px] grid-cols-2 gap-x-3 gap-y-2 rounded-2xl border border-admin-border bg-admin-surface p-3 xl:items-center xl:gap-5",
        COLUNAS_DA_LISTA,
      )}
    >
      <div className="col-span-2 flex min-w-0 items-center gap-2 xl:col-span-1">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-admin-border bg-admin-raised text-sm font-bold text-admin-gold"
        >
          {primeiraLetra(nome)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-admin-text break-words text-sm font-bold">
            {nome}
          </p>
          <div className="xl:hidden">
            <CrachaDoSegmento segmento={cliente.segmento} />
          </div>
        </div>
        {!semDadoDeCompra && (
          <div className="text-admin-text-soft shrink-0 text-right text-[11px] xl:hidden">
            <p>
              {formatarInteiro(cliente.pedidos)}{" "}
              {cliente.pedidos === 1 ? "pedido" : "pedidos"}
            </p>
            <p>
              {cliente.canalPreferido
                ? rotuloDoCanal(cliente.canalPreferido)
                : "—"}
            </p>
          </div>
        )}
      </div>

      <div className="hidden min-w-0 xl:block">
        <p className="xl:sr-only">Segmento</p>
        <CrachaDoSegmento segmento={cliente.segmento} />
      </div>

      {semDadoDeCompra ? (
        <>
          {/* Cartão enxuto: só no celular. Os 4 campos de sempre não têm
              nada para mostrar nesse grupo (nunca houve pedido) — em vez
              de repetir "Pedidos 0 / Receita — / Última compra Nunca /
              Canal —" por pessoa, uma linha só com a data de cadastro. */}
          <div className="col-span-2 xl:hidden">
            <p className="text-xs text-zinc-400">
              Cadastro em {formatarData(cliente.cadastradoEm)}
            </p>
          </div>
          {/* Desktop: as mesmas 4 colunas de sempre (a tabela tem espaço
              horizontal de sobra — "—"/"Nunca" ficam discretos ali). */}
          <div className="hidden xl:contents">
            <CamposDoPedidoEDaAtividade cliente={cliente} />
          </div>
        </>
      ) : (
        // Pedidos/receita/última compra/canal: grade 2×2 no celular
        // (`contents` some no desktop e devolve os 4 filhos direto pras
        // colunas deles, na mesma ordem do cabeçalho — sem sobrar "Canal"
        // sozinho numa linha).
        <div className="col-span-2 grid grid-cols-2 gap-x-3 gap-y-2 xl:contents">
          <CamposDoPedidoEDaAtividade cliente={cliente} />
        </div>
      )}

      {/* Achado C (revisão de front, já existia antes desta branch): a
          coluna "Ações" tem ~1.45fr (~148px a 1024px) — os 2 botões de
          texto completo (~240px) não cabem e o WhatsApp cobria "App
          (online)" da coluna Canal. Entre `lg` e `xl` (1024-1279px) os
          botões ficam só ícone (o rótulo vai para `sr-only`, então o nome
          acessível continua completo pra leitor de tela); a partir de `xl`
          a coluna já tem espaço de sobra e o texto volta — não tinha: a
          1280px (menu lateral aberto) ela mede ~165px para ~260px de
          botões, que transbordavam para a esquerda e o WhatsApp cobria o
          Canal de novo. `xl:flex-wrap` desce o 2º botão para a linha de baixo.
          R1 (re-revisão de front): `lg:min-w-11` nos dois — sem isso o
          alvo de toque ficava 36-38×44 (ícone + padding), não os 44×44
          mínimos recomendados. R2: `title` nos dois (o ícone sozinho não
          basta pra quem passa o mouse) e a borda de "Ver cliente" sobe de
          `border-admin-border` (quase invisível) para `border-admin-border-strong`.
          `border-solid` no "Ver cliente" (achado da conferência final):
          sem ele a borda não aparece de jeito nenhum — ver o comentário de
          `CLICAVEL_DO_CRM` em PecasDoCrm.tsx para o porquê (o reset global
          de `<button>` zera `border-style`). */}
      <div
        data-relatorios-acoes-cliente=""
        className="col-span-2 flex gap-2 xl:col-span-1 xl:flex-wrap xl:justify-end xl:gap-2 xl:pl-2"
      >
        {whatsapp ? (
          <AcaoWhatsapp
            {...(acoesDesabilitadas
              ? { type: "button", disabled: true, "aria-disabled": true }
              : {
                  href: whatsapp,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })}
            title={`WhatsApp — chamar ${nome}`}
            className={cn(
              "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-solid border-emerald-500/25 bg-emerald-500/10 px-3 text-[11px] font-black uppercase tracking-widest text-emerald-300 transition-colors hover:bg-emerald-500/20 xl:min-w-11 xl:flex-none xl:px-3",
              FOCO_DO_CRM,
            )}
          >
            <IconeWhatsapp className="size-4" aria-hidden="true" />
            <span className="xl:not-sr-only">WhatsApp</span>
            <span className="sr-only"> — chamar {nome} (abre em nova aba)</span>
          </AcaoWhatsapp>
        ) : (
          <span className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-dashed border-admin-border px-3 text-[11px] font-bold text-zinc-500 xl:flex-none">
            Sem WhatsApp
          </span>
        )}
        {cliente.userId ? (
          <button
            type="button"
            disabled={acoesDesabilitadas}
            aria-disabled={acoesDesabilitadas}
            onClick={() =>
              onNavigate("admin-user-detail", cliente.userId ?? undefined)
            }
            title={`Ver cliente — ${nome}`}
            className={cn(
              "flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl border border-solid border-admin-border-strong px-3 text-[11px] font-black uppercase tracking-widest text-zinc-200 transition-colors hover:bg-white/5 xl:min-w-11 xl:flex-none xl:px-3",
              FOCO_DO_CRM,
            )}
          >
            {/* R2: entre lg e xl um chevron sozinho é ambíguo (não diz
                "cliente") — troca por um ícone de ficha (UserRound) só
                nessa faixa; fora dela (celular e xl+) o chevron de sempre
                acompanha o texto "Ver cliente". */}
            <UserRound className="hidden size-4 xl:hidden" aria-hidden="true" />
            <span className="xl:not-sr-only">Ver cliente</span>
            <ChevronRight className="size-4 xl:inline" aria-hidden="true" />
            <span className="sr-only"> {nome}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * Aba "Clientes" do CRM: a grade de segmentos RFM (toque filtra a lista) e
 * a lista de `crm_clientes` com busca, paginação e as duas ações de um
 * toque — WhatsApp com o texto do segmento e a ficha do cliente (quando ele
 * tem conta).
 */
export function ClientesDoCrm({
  segmentos,
  carregandoSegmentos,
  segmento,
  aoMudarSegmento,
  active,
  onNavigate,
  sinalDeAtualizacao,
  dia,
  offline = false,
  segmentosDisponiveis = true,
  erro: erroDosSegmentos,
  aoTentar,
}: Readonly<{
  segmentos: readonly ResumoDoSegmento[];
  carregandoSegmentos: boolean;
  segmento: SegmentoCrm | null;
  aoMudarSegmento: (segmento: SegmentoCrm | null) => void;
  active: boolean;
  onNavigate: (view: View, id?: string) => void;
  /** Muda quando o lojista toca em "Sincronizar" no topo do CRM. */
  sinalDeAtualizacao: number;
  /** O dia de hoje da loja: na virada, a lista é lida de novo. */
  dia?: string;
  offline?: boolean;
  segmentosDisponiveis?: boolean;
  erro?: string | null;
  aoTentar?: () => void;
}>) {
  const { config } = useStore();
  const loja = nomeDaLoja(config);
  const raizRef = useRef<HTMLDivElement>(null);
  const rolarAoTopo = useRef(false);
  const [busca, setBusca] = useState("");
  const [gruposAbertos, setGruposAbertos] = useState(false);
  // Página amarrada ao filtro: trocar segmento ou busca volta à página 1
  // no MESMO render (sem uma consulta extra na página antiga).
  const chaveDoFiltro = `${segmento ?? "todos"}|${busca}`;
  const [paginacao, setPaginacao] = useState({
    chave: chaveDoFiltro,
    pagina: 0,
  });
  if (paginacao.chave !== chaveDoFiltro) {
    setPaginacao({ chave: chaveDoFiltro, pagina: 0 });
  }
  const pagina = paginacao.chave === chaveDoFiltro ? paginacao.pagina : 0;

  const { lista, carregando, erro, atualizar } = useCrmClientes({
    segmento,
    busca,
    pagina,
    porPagina: POR_PAGINA,
    active,
    dia,
  });

  useEffect(() => {
    if (!rolarAoTopo.current || carregando) return;
    const container =
      raizRef.current?.closest(".admin-scroll-container") ??
      document.querySelector(".active-scroll-container");
    container?.scrollTo({ top: 0, behavior: "instant" });
    rolarAoTopo.current = false;
  }, [lista, carregando]);

  // Trocar filtro invalida a lista anterior no mesmo render, antes de o
  // hook iniciar a busca. Só uma nova lista pode fornecer o total do filtro.
  const [filtroDaLista, setFiltroDaLista] = useState<{
    chave: string;
    listaAnterior: typeof lista;
  }>({ chave: chaveDoFiltro, listaAnterior: null });
  if (filtroDaLista.chave !== chaveDoFiltro) {
    setFiltroDaLista({ chave: chaveDoFiltro, listaAnterior: lista });
  }
  const totalDoFiltroAtual =
    lista &&
    !erro &&
    filtroDaLista.chave === chaveDoFiltro &&
    lista !== filtroDaLista.listaAnterior
      ? lista.total
      : null;
  const totalDaListaAtual = carregando ? null : totalDoFiltroAtual;

  // "Sincronizar" do topo: só recarrega quando o sinal MUDA depois de a
  // aba montar (montar já busca).
  const sinalAtendidoRef = useRef(sinalDeAtualizacao);
  useEffect(() => {
    if (sinalAtendidoRef.current === sinalDeAtualizacao) return;
    sinalAtendidoRef.current = sinalDeAtualizacao;
    atualizar();
  }, [sinalDeAtualizacao, atualizar]);

  // Em falha (já sem recarregar) a lista guardada é de OUTRA consulta: não vira
  // linha nem paginação sob o rótulo do filtro novo — só o alerta fica.
  const listaVisivel = erro && !carregando ? null : lista;
  // Mesmo filtro: mantenha o paginador montado e bloqueado durante a
  // leitura, para o botão focado não desaparecer. Outro filtro não usa o total.
  const total = totalDoFiltroAtual ?? 0;
  const quantidadeDoGrupo = (grupo: SegmentoCrm) =>
    segmentosDisponiveis
      ? (segmentos.find((s) => s.segmento === grupo)?.clientes ?? 0)
      : null;
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  // O grupo pode encolher depois de "Sincronizar" (um cliente sai dele): se a
  // página aberta deixou de existir, volta para a última que existe em vez
  // de mostrar uma página vazia.
  useEffect(() => {
    if (totalDaListaAtual === null || pagina < totalPaginas) return;
    setPaginacao({ chave: chaveDoFiltro, pagina: totalPaginas - 1 });
  }, [totalDaListaAtual, pagina, totalPaginas, chaveDoFiltro]);
  // Lista vazia que ainda é a do filtro ANTERIOR (o hook só a troca quando a
  // nova chega): não vale como "não há cliente" — é esqueleto até a nova vir.
  const listaVelhaVazia =
    !!lista &&
    !erro &&
    lista.clientes.length === 0 &&
    (carregando || filtroDaLista.listaAnterior === lista);
  const esqueleto = carregando && !lista;
  const esqueletoDaLista = esqueleto || listaVelhaVazia;
  const falhaDosSegmentos =
    !carregandoSegmentos &&
    !segmentosDisponiveis &&
    (!!erroDosSegmentos || offline);
  const falhaDoResumo =
    falhaDosSegmentos || (!esqueleto && !lista && (!!erro || offline));
  const listaFiltrada = segmento != null || busca.trim() !== "";
  const rotuloDaLista = listaFiltrada ? "Na lista filtrada" : "Na sua lista";
  const nomeDoSegmento = segmento ? infoDoSegmento(segmento).rotulo : null;
  // Com busca ativa e a lista já carregada, "Mostrando" usa o total JÁ
  // filtrado (busca + segmento) — o bruto do segmento (crm_visao) ignora a
  // busca e mentia ("Mostrando: Podem não voltar · 14" com a lista abaixo mostrando
  // só 1 nome).
  const contagemFiltradaPelaBusca =
    busca.trim() !== "" ? totalDaListaAtual : undefined;

  return (
    <div ref={raizRef} className="min-w-0 space-y-2">
      {!carregandoSegmentos &&
        erroDosSegmentos &&
        segmentosDisponiveis &&
        !offline && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 text-xs text-amber-300"
          >
            <p>Não deu para atualizar · mostrando a última busca</p>
            <button
              type="button"
              onClick={aoTentar}
              className="min-h-11 shrink-0 px-2 font-bold"
            >
              Tentar de novo
            </button>
          </div>
        )}
      <MetricasDoPainel
        titulo="Clientes da loja"
        legendasDoResumo={[rotuloDaLista, "Podem não voltar"]}
        loading={esqueleto}
        cards={[
          {
            label: rotuloDaLista,
            value: formatarInteiro(totalDaListaAtual),
            icon: Users,
          },
          {
            label: "Podem não voltar",
            value: formatarInteiro(quantidadeDoGrupo("em_risco")),
            icon: Users,
          },
        ]}
        nota={
          falhaDoResumo ? (
            "Os números não carregaram"
          ) : offline ? (
            "Sem internet · números da última busca"
          ) : (segmentos.find((s) => s.segmento === "pediu_nao_pagou")
              ?.clientes ?? 0) > 0 ? (
            <>
              <span>
                {formatarInteiro(
                  segmentos.find((s) => s.segmento === "pediu_nao_pagou")
                    ?.clientes,
                )}{" "}
                pediu e não pagou ·{" "}
                {formatarMoeda(
                  segmentos.find((s) => s.segmento === "pediu_nao_pagou")
                    ?.receita,
                )}{" "}
                em aberto
              </span>
              <button
                type="button"
                onClick={() => aoMudarSegmento("pediu_nao_pagou")}
                className="min-h-11 min-w-11 shrink-0 font-bold"
              >
                Ver ›
              </button>
            </>
          ) : (
            "Toque num grupo para filtrar a lista"
          )
        }
        relatorio={{
          erro: falhaDoResumo,
          aoTentar: falhaDosSegmentos ? aoTentar : atualizar,
          tom: falhaDoResumo
            ? "erro"
            : offline
              ? "atencao"
              : (segmentos.find((s) => s.segmento === "pediu_nao_pagou")
                    ?.clientes ?? 0) > 0
                ? "atencao"
                : undefined,
          rodape: (
            <span className="flex flex-wrap gap-x-3">
              <span>
                Melhores clientes{" "}
                <strong className="text-admin-text">
                  {formatarInteiro(quantidadeDoGrupo("campeoes"))}
                </strong>
              </span>
              <span>
                Novos{" "}
                <strong className="text-admin-text">
                  {formatarInteiro(quantidadeDoGrupo("novos"))}
                </strong>
              </span>
            </span>
          ),
          ajuda: (
            <ExplicacaoDoRelatorio titulo="Clientes da loja">
              Quem já comprou (app e balcão), quem pediu e não pagou e quem
              criou conta sem comprar — com WhatsApp e ficha a um toque. A lista
              mostra o total de toda a história da loja; nos grupos de quem já
              comprou, os valores somam só os últimos 24 meses. A busca e o
              grupo filtram a lista; o período das outras abas não muda estes
              números.
            </ExplicacaoDoRelatorio>
          ),
        }}
      />
      <h2 data-relatorios-so-desktop="" data-relatorios-titulo="">
        Buscar clientes
      </h2>
      <div data-relatorios-busca="" className="flex min-w-0 gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="text-admin-text-soft pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2"
            aria-hidden="true"
          />
          <div className="sr-only">
            <label htmlFor="crm-busca-cliente">
              Buscar cliente por nome, e-mail ou WhatsApp
            </label>
            <span aria-live="polite" aria-atomic="true">
              {!erro && (carregando || (lista && totalDaListaAtual === null))
                ? "Atualizando a lista…"
                : null}
            </span>
          </div>
          <DebouncedSearchInput
            id="crm-busca-cliente"
            value={busca}
            onChange={setBusca}
            placeholder="Nome, e-mail ou WhatsApp"
            className="h-12 rounded-2xl border-admin-border bg-admin-surface pl-9 text-xs"
          />
        </div>
        <button
          type="button"
          aria-expanded={gruposAbertos}
          aria-label="Grupos"
          data-relatorios-abrir-grupos=""
          onClick={() => setGruposAbertos(!gruposAbertos)}
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-2xl border border-solid border-admin-border bg-admin-surface text-admin-text-2",
            gruposAbertos &&
              "border-solid border-foreground bg-admin-hover text-foreground",
            FOCO_DO_CRM,
          )}
        >
          <LayoutGrid className="size-4" aria-hidden="true" />
          <span className="sr-only xl:not-sr-only">Grupos</span>
        </button>
      </div>
      <div
        role="group"
        aria-label="Filtrar por grupo"
        data-relatorios-grupos=""
        className="flex min-w-0 max-w-full gap-2 overflow-x-auto pb-1"
      >
        {[
          null,
          ...GRUPOS_PRIORITARIOS,
          ...FAIXAS_DE_SEGMENTOS_DO_CRM.flatMap((f) => f.segmentos).filter(
            (s) => !GRUPOS_PRIORITARIOS.includes(s),
          ),
        ]
          .filter(
            (s) =>
              (s !== "pediu_nao_pagou" && s !== "nunca_comprou") ||
              segmentos.some((r) => r.segmento === s),
          )
          .map((s) => (
            <button
              key={s ?? "todos"}
              type="button"
              aria-pressed={segmento === s}
              onClick={() => aoMudarSegmento(segmento === s ? null : s)}
              className={cn(
                "min-h-11 shrink-0 whitespace-nowrap rounded-full border border-solid border-admin-border bg-admin-surface px-3 text-[11px] font-bold text-admin-text-2",
                segmento === s &&
                  "border-solid border-foreground bg-admin-hover text-foreground",
                FOCO_DO_CRM,
              )}
            >
              {s ? rotuloCurtoDoSegmento(s) : "Todos"}{" "}
              {s
                ? formatarInteiro(quantidadeDoGrupo(s))
                : listaFiltrada
                  ? null
                  : formatarInteiro(totalDaListaAtual)}
            </button>
          ))}
      </div>
      {segmento && (
        <div className="flex items-center justify-between gap-2 text-xs text-admin-gold">
          <p>
            {textoDoFiltroDeSegmento(
              segmento,
              contagemFiltradaPelaBusca !== undefined
                ? contagemFiltradaPelaBusca
                : quantidadeDoGrupo(segmento),
            )}
          </p>
          <button
            type="button"
            onClick={() => aoMudarSegmento(null)}
            className="min-h-11 px-2 font-bold"
          >
            Limpar
          </button>
        </div>
      )}
      {gruposAbertos && (
        <GradeDeSegmentos
          segmentos={segmentos}
          carregando={carregandoSegmentos}
          segmentosDisponiveis={segmentosDisponiveis}
          selecionado={segmento}
          aoSelecionar={aoMudarSegmento}
          contagemFiltrada={contagemFiltradaPelaBusca}
          aoRecolher={() => setGruposAbertos(false)}
        />
      )}
      <section
        aria-label={
          nomeDoSegmento ? `Clientes · ${nomeDoSegmento}` : "Todos os clientes"
        }
        className="pt-1"
      >
        <h2 data-relatorios-so-desktop="" data-relatorios-titulo="">
          {nomeDoSegmento
            ? `Clientes · ${nomeDoSegmento}`
            : "Todos os clientes"}
        </h2>
        <div className="space-y-3">
          {erro && !carregando ? (
            <div role="alert">
              <EstadoVazioDoCrm
                className="border-red-500/20 bg-red-500/5"
                titulo={
                  <span className="inline-flex items-center gap-2 text-red-300">
                    <AlertCircle
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                    Não foi possível carregar os clientes
                  </span>
                }
                texto={erro}
                acao={
                  <button
                    type="button"
                    onClick={atualizar}
                    className={cn(
                      "flex min-h-11 items-center gap-1.5 rounded-xl border border-solid border-red-500/20 px-4 text-[11px] font-black uppercase tracking-wider text-red-200 transition-colors hover:bg-red-500/10",
                      FOCO_DO_CRM,
                    )}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    Tentar de novo
                  </button>
                }
              />
            </div>
          ) : null}

          {esqueletoDaLista ? (
            <ul className="space-y-2" aria-busy="true">
              {Array.from({ length: 4 }, (_, i) => (
                <li
                  key={i}
                  className="premium-shimmer h-[166px] rounded-2xl xl:h-[76px]"
                />
              ))}
            </ul>
          ) : listaVisivel && listaVisivel.clientes.length > 0 ? (
            <div data-relatorios-tabela="" className="space-y-2">
              <div
                aria-hidden="true"
                className={cn(
                  "hidden gap-5 px-4 text-[11px] font-black uppercase tracking-wider text-zinc-400 xl:grid",
                  COLUNAS_DA_LISTA,
                )}
              >
                <span>Cliente</span>
                <span>Segmento</span>
                <span>Pedidos</span>
                {/* Cabeçalho composto (achado 2, revisão de risco): a coluna
                    serve as duas colunas, "Receita" para quem já comprou e
                    "Em aberto" para quem pediu e não pagou — mais limpo no
                    desktop do que repetir o rótulo por linha. */}
                <span>Receita / Em aberto</span>
                <span>Última compra / pedido</span>
                <span>Canal</span>
                <span>Ações</span>
              </div>
              <ul
                className={cn(
                  "space-y-2 transition-opacity",
                  carregando && "opacity-60",
                )}
              >
                {listaVisivel.clientes.map((cliente) => (
                  <LinhaDoCliente
                    key={cliente.chave}
                    cliente={cliente}
                    loja={loja}
                    acoesDesabilitadas={totalDaListaAtual === null}
                    onNavigate={onNavigate}
                  />
                ))}
              </ul>
            </div>
          ) : listaVisivel ? (
            <EstadoVazioDoCrm
              titulo={
                busca.trim()
                  ? `Nenhum cliente encontrado para “${busca.trim()}”`
                  : nomeDoSegmento
                    ? `Nenhum cliente em ${nomeDoSegmento} agora`
                    : "Ainda não há nenhum cliente"
              }
              texto={
                busca.trim()
                  ? "Tente outro nome, e-mail ou telefone."
                  : nomeDoSegmento
                    ? "Troque o segmento ou limpe o filtro para ver os outros clientes."
                    : "Assim que alguém se cadastrar, pedir ou comprar, a lista aparece aqui."
              }
              acao={
                busca.trim() || segmento ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBusca("");
                      aoMudarSegmento(null);
                    }}
                    className={cn(
                      "min-h-11 rounded-xl border border-solid border-admin-border px-4 text-[11px] font-black uppercase tracking-widest text-zinc-200 transition-colors hover:bg-white/5",
                      FOCO_DO_CRM,
                    )}
                  >
                    Ver todos os clientes
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate("admin-pdv")}
                    className={cn(
                      "min-h-11 rounded-xl bg-foreground px-4 text-[11px] font-black uppercase tracking-widest text-background transition-colors hover:opacity-90",
                      FOCO_DO_CRM,
                    )}
                  >
                    Registrar uma venda
                  </button>
                )
              }
            />
          ) : null}

          <PaginacaoAdmin
            pagina={pagina}
            totalPaginas={totalPaginas}
            totalItens={total}
            itensPorPagina={POR_PAGINA}
            ocupada={carregando}
            aoMudar={(novaPagina) => {
              rolarAoTopo.current = true;
              setPaginacao({ chave: chaveDoFiltro, pagina: novaPagina });
            }}
          />
        </div>
      </section>
    </div>
  );
}
