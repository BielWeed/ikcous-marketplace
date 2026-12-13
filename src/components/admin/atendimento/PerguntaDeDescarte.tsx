import { useEffect, useRef } from "react";

import { BOTAO_NEUTRO } from "./controles";

/** Quanto o "Descartar" ignora o toque, com `contraToqueDuplo`. */
const CARENCIA_MS = 400;

/** Dentro da folha: os botões não são bloqueados pelo guardião de ui/sheet. */
export function PerguntaDeDescarte({
  aoContinuar,
  aoDescartar,
  titulo = "Descartar o que você escreveu?",
  rotuloDeContinuar = "Continuar editando",
  classeDeContinuar = BOTAO_NEUTRO,
  contraToqueDuplo = false,
}: {
  readonly aoContinuar: () => void;
  readonly aoDescartar: () => void;
  readonly titulo?: string;
  readonly rotuloDeContinuar?: string;
  readonly classeDeContinuar?: string;
  /** Folha com o botão de sair no pé: "Descartar" vai para cima (embaixo ele
   * nasce sob o dedo) e ignora o toque que chega logo depois de abrir. */
  readonly contraToqueDuplo?: boolean;
}) {
  const continuar = useRef<HTMLButtonElement>(null);
  const abertaEm = useRef(0);
  useEffect(() => {
    abertaEm.current = Date.now();
    const anterior = document.activeElement;
    continuar.current?.focus();
    return () => {
      if (anterior instanceof HTMLElement && anterior.isConnected)
        anterior.focus();
    };
  }, []);

  const botaoContinuar = (
    <button
      ref={continuar}
      type="button"
      onClick={aoContinuar}
      className={classeDeContinuar}
    >
      {rotuloDeContinuar}
    </button>
  );
  const botaoDescartar = (
    <button
      type="button"
      onClick={() => {
        if (contraToqueDuplo && Date.now() - abertaEm.current < CARENCIA_MS)
          return;
        aoDescartar();
      }}
      className={BOTAO_NEUTRO}
    >
      Descartar
    </button>
  );

  return (
    <div className="absolute inset-0 z-10 flex items-end justify-center rounded-[inherit] bg-[rgb(0_0_0/0.5)] p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] duration-150 animate-in fade-in-0 sm:items-center">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="atendimento-descarte-titulo"
        aria-describedby="atendimento-descarte-texto"
        className="flex w-full max-w-sm flex-col gap-4 rounded-3xl border border-admin-border bg-admin-raised p-5 text-white shadow-lg"
      >
        <div className="flex flex-col gap-2">
          <h2 id="atendimento-descarte-titulo" className="text-xl font-bold">
            {titulo}
          </h2>
          <p id="atendimento-descarte-texto" className="text-sm text-zinc-400">
            Se sair agora, o que você preencheu neste formulário será perdido.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          {contraToqueDuplo ? botaoDescartar : botaoContinuar}
          {contraToqueDuplo ? botaoContinuar : botaoDescartar}
        </div>
      </div>
    </div>
  );
}
