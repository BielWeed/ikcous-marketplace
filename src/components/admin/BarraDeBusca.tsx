import { DebouncedSearchInput } from "@/components/admin/DebouncedSearchInput";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { cn } from "@/lib/utils";
import {
  Check,
  LayoutGrid,
  List,
  Loader2,
  type LucideIcon,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

const FOCO =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300";
const BOTAO = `flex min-h-11 items-center justify-center gap-2 whitespace-normal break-words rounded-full border border-solid border-admin-border bg-admin-raised px-4 py-2 text-sm font-semibold text-zinc-200 ${FOCO}`;

interface Opcao {
  readonly valor: string;
  readonly rotulo: string;
  readonly selecionada: boolean;
  readonly onClick: () => void;
  readonly quantidade?: number;
  readonly ariaLabel?: string;
  readonly icone?: LucideIcon;
  readonly cor?: string;
}

interface BarraDeBuscaProps {
  readonly id: string;
  readonly name?: string;
  readonly rotulo: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onTyping?: (digitando: boolean) => void;
  readonly carregando?: boolean;
  readonly modo: "compact" | "detailed";
  readonly onMudarModo: (modo: "compact" | "detailed") => void;
  readonly produtos?: boolean;
  readonly rotulosDesktop?: boolean;
  readonly grupo: string;
  readonly opcoes: readonly Opcao[];
  readonly tituloFiltro?: string;
  readonly filtrosAtivos?: number;
  readonly nomeFiltros?: string;
  readonly filtrosAbertos?: boolean;
  readonly onAbrirFiltros?: () => void;
  readonly onLimpar?: () => void;
  readonly onGerenciarCategorias?: () => void;
  /** Presente enquanto o gerenciador aberto a partir dos Filtros pode fechar.
   * Devolve `false` quando a folha continuou aberta (pergunta de descarte ou gravação em voo). */
  readonly onFecharCategorias?: () => unknown;
  readonly children?: ReactNode;
}

export function OpcoesDaBusca({
  opcoes,
  folha = false,
}: {
  opcoes: readonly Opcao[];
  folha?: boolean;
}) {
  return opcoes.map(
    ({
      valor,
      rotulo,
      selecionada,
      onClick,
      quantidade,
      ariaLabel,
      icone: Icone,
      cor,
    }) => (
      <button
        key={valor}
        type="button"
        aria-label={ariaLabel}
        aria-pressed={selecionada}
        onClick={onClick}
        className={cn(
          BOTAO,
          // Anéis por DENTRO da caixa: a faixa rola na horizontal (overflow-x
          // vira auto e corta o que sai da caixa), então um anel por fora
          // aparecia cortado em cima, embaixo e na ponta que encosta na borda.
          "focus-visible:ring-inset",
          folha ? "w-full" : "max-w-full shrink-0",
          selecionada &&
            "border-solid border-foreground bg-admin-hover text-foreground ring-1 ring-inset ring-foreground",
        )}
      >
        {Icone ? (
          <Icone aria-hidden="true" className={cn("size-5 shrink-0", cor)} />
        ) : cor ? (
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", cor)}
          />
        ) : null}
        <span className="min-w-0 [overflow-wrap:anywhere]">{rotulo}</span>
        {selecionada && (
          <Check
            aria-hidden="true"
            data-marca="selecionado"
            className="size-4 shrink-0"
          />
        )}
        {!folha && quantidade !== undefined && (
          <span
            className="tabular-nums"
            aria-label={`${quantidade} no recorte`}
          >
            {quantidade}
          </span>
        )}
      </button>
    ),
  );
}

export function BarraDeBusca({
  id,
  name = "search",
  rotulo,
  placeholder,
  value,
  onChange,
  onTyping,
  carregando,
  modo,
  onMudarModo,
  produtos = false,
  rotulosDesktop = false,
  grupo,
  opcoes,
  tituloFiltro,
  filtrosAtivos = 0,
  nomeFiltros = "Filtros",
  filtrosAbertos,
  onAbrirFiltros,
  onLimpar,
  onGerenciarCategorias,
  onFecharCategorias,
  children,
}: BarraDeBuscaProps) {
  const [aberta, setAberta] = useState(false);
  // Filtros → Categorias troca o conteúdo da camada, não a entrada. Assim, o
  // back() assíncrono de fechar Filtros não pode consumir a entrada da gaveta.
  useVoltarFechaAFolha(
    aberta || !!onFecharCategorias,
    () => {
      if (onFecharCategorias) return onFecharCategorias();
      setAberta(false);
    },
    true,
  );
  const botaoFiltros = useRef<HTMLButtonElement>(null);
  const faixaDeOpcoes = useRef<HTMLDivElement>(null);
  const escolhida = opcoes.find((opcao) => opcao.selecionada)?.valor;
  // Escolha vinda de fora (alerta, valor salvo) pode estar além da borda: traz
  // a opção ligada para a vista, para o lojista ver qual filtro está valendo.
  useEffect(() => {
    const faixa = faixaDeOpcoes.current;
    if (!faixa || faixa.scrollWidth <= faixa.clientWidth) return;
    const opcao = faixa.querySelector('[aria-pressed="true"]');
    if (!opcao) return;

    // Só a faixa precisa andar. scrollIntoView também move a aba no eixo
    // vertical, podendo cortar o cabeçalho ao selecionar uma ordenação.
    const inicio = faixa.getBoundingClientRect().left + faixa.clientLeft;
    const fim = inicio + faixa.clientWidth;
    const { left, right } = opcao.getBoundingClientRect();
    if (left < inicio) faixa.scrollLeft += left - inicio;
    else if (right > fim) faixa.scrollLeft += right - fim;
  }, [escolhida]);
  const abrindoCategorias = useRef(false);
  const detalhada = modo === "detailed";
  // O nome diz o que o toque faz (o PRÓXIMO modo); o ícone mostra o modo atual
  // em Pedidos e Clientes e o próximo em Produtos, como já era antes.
  const IconeModo = detalhada ? LayoutGrid : List;
  const proximoModo = produtos
    ? detalhada
      ? "Mostrar em grade"
      : "Mostrar em lista com detalhes"
    : detalhada
      ? "Mostrar compacto"
      : "Mostrar detalhado";

  return (
    <div
      data-barra-de-busca
      className="sticky top-0 z-30 -mx-5 min-h-[117px] shrink-0 space-y-2 border-b border-admin-border bg-admin-bg/95 px-5 py-2 backdrop-blur-md lg:h-[117px] lg:min-h-0"
    >
      <div className="flex items-center gap-2">
        <div className="group relative min-w-0 flex-1">
          <label htmlFor={id} className="sr-only">
            {rotulo}
          </label>
          <DebouncedSearchInput
            limpavel
            id={id}
            name={name}
            placeholder={placeholder}
            value={value}
            onChange={onChange}
            onTyping={onTyping}
            delay={300}
            className="h-12 w-full rounded-2xl border-admin-border bg-admin-raised pl-10 text-sm text-white placeholder:text-zinc-400 focus-visible:ring-2 focus-visible:ring-sky-300 dark:bg-admin-raised"
          />
          <span
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center"
            aria-hidden="true"
          >
            {carregando ? (
              <Loader2 className="size-5 animate-spin text-sky-300" />
            ) : (
              <Search className="size-5 text-zinc-400" />
            )}
          </span>
        </div>
        <button
          type="button"
          aria-label={proximoModo}
          title={proximoModo}
          onClick={() => onMudarModo(detalhada ? "compact" : "detailed")}
          className={cn(
            BOTAO,
            "size-[48px] shrink-0 rounded-2xl p-0 text-sky-300",
          )}
        >
          <IconeModo aria-hidden="true" className="size-5" />
          {(produtos || rotulosDesktop) && (
            <span
              data-catalogo-rotulo-botao={produtos ? "" : undefined}
              data-busca-rotulo={rotulosDesktop ? "" : undefined}
              aria-hidden="true"
              className="hidden"
            >
              {produtos
                ? detalhada
                  ? "Ver cartões"
                  : "Ver detalhes"
                : proximoModo}
            </span>
          )}
        </button>
        <button
          ref={botaoFiltros}
          type="button"
          aria-label={nomeFiltros}
          title={nomeFiltros}
          aria-haspopup="dialog"
          aria-expanded={filtrosAbertos ?? aberta}
          onClick={() => {
            abrindoCategorias.current = false;
            if (onAbrirFiltros) onAbrirFiltros();
            else setAberta(true);
          }}
          className={cn(BOTAO, "relative size-[48px] shrink-0 rounded-2xl p-0")}
        >
          <SlidersHorizontal aria-hidden="true" className="size-5" />
          {filtrosAtivos > 0 && (
            <span className="absolute -right-1 -top-1 rounded-full bg-foreground px-1.5 text-[11px] font-bold text-background">
              {filtrosAtivos}
            </span>
          )}
          {(produtos || rotulosDesktop) && (
            <span
              data-catalogo-rotulo-botao={produtos ? "" : undefined}
              data-busca-rotulo={rotulosDesktop ? "" : undefined}
              aria-hidden="true"
              className="hidden"
            >
              {produtos ? "Filtros" : nomeFiltros}
            </span>
          )}
        </button>
      </div>
      <div
        ref={faixaDeOpcoes}
        role="group"
        aria-label={grupo}
        className="custom-scrollbar-hidden flex h-11 gap-2 overflow-x-auto"
      >
        <OpcoesDaBusca opcoes={opcoes} />
        {children}
      </div>
      {!onAbrirFiltros && (
        <Dialog open={aberta} onOpenChange={setAberta}>
          <DialogContent
            showCloseButton={false}
            data-filtros-produtos={produtos ? "" : undefined}
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (!abrindoCategorias.current) botaoFiltros.current?.focus();
            }}
            className="bottom-0 left-1/2 top-auto z-[80] max-h-[90dvh] max-w-full -translate-x-1/2 translate-y-0 gap-5 overflow-y-auto rounded-b-none rounded-t-[28px] border-admin-border-strong bg-admin-raised p-5 pb-[max(20px,env(safe-area-inset-bottom))] text-zinc-100 data-[state=closed]:slide-out-to-left-1/2 data-[state=open]:slide-in-from-left-1/2 sm:bottom-auto sm:top-1/2 sm:max-w-lg sm:-translate-y-1/2 sm:rounded-[28px] sm:data-[state=closed]:slide-out-to-top-1/2 sm:data-[state=open]:slide-in-from-top-1/2"
          >
            <div className="flex items-center justify-between gap-3">
              <DialogTitle className="text-xl font-bold">Filtros</DialogTitle>
              <button
                type="button"
                aria-label="Fechar filtros"
                onClick={() => setAberta(false)}
                className={cn(BOTAO, "size-11 shrink-0 rounded-2xl p-0")}
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-3 text-sm font-bold text-zinc-100">
                {tituloFiltro}
              </legend>
              <OpcoesDaBusca opcoes={opcoes} folha />
            </fieldset>
            {onGerenciarCategorias && (
              <button
                type="button"
                className={cn(BOTAO, "w-full text-teal-300")}
                onClick={() => {
                  abrindoCategorias.current = true;
                  setAberta(false);
                  onGerenciarCategorias();
                }}
              >
                Gerenciar categorias
              </button>
            )}
            {onLimpar && (
              <button
                type="button"
                onClick={onLimpar}
                className={`${BOTAO} w-full`}
              >
                Limpar tudo
              </button>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
