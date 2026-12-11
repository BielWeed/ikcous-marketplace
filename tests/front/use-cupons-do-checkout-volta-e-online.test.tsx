// @vitest-environment jsdom
//
// Defeito 5: useCuponsDoCheckout rebusca ao voltar à aba (respeitando cooldown
// e mantendo a lista atual na tela enquanto busca) e ao recuperar conexão.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: (...args: unknown[]) => rpc(...args) },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Retorno = ReturnType<
  typeof import("@/hooks/useCuponsDoCheckout").useCuponsDoCheckout
>;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let ultimo: Retorno | null = null;

async function montar(props: {
  subtotal: number;
  userId: string | null;
  ligado: boolean;
}) {
  const { useCuponsDoCheckout } = await import("@/hooks/useCuponsDoCheckout");
  function Sonda(p: typeof props) {
    const valor = useCuponsDoCheckout(p);
    useEffect(() => {
      ultimo = valor;
    });
    return null;
  }
  await act(async () => {
    raiz.render(<Sonda {...props} />);
  });
}

const esperarPausa = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
};

const linha = (codigo: string) => ({
  codigo,
  tipo: "fixed",
  valor: 10,
  minimo: 0,
  valido_ate: null,
  exclusivo: false,
  aplica: true,
  falta: 0,
  desconto: 10,
});

function definirVisibilidade(estado: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: estado,
  });
}

describe("useCuponsDoCheckout — reconsulta ao voltar à aba e quando a rede volta", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rpc.mockReset();
    ultimo = null;
    definirVisibilidade("visible");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
  });

  it("ao voltar à aba depois do cooldown, rebusca mantendo a lista atual visível e ignora volta imediata", async () => {
    let soltarSegunda: (v: unknown) => void = () => {};
    rpc
      .mockResolvedValueOnce({ data: [linha("VELHO10")], error: null })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            soltarSegunda = resolve;
          }),
      );

    await montar({ subtotal: 100, userId: "ana", ligado: true });
    await esperarPausa();
    expect(ultimo?.cupons.map((c) => c.codigo)).toEqual(["VELHO10"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });

    await act(async () => {
      definirVisibilidade("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(rpc).toHaveBeenCalledTimes(2);
    // Lista atual permanece visível durante a reconsulta silenciosa.
    expect(ultimo?.situacao).toBe("pronto");
    expect(ultimo?.cupons.map((c) => c.codigo)).toEqual(["VELHO10"]);

    await act(async () => {
      soltarSegunda({
        data: [linha("VELHO10"), linha("NOVO20")],
        error: null,
      });
    });

    expect(ultimo?.cupons.map((c) => c.codigo)).toEqual(["VELHO10", "NOVO20"]);

    // Volta antes do cooldown de 20 s não dispara nova RPC.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("quando a carga inicial falhou, retenta automaticamente ao receber o evento online", async () => {
    rpc
      .mockResolvedValueOnce({
        data: null,
        error: { message: "Failed to fetch" },
      })
      .mockResolvedValueOnce({ data: [linha("VOLTOU15")], error: null });

    await montar({ subtotal: 100, userId: null, ligado: true });
    await esperarPausa();
    expect(ultimo?.situacao).toBe("erro");

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(ultimo?.situacao).toBe("pronto");
    expect(ultimo?.cupons.map((c) => c.codigo)).toEqual(["VOLTOU15"]);
  });
});
