import { Loader2, RefreshCw, RotateCcw, Search } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { DebouncedSearchInput } from "@/components/admin/DebouncedSearchInput";
import { CartaoDaDevolucao } from "@/components/admin/devolucoes/CartaoDaDevolucao";
import { DesistenciasPorContato } from "@/components/admin/devolucoes/DesistenciasPorContato";
import { DetalheDaDevolucao } from "@/components/admin/devolucoes/DetalheDaDevolucao";
import { conterTabNoDialogo } from "@/components/admin/primitivos/conterTabNoDialogo";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import {
  type ListaDoPainel,
  useDevolucoesAdmin,
} from "@/hooks/useDevolucoesAdmin";
import { instanteDoDia, useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import {
  consumirFiltroDeDevolucoes,
  espiarFiltroDeDevolucoes,
} from "@/lib/aviso-leva-a-devolucoes-solicitadas";
import {
  STATUS_ABERTOS,
  STATUS_EM_ORDEM,
  contagemDe,
  rotuloStatus,
  rotuloStatusPlural,
  totalAbertas,
  totalGeral,
} from "@/lib/devolucao";
import { ehEscapeSintetico } from "@/lib/escape-sintetico";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import type { StatusDevolucao } from "@/types/devolucao";
import "./devolucoes-desktop.css";

type FiltroDeDevolucoes = StatusDevolucao | "abertas" | null;

function useListaDeDevolucoes(
  status: FiltroDeDevolucoes,
  busca: string,
  ativo: boolean,
): ListaDoPainel {
  const abertas = status === "abertas";
  const lista = useDevolucoesAdmin({
    status: abertas ? null : status,
    busca,
    ativo: ativo && !abertas,
  });
  // A RPC aceita um status por consulta. Paginar cada estado evita que
  // devoluções encerradas escondam as abertas nas primeiras páginas.
  const opcoes = { busca, ativo: ativo && abertas };
  const solicitadas = useDevolucoesAdmin({
    ...opcoes,
    status: STATUS_ABERTOS[0],
  });
  const aprovadas = useDevolucoesAdmin({
    ...opcoes,
    status: STATUS_ABERTOS[1],
  });
  const emTransito = useDevolucoesAdmin({
    ...opcoes,
    status: STATUS_ABERTOS[2],
  });
  const recebidas = useDevolucoesAdmin({
    ...opcoes,
    status: STATUS_ABERTOS[3],
  });
  if (!abertas) return lista;

  const grupos = [solicitadas, aprovadas, emTransito, recebidas];
  // Uma devolução pode trocar de estado entre duas consultas.
  const porId = new Map(
    grupos.flatMap((g) => g.itens.map((i) => [i.id, i] as const)),
  );
  return {
    itens: [...porId.values()].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    ),
    total: grupos.reduce((soma, g) => soma + g.total, 0),
    contagem: grupos.find((g) => g.contagem)?.contagem ?? null,
    carregando: grupos.some((g) => g.carregando),
    erro: grupos.some((g) => g.erro),
    temMais: grupos.some((g) => g.temMais),
    carregarMais: () => {
      for (const grupo of grupos) if (grupo.temMais) grupo.carregarMais();
    },
    recarregar: () => {
      for (const grupo of grupos) grupo.recarregar();
    },
  };
}

interface AdminDevolucoesViewProps {
  onNavigate: (view: View, id?: string, bypassDirtyCheck?: boolean) => void;
  selectedDevolucaoId?: string | null;
  active?: boolean;
  onSetDirty?: (dirty: boolean) => void;
  onSetBackOverride?: (fn: (() => void) | null) => void;
}

const TEXTO_DESCARTAR =
  "Você escreveu algo que ainda não foi enviado. Descartar e sair?";

const CONSULTA_TELA_LARGA = "(min-width: 1024px)";

function assinarLargura(avisar: () => void): () => void {
  if (typeof globalThis.matchMedia !== "function") return () => {};
  const consulta = globalThis.matchMedia(CONSULTA_TELA_LARGA);
  consulta.addEventListener?.("change", avisar);
  return () => consulta.removeEventListener?.("change", avisar);
}

function telaLargaAgora(): boolean {
  return (
    typeof globalThis.matchMedia === "function" &&
    globalThis.matchMedia(CONSULTA_TELA_LARGA).matches
  );
}

