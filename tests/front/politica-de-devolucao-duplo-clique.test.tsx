// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, maybeSingle, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle }) }),
    }),
  },
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeAddress: "Rua das Flores, 100 — Centro" },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" } }),
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const LINHA = {
  id: 1,
  prazo_arrependimento_dias: 7,
  prazo_troca_dias: 30,
  prazo_vicio_dias: 90,
  aceita_troca: true,
  aceita_vale: true,
  exige_fotos_vicio: true,
  metodos_locais: ["entrega_na_loja", "coleta"],
  metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
  reembolso_momento: "ao_receber",
  frete_troca_pago_por: "cliente",
  categorias_sem_troca: [],
  texto_politica: "Política salva",
  endereco_devolucao: null,
  updated_at: "2026-09-26T10:00:00Z",
  updated_by: null,
};

describe("PoliticaDeDevolucaoSection — proteção contra duplo clique", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    maybeSingle.mockResolvedValue({ data: LINHA, error: null });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    sessionStorage.clear();
  });

  async function montar(isOffline = false) {
    const { PoliticaDeDevolucaoSection } = await import(
      "@/components/admin/settings/PoliticaDeDevolucaoSection"
    );
    await act(async () => {
      raiz.render(
        <PoliticaDeDevolucaoSection ativa={true} isOffline={isOffline} />,
      );
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  function digitarTextarea(texto: string) {
    const campo = hospedeiro.querySelector(
      "#politica-texto",
    ) as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    setter?.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }

  function digitarArrependimento(valor: string) {
    const campo = hospedeiro.querySelector(
      "#politica-arrependimento",
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }

  const botaoSalvar = () =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      /Salvar política|Política salva/.test(b.textContent?.trim() ?? ""),
    ) as HTMLButtonElement;

  it("duplo clique síncrono em Salvar política dispara 1 única RPC salvar_politica_de_devolucao", async () => {
    const pendente = deferred<{ data: unknown; error: null }>();
    rpc.mockReturnValue(pendente.promise);

    await montar();
    await act(async () => {
      digitarTextarea("Política atualizada");
    });

    const botao = botaoSalvar();
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
      botao.click();
    });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "salvar_politica_de_devolucao",
      expect.any(Object),
    );

    await act(async () => {
      pendente.resolve({
        data: { ...LINHA, texto_politica: "Política atualizada" },
        error: null,
      });
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  });

  it("falha na RPC não trava salvandoRef para o próximo salvamento", async () => {
    rpc
      .mockRejectedValueOnce(new Error("falha transitória"))
      .mockImplementationOnce(
        (_nome: string, args: { p: Record<string, unknown> }) =>
          Promise.resolve({ data: { ...LINHA, ...args.p }, error: null }),
      );

    await montar();
    await act(async () => {
      digitarArrependimento("10");
    });

    await act(async () => {
      botaoSalvar().click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(rpc).toHaveBeenCalledTimes(1);

    await act(async () => {
      botaoSalvar().click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
