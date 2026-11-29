// @vitest-environment jsdom
//
// Brief "o app não mente quando copia" (08/09/2026) — o botão "Copiar código
// PIX" chamava `navigator.clipboard.writeText(pix.qrCode ?? "")` sem await,
// sem catch e SEM NENHUM retorno visual, nem quando dava certo. Agora usa
// `copiarParaClipboard` (mesma peça do painel, `src/lib/copiar-para-clipboard.ts`):
// sucesso -> o próprio botão diz "Copiado!" por ~2s; falha -> aparece o
// código num campo selecionável com uma frase leiga de instrução, porque o
// PIX é o único ponto de atenção da tela e o cliente precisa conseguir pagar
// mesmo sem a cópia automática.
//
// Montagem: mesmo helper `renderComPix` de pagamento-online.test.tsx —
// adaptado em 25/09/2026 (pedido do dono: PIX sem Brick) para esperar a
// resposta de `criarPagamento`, disparada DIRETO ao montar, em vez de
// simular o `onSubmit` de um Brick que este caminho não usa mais — com o
// clipboard estubado no padrão de
// ficha-do-pedido-copiar-endereco-falha-avisa.test.tsx.
import { PagamentoOnline } from "@/components/checkout/PagamentoOnline";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mesmo motivo de pagamento-online.test.tsx: `useOrders` importa
// `@/lib/supabase`, que explode sem as env vars do Supabase — o dublê fica
// vazio porque nada aqui chama Supabase de verdade.
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));

// `vi.hoisted` para a factory do mock e o helper `renderComPix` (mais abaixo)
// compartilharem a MESMA referência — mesmo padrão de pagamento-online.test.tsx.
const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));

let clipboardWriteText: (texto: string) => Promise<void> = vi
  .fn()
  .mockResolvedValue(undefined);

function stubClipboard() {
  Object.defineProperty(window.navigator, "clipboard", {
    value: {
      writeText: (...args: Parameters<typeof clipboardWriteText>) =>
        clipboardWriteText(...args),
    },
    configurable: true,
  });
}

