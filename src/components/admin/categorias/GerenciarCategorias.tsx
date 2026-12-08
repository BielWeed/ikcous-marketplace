import "./gerenciar-categorias-desktop.css";

import { FolhaDoPainel } from "@/components/admin/primitivos/FolhaDoPainel";
import { useCategories } from "@/hooks/useCategories";
import { useIconesPeloNome } from "@/hooks/useIconesPeloNome";
import { useUsoDasCategorias } from "@/hooks/useUsoDasCategorias";
import {
  type CategoriaComUso,
  ErroDeCategoria,
  LIMITE_DO_NOME_DA_CATEGORIA,
  avisoDosExcluidosAoApagar,
  categoriaEmUso,
  descreverUso,
  descreverUsoQueImpede,
  erroDoNomeReservado,
  fraseDoRenome,
  mensagemDaFalhaDeCategoria,
} from "@/lib/gestao-de-categorias";
import {
  type ChaveDeIcone,
  IconeDaCategoria,
  iconeDaCategoria,
} from "@/lib/icones-de-categoria";
import {
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import type { Category } from "@/types";
import { Eye, EyeOff, Layers, Pencil, Trash2 } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { type EscolhaDeIcone, SeletorDeIcone } from "./SeletorDeIcone";

// Gerenciar categorias (migration 20261237000000). A lojista só conseguia CRIAR
// categoria; renomear e apagar não existiam porque a categoria do produto é
// guardada pelo NOME (texto) em quatro lugares, e trocar só a linha deixava o
// produto sumido da vitrine, o banner apontando para página vazia e a regra de
// "sem troca" da devolução apontando para um nome que não existe.
//
// Esta tela NÃO decide nada disso: renomear e apagar são portas do banco
// (`renomear_categoria`, `apagar_categoria_vazia`), que trocam os quatro lugares
// numa transação e recusam o que deixaria órfão. A tela mostra o que o servidor
// contou (`categorias_com_uso`) e só habilita "Apagar" quando a conta é zero; se
// o banco recusar mesmo assim, o motivo dele aparece na própria linha. Produto
// EXCLUÍDO não entra na conta (migration 20261650000000): ele fica com o nome
// da categoria no histórico de vendas, e a confirmação de apagar diz isso.

// As telas que guardam o NOME da categoria (o filtro lembrado da lista de
// produtos, o campo do formulário aberto) são avisadas por
// `src/lib/avisos-de-categoria.ts`, que o hook de categorias publica depois de
// cada mudança que o banco aceitou: não depende de onde esta folha foi aberta.

interface GerenciarCategoriasProps {
  readonly aberta: boolean;
  readonly onFechar: () => void;
}

// Releitura da lista depois de uma ação que JÁ deu certo: se a rede pendurar
// aqui, a tela solta os botões mesmo assim (a frase de sucesso já está na tela).
const PRAZO_DA_RELEITURA_MS = 15_000;

const BOTAO =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-solid px-3.5 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";
const BOTAO_NEUTRO = `${BOTAO} border-admin-border-strong bg-admin-raised text-foreground hover:bg-admin-hover`;
const BOTAO_PRIMARIO = `${BOTAO} border-foreground bg-foreground text-background hover:opacity-90`;
const BOTAO_PERIGO = `${BOTAO} border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20`;

// Esconder a categoria tira o nome do filtro da vitrine, e o banner que aponta
// para ela passa a abrir "Todas" sem aviso (`categoriaValidaDaHome`). Não
// bloqueia: só conta à lojista, na mesma frase, o que acontece com o banner.
function avisoDoBannerEscondido(banners: number): string {
  if (banners <= 0) return "";
  return banners === 1
    ? " Atenção: 1 banner aponta para ela e vai abrir a vitrine completa em “Todas”. Troque o link no painel de banners."
    : ` Atenção: ${banners} banners apontam para ela e vão abrir a vitrine completa em “Todas”. Troque o link no painel de banners.`;
}

export function GerenciarCategorias({
  aberta,
  onFechar,
}: Readonly<GerenciarCategoriasProps>) {
  return (
    <FolhaDoPainel
      aberta={aberta}
      onFechar={onFechar}
      titulo="Gerenciar categorias"
      icone={Layers}
    >
      {/* O conteúdo só existe com a folha aberta: nada é pedido ao servidor antes. */}
      <ConteudoDaGestao />
    </FolhaDoPainel>
  );
}

const SEM_CATEGORIAS: readonly Category[] = [];

function ConteudoDaGestao() {
  const { usos, carregando, erro, recarregar } = useUsoDasCategorias();
  const {
    categories = SEM_CATEGORIAS,
    renameCategory,
    deleteCategory,
    setCategoryActive,
    updateCategory,
  } = useCategories();

  // Lookup O(1) no render de listas grandes (ex.: 300 categorias).
  const categoriasPorId = useMemo(() => {
    const mapa = new Map<string, Category>();
    for (const item of categories) mapa.set(item.id, item);
    return mapa;
  }, [categories]);

  // Sem ícone salvo, a linha mostra o mesmo ícone da vitrine: o do catálogo que combina com o nome.
  const pelosNomes = useIconesPeloNome(categories);
  // Só o id da linha em edição fica no pai; o texto digitado mora isolado na linha,
  // evitando re-renderizar todos os cards e <SeletorDeIcone> a cada tecla.
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [apagando, setApagando] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [falha, setFalha] = useState<{
    readonly id: string;
    readonly mensagem: string;
  } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Duplo toque: uma ação por vez, mesmo antes de o React repintar o botão.
  const emVooRef = useRef(false);

  const [devolverFoco, setDevolverFoco] = useState<string | null>(null);
  useEffect(() => {
    // Só com a tela livre: durante a ação o botão está desabilitado e não recebe foco.
    if (!devolverFoco || ocupado !== null) return;
    document.getElementById(devolverFoco)?.focus();
    setDevolverFoco(null);
  }, [devolverFoco, ocupado]);

  const acoesRef = useRef({
    recarregar,
    renameCategory,
    deleteCategory,
    setCategoryActive,
    updateCategory,
    apagando,
  });
  acoesRef.current = {
    recarregar,
    renameCategory,
    deleteCategory,
    setCategoryActive,
    updateCategory,
    apagando,
  };

  const executar = useCallback(
    async (id: string, acao: () => Promise<string>, depois?: () => void) => {
      if (emVooRef.current) return;
      emVooRef.current = true;
      setOcupado(id);
      setFalha(null);
      setAviso(null);
      try {
        const frase = await acao();
        depois?.();
        setAviso(frase);
        toast.success(frase);
        await aguardarComPrazo(
          acoesRef.current.recarregar(),
          PRAZO_DA_RELEITURA_MS,
          () => erroDeConsultaSemResposta(),
        ).catch(() => {});
      } catch (e) {
        const semResposta = ehConsultaSemResposta(e);
        // Sem resposta: a frase do hook diz que NÃO se sabe se gravou (o texto
        // genérico abaixo diria "nada foi mudado"). O que ela digitou fica na
        // tela, os botões soltam e a lista é relida em segundo plano.
        setFalha({
          id,
          mensagem:
            semResposta || e instanceof ErroDeCategoria
              ? (e as Error).message
              : mensagemDaFalhaDeCategoria(e),
        });
        if (
          acoesRef.current.apagando === id &&
          e instanceof ErroDeCategoria &&
          e.code === "55006"
        ) {
          setApagando(null);
          void acoesRef.current.recarregar();
        } else if (semResposta) {
          void acoesRef.current.recarregar();
        }
      } finally {
        emVooRef.current = false;
        setOcupado(null);
      }
    },
    [],
  );

  const abrirRenome = useCallback((id: string) => {
    setFalha(null);
    setAviso(null);
    setApagando(null);
    setEditandoId(id);
  }, []);

  const cancelarRenome = useCallback((id: string) => {
    setEditandoId(null);
    setFalha(null);
    setDevolverFoco(`renomear-categoria-${id}`);
  }, []);

  const salvarNome = useCallback(
    (c: CategoriaComUso, valor: string) => {
      void executar(
        c.id,
        async () => {
          const r = await acoesRef.current.renameCategory(c.id, valor);
          return fraseDoRenome(r);
        },
        () => {
          setEditandoId(null);
          setDevolverFoco(`renomear-categoria-${c.id}`);
        },
      );
    },
    [executar],
  );

  const abrirApagar = useCallback((id: string) => {
    setFalha(null);
    setAviso(null);
    setEditandoId(null);
    setApagando(id);
  }, []);

  const cancelarApagar = useCallback((id: string) => {
    setApagando(null);
    setFalha(null);
    setDevolverFoco(`apagar-categoria-${id}`);
  }, []);

  const apagar = useCallback(
    (c: CategoriaComUso) => {
      void executar(
        c.id,
        async () => {
          const r = await acoesRef.current.deleteCategory(c.id);
          return `Categoria “${r.nome}” apagada.`;
        },
        () => setApagando(null),
      );
    },
    [executar],
  );

  const alternarVitrine = useCallback(
    (c: CategoriaComUso) => {
      void executar(c.id, async () => {
        await acoesRef.current.setCategoryActive(c.id, !c.ativa);
        return c.ativa
          ? `“${c.nome}” saiu do filtro da vitrine. Os produtos continuam à venda em “Todas”.${avisoDoBannerEscondido(c.banners)}`
          : `“${c.nome}” voltou ao filtro da vitrine.`;
      });
    },
    [executar],
  );

  const escolherIcone = useCallback(
    (c: CategoriaComUso, escolha: EscolhaDeIcone) => {
      void executar(c.id, async () => {
        await acoesRef.current.updateCategory(
          c.id,
          { icone: escolha.icone, iconeForma: escolha.forma },
          true,
        );
        return `Ícone de “${c.nome}” atualizado.`;
      });
    },
    [executar],
  );

  return (
    <div data-gestao-categorias="" className="space-y-4">
      <p className="text-sm text-zinc-400">
        Renomeie, esconda da vitrine ou apague categorias. Ao renomear, os
        produtos, os banners e a regra de devolução dessa categoria acompanham o
        nome novo.
      </p>

      {aviso ? (
        <p
          role="status"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm font-bold text-emerald-300"
        >
          {aviso}
        </p>
      ) : null}

      {erro ? (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          <p>{erro}</p>
          <button
            type="button"
            className={BOTAO_NEUTRO}
            onClick={() => void recarregar()}
          >
            Tentar de novo
          </button>
        </div>
      ) : null}

      {carregando && !usos ? (
        <p className="text-sm text-zinc-500">Carregando as categorias…</p>
      ) : null}

      {usos && usos.length === 0 && !erro ? (
        <p className="text-sm text-zinc-500">
          Nenhuma categoria ainda. Feche esta janela e, no cadastro do produto,
          escolha Nova categoria no campo Categoria.
        </p>
      ) : null}

      <ul data-categorias-grade="" className="space-y-3 lg:space-y-0">
        {(usos ?? []).map((c) => {
          const categoria = categoriasPorId.get(c.id);
          const sugerido = pelosNomes.get(c.nome);
          return (
            <LinhaDeCategoria
              key={c.id}
              c={c}
              nomeParaIcone={categoria?.name ?? c.nome}
              iconeSalvo={categoria?.icone ?? null}
              iconeFormaSalva={categoria?.iconeForma ?? null}
              sugeridoIcone={sugerido?.icone}
              sugeridoForma={sugerido?.forma}
              nestaLinha={ocupado === c.id}
              algumaOcupada={ocupado !== null}
              esteEdita={editandoId === c.id}
              esteApaga={apagando === c.id}
              mensagemDeFalha={falha?.id === c.id ? falha.mensagem : null}
              onAbrirRenome={abrirRenome}
              onCancelarRenome={cancelarRenome}
              onSalvarNome={salvarNome}
              onAbrirApagar={abrirApagar}
              onCancelarApagar={cancelarApagar}
              onApagar={apagar}
              onAlternarVitrine={alternarVitrine}
              onEscolherIcone={escolherIcone}
            />
          );
        })}
      </ul>
    </div>
  );
}

interface LinhaDeCategoriaProps {
  readonly c: CategoriaComUso;
  readonly nomeParaIcone: string;
  readonly iconeSalvo: string | null;
  readonly iconeFormaSalva: string | null;
  readonly sugeridoIcone?: ChaveDeIcone | "etiqueta";
  readonly sugeridoForma?: string | null;
  readonly nestaLinha: boolean;
  readonly algumaOcupada: boolean;
  readonly esteEdita: boolean;
  readonly esteApaga: boolean;
  readonly mensagemDeFalha: string | null;
  readonly onAbrirRenome: (id: string) => void;
  readonly onCancelarRenome: (id: string) => void;
  readonly onSalvarNome: (c: CategoriaComUso, valor: string) => void;
  readonly onAbrirApagar: (id: string) => void;
  readonly onCancelarApagar: (id: string) => void;
  readonly onApagar: (c: CategoriaComUso) => void;
  readonly onAlternarVitrine: (c: CategoriaComUso) => void;
  readonly onEscolherIcone: (
    c: CategoriaComUso,
    escolha: EscolhaDeIcone,
  ) => void;
}

const LinhaDeCategoria = memo(function LinhaDeCategoria({
  c,
  nomeParaIcone,
  iconeSalvo,
  iconeFormaSalva,
  sugeridoIcone,
  sugeridoForma,
  nestaLinha,
  algumaOcupada,
  esteEdita,
  esteApaga,
  mensagemDeFalha,
  onAbrirRenome,
  onCancelarRenome,
  onSalvarNome,
  onAbrirApagar,
  onCancelarApagar,
  onApagar,
  onAlternarVitrine,
  onEscolherIcone,
}: LinhaDeCategoriaProps) {
  const [valor, setValor] = useState(c.nome);

  // Foco do teclado: o botão que a lojista apertou some quando o campo (ou a
  // confirmação) aparece, e o foco ia junto. Ao abrir, o foco vai para o campo de
  // nome (ou para "Manter", o lado seguro da confirmação); ao fechar, volta para
  // o botão que abriu.
  const campoDoNomeRef = useRef<HTMLInputElement | null>(null);
  const manterRef = useRef<HTMLButtonElement | null>(null);
  const ocupadoAntesRef = useRef(false);

  useEffect(() => {
    if (esteEdita) campoDoNomeRef.current?.focus();
  }, [esteEdita]);
  useEffect(() => {
    // Se a gravação terminou e o mesmo editor ficou aberto, o nome voltou a
    // aceitar correção. Desabilitar o campo durante o envio tirou seu foco.
    if (esteEdita && ocupadoAntesRef.current && !nestaLinha) {
      campoDoNomeRef.current?.focus();
    }
    ocupadoAntesRef.current = esteEdita && nestaLinha;
  }, [esteEdita, nestaLinha]);
  useEffect(() => {
    if (esteApaga) manterRef.current?.focus();
  }, [esteApaga]);

  const gravado = useMemo(
    () => ({ icone: iconeSalvo, forma: iconeFormaSalva }),
    [iconeSalvo, iconeFormaSalva],
  );
  const aoEscolher = useCallback(
    (escolha: EscolhaDeIcone) => onEscolherIcone(c, escolha),
    [c, onEscolherIcone],
  );

  const uso = descreverUso(c);
  const usoQueImpede = descreverUsoQueImpede(c);
  const emUso = categoriaEmUso(c);
  const avisoDosExcluidos = avisoDosExcluidosAoApagar(c.produtosExcluidos);
  const nomeIgual = esteEdita && valor === c.nome;
  const nomeReservado = esteEdita ? erroDoNomeReservado(valor) : null;

  return (
    <li
      data-categoria-em-contexto={esteEdita || esteApaga ? "" : undefined}
      className="space-y-3 rounded-2xl border border-admin-border bg-zinc-950/60 p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <IconeDaCategoria
          icone={
            (iconeSalvo ? undefined : sugeridoIcone) ??
            iconeDaCategoria({ name: nomeParaIcone, icone: iconeSalvo })
          }
          forma={iconeFormaSalva ?? (iconeSalvo ? null : sugeridoForma)}
          className="size-6 shrink-0 text-zinc-300"
        />
        <span className="min-w-0 break-words text-base font-black text-white">
          {c.nome}
        </span>
        {c.ativa ? null : (
          <span className="rounded-md border border-admin-border-strong px-2 py-0.5 text-xs font-bold text-muted-foreground">
            Escondida da vitrine
          </span>
        )}
      </div>
      <p className="text-xs text-zinc-500">
        {usoQueImpede
          ? `Em uso: ${usoQueImpede}.`
          : "Sem nenhum produto, banner ou regra."}
      </p>

      <SeletorDeIcone
        nomeDaCategoria={c.nome}
        nomeParaSugerir={esteEdita ? valor : c.nome}
        gravado={gravado}
        desabilitado={algumaOcupada}
        aoEscolher={aoEscolher}
      />

      {esteEdita ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nomeIgual && !nomeReservado && valor.trim() !== "")
              onSalvarNome(c, valor);
          }}
        >
          <label
            htmlFor={`nome-da-categoria-${c.id}`}
            className="block text-xs font-bold text-muted-foreground"
          >
            Novo nome
          </label>
          <input
            id={`nome-da-categoria-${c.id}`}
            ref={campoDoNomeRef}
            aria-invalid={nomeReservado ? true : undefined}
            aria-describedby={
              nomeReservado ? `nome-reservado-${c.id}` : undefined
            }
            type="text"
            value={valor}
            disabled={nestaLinha}
            maxLength={LIMITE_DO_NOME_DA_CATEGORIA}
            onChange={(e) => setValor(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-admin-border bg-zinc-950 px-4 text-sm font-bold text-white focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
          />
          {nomeReservado ? (
            <p
              id={`nome-reservado-${c.id}`}
              role="alert"
              className="text-xs font-bold text-amber-300"
            >
              {nomeReservado}
            </p>
          ) : null}
          {uso ? (
            <p className="text-xs text-zinc-500">
              Vão acompanhar o nome novo: {uso}.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={
                nestaLinha ||
                nomeIgual ||
                valor.trim() === "" ||
                nomeReservado !== null
              }
              className={BOTAO_PRIMARIO}
            >
              {nestaLinha ? "Salvando…" : "Salvar nome"}
            </button>
            <button
              type="button"
              disabled={nestaLinha}
              className={BOTAO_NEUTRO}
              onClick={() => onCancelarRenome(c.id)}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {esteApaga ? (
        <div className="space-y-2">
          <p className="text-sm font-bold text-red-200">
            Apagar “{c.nome}”? Não dá para desfazer.
          </p>
          {avisoDosExcluidos ? (
            <p className="text-sm text-zinc-400">{avisoDosExcluidos}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={nestaLinha}
              className={BOTAO_PERIGO}
              onClick={() => onApagar(c)}
            >
              {nestaLinha ? "Apagando…" : "Apagar de vez"}
            </button>
            <button
              type="button"
              ref={manterRef}
              disabled={nestaLinha}
              className={BOTAO_NEUTRO}
              onClick={() => onCancelarApagar(c.id)}
            >
              Manter
            </button>
          </div>
        </div>
      ) : null}

      {mensagemDeFalha ? (
        <p
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          {mensagemDeFalha}
        </p>
      ) : null}

      {esteEdita || esteApaga ? null : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            id={`renomear-categoria-${c.id}`}
            aria-label={`Renomear ${c.nome}`}
            disabled={algumaOcupada}
            className={BOTAO_NEUTRO}
            onClick={() => {
              setValor(c.nome);
              onAbrirRenome(c.id);
            }}
          >
            <Pencil aria-hidden="true" className="size-4" />
            Renomear
          </button>
          <button
            type="button"
            aria-label={
              c.ativa
                ? `Esconder ${c.nome} da vitrine`
                : `Mostrar ${c.nome} na vitrine`
            }
            disabled={algumaOcupada}
            className={BOTAO_NEUTRO}
            onClick={() => onAlternarVitrine(c)}
          >
            {c.ativa ? (
              <EyeOff aria-hidden="true" className="size-4" />
            ) : (
              <Eye aria-hidden="true" className="size-4" />
            )}
            {c.ativa ? "Esconder" : "Mostrar"}
          </button>
          <button
            type="button"
            id={`apagar-categoria-${c.id}`}
            aria-label={`Apagar ${c.nome}`}
            disabled={algumaOcupada || emUso}
            title={
              emUso
                ? "Só dá para apagar categoria sem produto, banner nem regra de devolução."
                : undefined
            }
            className={BOTAO_PERIGO}
            onClick={() => onAbrirApagar(c.id)}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Apagar
          </button>
        </div>
      )}
      {emUso && !esteEdita && !esteApaga ? (
        <p className="text-xs text-zinc-600">
          Para apagar: mude os produtos para outra categoria, troque o link do
          banner e tire a categoria da regra de devolução. Se só quer tirá-la da
          loja, use Esconder.
          {c.banners > 0
            ? ` ${c.banners === 1 ? "Esconder faz o banner dela abrir" : "Esconder faz os banners dela abrirem"} a vitrine completa em “Todas”: troque o link no painel de banners antes.`
            : ""}
        </p>
      ) : null}
    </li>
  );
});
