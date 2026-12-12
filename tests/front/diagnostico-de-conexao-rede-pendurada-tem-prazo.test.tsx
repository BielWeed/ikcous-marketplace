// @vitest-environment jsdom
//
// Diagnostico de conexao com rede pendurada: sem prazo em cada tentativa,
// `setTestando(false)` nunca rodava e a tela ficava em "Testando..." para
// sempre. Com prazo curto, as 4 tentativas contam como falha e a tela termina
// com a frase da loja que nao respondeu e o botao solto.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PRAZO_DA_TENTATIVA_MS = 5_000;
const PAUSA_ENTRE_TENTATIVAS_MS = 200;

const { ADMIN_ID, PRODUTO_ID, consulta } = vi.hoisted(() => ({
  ADMIN_ID: "11111111-1111-4111-8111-111111111111",
  PRODUTO_ID: "22222222-2222-4222-8222-222222222222",
  consulta: {
    pendurada: false,
    chamadas: 0,
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: ADMIN_ID },
    session: { user: { id: ADMIN_ID } },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        limit: () => {
          if (tabela === "vw_produtos_public" && consulta.pendurada) {
            consulta.chamadas += 1;
            return new Promise<never>(() => undefined);
          }
          return Promise.resolve({
            data: [{ id: PRODUTO_ID }],
            error: null,
          });
        },
      }),
    }),
    functions: {
      invoke: () => Promise.resolve({ data: null, error: null }),
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Ajustes — diagnostico de conexao com rede pendurada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    consulta.pendurada = false;
    consulta.chamadas = 0;
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  function botaoPorTexto(trecho: string): HTMLButtonElement {
    const botao = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(trecho),
    );
    expect(botao, `botao ausente: "${trecho}"`).toBeDefined();
    return botao as HTMLButtonElement;
  }

  function diagnostico(): HTMLElement {
    return botaoPorTexto("Diagnóstico de Conexão").parentElement as HTMLElement;
  }

  async function abrirDiagnostico() {
    const { AdminSettingsView } = await import(
      "@/views/admin/AdminSettingsView"
    );
    await act(async () => {
      raiz.render(<AdminSettingsView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      botaoPorTexto("Minha loja está no ar?").click();
    });
  }

  it("4 consultas penduradas: estouram, soltam o botao e avisam", async () => {
    await abrirDiagnostico();
    consulta.pendurada = true;
    consulta.chamadas = 0;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await act(async () => {
      botaoPorTexto("Testar a conexão agora").click();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_TENTATIVA_MS - 1);
    });
    expect(consulta.chamadas).toBe(1);
    expect(botaoPorTexto("Testando…").disabled).toBe(true);

    const restante =
      4 * PRAZO_DA_TENTATIVA_MS +
      3 * PAUSA_ENTRE_TENTATIVAS_MS -
      (PRAZO_DA_TENTATIVA_MS - 1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(restante);
    });

    expect(consulta.chamadas).toBe(4);
    const botao = botaoPorTexto("Testar a conexão agora");
    expect(botao.disabled).toBe(false);
    const bloco = diagnostico();
    expect(bloco.textContent).toContain("A loja não respondeu");
    expect(bloco.textContent).toContain(
      "A loja não respondeu agora. Tente de novo em instantes.",
    );
    expect(bloco.textContent).not.toContain("Sem internet");
    expect(bloco.querySelector("details")?.textContent).toContain(
      "Tentativas sem resposta: 4 de 4",
    );
  });
});
