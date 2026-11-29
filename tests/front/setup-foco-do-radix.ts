import { setTimeout as esperarNoRelogioDoNode } from "node:timers/promises";
import { afterAll } from "vitest";

// O FocusScope do Radix (Dialog, Sheet, AlertDialog...) devolve o foco num
// `setTimeout(0)` agendado quando a folha desmonta
// (`@radix-ui/react-focus-scope`, `dist/index.mjs`, ~89-92). Quem desmonta no
// `afterEach` sem esperar deixa esse timer pendurado; se ele disparar depois
// que o Vitest desmontou o jsdom do arquivo, o `CustomEvent` global já voltou
// a ser o do Node e o `dispatchEvent` do jsdom o recusa ("parameter 1 is not
// of type 'Event'"). Vira Unhandled Error e reprova o job INTEIRO do CI com
// todos os testes verdes (run 46297537909, shard 1). Aqui a corrida nunca se
// perde; no CI, uma vez a cada milhares de arquivos.
//
// Entre um teste e outro o timer é inofensivo: o jsdom ainda está montado. O
// único momento perigoso é o fim do arquivo, então UM `afterAll` basta. Como
// ele está no setup, é o primeiro registrado e, na ordem padrão
// (`sequence.hooks: 'stack'`), o ÚLTIMO `afterAll` a rodar — depois dos
// `afterEach`/`afterAll` do próprio arquivo e antes do teardown do ambiente.
// Um `setTimeout(0)` agendado agora dispara depois de todos os de 0 ms já na
// fila (mesma lista de timers, ordem de chegada), inclusive o do Radix.
//
// Guardas: `foco-do-radix-sai-antes-do-ambiente` (o timer já disparou quando
// o arquivo acaba), `foco-do-radix-com-relogio-falso` (relógio falso ligado
// até o fim não trava este gancho) e `foco-do-radix-espiao-no-relogio-falso`
// (o global ficou com um `setTimeout` falso morto e o gancho não trava).
afterAll(async () => {
  // Arquivo de ambiente `node` não tem DOM nem Radix: não paga a espera.
  if (typeof document === "undefined") return;

  // O timer vem de `node:timers/promises`, NUNCA do `globalThis.setTimeout`.
  // (1) O relógio falso do Vitest só troca os globais: com ele ligado até o
  // fim do arquivo, o `setTimeout` do global só andaria com
  // `vi.advanceTimersByTime` e o gancho travaria até o `hookTimeout`; o que o
  // Radix agendou nele nunca dispara sozinho (não há corrida). (2) Arquivo
  // que espiona o `setTimeout` com o relógio falso ligado e chama
  // `vi.restoreAllMocks()` depois de `vi.useRealTimers()` devolve ao global o
  // `setTimeout` FALSO de um relógio já desinstalado — nunca dispara, e
  // `vi.isFakeTimers()` diz `false` (4 arquivos travaram assim no CI do
  // #2294, ex. `banner-agendado-muda-com-a-loja-aberta`). O do módulo é a
  // mesma fila de timers do Node que o Radix usou, na mesma ordem de chegada.
  const umaVoltaDosTimers = () => esperarNoRelogioDoNode(0);

  // Mesmo padrão dos arquivos que já esperavam por conta própria
  // (`devolucao-folha-do-cliente`): dentro de `act` quando o arquivo ligou o
  // ambiente de act do React, para o foco devolvido não gerar aviso de
  // atualização fora de `act`. Fora dele, `act` é que avisaria.
  if (
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT === true
  ) {
    const { act } = await import("react");
    await act(umaVoltaDosTimers);
  } else {
    await umaVoltaDosTimers();
  }
});