const QR_CODE_TESTE = "000201-codigo-pix-de-teste";

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Espera a fila de microtarefas drenar por inteiro — mesmo helper de pagamento-online.test.tsx. */
function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("PagamentoOnline — o botão de copiar o PIX diz se copiou", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    clipboardWriteText = vi.fn().mockResolvedValue(undefined);
    stubClipboard();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    Reflect.deleteProperty(window.navigator, "clipboard");
    vi.restoreAllMocks();
  });

  /**
   * Renderiza o componente de verdade e espera a resposta de `criarPagamento`
   * — disparada DIRETO ao montar (sem Brick, ver comentário do describe).
   *
   * `resposta` permite ao chamador sobrescrever o que `criarPagamento`
   * resolve — usado pelo teste do estado `{qrCodeBase64, qrCode: undefined}`
   * (A-1 do laudo Opus), que a edge de fato pode devolver porque extrai os
   * dois campos em separado.
   */
  async function renderComPix(
    resposta?: Partial<{
      qrCode: string;
      qrCodeBase64: string;
      ticketUrl: string;
    }>,
  ) {
    criarPagamento.mockReset().mockResolvedValue({
      paymentId: "pay-1",
      statusPagamento: "aguardando",
      // Prazo relativo para exercitar a cópia durante a estimativa de validade.
      // O relógio local nunca desabilita QR, código ou link; só o servidor
      // decide quando o Pix realmente expirou. Esse caso está coberto em
      // pix-qr-god-senior-20260924.test.tsx.
      expiraEm: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      qrCode: QR_CODE_TESTE,
      qrCodeBase64: "abc123",
      ...resposta,
    });

    await act(async () => {
      raiz.render(
        <PagamentoOnline orderId="ped-1" valor={100} onErro={() => {}} />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  function botaoCopiar() {
    return [...hospedeiro.querySelectorAll("button")].find(
      (b) =>
        b.textContent?.includes("Copiar código Pix") ||
        b.textContent?.includes("Copiado!"),
    );
  }

  it("clipboard resolve: o botão passa a dizer 'Copiado!' e recebeu o código PIX", async () => {
    await renderComPix();

    const botao = botaoCopiar();
    expect(botao).toBeTruthy();
    expect(botao!.textContent).toContain("Copiar código Pix");

    await act(async () => {
      botao!.click();
      await esperarMicrotarefas();
    });

    expect(clipboardWriteText).toHaveBeenCalledWith(QR_CODE_TESTE);
    expect(botaoCopiar()!.textContent).toContain("Copiado!");
  });

  it("clipboard rejeita: o botão NÃO diz 'Copiado!', aparece o código selecionável com a instrução", async () => {
    clipboardWriteText = vi
      .fn()
      .mockRejectedValue(new Error("NotAllowedError"));

    await renderComPix();

    const botao = botaoCopiar();
    expect(botao).toBeTruthy();

    await act(async () => {
      botao!.click();
      await esperarMicrotarefas();
    });

    expect(botaoCopiar()!.textContent).not.toContain("Copiado!");
    expect(hospedeiro.textContent).toContain(
      "Não consegui copiar sozinho. Selecione o código abaixo e copie.",
    );

    const campo = hospedeiro.querySelector("textarea, input[readonly]") as
      | HTMLTextAreaElement
      | HTMLInputElement
      | null;
    expect(campo).toBeTruthy();
    // Laudo Opus A-4 (08/09/2026): o seletor `"textarea, input[readonly]"`
    // casa QUALQUER textarea, com ou sem `readOnly` — só o ramo `input`
    // exige o atributo. Asserção explícita fecha a lacuna.
    expect(campo!.readOnly).toBe(true);
    expect(campo!.value).toBe(QR_CODE_TESTE);
  });

  it("A-1: sem qrCode (só qrCodeBase64), não existe botão de copiar nem campo de falha — QR e link continuam", async () => {
    await renderComPix({
      qrCode: undefined,
      qrCodeBase64: "abc123",
      ticketUrl: "https://mercadopago.com/ticket/abc",
    });

    expect(botaoCopiar()).toBeUndefined();
    expect(hospedeiro.textContent).not.toContain(
      "Não consegui copiar sozinho. Selecione o código abaixo e copie.",
    );
    expect(hospedeiro.querySelector("textarea")).toBeNull();
    expect(hospedeiro.querySelector("img[alt='QR code do Pix']")).toBeTruthy();
    expect(
      [...hospedeiro.querySelectorAll("a")].find((a) =>
        a.textContent?.includes("Pagar pelo Mercado Pago"),
      ),
    ).toBeTruthy();
  });

  it("A-2: clipboard rejeita — a região role=status contém a frase de instrução", async () => {
    clipboardWriteText = vi
      .fn()
      .mockRejectedValue(new Error("NotAllowedError"));

    await renderComPix();

    // A região viva tem de EXISTIR ANTES da falha (vazia): leitor de tela só
    // anuncia mudança em região que já estava no DOM. Guardar o nó antes do
    // clique e assertar no MESMO nó depois é o que derruba a versão que só
    // inseria a região quando a cópia falhava (re-revisão Opus 08/09).
    const regiao = hospedeiro.querySelector('[role="status"]');
    expect(regiao).toBeTruthy();
    expect(regiao!.textContent).toBe("");

    const botao = botaoCopiar();
    await act(async () => {
      botao!.click();
      await esperarMicrotarefas();
    });

    expect(regiao!.isConnected).toBe(true);
    expect(regiao!.textContent).toContain(
      "Não consegui copiar sozinho. Selecione o código abaixo e copie.",
    );
  });

  it("cópia falha: a região de anúncio fala só a frase (sem o código) e o foco vai para o campo", async () => {
    // A região role=status é lida inteira pelo leitor de tela: com o campo
    // dentro dela, a falha anunciava também os ~150 caracteres do código.
    // Fora dela, e com o foco levado ao campo (que se seleciona ao receber
    // foco), a cliente ouve a instrução e já está no código para copiar.
    clipboardWriteText = vi
      .fn()
      .mockRejectedValue(new Error("NotAllowedError"));

    await renderComPix();

    await act(async () => {
      botaoCopiar()!.click();
      await esperarMicrotarefas();
    });

    const regiao = hospedeiro.querySelector('[role="status"]');
    expect(regiao!.textContent).toBe(
      "Não consegui copiar sozinho. Selecione o código abaixo e copie.",
    );
    expect(regiao!.textContent).not.toContain(QR_CODE_TESTE);
    expect(regiao!.querySelector("textarea")).toBeNull();

    const campo = hospedeiro.querySelector(
      'textarea[aria-label="Código Pix para copiar manualmente"]',
    ) as HTMLTextAreaElement | null;
    expect(campo).toBeTruthy();
    expect(document.activeElement).toBe(campo);
  });

  it("depois de 2s, 'Copiado!' volta a 'Copiar código Pix'", async () => {
    // Timers de verdade: `renderComPix`/`esperarMicrotarefas` dependem de
    // `setTimeout` real, e fake timers globais travariam a montagem do SDK.
    // Só o intervalo de 2s do próprio `handleCopiarPix` importa aqui.
    await renderComPix();

    const botao = botaoCopiar();
    await act(async () => {
      botao!.click();
      await esperarMicrotarefas();
    });
    expect(botaoCopiar()!.textContent).toContain("Copiado!");

    await act(async () => {
      // 2500 e não 2100: o timer de 2000 ms do componente começa ANTES desta
      // espera, e a folga medida com 2100 era de ~85 ms (re-revisão Opus).
      await new Promise((resolve) => setTimeout(resolve, 2500));
    });
    expect(botaoCopiar()!.textContent).toContain("Copiar código Pix");
  }, 10000);

  it("dois toques seguidos: o timer do primeiro não apaga o 'Copiado!' do segundo antes dos 2s", async () => {
    await renderComPix();
    // Relógio falso só DEPOIS da montagem do Brick (que precisa de
    // `setTimeout` real — ver o teste acima).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        botaoCopiar()!.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      await act(async () => {
        botaoCopiar()!.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      // 2,5s depois do PRIMEIRO toque, 1s depois do segundo: o timer antigo
      // já teria disparado e apagado o aviso.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(botaoCopiar()!.textContent).toContain("Copiado!");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100);
      });
      expect(botaoCopiar()!.textContent).toContain("Copiar código Pix");
      expect(clipboardWriteText).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("desmontar com 'Copiado!' na tela não deixa timer pendurado", async () => {
    await renderComPix();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        botaoCopiar()!.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(vi.getTimerCount()).toBe(1);
      act(() => {
        raiz.unmount();
      });
      expect(vi.getTimerCount()).toBe(0);
      // O afterEach desmonta de novo — raiz nova para isso não estourar.
      raiz = createRoot(hospedeiro);
    } finally {
      vi.useRealTimers();
    }
  });

  it("desmontar com a cópia ainda em andamento não arma timer depois da limpeza", async () => {
    let terminarCopia: () => void = () => {};
    clipboardWriteText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          terminarCopia = resolve;
        }),
    );
    await renderComPix();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => {
        botaoCopiar()!.click();
      });
      act(() => {
        raiz.unmount();
      });
      await act(async () => {
        terminarCopia();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(clipboardWriteText).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      raiz = createRoot(hospedeiro);
    } finally {
      vi.useRealTimers();
    }
  });
});
