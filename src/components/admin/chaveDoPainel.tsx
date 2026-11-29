import "./chave-do-painel.css";

/**
 * Classe da chave de liga/desliga do painel (trilho 44×26, bolinha 20, área de
 * toque 44×44). Serve ao `<Switch>` do Radix e à caixa de marcar nativa; o
 * desenho e as cores dos três temas moram em `chave-do-painel.css`, que vem
 * junto com este import — só o painel importa, a vitrine nunca.
 */
export const CHAVE_DO_PAINEL = "chave-do-painel";

/**
 * Só o DESENHO da chave, para quando a linha inteira já é o botão
 * role="switch" (o alvo de toque é a linha). Não é interativo: fica
 * `aria-hidden` e o estado acessível continua no botão em volta. Desabilitado
 * vem do botão (`:disabled`), sem prop.
 */
export function TrilhoDaChave({ ligada }: { readonly ligada: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-state={ligada ? "checked" : "unchecked"}
      className="chave-do-painel-trilho"
    >
      <span className="chave-do-painel-pino" />
    </span>
  );
}
