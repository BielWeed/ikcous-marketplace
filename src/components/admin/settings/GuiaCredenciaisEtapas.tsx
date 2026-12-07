import "./guia-credenciais.css";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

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
  acaoFinal,
}: {
  readonly nome: string;
  readonly id?: string;
  readonly tom: "pagamento" | "frete";
  readonly passos: readonly EtapaGuia[];
  readonly acaoFinal?: { rotulo: string; executar: () => void };
}) {
  const [etapa, mudarEtapa] = useState(0);
  const chave = useId();
  const titulos = useRef(new Map<number, HTMLHeadingElement>());
  const passoAtual = passos.at(etapa);
  const proximoPasso = passos.at(etapa + 1);
  const programarEtapa = (proxima: number) => {
    mudarEtapa(proxima);
    requestAnimationFrame(() => titulos.current.get(proxima)?.focus());
  };

  return (
    <section
      id={id}
      aria-label={`Configurar ${nome}`}
      className={
        tom === "pagamento"
          ? "guia-credenciais guia-credenciais--pagamento"
          : "guia-credenciais"
      }
    >
      <div className="guia-credenciais__grade">
        <nav
          aria-label="Etapas da configuração"
          className="guia-credenciais__etapas"
        >
          {passos.map((passo, indice) => (
            <button
              key={passo.rotulo}
              type="button"
              aria-current={indice === etapa ? "step" : undefined}
              aria-controls={`${chave}-painel-${indice}`}
              onClick={() => programarEtapa(indice)}
            >
              <span aria-hidden="true">{indice + 1}</span>
              <span>{passo.rotulo}</span>
            </button>
          ))}
        </nav>
        <div className="guia-credenciais__cartao">
          {passos.map((passo, indice) => (
            <div
              key={passo.rotulo}
              data-etapa-guia={indice}
              hidden={etapa !== indice}
              id={`${chave}-painel-${indice}`}
            >
              <h3
                tabIndex={-1}
                ref={(el) => {
                  if (el) titulos.current.set(indice, el);
                  else titulos.current.delete(indice);
                }}
                className="guia-credenciais__titulo"
              >
                {passo.titulo}
              </h3>
              <div className="guia-credenciais__texto">{passo.conteudo}</div>
            </div>
          ))}
          {(proximoPasso || etapa > 0 || acaoFinal) && (
            <div className="guia-credenciais__rodape">
              {etapa > 0 && (
                <button
                  type="button"
                  className="guia-credenciais__voltar"
                  onClick={() => programarEtapa(etapa - 1)}
                >
                  <ArrowLeft aria-hidden="true" size={16} /> Voltar
                </button>
              )}
              {proximoPasso ? (
                <button
                  type="button"
                  className="guia-credenciais__acao"
                  onClick={() => programarEtapa(etapa + 1)}
                >
                  {passoAtual?.rotuloAvanco ??
                    `Continuar para ${proximoPasso.rotulo}`}
                  <ArrowRight aria-hidden="true" size={16} />
                </button>
              ) : acaoFinal ? (
                <button
                  type="button"
                  className="guia-credenciais__acao"
                  onClick={acaoFinal.executar}
                >
                  {acaoFinal.rotulo} <ArrowRight aria-hidden="true" size={16} />
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
