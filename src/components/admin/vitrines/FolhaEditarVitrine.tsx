import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { OPCOES_MAX_ITENS_CARROSSEL } from "@/config/carrossel";
import { useCarenciaDeToque } from "@/hooks/useCarenciaDeToque";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { normalizarParaBusca } from "@/lib/normalizar-para-busca";
import { cn, formatCurrency } from "@/lib/utils";
import type { Product } from "@/types";
import { Hand, Search, Sparkles, Tag, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { FolhaInferior } from "./FolhaInferior";
import {
  QUANTIDADE_PADRAO,
  type SecaoDaHome,
  tipoDaVitrine,
  tituloExibido,
} from "./tipos";

/**
 * Espera além de `MS_DA_SAIDA` (220 ms) de `useArrastarParaFechar` antes de
 * destravar `descartandoRef` após `pointerup`, garantindo que arrasto longo não
 * reative `onFlush`/`onBlur` antes de `aoFechar` rodar.
 */
const ATRASO_DESTRAVE_POS_GESTO_MS = 260;

/**
 * O painel de UMA vitrine: nome, quantidade e escolha dos produtos no mesmo
 * lugar. Não grava nada sozinho — cada mudança sobe pelo callback e quem
 * grava é a tela, pelo mesmo caminho de sempre.
 *
 * O nome grava ao sair do campo, e clicar em "Concluir" já tira o foco dele.
 * O texto só existe no campo, então fechar o painel sem a gravação confirmada
 * o jogaria fora: "Concluir" espera a gravação e só fecha se ela foi
 * confirmada. Se falhou, o painel fica aberto com o texto digitado e o botão
 * tenta de novo o mesmo nome. Fechar (X, véu, Esc) segue descartando.
 */
export function FolhaEditarVitrine({
  secao,
  posicao,
  produtos,
  idsEmExibicao,
  aoFechar,
  aoRestaurarFoco,
  aoRenomear,
  aoMudarQuantidade,
  aoAlternarProduto,
  aoVoltarAoAutomatico,
  aoEscolherManualmente,
  aoPedirExclusao,
  aberta: emCena = true,
  travado = false,
}: {
  readonly secao: SecaoDaHome;
  readonly posicao: number;
  readonly produtos: readonly Product[];
  /** Ids que aparecem hoje na loja: os escolhidos, ou os do modo automático. */
  readonly idsEmExibicao: readonly string[];
  readonly aoFechar: () => void;
  readonly aoRestaurarFoco?: (evento: Event) => void;
  /** Devolve `true` quando o nome já está gravado (ou nada mudou). */
  readonly aoRenomear: (titulo: string) => Promise<boolean>;
  readonly aoMudarQuantidade: (quantidade: number) => void;
  readonly aoAlternarProduto: (idDoProduto: string) => void;
  readonly aoVoltarAoAutomatico: () => void;
  readonly aoEscolherManualmente: () => void;
  /** Só existe para vitrine personalizada (as de fábrica não se excluem). */
  readonly aoPedirExclusao?: () => void;
  /** `false` = saindo: segue montada só até a animação de saída terminar. */
  readonly aberta?: boolean;
  /** Outra gravação de vitrines corre: os toques ficariam sem efeito. */
  readonly travado?: boolean;
}) {
  const [busca, setBusca] = useState("");
  const [limite, setLimite] = useState(60);
  const manual = (secao.productIds?.length ?? 0) > 0;
  const maximo = secao.maxItems ?? QUANTIDADE_PADRAO;
  const { rotulo } = tipoDaVitrine(secao);

  const produtosNormalizados = useMemo(
    () =>
      produtos.map((produto) => ({
        produto,
        nomeNorm: normalizarParaBusca(produto.name),
        catNorm: normalizarParaBusca(produto.category),
      })),
    [produtos],
  );

  const posicaoPorId = useMemo(() => {
    const mapa = new Map<string, number>();
    idsEmExibicao.forEach((id, indice) => {
      if (!mapa.has(id)) mapa.set(id, indice);
    });
    return mapa;
  }, [idsEmExibicao]);

  // Escolhidos primeiro, na ordem em que aparecem na loja; depois o resto.
  // A busca ignora acento e espaços extras ("camiseta  azul" acha "Camiseta Azul").
  const lista = useMemo(() => {
    let candidatos: readonly Product[];
    if (busca.trim()) {
      const q = normalizarParaBusca(busca);
      const filtrados: Product[] = [];
      for (const item of produtosNormalizados) {
        if (item.nomeNorm.includes(q) || item.catNorm.includes(q)) {
          filtrados.push(item.produto);
        }
      }
      candidatos = filtrados;
    } else {
      candidatos = produtos;
    }
    const porId = new Map(candidatos.map((p) => [p.id, p]));
    const escolhidos: Product[] = [];
    for (const id of idsEmExibicao) {
      const p = porId.get(id);
      if (p) escolhidos.push(p);
    }
    const restantes: Product[] = [];
    for (const p of candidatos) {
      if (!posicaoPorId.has(p.id)) restantes.push(p);
    }
    return [...escolhidos, ...restantes];
  }, [produtos, produtosNormalizados, busca, idsEmExibicao, posicaoPorId]);

  // A folha nasce sob o dedo que tocou no cartão, e marcar um produto troca as
  // linhas de lugar: o 2º toque de um toque duplo não grava.
  const toqueCedoNaFolha = useCarenciaDeToque(emCena);
  const toqueCedoNaLista = useCarenciaDeToque(
    `${emCena}|${idsEmExibicao.join()}`,
  );

  const idDoCampoDeNome = `vitrine-title-${secao.id}`;

  // Último nome que subiu e ainda não foi confirmado (`null` = nada a perder).
  const nomePendente = useRef<string | null>(null);
  // A gravação do nome em andamento (a do blur ou a de uma nova tentativa).
  const gravandoNome = useRef<Promise<boolean> | null>(null);
  // Resultado da última gravação já terminada que nenhum "Concluir" usou ainda:
  // o toque que vem junto da perda de foco usa ESTE resultado, em vez de gravar
  // (e avisar) uma segunda vez. Só o toque seguinte tenta de novo.
  const resultadoSemUso = useRef<boolean | null>(null);
  const [falhouNome, setFalhouNome] = useState(false);
  const [tituloAnterior, setTituloAnterior] = useState(secao.title);
  if (tituloAnterior !== secao.title) {
    setTituloAnterior(secao.title);
    setFalhouNome(false);
  }
  const tituloAnteriorRef = useRef(secao.title);
  useEffect(() => {
    if (tituloAnteriorRef.current === secao.title) return;
    tituloAnteriorRef.current = secao.title;
    nomePendente.current = null;
    resultadoSemUso.current = null;
  }, [secao.title]);

  // Muda quando o nome fica vazio: o campo volta a mostrar o nome gravado.
  const [chaveDoCampo, setChaveDoCampo] = useState(0);
  const [salvando, setSalvando] = useState(false);
  const aberta = useRef(true);
  const emCenaRef = useRef(emCena);
  const descartandoRef = useRef(!emCena);
  const rascunhoIgnoradoRef = useRef<string | null>(null);
  const timerDestraveRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    emCenaRef.current = emCena;
    descartandoRef.current = !emCena;
    if (!emCena && timerDestraveRef.current !== null) {
      window.clearTimeout(timerDestraveRef.current);
      timerDestraveRef.current = null;
    }
  }, [emCena]);
  useEffect(() => {
    if (!emCena) return;
    const limparTimerDestrave = () => {
      if (timerDestraveRef.current !== null) {
        window.clearTimeout(timerDestraveRef.current);
        timerDestraveRef.current = null;
      }
    };
    const aoPressionar = (evento: Event) => {
      const alvo = evento.target;
      if (!(alvo instanceof Element)) return;
      if (
        alvo.closest(
          '[data-folha-inferior] [aria-label="Fechar"], [data-folha-inferior] [data-testid="folha-alca"], [data-slot="sheet-overlay"]',
        )
      ) {
        limparTimerDestrave();
        descartandoRef.current = true;
      } else if (alvo.closest("[data-folha-inferior]")) {
        limparTimerDestrave();
        descartandoRef.current = false;
      }
    };
    const aoSoltar = () => {
      if (!descartandoRef.current) return;
      limparTimerDestrave();
      timerDestraveRef.current = window.setTimeout(() => {
        timerDestraveRef.current = null;
        if (aberta.current && emCenaRef.current) {
          descartandoRef.current = false;
        }
      }, ATRASO_DESTRAVE_POS_GESTO_MS);
    };
    const aoCancelar = () => {
      limparTimerDestrave();
      if (aberta.current && emCenaRef.current) {
        descartandoRef.current = false;
      }
    };
    document.addEventListener("pointerdown", aoPressionar, true);
    document.addEventListener("mousedown", aoPressionar, true);
    window.addEventListener("pointerup", aoSoltar, true);
    window.addEventListener("mouseup", aoSoltar, true);
    window.addEventListener("pointercancel", aoCancelar, true);
    return () => {
      limparTimerDestrave();
      document.removeEventListener("pointerdown", aoPressionar, true);
      document.removeEventListener("mousedown", aoPressionar, true);
      window.removeEventListener("pointerup", aoSoltar, true);
      window.removeEventListener("mouseup", aoSoltar, true);
      window.removeEventListener("pointercancel", aoCancelar, true);
    };
  }, [emCena]);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);

  const fecharDescartando = () => {
    if (timerDestraveRef.current !== null) {
      window.clearTimeout(timerDestraveRef.current);
      timerDestraveRef.current = null;
    }
    descartandoRef.current = true;
    aoFechar();
  };

  const gravarNome = (titulo: string): Promise<boolean> => {
    nomePendente.current = titulo;
    const gravacao = aoRenomear(titulo).then(
      (salvou) => salvou,
      () => false,
    );
    gravandoNome.current = gravacao;
    void gravacao.then((salvou) => {
      if (gravandoNome.current !== gravacao) return; // já existe uma mais nova
      gravandoNome.current = null;
      resultadoSemUso.current = salvou;
      if (salvou) nomePendente.current = null;
      if (aberta.current) setFalhouNome(!salvou);
    });
    return gravacao;
  };

  const concluir = async () => {
    if (!emCena) return;
    if (timerDestraveRef.current !== null) {
      window.clearTimeout(timerDestraveRef.current);
      timerDestraveRef.current = null;
    }
    descartandoRef.current = false;
    const campo = document.getElementById(
      idDoCampoDeNome,
    ) as HTMLInputElement | null;
    const rascunhoIgnorado = rascunhoIgnoradoRef.current;
    rascunhoIgnoradoRef.current = null;

    const valorVisivel = campo?.value;
    const temRascunhoPendente =
      rascunhoIgnorado !== null ||
      (gravandoNome.current === null &&
        resultadoSemUso.current === null &&
        nomePendente.current === null &&
        valorVisivel !== undefined &&
        valorVisivel !== (secao.title || ""));

    if (temRascunhoPendente) {
      const textoNoCampo = valorVisivel ?? rascunhoIgnorado ?? "";
      if (!nomeTemConteudoVisivel(textoNoCampo)) {
        nomePendente.current = null;
        resultadoSemUso.current = null;
        setFalhouNome(false);
        toast.error("Informe um título para a vitrine");
        setChaveDoCampo((chave) => chave + 1);
        return;
      }
    }

    // Em andamento (o blur do clique acabou de disparar): espera essa mesma.
    // Já terminada e ainda não usada: vale o resultado dela. Senão, se sobrou
    // um nome por gravar, é um toque seguinte: tenta outra vez.
    let salvou = true;
    setSalvando(true);
    try {
      const valorParaSalvar = valorVisivel ?? rascunhoIgnorado;
      if (
        temRascunhoPendente &&
        valorParaSalvar !== null &&
        valorParaSalvar !== undefined &&
        valorParaSalvar !== nomePendente.current
      ) {
        if (valorParaSalvar === (secao.title || "")) {
          nomePendente.current = null;
          resultadoSemUso.current = null;
          if (aberta.current) setFalhouNome(false);
        } else {
          resultadoSemUso.current = null;
          salvou = await gravarNome(valorParaSalvar);
        }
      } else if (gravandoNome.current) {
        salvou = await gravandoNome.current;
      } else if (resultadoSemUso.current !== null) {
        salvou = resultadoSemUso.current;
      } else if (nomePendente.current !== null) {
        salvou = await gravarNome(nomePendente.current);
      }
      resultadoSemUso.current = null;
    } finally {
      if (aberta.current) setSalvando(false);
    }
    // Só fecha se não surgiu um nome MAIS NOVO durante a espera (gravação em
    // andamento ou texto ainda por gravar): senão ele se perderia. Fica aberta
    // e o toque seguinte resolve.
    const haNomeMaisNovo =
      gravandoNome.current !== null || nomePendente.current !== null;
    if (salvou && !haNomeMaisNovo && aberta.current) aoFechar();
  };

  return (
    <FolhaInferior
      titulo="Editar vitrine"
      descricao={
        <>
          <span data-ajuste-vitrine-descricao-movel="">
            {secao.active
              ? `${rotulo} · ${posicao}ª da lista`
              : `${rotulo} · oculta da loja`}
          </span>
          <span data-ajuste-so-desktop="">
            {tituloExibido(secao)} · posição {posicao}
            {secao.active ? "" : " · oculta da loja"}
          </span>
        </>
      }
      aoFechar={fecharDescartando}
      aoRestaurarFoco={aoRestaurarFoco}
      aberta={emCena}
      rodape={
        <>
          {aoPedirExclusao ? (
            <button
              type="button"
              disabled={travado || salvando}
              onClick={aoPedirExclusao}
              className="flex h-12 items-center gap-2 rounded-[14px] bg-rose-500/10 px-4 text-sm font-semibold text-rose-400 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="size-4" />
              Excluir
            </button>
          ) : null}
          <button
            type="button"
            onClick={concluir}
            disabled={salvando}
            className="h-12 flex-1 rounded-[14px] bg-foreground text-[15px] font-extrabold text-background transition-colors hover:opacity-90 active:scale-[0.99] disabled:opacity-60"
          >
            {salvando ? "Salvando…" : "Concluir"}
          </button>
        </>
      }
    >
      <section data-ajuste-vitrine-configuracao="">
        <h2 data-ajuste-so-desktop="">Configuração</h2>
        <label
          htmlFor={idDoCampoDeNome}
          className="mb-1.5 mt-3 block px-0.5 text-xs font-semibold text-zinc-400"
        >
          Nome que o cliente vê
        </label>
        <LocalBufferedInput
          key={chaveDoCampo}
          id={idDoCampoDeNome}
          name="title"
          value={secao.title || ""}
          // Somente leitura (e não desabilitado) enquanto "Concluir" espera: o
          // campo não desmonta nem perde o foco/valor, mas nada novo entra numa
          // janela em que a folha está prestes a fechar.
          readOnly={salvando}
          // Nome vazio nunca sobe (apagar para digitar outro é normal); ao sair
          // do campo vazio, avisa e devolve o nome que já estava gravado.
          onFocus={() => {
            if (emCenaRef.current) descartandoRef.current = false;
          }}
          onInput={() => {
            if (!emCenaRef.current) return;
            descartandoRef.current = false;
            rascunhoIgnoradoRef.current = null;
          }}
          onKeyDownCapture={() => {
            if (!emCenaRef.current) return;
            descartandoRef.current = false;
            rascunhoIgnoradoRef.current = null;
          }}
          onKeyDown={() => {
            if (!emCenaRef.current) return;
            descartandoRef.current = false;
            rascunhoIgnoradoRef.current = null;
          }}
          onFlush={(titulo) => {
            if (!emCena || descartandoRef.current) {
              if (emCena) rascunhoIgnoradoRef.current = titulo;
              return;
            }
            rascunhoIgnoradoRef.current = null;
            if (nomeTemConteudoVisivel(titulo)) void gravarNome(titulo);
          }}
          onBlur={(evento) => {
            if (!emCena || descartandoRef.current) return;
            if (nomeTemConteudoVisivel(evento.target.value)) return;
            nomePendente.current = null;
            resultadoSemUso.current = null;
            setFalhouNome(false);
            toast.error("Informe um título para a vitrine");
            setChaveDoCampo((chave) => chave + 1);
          }}
          placeholder="Título da vitrine"
          useShadcn={true}
          className="h-12 rounded-[14px] border-admin-border bg-zinc-900 px-3.5 text-[15px] font-semibold text-white placeholder:text-zinc-600 focus-visible:border-admin-gold focus-visible:ring-admin-gold/20"
        />
        {falhouNome ? (
          <p role="alert" className="mt-1.5 px-0.5 text-xs text-rose-400">
            Não deu para salvar o nome. Toque em Concluir para tentar de novo,
            ou feche para descartar.
          </p>
        ) : null}

        <p className="mb-1.5 mt-4 px-0.5 text-xs font-semibold text-zinc-400">
          Quantos produtos mostrar
        </p>
        <fieldset
          aria-label="Quantos produtos mostrar"
          className="grid auto-cols-fr grid-flow-col gap-1 rounded-[14px] border border-admin-border bg-zinc-900 p-0.5"
        >
          {OPCOES_MAX_ITENS_CARROSSEL.map((quantidade) => (
            <button
              key={quantidade}
              type="button"
              aria-pressed={maximo === quantidade}
              disabled={travado}
              onClick={(evento) => {
                if (!toqueCedoNaFolha(evento)) aoMudarQuantidade(quantidade);
              }}
              className={cn(
                "min-h-11 rounded-[11px] text-[13px] font-semibold transition-colors",
                maximo === quantidade
                  ? "bg-zinc-50 font-bold text-zinc-950"
                  : "text-zinc-400 hover:text-white",
              )}
            >
              {quantidade}
            </button>
          ))}
        </fieldset>

        <p className="mb-1.5 mt-4 px-0.5 text-xs font-semibold text-zinc-400">
          Quais produtos
        </p>
        <fieldset
          aria-label="Quais produtos"
          className="grid auto-cols-fr grid-flow-col gap-1 rounded-[14px] border border-admin-border bg-zinc-900 p-0.5"
        >
          <button
            type="button"
            aria-pressed={!manual}
            disabled={travado}
            onClick={(evento) => {
              if (!toqueCedoNaFolha(evento)) aoVoltarAoAutomatico();
            }}
            className={cn(
              "flex min-h-11 items-center justify-center gap-1.5 rounded-[11px] text-[13px] font-semibold transition-colors",
              !manual
                ? "bg-zinc-50 font-bold text-zinc-950"
                : "text-zinc-400 hover:text-white",
            )}
          >
            <Sparkles className="size-3.5" />
            Automático
          </button>
          <button
            type="button"
            aria-pressed={manual}
            disabled={travado}
            onClick={(evento) => {
              if (!toqueCedoNaFolha(evento)) aoEscolherManualmente();
            }}
            className={cn(
              "flex min-h-11 items-center justify-center gap-1.5 rounded-[11px] text-[13px] font-semibold transition-colors",
              manual
                ? "bg-zinc-50 font-bold text-zinc-950"
                : "text-zinc-400 hover:text-white",
            )}
          >
            <Hand className="size-3.5" />
            Escolher
          </button>
        </fieldset>
      </section>
      <section data-ajuste-vitrine-produtos="">
        <h2 data-ajuste-so-desktop="">Produtos da vitrine</h2>
        <p className="mt-2 px-0.5 text-xs leading-snug text-zinc-400">
          {manual
            ? 'Aparecem na ordem em que você marcar. "Automático" descarta esta lista e volta a loja a escolher sozinha.'
            : produtos.length === 0
              ? "Sua loja ainda não tem produtos. Quando cadastrar, esta vitrine passa a escolher sozinha."
              : idsEmExibicao.length === 0
                ? "Nenhum produto aparece nesta vitrine agora. Toque em um produto da lista para escolher."
                : "Hoje a loja escolhe sozinha. Toque em um produto para passar a escolher você."}
        </p>

        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={busca}
            onChange={(evento) => {
              setBusca(evento.target.value);
              setLimite(60);
            }}
            placeholder="Buscar por nome ou categoria"
            aria-label="Buscar produto"
            className="h-11 w-full rounded-[14px] border border-admin-border bg-zinc-900 pl-10 pr-9 text-sm font-medium text-white placeholder:text-zinc-600 focus:border-admin-gold focus:outline-none"
          />
          {busca ? (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => {
                setBusca("");
                setLimite(60);
              }}
              className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-zinc-400 hover:text-white"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>

        <div className="mt-1">
          {lista.length === 0 ? (
            // Três casos: catálogo vazio, busca sem resultado e (impossível com
            // produtos e sem busca) nada a dizer.
            produtos.length === 0 ? (
              <p className="py-8 text-center text-sm text-zinc-400">
                Nenhum produto cadastrado ainda. Cadastre o primeiro em
                Produtos.
              </p>
            ) : busca.trim() ? (
              <p className="py-8 text-center text-sm text-zinc-400">
                Nenhum produto encontrado na busca.
              </p>
            ) : null
          ) : (
            lista.slice(0, limite).map((produto) => {
              const posicaoNaVitrine = posicaoPorId.get(produto.id) ?? -1;
              const marcado = posicaoNaVitrine !== -1;
              return (
                <button
                  key={produto.id}
                  type="button"
                  data-produto-id={produto.id}
                  aria-pressed={marcado}
                  // Só uma gravação sai por vez: um toque durante outra seria
                  // descartado em silêncio pela view e não ficaria marcado.
                  disabled={travado}
                  onClick={(evento) => {
                    if (!toqueCedoNaLista(evento))
                      aoAlternarProduto(produto.id);
                  }}
                  className="flex w-full items-center gap-3 border-0 border-b border-solid border-admin-border py-2.5 text-left transition-colors hover:bg-white/[0.02]"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-admin-border bg-zinc-800">
                    {produto.images?.[0] ? (
                      <ImagemComFallback
                        fallback={<Tag className="size-4 text-zinc-600" />}
                        src={produto.images[0]}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                    ) : (
                      <Tag className="size-4 text-zinc-600" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 break-words text-sm font-semibold text-white">
                      {produto.name}
                    </span>
                    <span className="block text-xs tabular-nums text-zinc-400">
                      <span className="font-semibold text-zinc-300">
                        {formatCurrency(produto.price)}
                      </span>
                      {produto.category ? ` · ${produto.category}` : ""}
                    </span>
                    {produto.isActive ? null : (
                      <span className="block text-xs font-semibold text-amber-300">
                        Pausado — não aparece na loja
                      </span>
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-[26px] shrink-0 items-center justify-center rounded-[9px] border-[1.5px] text-xs font-extrabold tabular-nums",
                      marcado
                        ? "border-foreground bg-foreground text-background"
                        : "border-zinc-700 text-transparent",
                    )}
                  >
                    {marcado ? posicaoNaVitrine + 1 : null}
                  </span>
                </button>
              );
            })
          )}
        </div>
        {lista.length > limite ? (
          <div className="mt-3 text-center">
            <p className="text-xs text-zinc-400">
              Mostrando {limite} de {lista.length} — use a busca para achar os
              outros.
            </p>
            <button
              type="button"
              onClick={() => setLimite((atual) => atual + 60)}
              className="mt-2 min-h-11 rounded-xl border border-solid border-admin-border px-4 text-sm font-semibold text-white"
            >
              Mostrar mais
            </button>
          </div>
        ) : null}
      </section>
    </FolhaInferior>
  );
}
