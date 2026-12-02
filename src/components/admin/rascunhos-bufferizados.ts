import { createContext } from "react";

/** Uma janela pode observar os rascunhos de todos os campos com buffer nela. */
export const RascunhosBufferizados = createContext<
  ((campo: string, pendente: boolean) => void) | null
>(null);
