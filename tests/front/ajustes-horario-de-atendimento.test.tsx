// @vitest-environment jsdom
//
// Laudo caça-bugs Savy (30/08), achado 4 + decisão do Gabriel: o horário de
// atendimento é configuração DA LOJISTA no painel — e o campo não existia.
// A sentinela de fábrica 'Seg-Sáb: 9h às 18h' chegou a ser publicada na
// vitrine como se fosse expediente real (causa raiz: ramo INSERT da
// upsert_store_config, migration 20261033000000).
//
// O que este teste fixa: a tela tem o campo "Horário de atendimento",
// carrega o que já está salvo, grava o que a lojista digitar e grava `null`
// quando ela apaga (ausência honesta — a vitrine omite, nunca inventa).
//
// O campo morava atrás do acordeão "Atendimento" em AdminSettingsView e
// SAIU de lá em 22/09/2026 (pedido do dono): era duplicado de
// AdminAboutStoreView, que monta o MESMO BusinessHoursSection sempre
// visível (bloco 3). Este arquivo passou a renderizar a tela que continua
// editando de verdade.
//
// A1 (09/10/2026): a tela Atendimento também deixou de editar e de enviar
// `businessHours` — este é o ÚNICO editor do horário. Desde o painel simples
// (D9/D11) ela nem existe mais: o WhatsApp é o bloco Contato desta mesma tela
// (ContatoDaLoja). Que o Salvar do contato não regrava o horário fica em
// atendimento-nao-grava-horario.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-a" },
    session: { user: { id: "admin-a" } },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));
// AdminAboutStoreView monta também IdentitySettingsSection (bloco 1, sempre
// visível), que chama lerChaveSupabase() — fora do escopo deste arquivo
// (só horário), mas precisa existir no mock para não sobrar rejeição não
// tratada quando o efeito de leitura da identidade dispara.
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
  lerChaveSupabase: () => "sb_publishable_synthetic",
}));
const updateConfig = vi.fn();

const { mockConfig } = vi.hoisted(() => ({
  mockConfig: {
    listeners: new Set<() => void>(),
    current: {
      storeCity: "Monte Carmelo",
      storeState: "MG",
      businessHours: "Seg-Sáb: 9h às 18h",
    },
  },
}));

