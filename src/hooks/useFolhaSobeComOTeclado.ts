import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { type CSSProperties, useEffect } from "react";

/**
 * Celular DEITADO com o teclado aberto sobram ~160 px: cabeçalho e rodapé fixos
 * comiam o campo digitado. Nesse caso a folha inteira rola (como a
 * `FolhaFinanceira`): a primeira classe vai em quem passa a rolar, a segunda no
 * corpo que rolava sozinho. Só com o teclado aberto quem usa as aplica. Em pé
 * (> 500 px) nada muda: rodapé fixo e a lista não pula quando o teclado fecha.
 */
export const DEITADO_A_FOLHA_ROLA =
  "[@media(max-height:500px)]:overflow-y-auto";
export const DEITADO_O_CORPO_NAO_ROLA =
  "[@media(max-height:500px)]:flex-none [@media(max-height:500px)]:overflow-visible";

/**
 * O teclado do celular se SOBREPÕE à página (não a redimensiona): a folha de
 * baixo sobe acima dele e cabe na área visível, para o botão principal do
 * rodapé não ficar escondido ao digitar. O mesmo desenho de `FolhaInferior`
 * (folha das Vitrines).
 *
 * Devolve o `style` do `SheetContent`: só VARIÁVEIS CSS (`--teclado-da-folha`,
 * `--altura-da-folha`), que as classes do celular leem — a gaveta do computador
 * (`lg:`) não muda, e um `bottom` inline venceria o `lg:bottom-auto`. O
 * `className` da folha precisa de:
 *   `bottom-[var(--teclado-da-folha,0px)]`
 *   `max-h-[min(92dvh,var(--altura-da-folha,92dvh))]` (a altura de sempre)
 *
 * Ao focar um campo DENTRO da folha (o elemento com o atributo `marca`, ex.:
 * `data-folha-de-nova-categoria`), traz o campo à vista dentro do corpo que
 * rola. O teclado leva um tempo para abrir: a rolagem se refaz quando a altura
 * dele muda. Campo fora da folha não é tocado.
 */
export function useFolhaSobeComOTeclado(
  marca: string,
): CSSProperties | undefined {
  const { altura: teclado, alturaVisivel } = useAlturaDoTeclado();
  const dentroDaFolha = `[${marca}]`;

  useEffect(() => {
    let timer: number | undefined;
    const aoFocar = (evento: FocusEvent) => {
      const alvo = evento.target;
      if (!(alvo instanceof HTMLElement)) return;
      if (alvo.tagName !== "INPUT" && alvo.tagName !== "TEXTAREA") return;
      if (!alvo.closest(dentroDaFolha)) return;
      window.clearTimeout(timer);
      // `?.`: o jsdom dos testes não tem a função.
      timer = window.setTimeout(
        () => alvo.scrollIntoView?.({ block: "nearest" }),
        150,
      );
    };
    document.addEventListener("focusin", aoFocar);
    return () => {
      document.removeEventListener("focusin", aoFocar);
      window.clearTimeout(timer);
    };
  }, [dentroDaFolha]);

  useEffect(() => {
    if (teclado === 0) return;
    const ativo = document.activeElement;
    if (!(ativo instanceof HTMLElement)) return;
    if (ativo.tagName !== "INPUT" && ativo.tagName !== "TEXTAREA") return;
    if (!ativo.closest(dentroDaFolha)) return;
    ativo.scrollIntoView?.({ block: "nearest" });
  }, [teclado, dentroDaFolha]);

  return teclado > 0
    ? ({
        "--teclado-da-folha": `${teclado}px`,
        "--altura-da-folha": `calc(${alturaVisivel}px - 1rem)`,
      } as CSSProperties)
    : undefined;
}
