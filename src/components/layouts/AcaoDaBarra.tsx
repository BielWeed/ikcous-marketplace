import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

/** Única forma de colocar ações fixas junto à navegação do painel.
 * No celular usa a prateleira da pílula; no desktop fica inline e sticky.
 * Telas mantidas em memória devem passar `ativa` para não vazar ações.
 */
export function useBarraAcoplada() {
  const [destino, receberPrateleira] = useState<HTMLDivElement | null>(null);
  const [larga, setLarga] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches,
  );
  const [altura, setAltura] = useState(0);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const atualizar = () => setLarga(media.matches);
    atualizar();
    media.addEventListener("change", atualizar);
    return () => media.removeEventListener("change", atualizar);
  }, []);

  useLayoutEffect(() => {
    if (!destino || larga) {
      setAltura(0);
      return;
    }
    const medir = () => setAltura(destino.getBoundingClientRect().height);
    medir();
    if (typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver(medir);
    observador.observe(destino);
    return () => observador.disconnect();
  }, [destino, larga]);

  return useMemo(
    () => ({ destino, receberPrateleira, larga, altura }),
    [destino, larga, altura],
  );
}

export const ContextoDaBarra = createContext<ReturnType<
  typeof useBarraAcoplada
> | null>(null);

// Até esta altura (celular deitado) a barra fixa não deixa sobrar formulário.
const TELA_BAIXA = 420;
// Com a letra aumentada, a barra acima desta fatia da tela deixa de ser fixa.
const FATIA_DA_TELA = 0.4;
// Os 10 px de cada lado da `.admin-prateleira`.
const RECUO = 20;

/** A altura que a barra teria NO PÉ, esteja onde estiver. Solta ela é mais
 * larga, logo mais baixa: decidir por essa altura a fazia ir e voltar. */
function alturaNoPe(grupo: HTMLElement, prateleira: HTMLElement) {
  const pilula = prateleira.parentElement;
  if (pilula && grupo.parentElement !== prateleira) {
    grupo.style.setProperty("width", `${pilula.clientWidth - RECUO}px`);
  }
  const altura = grupo.offsetHeight + RECUO;
  grupo.style.removeProperty("width");
  return altura;
}

/** Mede 1rem de verdade: pega a fonte-raiz maior e o zoom só de texto. */
function letraAumentada() {
  const sonda = document.createElement("div");
  sonda.style.cssText = "position:absolute;font-size:1rem;line-height:1";
  sonda.textContent = "A";
  document.body.appendChild(sonda);
  const altura = sonda.offsetHeight;
  sonda.remove();
  return altura > 17;
}

export function AcaoDaBarra({
  children,
  ativa = true,
  "aria-label": rotulo = "Ações da tela",
  exibirComTeclado = false,
  fixaEmTelaBaixa = false,
}: Readonly<{
  children: ReactNode;
  ativa?: boolean;
  "aria-label"?: string;
  exibirComTeclado?: boolean;
  /** A tela já tem desenho próprio para o celular deitado. */
  fixaEmTelaBaixa?: boolean;
}>) {
  const barra = useContext(ContextoDaBarra);
  // O grupo é um nó nosso que só MUDA DE LUGAR (prateleira ou fim do fluxo):
  // trocar o alvo do portal remontaria o que há dentro.
  const [grupo] = useState(() => document.createElement("div"));
  const [lugar, setLugar] = useState<HTMLDivElement | null>(null);
  const [solta, setSolta] = useState(false);
  const prateleira = ativa && barra && !barra.larga ? barra.destino : null;
  const alvo = solta && lugar && prateleira ? lugar : prateleira;

  useLayoutEffect(() => {
    grupo.setAttribute("class", "admin-acoes-da-barra");
    grupo.setAttribute("role", "group");
    grupo.setAttribute("aria-label", rotulo);
  }, [grupo, rotulo]);

  useLayoutEffect(() => {
    if (!alvo) {
      grupo.remove();
      return;
    }
    const focado = grupo.contains(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : null;
    // Solta: a tela com barra no título marca outro lugar, abaixo dele.
    const marcado =
      alvo === lugar
        ? lugar
            .closest(":has(> [data-lugar-da-barra])")
            ?.querySelector(":scope > [data-lugar-da-barra]")
        : null;
    (marcado ?? alvo).appendChild(grupo);
    focado?.focus({ preventScroll: true });
  }, [alvo, lugar, grupo]);
  useLayoutEffect(() => () => grupo.remove(), [grupo]);

  // Sem dependências de propósito: o aviso chega num redesenho qualquer.
  const avisoMostrado = useRef(false);
  useLayoutEffect(() => {
    // Sem filhos é o teclado aberto, e não o aviso que saiu: não esquece.
    if (!grupo.querySelector('[role="alert"]')) {
      if (grupo.childElementCount > 0) avisoMostrado.current = false;
    } else if (alvo && alvo === lugar && !avisoMostrado.current) {
      // Solta, ela pode estar fora da tela: o aviso não pode chegar escondido.
      avisoMostrado.current = true;
      grupo.scrollIntoView?.({ block: "nearest" });
    }
  });

  useLayoutEffect(() => {
    if (!prateleira) return;
    const decidir = () => {
      const tela = window.innerHeight;
      setSolta(
        (estava) =>
          (!fixaEmTelaBaixa && tela <= TELA_BAIXA) ||
          // Os 24 px de folga evitam ir e voltar na fronteira.
          (letraAumentada() &&
            alturaNoPe(grupo, prateleira) >
              tela * FATIA_DA_TELA - (estava ? 24 : 0)),
      );
    };
    decidir();
    window.addEventListener("resize", decidir);
    const observador =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(decidir);
    observador?.observe(grupo);
    return () => {
      window.removeEventListener("resize", decidir);
      observador?.disconnect();
    };
  }, [prateleira, grupo, fixaEmTelaBaixa]);

  if (!ativa) return null;
  const inline = !barra || barra.larga || (exibirComTeclado && !barra.destino);
  const acoes = (
    <div
      role="group"
      aria-label={rotulo}
      className={`admin-acoes-da-barra${inline ? " admin-acao-inline" : ""}`}
    >
      {children}
    </div>
  );
  if (!barra || barra.larga) return acoes;
  // Teclado aberto: a pílula inteira some. Telas com `exibirComTeclado`
  // mantêm o botão inline no fim do fluxo.
  if (!barra.destino) return exibirComTeclado ? acoes : null;
  return (
    <>
      {createPortal(children, grupo)}
      {solta ? (
        <div
          ref={setLugar}
          className="admin-prateleira admin-prateleira-solta"
        />
      ) : null}
    </>
  );
}
