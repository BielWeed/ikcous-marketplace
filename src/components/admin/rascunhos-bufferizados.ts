import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

type RegistroDeRascunho = ((campo: string, pendente: boolean) => void) & {
  /** Registra como descarregar o buffer de um campo montado; devolve true se havia entrega pendente. */
  registrarDescarregador?: (
    campo: string,
    descarregar: () => boolean,
  ) => () => void;
};

/** Uma janela pode observar e descarregar os rascunhos de todos os campos com buffer nela. */
export const RascunhosBufferizados = createContext<RegistroDeRascunho | null>(
  null,
);

/** Estado e controle dos campos bufferizados de um formulário ou janela. */
export function useRascunhosBufferizados(opcoes?: {
  /** Também repassa o estado de rascunho ao provedor acima (ex.: folha dentro de uma tela). */
  readonly propagarAoPai?: boolean;
}) {
  const pai = useContext(RascunhosBufferizados);
  const propagar = opcoes?.propagarAoPai === true ? pai : null;
  const [camposPendentes] = useState(() => new Set<string>());
  const [descarregadores] = useState(() => new Map<string, () => boolean>());
  const [temRascunhoPendente, setTemRascunhoPendente] = useState(false);

  const registro = useMemo<RegistroDeRascunho>(
    () =>
      Object.assign(
        (campo: string, pendente: boolean) => {
          const campos = camposPendentes;
          const havia = campos.size > 0;
          if (pendente) campos.add(campo);
          else campos.delete(campo);
          const agora = campos.size > 0;
          if (havia !== agora) setTemRascunhoPendente(agora);
          propagar?.(campo, pendente);
        },
        {
          registrarDescarregador: (
            campo: string,
            descarregar: () => boolean,
          ) => {
            descarregadores.set(campo, descarregar);
            const desregistrarNoPai = propagar?.registrarDescarregador?.(
              campo,
              descarregar,
            );
            return () => {
              if (descarregadores.get(campo) === descarregar) {
                descarregadores.delete(campo);
              }
              desregistrarNoPai?.();
            };
          },
        },
      ),
    [camposPendentes, descarregadores, propagar],
  );

  const descarregarRascunhos = useCallback(() => {
    let descarregou = false;
    for (const descarregar of [...descarregadores.values()]) {
      if (descarregar()) descarregou = true;
    }
    return descarregou;
  }, [descarregadores]);

  const limparRascunhos = useCallback(() => {
    camposPendentes.clear();
    setTemRascunhoPendente(false);
  }, [camposPendentes]);

  return {
    registro,
    temRascunhoPendente,
    descarregarRascunhos,
    limparRascunhos,
  };
}
