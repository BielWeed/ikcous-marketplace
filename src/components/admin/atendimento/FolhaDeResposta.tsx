import {
  AvisoDeProblema,
  BOTAO_NEUTRO,
} from "@/components/admin/atendimento/controles";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import {
  DEITADO_A_FOLHA_ROLA,
  DEITADO_O_CORPO_NAO_ROLA,
  useTecladoJaAbriu,
} from "@/hooks/useFolhaSobeComOTeclado";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { pluralizar } from "@/lib/pluralizar";
import {
  TETO_DA_RESPOSTA_DA_LOJA,
  avisoDoTetoDaRespostaDaLoja,
} from "@/lib/teto-da-resposta-da-loja";
import { cn } from "@/lib/utils";
import { Loader2, Send, X } from "lucide-react";
import { useEffect } from "react";
import { PerguntaDeDescarte } from "./PerguntaDeDescarte";

/**
 * Folha de baixo para responder uma pergunta (desenho aprovado em 22/10/2026).
 *
 * Sobe de baixo no celular; no computador ocupa a largura toda embaixo e o
 * conteúdo fica numa coluna centralizada. O teclado do celular se SOBREPÕE à
 * página: a folha sobe acima dele (`useAlturaDoTeclado`, o mesmo padrão da
 * folha "Abrir caixa" do Financeiro) e, ao focar o campo, ele é trazido à
 * vista — o campo de resposta nunca fica atrás do teclado. Deitado, depois que
 * o teclado abre, a folha inteira rola até fechar (`useTecladoJaAbriu`).
 *
 * Quem decide fechar é SEMPRE `aoFechar` (X, véu, Esc, Descartar, Voltar do
 * celular): ele pergunta antes de jogar fora um texto digitado e devolve
 * `false` quando a folha continua aberta (a pergunta, o envio em andamento).
 */