vi.mock("@/contexts/StoreContext", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useStore: () => {
      const config = useSyncExternalStore(
        (callback) => {
          mockConfig.listeners.add(callback);
          return () => {
            mockConfig.listeners.delete(callback);
          };
        },
        () => mockConfig.current,
      );
      return { config, isLoaded: true, updateConfig };
    },
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("Sobre a Loja — Horário de atendimento", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.current = {
      storeCity: "Monte Carmelo",
      storeState: "MG",
      businessHours: "Seg-Sáb: 9h às 18h",
    };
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

  async function abrirTela() {
    const { AdminAboutStoreView } = await import(
      "@/views/admin/AdminAboutStoreView"
    );
    await act(async () => {
      raiz.render(<AdminAboutStoreView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  function pegarCampo(id: string): HTMLInputElement {
    const campo = hospedeiro.querySelector(`#${id}`) as HTMLInputElement;
    expect(campo).toBeDefined();
    return campo;
  }

  function pegarBotaoSalvar(): HTMLButtonElement {
    const botao = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Salvar alterações"),
    ) as HTMLButtonElement;
    expect(botao).toBeDefined();
    return botao;
  }

  function digitar(campo: HTMLInputElement, valor: string) {
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("o campo existe e nasce com o horário já salvo no banco", async () => {
    await abrirTela();
    expect(pegarCampo("store-business-hours").value).toBe("Seg-Sáb: 9h às 18h");
  });

  it.each([
    "Seg a Sex, 25:00 às 26:00",
    "9:60",
    "25h",
    "25:00",
    "Aberto das 9h às 25h",
    "10:75",
    "24:30",
    "24h30",
    // Meia-noite passada por UM minuto ainda é hora impossível (caça de mutação 02/12).
    "24:01",
    "24h01",
    "Aberto até 25h",
    "Item 25h",
    "Entrega em até 48h, abrimos das 9h às 25h",
    "Seg a sex, 25h30 às 18h",
    "9h60",
  ])("não grava %s e aponta o campo", async (horario) => {
    updateConfig.mockResolvedValue(true);
    await abrirTela();
    const campo = pegarCampo("store-business-hours");
    await act(async () => digitar(campo, horario));
    await act(async () => pegarBotaoSalvar().click());
    expect(updateConfig).not.toHaveBeenCalled();
    expect(campo.value).toBe(horario);
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(campo.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toMatch(/horário/i);
  });

  it("o aviso ensina a escrever um prazo (em 48h) quando o texto é recusado", async () => {
    await abrirTela();
    const campo = pegarCampo("store-business-hours");
    await act(async () =>
      digitar(campo, "Seg a Sex, 9h às 18h · Retirada até 48h"),
    );
    expect(
      document.getElementById(campo.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toMatch(/em 48h.*em até 48h/i);
  });

  it("o aviso ensina a escrever meia-noite", async () => {
    await abrirTela();
    const campo = pegarCampo("store-business-hours");
    await act(async () => digitar(campo, "Aberto das 9h às 25h"));
    expect(
      document.getElementById(campo.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toMatch(/meia-noite.*24h ou 00h/i);
  });

  it.each([
    "Ter-Sáb: 8h às 17h",
    "9h",
    "18h30",
    "Sob agendamento",
    "Aberto 24h",
    "Seg a Dom, 9h às 24h",
    "Seg a Sex 18:00 às 24:00",
    "Seg a Sex 18h00 às 24h00",
    "Respondemos em até 24h",
    "Entrega em até 48h",
    "Entrega em 48h",
    // Prazo escrito em MAIÚSCULAS (e com "ATÉ" acentuado) segue sendo prazo, não hora.
    "ENTREGA EM ATÉ 48H",
    "ENTREGA EM 48H",
    "Respondemos EM ATÉ 48H, abrimos das 9h às 18h",
  ])("grava o horário que a lojista digitar: %s", async (horario) => {
    updateConfig.mockResolvedValue(true);
    await abrirTela();

    await act(async () => digitar(pegarCampo("store-business-hours"), horario));
    await act(async () => {
      pegarBotaoSalvar().click();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(updateConfig).toHaveBeenCalledWith(
      { businessHours: horario },
      { isCurrent: expect.any(Function), silent: true },
    );
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("preserva e salva o horário digitado quando chega uma configuração externa", async () => {
    updateConfig.mockResolvedValue(true);
    await abrirTela();

    await act(async () =>
      digitar(pegarCampo("store-business-hours"), "Ter-Sáb: 8h às 17h"),
    );
    await act(async () => {
      mockConfig.current = {
        ...mockConfig.current,
        businessHours: "Seg-Sex: 10h às 16h",
      };
      for (const callback of mockConfig.listeners) callback();
    });

    expect(pegarCampo("store-business-hours").value).toBe("Ter-Sáb: 8h às 17h");
    expect(updateConfig).not.toHaveBeenCalled();
    await act(async () => {
      pegarBotaoSalvar().click();
    });

    expect(updateConfig).toHaveBeenCalledWith(
      { businessHours: "Ter-Sáb: 8h às 17h" },
      { isCurrent: expect.any(Function), silent: true },
    );
  });

  it("atualiza o horário sem rascunho quando chega uma configuração externa", async () => {
    await abrirTela();
    await act(async () => {
      mockConfig.current = {
        ...mockConfig.current,
        businessHours: "Seg-Sex: 10h às 16h",
      };
      for (const callback of mockConfig.listeners) callback();
    });

    expect(pegarCampo("store-business-hours").value).toBe(
      "Seg-Sex: 10h às 16h",
    );
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it("preserva o horário enquanto salva mesmo chegando uma configuração externa", async () => {
    let concluir!: (salvo: boolean) => void;
    updateConfig.mockReturnValue(
      new Promise<boolean>((resolve) => {
        concluir = resolve;
      }),
    );
    await abrirTela();
    await act(async () =>
      digitar(pegarCampo("store-business-hours"), "Ter-Sáb: 8h às 17h"),
    );
    await act(async () => {
      pegarBotaoSalvar().click();
    });
    expect(pegarCampo("store-business-hours").disabled).toBe(true);

    await act(async () => {
      mockConfig.current = {
        ...mockConfig.current,
        businessHours: "Seg-Sex: 10h às 16h",
      };
      for (const callback of mockConfig.listeners) callback();
    });

    expect(pegarCampo("store-business-hours").value).toBe("Ter-Sáb: 8h às 17h");
    expect(pegarCampo("store-business-hours").disabled).toBe(true);
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(updateConfig).toHaveBeenCalledWith(
      { businessHours: "Ter-Sáb: 8h às 17h" },
      { isCurrent: expect.any(Function), silent: true },
    );

    await act(async () => concluir(true));
    expect(pegarCampo("store-business-hours").value).toBe("Ter-Sáb: 8h às 17h");
    expect(pegarCampo("store-business-hours").disabled).toBe(false);
  });

  it("campo apagado grava NULL (a loja não disse — a vitrine omite)", async () => {
    updateConfig.mockResolvedValue(true);
    await abrirTela();

    await act(async () => digitar(pegarCampo("store-business-hours"), "   "));
    await act(async () => {
      pegarBotaoSalvar().click();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(updateConfig).toHaveBeenCalledWith(
      { businessHours: null },
      { isCurrent: expect.any(Function), silent: true },
    );
  });

  it("falha de gravação não comemora (mesma régua do ADMIN-010)", async () => {
    updateConfig.mockResolvedValue(false);
    await abrirTela();

    await act(async () =>
      digitar(pegarCampo("store-business-hours"), "Outro horário"),
    );
    await act(async () => {
      pegarBotaoSalvar().click();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