function cartaoDaDevolucao(raiz: HTMLDivElement | null, id: string) {
  return Array.from(
    raiz?.querySelectorAll<HTMLElement>("[data-devolucao]") ?? [],
  ).find((el) => el.dataset.devolucao === id);
}

/**
 * Devoluções e trocas do painel (plano 2026-09-26, seção "Devoluções").
 * Lista com chips por status (contagem do servidor), busca e a ficha de uma
 * devolução: folha de tela cheia no celular, painel à direita a partir de
 * 1024px. O Voltar do celular fecha a ficha antes de sair da tela.
 */
export function AdminDevolucoesView({
  onNavigate,
  active,
  selectedDevolucaoId,
  onSetDirty,
  onSetBackOverride,
}: AdminDevolucoesViewProps) {
  const [statusSalvo, setStatus] = useState<FiltroDeDevolucoes>(null);
  // Consulta logo o filtro do atalho; o efeito abaixo guarda e gasta o recado.
  const filtroDoAtalho = active !== false ? espiarFiltroDeDevolucoes() : null;
  const status = filtroDoAtalho ?? statusSalvo;
  const [busca, setBusca] = useState("");
  const [digitando, setDigitando] = useState(false);
  // O roteador restaura o id da URL também no F5 e em links diretos.
  const [selecionada, setSelecionada] = useState<string | null>(
    selectedDevolucaoId ?? null,
  );
  const [sujo, setSujo] = useState(false);
  // O "Atualizar" do topo vale para a tela toda, inclusive as desistências.
  const [releituraDasDesistencias, setReleituraDasDesistencias] = useState(0);
  // "Agora" por DIA de São Paulo: a idade do cartão ("hoje", "há 1 dia") só
  // muda de rótulo na virada do dia, e o render continua puro. O hook também
  // reconfere quando a tela volta a ficar ativa ou ao voltar o foco (a view
  // fica montada em segundo plano).
  const dia = useDiaDeSaoPaulo(active !== false);
  const agora = useMemo(() => instanteDoDia(dia), [dia]);
  const sujoRef = useRef(false);
  const fichaRef = useRef<HTMLDivElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);
  const buscaRef = useRef<HTMLDivElement>(null);
  // Janela de verdade só quando a ficha cobre a tela (< 1024px); no
  // computador ela é o painel ao lado da lista e nada disto vale.
  const telaLarga = useSyncExternalStore(
    assinarLargura,
    telaLargaAgora,
    () => false,
  );

  const buscaDaLista = filtroDoAtalho ? "" : busca;
  const lista = useListaDeDevolucoes(status, buscaDaLista, active !== false);
  const { recarregar } = lista;

  useEffect(() => {
    setSelecionada(selectedDevolucaoId ?? null);
  }, [selectedDevolucaoId]);

  // O aviso conta só Solicitadas; o Início conta todas as Abertas. Nos dois
  // casos, a busca da visita anterior não pode esconder o que foi contado.
  useEffect(() => {
    if (active === false) return;
    const filtro = consumirFiltroDeDevolucoes();
    if (!filtro) return;
    setStatus(filtro);
    setBusca("");
  }, [active]);

  useEffect(() => {
    sujoRef.current = sujo;
    onSetDirty?.(sujo);
  }, [sujo, onSetDirty]);
  useEffect(() => () => onSetDirty?.(false), [onSetDirty]);

  const podeDescartar = useCallback(
    () => !sujoRef.current || globalThis.confirm(TEXTO_DESCARTAR),
    [],
  );

  const fechouRef = useRef(false);

  const fechar = useCallback(() => {
    if (!podeDescartar()) return;
    fechouRef.current = true;
    if (
      telaLarga &&
      selecionada &&
      fichaRef.current?.contains(document.activeElement)
    ) {
      const alvo =
        cartaoDaDevolucao(listaRef.current, selecionada) ??
        buscaRef.current?.querySelector("input");
      alvo?.focus();
    }
    setSujo(false);
    setSelecionada(null);
    // O descarte já foi confirmado aqui; não abrir outro diálogo no App.
    onNavigate("admin-devolucoes", undefined, true);
  }, [podeDescartar, onNavigate, telaLarga, selecionada]);

  const abrir = useCallback(
    (id: string) => {
      if (id === selecionada) return;
      if (!podeDescartar()) return;
      setSujo(false);
      setSelecionada(id);
      onNavigate("admin-devolucoes", id, true);
    },
    [selecionada, podeDescartar, onNavigate],
  );

  // Voltar do aparelho fecha a ficha primeiro (mesmo contrato do PDV e dos
  // banners): a trava evita fechar duas vezes com um popstate atrasado.
  // Com a ficha SUJA o override NÃO fica registrado: ele só roda depois de o
  // popstate já ter consumido a entrada `?id=`, então cancelar o `confirm` não
  // a devolveria — o App aplicaria a URL sem id e fecharia a ficha. Sem
  // override, o controle de dirty do App re-empurra a entrada `?id=` e
  // pergunta uma vez.
  useEffect(() => {
    if (!onSetBackOverride) return;
    if (selecionada && !sujo) {
      fechouRef.current = false;
      onSetBackOverride(() => () => {
        if (fechouRef.current) return;
        fechouRef.current = true;
        fechar();
      });
    } else {
      onSetBackOverride(null);
    }
    return () => onSetBackOverride(null);
  }, [selecionada, sujo, fechar, onSetBackOverride]);

  // No celular a ficha cobre a tela: o fundo não pode rolar por baixo.
  useEffect(() => {
    if (!selecionada) return;
    const largo = globalThis.matchMedia?.("(min-width: 1024px)")?.matches;
    if (largo) return;
    document.body.classList.add("admin-modal-open");
    return () => document.body.classList.remove("admin-modal-open");
  }, [selecionada]);

  // Ficha em tela cheia = janela de verdade: o foco entra no botão de fechar
  // e, ao sair, volta ao cartão que a abriu; o Esc fecha (pelo `fechar`, que
  // pergunta antes de descartar). Um Esc já tratado por outra camada
  // (`defaultPrevented`) não conta, e a view em segundo plano não escuta.
  const janela = Boolean(selecionada) && !telaLarga;
  useEffect(() => {
    if (!janela || !selecionada) return;
    const origem = document.activeElement;
    const raizDaLista = listaRef.current;
    fichaRef.current
      ?.querySelector<HTMLElement>("[data-fechar-ficha]")
      ?.focus();
    return () => {
      const cartao = cartaoDaDevolucao(raizDaLista, selecionada);
      const alvo =
        origem instanceof HTMLElement &&
        origem.isConnected &&
        origem !== document.body
          ? origem
          : cartao;
      alvo?.focus();
    };
  }, [janela, selecionada]);
  useEffect(() => {
    if (!janela || active === false) return;
    const aoApertar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape" || evento.defaultPrevented) return;
      // O layout dispara um Escape próprio a cada troca de tela: não é do lojista.
      if (ehEscapeSintetico(evento)) return;
      evento.preventDefault();
      fechar();
    };
    document.addEventListener("keydown", aoApertar);
    return () => document.removeEventListener("keydown", aoApertar);
  }, [janela, active, fechar]);

  const aoMudar = useCallback(() => recarregar(), [recarregar]);
  const aoAbrirPedido = useCallback(
    (orderId: string) => {
      if (!podeDescartar()) return;
      setSujo(false);
      // O descarte já foi confirmado aqui; não abrir outro diálogo no App.
      onNavigate("admin-orders", orderId, true);
    },
    [onNavigate, podeDescartar],
  );

  // Os números por status são da loja toda, não dos resultados da busca.
  const contagem = buscaDaLista.trim() ? null : lista.contagem;
  const rotuloDoFiltro =
    status === "abertas" ? "Abertas" : status ? rotuloStatusPlural(status) : "";
  const chips: Array<{
    chave: FiltroDeDevolucoes;
    rotulo: string;
    n: number | null;
  }> = [
    { chave: null, rotulo: "Todas", n: contagem ? totalGeral(contagem) : null },
    {
      chave: "abertas",
      rotulo: "Abertas",
      n: contagem ? totalAbertas(contagem) : null,
    },
    ...STATUS_EM_ORDEM.map((s) => ({
      chave: s,
      rotulo: rotuloStatusPlural(s),
      n: contagem ? contagemDe(contagem, s) : null,
    })),
  ];

  return (
    <div
      data-pedidos-devolucoes=""
      className="pb-admin h-auto bg-admin-bg text-white lg:pb-12"
    >
      <div
        inert={janela}
        data-devolucoes-cabecalho=""
        className="flex items-center justify-between gap-4 px-6 pb-2 pt-6"
      >
        <AdminPageHeader
          titulo={NOMES_DO_PAINEL["admin-devolucoes"]}
          acoes={
            <button
              type="button"
              onClick={() => {
                recarregar();
                setReleituraDasDesistencias((n) => n + 1);
              }}
              aria-label="Atualizar devoluções"
              className="flex size-11 items-center justify-center rounded-xl border border-solid border-admin-border bg-admin-surface text-zinc-400 transition-all hover:text-white active:scale-95"
              data-devolucoes-atualizar=""
            >
              <RefreshCw
                className={cn("size-4", lista.carregando && "animate-spin")}
              />
              <span aria-hidden="true" className="hidden lg:inline">
                Atualizar
              </span>
            </button>
          }
        />
        <p data-devolucoes-subtitulo="" className="hidden lg:block">
          Acompanhe solicitações, trocas e reembolsos.
        </p>
      </div>

      <div
        data-devolucoes-corpo=""
        className="space-y-4 px-4 pb-6 sm:px-6 lg:px-8"
      >
        {active !== false && (
          <DesistenciasPorContato
            inerte={janela}
            releitura={releituraDasDesistencias}
          />
        )}
        <div data-devolucoes-controles="" className="space-y-4 lg:space-y-0">
          <div
            role="group"
            aria-label="Filtrar por status"
            data-devolucoes-filtros=""
            inert={janela}
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:px-0"
          >
            {chips.map((chip) => {
              const ativo = chip.chave === status;
              const pedeAcao = chip.chave === "solicitada" && (chip.n ?? 0) > 0;
              return (
                <button
                  key={chip.chave ?? "todas"}
                  type="button"
                  aria-pressed={ativo}
                  onClick={() => setStatus(chip.chave)}
                  className={cn(
                    "flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-[11px] font-bold transition-colors",
                    ativo
                      ? "border-solid border-foreground bg-admin-hover text-foreground"
                      : "border-admin-border bg-admin-surface text-zinc-400 hover:text-white",
                  )}
                >
                  {chip.rotulo}
                  {chip.n !== null && (
                    <span
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[11px] font-black tabular-nums",
                        pedeAcao
                          ? "bg-foreground text-background"
                          : "bg-white/5 text-zinc-300",
                      )}
                    >
                      {chip.n}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div
            ref={buscaRef}
            inert={janela}
            data-devolucoes-busca=""
            className="group relative"
          >
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4">
              {digitando ? (
                <Loader2 className="size-4 animate-spin text-admin-gold" />
              ) : (
                <Search className="size-4 text-zinc-600 group-focus-within:text-admin-gold" />
              )}
            </div>
            <label htmlFor="busca-devolucoes" className="sr-only">
              Buscar devoluções
            </label>
            <DebouncedSearchInput
              id="busca-devolucoes"
              name="busca"
              placeholder="Protocolo, cliente ou nº do pedido"
              value={busca}
              onChange={setBusca}
              onTyping={setDigitando}
              delay={350}
              className="h-11 w-full rounded-xl border-admin-border bg-black/40 pl-10 text-xs font-bold text-white placeholder:text-zinc-600 focus:border-admin-gold/50 focus:ring-admin-gold/20"
            />
          </div>
        </div>

        <div data-devolucoes-grade="">
          <div
            ref={listaRef}
            inert={janela}
            className="space-y-2"
            data-devolucoes-lista=""
            data-testid="lista-devolucoes"
          >
            {lista.itens.length > 0 && (
              <div data-devolucoes-lista-titulo="" className="hidden lg:flex">
                <h2>Solicitações</h2>
                <span>{lista.itens.length} na lista</span>
              </div>
            )}
            {lista.erro && (
              <div
                data-devolucoes-estado="erro"
                className="space-y-3 rounded-2xl border border-red-500/20 bg-zinc-950/40 p-4 shadow-2xl backdrop-blur-2xl"
              >
                <p className="text-xs font-bold text-red-300">
                  Não consegui carregar as devoluções.
                </p>
                <button
                  type="button"
                  onClick={recarregar}
                  className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-[11px] font-bold text-zinc-200"
                >
                  Tentar de novo
                </button>
              </div>
            )}

            {!lista.erro && !lista.carregando && lista.itens.length === 0 && (
              <div
                data-devolucoes-estado="vazio"
                className="flex flex-col items-center gap-2 rounded-2xl border border-admin-border bg-zinc-950/40 px-6 py-12 text-center"
              >
                <div className="flex size-10 items-center justify-center rounded-xl border border-admin-border bg-white/5 text-zinc-400">
                  <RotateCcw className="size-5" />
                </div>
                <p
                  data-devolucoes-estado-titulo=""
                  className="text-sm font-black text-white"
                >
                  {busca.trim()
                    ? `Nada para “${busca.trim()}”${status ? ` em ${rotuloDoFiltro.toLowerCase()}` : ""}`
                    : status
                      ? `Nenhuma devolução ${status === "abertas" ? "aberta" : rotuloStatus(status).toLowerCase()}`
                      : "Nenhuma devolução ainda"}
                </p>
                {busca.trim() ? (
                  <>
                    <p className="max-w-xs text-[11px] leading-snug text-zinc-400">
                      {status
                        ? "A busca está limitada a esse status. Veja em Todas ou confira a escrita."
                        : "Confira a escrita: busque pelo protocolo, pelo nome do cliente ou pelo número do pedido."}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setBusca("");
                        setStatus(null);
                      }}
                      className="mt-1 min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-[11px] font-bold text-zinc-200"
                    >
                      Limpar busca e filtros
                    </button>
                  </>
                ) : (
                  <>
                    <p
                      className={cn(
                        "max-w-xs text-[11px] leading-snug text-zinc-500",
                        status && "lg:hidden",
                      )}
                    >
                      Quando um cliente pedir para devolver ou trocar um produto
                      entregue, o pedido aparece aqui e no sino. As devoluções
                      que você registrar na ficha do pedido também aparecem
                      aqui.
                    </p>
                    {status && (
                      <button
                        type="button"
                        onClick={() => setStatus(null)}
                        className="mt-1 hidden min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-[11px] font-bold text-zinc-200 lg:block"
                      >
                        Ver todas
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {lista.itens.map((linha) => (
              <CartaoDaDevolucao
                key={linha.id}
                linha={linha}
                selecionada={linha.id === selecionada}
                agora={agora}
                onAbrir={abrir}
              />
            ))}

            {lista.temMais && (
              <button
                type="button"
                onClick={lista.carregarMais}
                disabled={lista.carregando}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-solid border-admin-border bg-admin-surface text-[11px] font-bold text-zinc-300 disabled:opacity-50"
              >
                {lista.carregando && (
                  <Loader2 className="size-4 animate-spin" />
                )}
                Mostrar mais
              </button>
            )}

            {lista.carregando && lista.itens.length === 0 && (
              <div
                data-devolucoes-estado="carregando"
                role="status"
                className="flex items-center justify-center gap-2 py-10 text-xs font-bold text-zinc-500"
              >
                <Loader2 className="size-4 animate-spin" />
                Carregando…
              </div>
            )}
          </div>

          {selecionada ? (
            <div
              ref={fichaRef}
              tabIndex={janela ? -1 : undefined}
              onKeyDown={(evento) => {
                if (janela && active !== false)
                  conterTabNoDialogo(evento, evento.currentTarget);
              }}
              data-devolucoes-ficha=""
              role={janela ? "dialog" : undefined}
              aria-modal={janela ? true : undefined}
              aria-label={janela ? "Detalhe da devolução" : undefined}
              className="fixed inset-0 z-[130] flex flex-col bg-admin-bg duration-300 animate-in slide-in-from-bottom-4 lg:sticky lg:inset-auto lg:top-4 lg:z-auto lg:h-[calc(100dvh-9rem)] lg:animate-none lg:overflow-hidden lg:rounded-2xl lg:border lg:border-admin-border"
            >
              <DetalheDaDevolucao
                key={selecionada}
                id={selecionada}
                onFechar={fechar}
                onMudou={aoMudar}
                onSujoMudou={setSujo}
                onAbrirPedido={aoAbrirPedido}
              />
            </div>
          ) : lista.itens.length > 0 ? (
            <div data-devolucoes-escolha="" className="hidden lg:flex">
              <RotateCcw aria-hidden="true" />
              <p>Escolha uma devolução para ver os detalhes.</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
