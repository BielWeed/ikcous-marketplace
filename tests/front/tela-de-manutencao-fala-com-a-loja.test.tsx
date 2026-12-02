// @vitest-environment jsdom
//
// A cliente que pagou e volta numa loja em manutenção lia "fale com a loja"
// e não tinha como falar: a tela não tinha botão. Agora, quando a loja tem um
// WhatsApp válido (a mesma régua do painel, `lojaTemWhatsapp`), aparece o botão
// "Falar com a loja". O número chega por PARÂMETRO: a tela não lê o contexto da
// loja (ela renderiza sem provedor em outros testes e o `useStore` lança fora
// dele). Sem número válido, a tela é a de sempre.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MaintenanceView } from "@/components/pwa/MaintenanceView";

vi.mock("@/hooks/useVoltaDaManutencao", () => ({
  useVoltaDaManutencao: () => undefined,
}));
vi.mock("@/lib/volta-da-manutencao", () => ({
  recarregarComPaginaNova: vi.fn(),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MENSAGEM =
  "Olá! A loja está em manutenção e preciso de ajuda com o meu pedido.";

describe("MaintenanceView — falar com a loja", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let abrir: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    abrir = vi.fn();
    vi.spyOn(globalThis, "open").mockImplementation(
      abrir as unknown as typeof globalThis.open,
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  const botoes = () =>
    Array.from(hospedeiro.querySelectorAll("button")).map((b) =>
      (b.textContent ?? "").trim(),
    );

  async function mostrar(whatsappDaLoja?: string | null) {
    await act(async () => {
      raiz.render(<MaintenanceView whatsappDaLoja={whatsappDaLoja} />);
    });
  }

  it("com WhatsApp válido mostra o botão e o toque abre a conversa da loja", async () => {
    await mostrar("(11) 99999-8888");
    const botao = Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Falar com a loja"),
    );
    expect(botao).toBeDefined();

    await act(async () => {
      botao?.click();
    });

    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith(
      `https://wa.me/5511999998888?text=${encodeURIComponent(MENSAGEM)}`,
      "_blank",
      "noopener,noreferrer",
    );
  });

  it.each([
    ["sem o parâmetro", undefined],
    ["número nulo", null],
    ["número vazio", ""],
    ["número curto demais", "9999-8888"],
    ["DDD que não existe", "(00) 99999-8888"],
    // Estes dois SÓ são barrados por `lojaTemWhatsapp`: `linkWhatsappDoCliente`
    // devolveria link para eles (10 ou 11 dígitos). Provam a guarda da tela.
    ["DDD que não existe (20)", "(20) 99999-8888"],
    ["celular de 11 dígitos sem o 9 depois do DDD", "(11) 89999-8888"],
  ])("%s: não mostra o botão", async (_nome, numero) => {
    await mostrar(numero);
    expect(botoes()).not.toContain("Falar com a loja");
    expect(hospedeiro.innerHTML).not.toContain("wa.me");
  });

  it("o texto e o Tentar de novo seguem iguais, com ou sem o botão", async () => {
    await mostrar(null);
    const semBotao = hospedeiro.textContent;
    expect(botoes()).toEqual(["Tentar de novo"]);

    await mostrar("11999998888");
    expect(botoes()).toEqual(["Tentar de novo", "Falar com a loja"]);
    expect(hospedeiro.textContent).toContain("Loja em manutenção");
    expect(hospedeiro.textContent).toContain("informe o número do pedido");
    expect(semBotao).toContain("informe o número do pedido");
  });
});
