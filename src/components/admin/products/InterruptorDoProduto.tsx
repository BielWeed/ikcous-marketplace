import { TrilhoDaChave } from "@/components/admin/chaveDoPainel";
import { type ReactNode, useId } from "react";

/**
 * Uma chave de liga/desliga do formulário de produto: a LINHA inteira é o
 * botão (alvo de toque grande), com o nome em cima e a explicação embaixo.
 *
 * O desenho da chave é o do painel inteiro (`TrilhoDaChave`, 44×26, a
 * bolinha muda de lado: o estado não depende só da cor). O resto da linha
 * mora em `formulario-produto.css` (`.produto-chave*` e `.produto-interruptor-*`).
 */
export function InterruptorDoProduto({
  rotulo,
  descricao,
  ligado,
  onAlternar,
  desabilitado,
  children,
}: {
  /** Também é o nome acessível da chave. */
  readonly rotulo: string;
  readonly descricao: string;
  readonly ligado: boolean;
  readonly onAlternar: () => void;
  readonly desabilitado?: boolean;
  /** Algo que aparece logo abaixo da linha (aviso, código gerado…). */
  readonly children?: ReactNode;
}) {
  const idDaDescricao = useId();
  return (
    <div className="produto-chave">
      <button
        type="button"
        role="switch"
        aria-checked={ligado}
        aria-label={rotulo}
        aria-describedby={idDaDescricao}
        disabled={desabilitado}
        onClick={onAlternar}
        className="produto-interruptor-botao"
      >
        <span className="produto-interruptor-texto">
          <span className="produto-interruptor-titulo">{rotulo}</span>
          <span id={idDaDescricao} className="produto-interruptor-descricao">
            {descricao}
          </span>
        </span>
        <TrilhoDaChave ligada={ligado} />
      </button>
      {children}
    </div>
  );
}
