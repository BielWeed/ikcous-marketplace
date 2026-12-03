// @vitest-environment jsdom
/**
 * OrderSearch — proteção síncrona contra duplo submit em `handleVerifyOtp`,
 * acoplada a `rodadaDaConsulta`:
 * 1. Dois `requestSubmit()` no mesmo `act` na etapa `verify` chamam
 *    `fetchOrdersByOtp` só 1 vez, e liberam após conclusão ou rejeição.
 * 2. Código < 6 dígitos não trava a ref (mostra aviso e permite enviar 6 dígitos).
 * 3. `Voltar` ou troca de conta durante uma verificação pendente não prende a
 *    nova tentativa, e o fim tardio da rodada antiga não destrava a nova.
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateOrderOtp = vi.fn();
const fetchOrdersByOtp = vi.fn();
const estadoConta: { idDaConta: string | null } = { idDaConta: null };

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    generateOrderOtp,
    fetchOrdersByOtp,
    idDaConta: estadoConta.idDaConta,
  }),
}));
vi.mock("@/lib/retrato-do-convidado", () => ({
  gravarRetratoDoConvidado: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: () => {}, medium: () => {}, heavy: () => {} },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(host: HTMLElement, placeholder: string, valor: string) {
  const campo = host.querySelector<HTMLInputElement>(
    `[placeholder="${placeholder}"]`,
  );
  if (!campo) throw new Error(`campo não encontrado: ${placeholder}`);
  Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set?.call(campo, valor);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

function botaoPorTexto(host: HTMLElement, texto: string) {
  const botao = [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
  if (!botao) throw new Error(`botão não encontrado: ${texto}`);
  return botao;
}

function adiar<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: Error) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

describe("OrderSearch — handleVerifyOtp bloqueia duplo submit síncrono sem prender após Voltar ou troca de conta", () => {
  let host: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    generateOrderOtp.mockReset();
    fetchOrdersByOtp.mockReset();
    generateOrderOtp.mockResolvedValue(true);
    estadoConta.idDaConta = null;
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  async function renderizar() {
    const { OrderSearch } = await import("@/components/ui/custom/OrderSearch");
    await act(async () => {
      raiz.render(<OrderSearch onNavigate={() => {}} abrirNoRastreio />);
    });
  }

  async function irParaEtapaVerify() {
    await renderizar();
    await act(async () => {
      digitar(host, "SEU E-MAIL", "cliente@fixture.invalid");
      digitar(host, "SEU WHATSAPP", "11999999999");
      digitar(host, "6 FINAIS DO ID DO PEDIDO", "abcdef");
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>("form")?.requestSubmit();
    });
    expect(host.textContent).toContain("Verificar");
  }

  it.each(["resolucao", "rejeicao"] as const)(
    "dois requestSubmit() síncronos no mesmo act chamam fetchOrdersByOtp só 1 vez e liberam após %s",
    async (desfecho) => {
      const primeira = adiar<[]>();
      fetchOrdersByOtp.mockReturnValueOnce(primeira.promessa);
      await irParaEtapaVerify();
      await act(async () => {
        digitar(host, "DIGITE O CÓDIGO DE 6 DÍGITOS", "123456");
      });

      const formulario = host.querySelector<HTMLFormElement>("form")!;
      await act(async () => {
        formulario.requestSubmit();
        formulario.requestSubmit();
      });

      expect(fetchOrdersByOtp).toHaveBeenCalledTimes(1);
      expect(botaoPorTexto(host, "Verificando...").disabled).toBe(true);

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      await act(async () => {
        if (desfecho === "resolucao") primeira.resolver([]);
        else primeira.rejeitar(new Error("falha fictícia"));
        await Promise.resolve();
      });
      erroConsole.mockRestore();

      expect(botaoPorTexto(host, "Verificar").disabled).toBe(false);

      fetchOrdersByOtp.mockResolvedValueOnce([]);
      await act(async () => {
        formulario.requestSubmit();
      });
      expect(fetchOrdersByOtp).toHaveBeenCalledTimes(2);
    },
  );

  it("código com menos de 6 dígitos não trava a verificação seguinte", async () => {
    fetchOrdersByOtp.mockResolvedValue([]);
    await irParaEtapaVerify();
    await act(async () => {
      digitar(host, "DIGITE O CÓDIGO DE 6 DÍGITOS", "123");
    });

    const formulario = host.querySelector<HTMLFormElement>("form")!;
    await act(async () => {
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      "O código de verificação deve conter 6 dígitos.",
    );

    await act(async () => {
      digitar(host, "DIGITE O CÓDIGO DE 6 DÍGITOS", "123456");
    });
    await act(async () => {
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(1);
  });

  it("Voltar durante verificação pendente não prende nova tentativa e o fim da 1ª não destrava a 2ª", async () => {
    const primeira = adiar<[]>();
    const segunda = adiar<[]>();
    fetchOrdersByOtp
      .mockReturnValueOnce(primeira.promessa)
      .mockReturnValueOnce(segunda.promessa);
    await irParaEtapaVerify();
    await act(async () => {
      digitar(host, "DIGITE O CÓDIGO DE 6 DÍGITOS", "111111");
    });

    await act(async () => {
      host.querySelector<HTMLFormElement>("form")?.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(1);

    // Volta enquanto a 1ª verificação segue em voo e entra de novo em `verify`.
    await act(async () => {
      botaoPorTexto(host, "Voltar").click();
    });
    await act(async () => {
      botaoPorTexto(host, "Já tenho o código").click();
    });
    await act(async () => {
      digitar(host, "DIGITE O CÓDIGO DE 6 DÍGITOS", "222222");
    });

    const formulario = host.querySelector<HTMLFormElement>("form")!;
    await act(async () => {
      formulario.requestSubmit();
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(2);
    expect(botaoPorTexto(host, "Verificando...").disabled).toBe(true);

    // A 1ª verificação (abandonada) conclui enquanto a 2ª ainda está no ar:
    // não pode destravar a 2ª nem liberar um 3º submit.
    await act(async () => {
      primeira.resolver([]);
      await Promise.resolve();
    });
    expect(botaoPorTexto(host, "Verificando...").disabled).toBe(true);

    await act(async () => {
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(2);

    // Quando a 2ª conclui, libera normalmente.
    await act(async () => {
      segunda.resolver([]);
      await Promise.resolve();
    });
    expect(botaoPorTexto(host, "Verificar").disabled).toBe(false);
  });

  it("troca de conta durante verificação pendente não prende nova tentativa e o fim da 1ª não destrava a 2ª", async () => {
    estadoConta.idDaConta = "conta-a";
    const primeira = adiar<[]>();
    const segunda = adiar<[]>();
    fetchOrdersByOtp
      .mockReturnValueOnce(primeira.promessa)
      .mockReturnValueOnce(segunda.promessa);
    await irParaEtapaVerify();
    await act(async () => {
      digitar(host, "DIGITE O CÓDIGO DE 6 DÍGITOS", "111111");
    });

    const formulario = host.querySelector<HTMLFormElement>("form")!;
    await act(async () => {
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(1);

    // Troca de conta na sessão enquanto a 1ª verificação segue em voo.
    estadoConta.idDaConta = "conta-b";
    await renderizar();
    expect(botaoPorTexto(host, "Verificar").disabled).toBe(false);

    // Nova tentativa imediata (com duplo submit síncrono) dispara exatamente 1x.
    await act(async () => {
      formulario.requestSubmit();
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(2);
    expect(botaoPorTexto(host, "Verificando...").disabled).toBe(true);

    // Fim tardio da verificação da conta A não destrava a verificação da conta B.
    await act(async () => {
      primeira.resolver([]);
      await Promise.resolve();
    });
    expect(botaoPorTexto(host, "Verificando...").disabled).toBe(true);
    await act(async () => {
      formulario.requestSubmit();
    });
    expect(fetchOrdersByOtp).toHaveBeenCalledTimes(2);

    await act(async () => {
      segunda.resolver([]);
      await Promise.resolve();
    });
    expect(botaoPorTexto(host, "Verificar").disabled).toBe(false);
  });
});
