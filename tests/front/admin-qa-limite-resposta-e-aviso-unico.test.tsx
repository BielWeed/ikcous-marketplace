// @vitest-environment jsdom
//
// Item 2: AdminQAView + FolhaDeResposta — resposta acima do teto do banco
// (2000 caracteres) é limitada, sinalizada e barrada antes de enviar; e no
// estouro de prazo da rede (ou recusa) sai UM aviso só, sem dois toasts
// contraditórios.
import { PRAZO_DAS_ACOES_DO_PEDIDO_MS } from "@/lib/prazo-da-requisicao";
import { TETO_DA_RESPOSTA_DA_LOJA } from "@/lib/teto-da-resposta-da-loja";
import { limparCachesDeAdmin } from "@/utils/admin_cache";
import { AdminQAView } from "@/views/admin/AdminQAView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  pendurarResposta: false,
}));

const linha = {
  id: "q-limite-1",
  product_id: "prod-1",
  user_id: "cliente-1",
  question: "Qual o material do produto?",
  answers: [],
  created_at: "2026-11-07T12:00:00Z",
  user: { full_name: "Maria Teste" },
  product: { nome: "Camiseta" },
};

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: () => {
      const canal: Record<string, unknown> = {};
      canal.on = () => canal;
      canal.subscribe = () => canal;
      return canal;
    },
    removeChannel: () => Promise.resolve("ok"),
    rpc: (fn: string, args: unknown) => {
      h.rpc(fn, args);
      if (fn === "answer_question_atomic") {
        return h.pendurarResposta
          ? new Promise(() => {})
          : Promise.resolve({ data: true, error: null });
      }
      const promessa = Promise.resolve({
        data: { data: [linha], total_count: 1 },
        error: null,
      });
      return Object.assign(promessa, { abortSignal: () => promessa });
    },
    from: () => ({
      select: () =>
        Object.assign(Promise.resolve({ count: 1, error: null }), {
          eq: async () => ({ count: 1, error: null }),
        }),
    }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("sonner", () => ({
  toast: {
    error: h.toastError,
    success: h.toastSuccess,
    loading: vi.fn(),
  },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(async () => {
  limparCachesDeAdmin();
  vi.useFakeTimers();
  h.rpc.mockClear();
  h.toastError.mockClear();
  h.toastSuccess.mockClear();
  h.pendurarResposta = false;
  vi.spyOn(console, "error").mockImplementation(() => {});

  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  vi.stubGlobal("ResizeObserver", ObserverStub);
  vi.stubGlobal("IntersectionObserver", ObserverStub);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);

  await act(async () => {
    raiz.render(<AdminQAView active onNavigate={() => {}} />);
  });
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  limparCachesDeAdmin();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function abrirFolhaEDigitar(texto: string) {
  const responder = Array.from(document.body.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === "Responder",
  );
  expect(responder).toBeTruthy();
  await act(async () => {
    responder?.click();
  });
  const textarea =
    document.body.querySelector<HTMLTextAreaElement>("#merchant-answer");
  expect(textarea).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setter?.call(textarea, texto);
    textarea?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return textarea as HTMLTextAreaElement;
}

const botaoPublicar = () =>
  Array.from(document.body.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Publicar resposta"),
  ) as HTMLButtonElement | undefined;

describe("AdminQAView — teto de 2000 caracteres e aviso único", () => {
  it("limita o campo a 2000, avisa ao passar do teto e bloqueia o envio antes da rede", async () => {
    const textarea = await abrirFolhaEDigitar(
      "R".repeat(TETO_DA_RESPOSTA_DA_LOJA + 1),
    );

    expect(textarea.maxLength).toBe(TETO_DA_RESPOSTA_DA_LOJA);
    expect(textarea.getAttribute("aria-invalid")).toBe("true");
    expect(document.body.textContent).toContain(
      `máx. ${TETO_DA_RESPOSTA_DA_LOJA}`,
    );
    const alerta = document.body.querySelector<HTMLElement>(
      "#merchant-answer-limit",
    );
    expect(alerta?.getAttribute("role")).toBe("alert");
    expect(alerta?.textContent).toContain(
      `Máximo de ${TETO_DA_RESPOSTA_DA_LOJA} caracteres`,
    );

    const publicar = botaoPublicar();
    expect(publicar?.disabled).toBe(true);
    await act(async () => {
      publicar?.click();
    });
    expect(
      h.rpc.mock.calls.filter(([fn]) => fn === "answer_question_atomic"),
    ).toHaveLength(0);
    expect(h.toastError).not.toHaveBeenCalled();

    // Encurtando para o teto exato, o aviso some e o envio é liberado.
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(textarea, "R".repeat(TETO_DA_RESPOSTA_DA_LOJA));
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.body.querySelector("#merchant-answer-limit")).toBeNull();
    expect(botaoPublicar()?.disabled).toBe(false);
  });

  it("no estouro de rede ao publicar, emite exatamente UM aviso e preserva o texto", async () => {
    h.pendurarResposta = true;
    await abrirFolhaEDigitar("Algodão 100% penteado.");

    const publicar = botaoPublicar();
    expect(publicar?.disabled).toBe(false);

    await act(async () => {
      publicar?.click();
      await vi.advanceTimersByTimeAsync(PRAZO_DAS_ACOES_DO_PEDIDO_MS + 1);
    });

    expect(h.toastError).toHaveBeenCalledTimes(1);
    expect(h.toastError).toHaveBeenCalledWith(
      "Sem resposta da rede. Confira na lista antes de tentar de novo.",
    );
    expect(h.toastSuccess).not.toHaveBeenCalled();
    expect(
      document.body.querySelector<HTMLTextAreaElement>("#merchant-answer")
        ?.value,
    ).toBe("Algodão 100% penteado.");
  });
});
