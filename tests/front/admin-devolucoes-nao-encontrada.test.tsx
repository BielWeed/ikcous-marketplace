// @vitest-environment jsdom
import { DetalheDaDevolucao } from "@/components/admin/devolucoes/DetalheDaDevolucao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, createSignedUrl } = vi.hoisted(() => ({
  rpc: vi.fn(),
  createSignedUrl: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    storage: { from: () => ({ createSignedUrl }) },
    from: () => ({
      select: () => ({
        in: () => Promise.resolve({ data: [], error: null }),
        eq: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
  },
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const UUID_INEXISTENTE = "00000000-0000-4000-8000-000000000404";

let tela: HTMLDivElement;
let raiz: Root;
const onFechar = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  createSignedUrl.mockResolvedValue({ data: null, error: null });
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  vi.unstubAllGlobals();
});

async function abrir(id: string) {
  await act(async () => {
    raiz.render(
      <DetalheDaDevolucao
        id={id}
        onFechar={onFechar}
        onMudou={vi.fn()}
        onSujoMudou={vi.fn()}
        onAbrirPedido={vi.fn()}
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe("DetalheDaDevolucao — id malformado ou devolução inexistente", () => {
  it.each(["", "abc"])(
    "mostra Devolução não encontrada sem chamar RPC e sem Tentar de novo para id=%j",
    async (idInvalido) => {
      await abrir(idInvalido);

      expect(tela.textContent).toContain("Devolução não encontrada");
      expect(tela.textContent).not.toContain(
        "Não consegui carregar esta devolução.",
      );
      expect(tela.textContent).not.toContain("Tentar de novo");
      expect(rpc).not.toHaveBeenCalled();

      const fechar = tela.querySelector<HTMLButtonElement>(
        'button[aria-label="Fechar devolução"]',
      );
      expect(fechar).not.toBeNull();
      await act(async () => fechar?.click());
      expect(onFechar).toHaveBeenCalledTimes(1);
    },
  );

  it("mostra Devolução não encontrada sem Tentar de novo quando a RPC devolve P0002", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "Devolução não encontrada." },
    });

    await abrir(UUID_INEXISTENTE);

    expect(rpc).toHaveBeenCalledWith("devolucao_detalhe", {
      p_id: UUID_INEXISTENTE,
    });
    expect(tela.textContent).toContain("Devolução não encontrada");
    expect(tela.textContent).not.toContain("Tentar de novo");
    expect(tela.textContent).not.toContain(
      "Não consegui carregar esta devolução.",
    );
  });

  it("mostra Devolução não encontrada sem Tentar de novo quando a RPC responde sem erro com data null", async () => {
    rpc.mockResolvedValue({ data: null, error: null });

    await abrir(UUID_INEXISTENTE);

    expect(tela.textContent).toContain("Devolução não encontrada");
    expect(tela.textContent).not.toContain("Tentar de novo");
    expect(tela.textContent).not.toContain(
      "Não consegui carregar esta devolução.",
    );
  });

  it("mantém erro com Tentar de novo para falha de rede", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "500", message: "Failed to fetch" },
    });

    await abrir(UUID_INEXISTENTE);

    expect(tela.textContent).toContain("Não consegui carregar esta devolução.");
    expect(tela.textContent).toContain("Tentar de novo");
    expect(tela.textContent).not.toContain("Devolução não encontrada");
  });
});