export function FolhaDeResposta({
  aberta,
  aoFechar,
  cliente,
  produto,
  pergunta,
  resposta,
  editando,
  aoMudarResposta,
  aoPublicar,
  enviando,
  semConexao,
  perguntandoDescarte = false,
  aoContinuarEditando,
  aoDescartar,
}: {
  readonly aberta: boolean;
  readonly aoFechar: () => unknown;
  readonly cliente: string;
  readonly produto: string | undefined;
  readonly pergunta: string;
  readonly resposta: string;
  readonly editando?: boolean;
  readonly aoMudarResposta: (texto: string) => void;
  readonly aoPublicar: () => void;
  readonly enviando: boolean;
  readonly semConexao: boolean;
  readonly perguntandoDescarte?: boolean;
  readonly aoContinuarEditando?: () => void;
  readonly aoDescartar?: () => void;
}) {
  const { altura: teclado, alturaVisivel } = useAlturaDoTeclado();
  // A pergunta de descarte só existe com os DOIS handlers: a mesma condição
  // governa a pergunta na tela, o `inert` do fundo e o que Esc/véu fazem —
  // sem isto, `perguntandoDescarte` sozinho travaria a folha sem pergunta.
  const perguntando =
    perguntandoDescarte && !!aoContinuarEditando && !!aoDescartar;

  // Ao focar o campo, traz ele à vista dentro do corpo que rola (o teclado
  // leva um tempo para abrir: o segundo efeito refaz a rolagem quando a
  // altura dele muda).
  useEffect(() => {
    if (!aberta) return;
    let timer: number | undefined;
    const aoFocar = (evento: FocusEvent) => {
      const alvo = evento.target;
      if (!(alvo instanceof HTMLElement) || alvo.tagName !== "TEXTAREA") return;
      if (!alvo.closest("[data-folha-de-resposta]")) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(
        // `?.`: o jsdom dos testes não tem a função.
        () => alvo.scrollIntoView?.({ block: "nearest" }),
        150,
      );
    };
    document.addEventListener("focusin", aoFocar);
    return () => {
      document.removeEventListener("focusin", aoFocar);
      window.clearTimeout(timer);
    };
  }, [aberta]);
  useEffect(() => {
    if (!aberta || teclado === 0) return;
    const ativo = document.activeElement;
    if (!(ativo instanceof HTMLElement) || ativo.tagName !== "TEXTAREA") return;
    if (!ativo.closest("[data-folha-de-resposta]")) return;
    ativo.scrollIntoView?.({ block: "nearest" });
  }, [aberta, teclado]);

  // O Voltar do aparelho faz o mesmo que o X: fecha a folha, ou pergunta antes
  // de descartar o texto (uma pergunta só, a daqui de dentro). Com a pergunta
  // já na tela, vale "continuar editando". Em ambos a folha segue aberta e o
  // hook devolve a entrada de histórico que o Voltar consumiu.
  useVoltarFechaAFolha(aberta, () => {
    if (perguntando) {
      aoContinuarEditando?.();
      return false;
    }
    return aoFechar();
  });

  const comTeclado = teclado > 0;
  const rolaInteira = useTecladoJaAbriu(
    aberta,
    comTeclado,
    "data-folha-de-resposta",
  );
  const legenda = [cliente, produto].filter(Boolean).join(" · ");
  const passouDoTeto = resposta.length > TETO_DA_RESPOSTA_DA_LOJA;
  const pertoDoTeto =
    resposta.length >= Math.ceil(TETO_DA_RESPOSTA_DA_LOJA * 0.9);

  return (
    <Sheet
      open={aberta}
      onOpenChange={(abrir) => {
        if (!abrir) {
          if (perguntando) aoContinuarEditando?.();
          else aoFechar();
        }
      }}
    >
      <SheetContent
        side="bottom"
        gavetaNoComputador={false}
        showCloseButton={false}
        data-folha-de-resposta=""
        style={
          comTeclado
            ? {
                bottom: teclado,
                maxHeight: `calc(${alturaVisivel}px - 1rem)`,
              }
            : undefined
        }
        className="max-h-[94dvh] gap-0 rounded-t-3xl border-admin-border bg-admin-bg p-0 text-white"
      >
        <div
          inert={perguntando}
          className={cn(
            "clientes-resposta-dialogo mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col",
            rolaInteira && DEITADO_A_FOLHA_ROLA,
          )}
        >
          <SheetHeader className="flex-row items-start justify-between gap-3 px-5 pb-3 pt-5 text-left">
            <div className="min-w-0">
              <SheetTitle className="text-xl font-bold leading-tight text-white">
                Responder pergunta
              </SheetTitle>
              <SheetDescription className="mt-1 truncate text-sm text-zinc-300">
                {legenda}
              </SheetDescription>
            </div>
            <SheetClose
              disabled={enviando}
              aria-label="Fechar"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-solid border-admin-border-strong bg-admin-raised text-zinc-200"
            >
              <X aria-hidden="true" className="size-5" />
            </SheetClose>
          </SheetHeader>

          <div
            className={cn(
              "clientes-resposta-corpo min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4",
              rolaInteira && DEITADO_O_CORPO_NAO_ROLA,
            )}
          >
            <div className="rounded-2xl border border-solid border-admin-border bg-admin-surface p-3.5">
              <span className="block text-sm font-medium text-zinc-300">
                Pergunta
              </span>
              <p className="mt-1 whitespace-pre-wrap break-words text-base italic text-zinc-100">
                “{pergunta}”
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="merchant-answer"
                  className="text-sm font-bold text-white"
                >
                  Sua resposta
                </label>
                <span
                  id="merchant-answer-counter"
                  aria-live="polite"
                  className={cn(
                    "text-sm tabular-nums text-zinc-300",
                    pertoDoTeto && "text-red-400",
                  )}
                >
                  {pluralizar(resposta.length, "caractere", "caracteres")} (máx.{" "}
                  {TETO_DA_RESPOSTA_DA_LOJA})
                </span>
              </div>
              <textarea
                id="merchant-answer"
                name="answer"
                autoComplete="off"
                maxLength={TETO_DA_RESPOSTA_DA_LOJA}
                aria-invalid={passouDoTeto || undefined}
                aria-describedby={
                  passouDoTeto
                    ? "merchant-answer-limit merchant-answer-counter"
                    : "merchant-answer-counter"
                }
                value={resposta}
                onChange={(e) => aoMudarResposta(e.target.value)}
                disabled={semConexao || enviando}
                placeholder={
                  semConexao
                    ? "Você está offline. Não é possível responder no momento."
                    : "Escreva uma resposta clara para a cliente"
                }
                className="h-36 w-full resize-none rounded-2xl border border-solid border-admin-border-strong bg-admin-bg p-3.5 text-base text-white placeholder:text-zinc-400 focus:outline-none focus-visible:outline focus-visible:outline-2 disabled:opacity-40"
              />
              {passouDoTeto && (
                <p
                  id="merchant-answer-limit"
                  role="alert"
                  className="text-sm font-medium text-red-400"
                >
                  {avisoDoTetoDaRespostaDaLoja}. Encurte o texto para publicar.
                </p>
              )}
              <p className="flex items-center gap-2 text-sm text-zinc-300">
                <Send aria-hidden="true" className="size-4 shrink-0" />
                {/* O banco avisa uma vez só por pergunta. */}
                {editando
                  ? "Pode não avisar a cliente de novo"
                  : "Avisa a cliente no app"}
              </p>
            </div>

            {semConexao && (
              <AvisoDeProblema>
                Sem conexão. Não dá para enviar a resposta agora.
              </AvisoDeProblema>
            )}
          </div>

          <SheetFooter className="mt-0 flex-row gap-2 border-t border-admin-border bg-admin-surface px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3">
            <button
              type="button"
              onClick={aoFechar}
              disabled={enviando}
              className={cn(BOTAO_NEUTRO, "min-h-12 flex-1 bg-transparent")}
            >
              Descartar
            </button>
            <button
              type="button"
              onClick={aoPublicar}
              disabled={
                enviando ||
                !nomeTemConteudoVisivel(resposta) ||
                passouDoTeto ||
                semConexao
              }
              className={cn(BOTAO_NEUTRO, "min-h-12 flex-[2]")}
            >
              {enviando ? (
                <>
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  Enviando...
                </>
              ) : (
                <>
                  <Send aria-hidden="true" className="size-4" />
                  Publicar resposta
                </>
              )}
            </button>
          </SheetFooter>
        </div>
        {perguntando ? (
          <PerguntaDeDescarte
            aoContinuar={aoContinuarEditando}
            aoDescartar={aoDescartar}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
