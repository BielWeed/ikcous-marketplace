import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { PerguntaDeDescarte } from "@/components/admin/atendimento/PerguntaDeDescarte";
import {
  type EscolhaDeIcone,
  SeletorDeIcone,
} from "@/components/admin/categorias/SeletorDeIcone";
import { AlcaDaFolha } from "@/components/admin/primitivos/AlcaDaFolha";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useFolhaSobeComOTeclado } from "@/hooks/useFolhaSobeComOTeclado";
import {
  ErroDeCategoria,
  LIMITE_DO_NOME_DA_CATEGORIA,
  avisoDeCategoriaEscondida,
  categoriaParecida,
  erroDoNomeDaCategoria,
} from "@/lib/gestao-de-categorias";
import { ehConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import type { Category } from "@/types";
import { Loader2, X } from "lucide-react";
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

const AVISO_ICONE_NAO_SALVO =
  "Categoria criada, mas o ícone não foi salvo. Escolha o ícone em Organizar categorias.";

const BOTAO =
  "flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-solid px-3 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

/**
 * Folha de baixo "Nova categoria" do formulário de produto (no lugar da janela
 * antiga). Nome + galeria de ícones (a mesma de Gerenciar categorias, já aberta).
 *
 * Só existe montada enquanto está aberta: o formulário a baixa sob demanda
 * (`lazy`) e fechar a desmonta, então nome e ícone escolhidos nascem vazios
 * a cada abertura. `aberta={false}` é a folha SAINDO: o formulário a mantém
 * montada só até a animação de saída terminar (`useConteudoAteASaida`).
 *
 * Fechar (X, Cancelar, Esc e toque fora) com nome ou ícone já escolhidos
 * PERGUNTA antes de descartar (a mesma pergunta da folha de Responder
 * pergunta); sem nada escolhido, fecha direto. Só `aoFechar` fecha de fato.
 *
 * Criar é em dois passos, de propósito:
 *  1. `adicionar` cria a categoria SEM ícone (não grava as colunas de ícone: uma
 *     loja com banco sem elas quebraria na criação);
 *  2. só se a lojista escolheu um ícone, `atualizarIcone` o grava no id DEFINITIVO
 *     devolvido pelo passo 1. Se este passo falha, a categoria já existe: fica
 *     escolhida no formulário e a lojista é avisada (sem tom de erro).
 */
export function FolhaDeNovaCategoria({
  categoriasDaLoja,
  adicionar,
  atualizarIcone,
  aoCriada,
  aoFechar,
  aberta = true,
  solicitarFechamentoRef,
  onTemAlgoParaPerder,
}: {
  /** As categorias que já existem (para avisar nome parecido ANTES de criar). */
  readonly categoriasDaLoja: ReadonlyArray<{
    readonly name: string;
    readonly slug?: string | null;
    /** `false` = escondida da loja (não aparece na escolha do produto). */
    readonly isActive?: boolean;
  }>;
  readonly adicionar: (
    categoria: Omit<Category, "id" | "createdAt" | "slug">,
    silencioso: boolean,
  ) => Promise<{ readonly id: string } | null | undefined>;
  readonly atualizarIcone: (
    id: string,
    icone: { icone: string | null; iconeForma: string | null },
    silencioso: boolean,
  ) => Promise<unknown>;
  /** A categoria existe: o formulário a escolhe (recebe o nome). */
  readonly aoCriada: (nome: string) => void;
  readonly aoFechar: () => void;
  /** `false` = saindo: segue montada só até a animação de saída terminar. */
  readonly aberta?: boolean;
  readonly solicitarFechamentoRef?: Ref<() => boolean>;
  /** O formulário soma isto às alterações não salvas (sair pelo menu avisa). */
  readonly onTemAlgoParaPerder?: (valor: boolean) => void;
}) {
  const [nome, setNome] = useState("");
  const [escolha, setEscolha] = useState<EscolhaDeIcone>({
    icone: null,
    forma: null,
  });
  // "Criar categoria" em andamento: tudo fica desligado e um segundo toque (no
  // mesmo instante, antes de a tela refletir o estado) não cria outra. O `ref`
  // fecha a janela entre o toque e a tela se atualizar.
  const [criando, setCriando] = useState(false);
  const criandoRef = useRef(false);
  // Navegar para fora do formulário também desmonta a folha. A resposta não
  // pode selecionar categoria, fechar outra tela nem avisar depois da saída.
  const montadaRef = useRef(true);
  const avisoPendenteRef = useRef<ReturnType<typeof toast.loading> | null>(
    null,
  );
  useEffect(() => {
    montadaRef.current = true;
    return () => {
      montadaRef.current = false;
      if (avisoPendenteRef.current !== null) {
        toast.dismiss(avisoPendenteRef.current);
        avisoPendenteRef.current = null;
      }
    };
  }, []);

  const nomeLimpo = nome.trim();

  // O que está no campo AGORA: o campo só entrega o texto à folha 150 ms depois
  // de digitar (ou ao sair dele), e Esc/toque fora chegam antes disso.
  const nomeAoVivoRef = useRef("");
  const [perguntandoDescarte, setPerguntandoDescarte] = useState(false);
  const algoDigitado = () =>
    nomeAoVivoRef.current.trim() !== "" ||
    escolha.icone !== null ||
    escolha.forma !== null;
  // A mesma conta, como estado: o campo ainda em digitação já conta.
  const [nomeAoVivoPreenchido, setNomeAoVivoPreenchido] = useState(false);
  const temAlgoParaPerder =
    nomeAoVivoPreenchido || escolha.icone !== null || escolha.forma !== null;
  useEffect(() => {
    if (!aberta || !temAlgoParaPerder || !onTemAlgoParaPerder) return;
    onTemAlgoParaPerder(true);
    return () => onTemAlgoParaPerder(false);
  }, [aberta, temAlgoParaPerder, onTemAlgoParaPerder]);

  const fechar = () => {
    if (criandoRef.current) return true;
    // Com a pergunta já na tela, Esc/toque fora/Voltar = "continuar editando".
    if (perguntandoDescarte) {
      setPerguntandoDescarte(false);
      return true;
    }
    if (algoDigitado()) {
      setPerguntandoDescarte(true);
      return true;
    }
    aoFechar();
    return false;
  };
  useImperativeHandle(solicitarFechamentoRef, () => fechar);

  // O teclado do celular se sobrepõe à página: a folha sobe acima dele e o
  // botão "Criar categoria" não fica escondido ao digitar o nome.
  const estiloDoTeclado = useFolhaSobeComOTeclado(
    "data-folha-de-nova-categoria",
  );

  const criar = async (nomeDigitado = nomeAoVivoRef.current) => {
    const nomeLimpo = nomeDigitado.trim();
    if (criandoRef.current || !nomeLimpo) return;
    // A mesma régua do "renomear": só emoji ou símbolo (sem letra nem número)
    // ou nome acima do limite são recusados antes de chamar o banco.
    const invalido = erroDoNomeDaCategoria(nomeLimpo);
    if (invalido) {
      toast.error(invalido);
      return;
    }
    // O banco tem nome único e endereço único: "Vestuário" e "vestuario"
    // colidem. Avisa ANTES, com o nome da que já existe, em vez do erro
    // genérico depois. A escondida não aparece na escolha do produto: o aviso
    // diz isso e onde mostrá-la, em vez de só "já existe".
    const parecida = categoriaParecida(nomeLimpo, categoriasDaLoja);
    if (parecida) {
      toast.error(
        parecida.isActive === false
          ? avisoDeCategoriaEscondida(parecida.name)
          : `Já existe uma categoria parecida: ${parecida.name}`,
      );
      return;
    }
    criandoRef.current = true;
    setCriando(true);
    const loadingId = toast.loading("Criando categoria...");
    avisoPendenteRef.current = loadingId;
    try {
      const criada = await adicionar(
        { name: nomeLimpo, description: "", isActive: true },
        true,
      );
      if (!montadaRef.current) return;
      aoCriada(nomeLimpo);
      const comIcone = escolha.icone !== null || escolha.forma !== null;
      if (!comIcone) {
        avisoPendenteRef.current = null;
        toast.success("Categoria criada com sucesso!", { id: loadingId });
      } else {
        let iconeSalvo = false;
        try {
          if (criada?.id) {
            await atualizarIcone(
              criada.id,
              { icone: escolha.icone, iconeForma: escolha.forma },
              true,
            );
            iconeSalvo = true;
          }
        } catch {
          // A categoria já existe: só o ícone ficou de fora.
        }
        if (!montadaRef.current) return;
        avisoPendenteRef.current = null;
        if (iconeSalvo) {
          toast.success("Categoria criada com sucesso!", { id: loadingId });
        } else {
          toast.warning(AVISO_ICONE_NAO_SALVO, { id: loadingId });
        }
      }
      aoFechar();
    } catch (e) {
      if (!montadaRef.current) return;
      avisoPendenteRef.current = null;
      toast.error(
        e instanceof ErroDeCategoria || ehConsultaSemResposta(e)
          ? (e as Error).message
          : "Erro ao salvar categoria",
        { id: loadingId },
      );
    } finally {
      criandoRef.current = false;
      if (montadaRef.current) setCriando(false);
    }
  };

  return (
    <Sheet
      open={aberta}
      onOpenChange={(aberta) => {
        if (!aberta) fechar();
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={false}
        // O véu do painel NÃO pode ser `bg-black/50`: nos temas Claro e
        // Confortável a regra gerada troca essa classe pelo fundo opaco do
        // painel e o formulário por trás some. rgb() escapa da troca.
        overlayClassName="bg-[rgb(0_0_0/0.5)]"
        // Ao abrir, o foco vai para a própria folha e NÃO para o campo: o
        // teclado do celular não pode subir por cima da galeria de ícones.
        onOpenAutoFocus={(evento) => {
          evento.preventDefault();
          (evento.currentTarget as HTMLElement | null)?.focus();
        }}
        // Sem botão que a abriu, o foco volta para o campo "Categoria".
        onCloseAutoFocus={(evento) => {
          evento.preventDefault();
          document.getElementById("product-category")?.focus();
        }}
        data-folha-de-nova-categoria=""
        style={estiloDoTeclado}
        className="bottom-[var(--teclado-da-folha,0px)] mx-auto max-h-[min(92dvh,var(--altura-da-folha,92dvh))] w-full gap-0 rounded-t-[28px] border-admin-border bg-admin-bg p-0 text-foreground sm:max-w-xl"
      >
        <div
          inert={perguntandoDescarte}
          className="flex min-h-0 flex-1 flex-col"
        >
          <SheetHeader className="gap-0 px-5 pb-3 pt-0 text-left">
            <AlcaDaFolha
              aoFechar={fechar}
              className="mt-0 h-7 items-center"
              barra="mt-0 bg-muted-foreground/40"
            />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <SheetTitle className="text-[22px] font-bold leading-7 tracking-tight text-foreground">
                  Nova categoria
                </SheetTitle>
                <SheetDescription className="mt-0.5 text-[13px] text-muted-foreground">
                  O ícone é opcional: sem escolher, a loja usa um pelo nome.
                </SheetDescription>
              </div>
              <SheetClose
                aria-label="Fechar"
                disabled={criando}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-admin-raised text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
              >
                <X aria-hidden="true" className="size-5" />
              </SheetClose>
            </div>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">
            <div className="space-y-1.5">
              <label
                htmlFor="cat-name"
                className="ml-1 block text-[13px] font-semibold text-muted-foreground"
              >
                Nome da categoria
              </label>
              <LocalBufferedInput
                id="cat-name"
                name="categoryName"
                type="text"
                delay={150}
                value={nome}
                onFlush={setNome}
                readOnly={criando}
                maxLength={LIMITE_DO_NOME_DA_CATEGORIA}
                autoComplete="off"
                enterKeyHint="done"
                onInput={(e) => {
                  nomeAoVivoRef.current = e.currentTarget.value;
                  setNomeAoVivoPreenchido(e.currentTarget.value.trim() !== "");
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  // O buffer foi descarregado, mas o estado ainda pode ser o
                  // anterior neste evento: use o nome que está no campo.
                  void criar(e.currentTarget.value);
                }}
                className="min-h-11 w-full rounded-xl border border-solid border-admin-border bg-admin-surface px-4 py-3 text-base font-semibold text-foreground placeholder:font-normal placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="Ex.: Vestuário"
              />
            </div>

            <SeletorDeIcone
              modo="direto"
              nomeDaCategoria={nomeLimpo || "nova categoria"}
              nomeParaSugerir={nomeLimpo}
              gravado={{ icone: escolha.icone, forma: escolha.forma }}
              desabilitado={criando}
              aoEscolher={setEscolha}
            />
          </div>

          <SheetFooter className="mt-0 flex-row gap-3 border-t border-admin-border px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3">
            <button
              type="button"
              onClick={fechar}
              disabled={criando}
              className={`${BOTAO} flex-1 border-admin-border-strong bg-admin-raised text-foreground hover:bg-admin-hover`}
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void criar(nomeAoVivoRef.current)}
              disabled={criando}
              // Nome vazio: só `aria-disabled`, sem `disabled`, usando o texto
              // ao vivo (no iPhone tocar no botão não tira o foco do campo nem
              // descarrega o buffer antes do clique).
              aria-disabled={!nomeAoVivoPreenchido}
              className={`${BOTAO} flex-[2] border-foreground bg-foreground text-background hover:opacity-90 aria-disabled:cursor-not-allowed aria-disabled:opacity-40`}
            >
              {criando ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : null}
              Criar categoria
            </button>
          </SheetFooter>
        </div>
        {perguntandoDescarte ? (
          <PerguntaDeDescarte
            aoContinuar={() => setPerguntandoDescarte(false)}
            aoDescartar={aoFechar}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
