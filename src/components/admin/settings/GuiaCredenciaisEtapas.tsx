import "./guia-credenciais.css";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

interface EtapaGuia {
  readonly rotulo: string;
  readonly titulo: string;
  readonly rotuloAvanco?: string;
  readonly conteudo: ReactNode;
}

export function GuiaCredenciaisEtapas({
  nome,
  id,
  tom,
  passos,
}: {
  readonly nome: string;
  readonly id?: string;
  readonly tom: "pagamento" | "frete";
  readonly passos: readonly EtapaGuia[];
}) {
  const [etapa, mudarEtapa] = useState(0);
  const titulos = useRef(new Map<number, HTMLHeadingElement>());
  const passoAtual = passos.at(etapa);
  const temProximo = etapa + 1 < passos.length;

  function irParaEtapa(proxima: number) {
    mudarEtapa(proxima);
    requestAnimationFrame(() => titulos.current.get(proxima)?.focus());
  }

  return (
    <section
      id={id}
      aria-label={`Passo a passo de ${nome}`}
      className={
        tom === "pagamento"
          ? "guia-credenciais guia-credenciais-pagamento"
          : "guia-credenciais"
      }
    >
      <div className="guia-credenciais-progresso">
        <p aria-current="step" className="guia-credenciais-numero">
          Passo {etapa + 1} de {passos.length}
        </p>
        <div aria-hidden="true" className="guia-credenciais-barras">
          {passos.map(({ rotulo }, indice) => (
            <span key={rotulo} data-preenchida={indice <= etapa} />
          ))}
        </div>
      </div>
      {passos.map((passo, indice) => (
        <div
          key={passo.rotulo}
          data-etapa-guia={indice}
          hidden={etapa !== indice}
        >
          <h3
            tabIndex={-1}
            ref={(el) => {
              if (el) titulos.current.set(indice, el);
              else titulos.current.delete(indice);
            }}
            className="guia-credenciais-titulo"
          >
            {passo.titulo}
          </h3>
          <div className="guia-credenciais-texto">{passo.conteudo}</div>
        </div>
      ))}
      {(temProximo || etapa > 0) && (
        <div className="guia-credenciais-rodape">
          {etapa > 0 && (
            <button
              type="button"
              className="guia-credenciais-voltar"
              onClick={() => irParaEtapa(etapa - 1)}
            >
              <ArrowLeft aria-hidden="true" size={16} /> Voltar
            </button>
          )}
          {temProximo && (
            <button
              type="button"
              className="guia-credenciais-acao"
              onClick={() => irParaEtapa(etapa + 1)}
            >
              {passoAtual?.rotuloAvanco ?? "Já fiz, próximo passo"}
              <ArrowRight aria-hidden="true" size={16} />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
