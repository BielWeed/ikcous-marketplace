// @vitest-environment jsdom
//
// Risco alto (Pagamentos — FormasDePagamentoCard):
// 1. `FormasDePagamentoSection.alternar`: dois toques síncronos no mesmo tick
//    não disparam dois `updateConfig` concorrentes (lost-update da lista).
// 2. `FormasDePagamentoSection.alternar`: early returns de validação
//    (`somenteLeitura`, última forma sem Pix, `isOffline`) e falhas nunca
//    travam `salvandoRef`.
// 3. `CartaoPeloAppBloco.salvar`: toques síncronos no mesmo tick em Crédito e
//    Débito não disparam duas leituras+gravações concorrentes (lost-update
//    onde Débito apagava Crédito).
// 4. `CartaoPeloAppBloco.salvar`: early return offline e falha na leitura/RPC
//    nunca travam `salvandoRef`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { banco, toastSucesso, toastErro } = vi.hoisted(() => ({
  banco: {
    linha: { credito: false, debito: false, parcelas_max: 6 } as unknown,
    leituraControlada: null as (() => Promise<unknown>) | null,
    rpc: vi.fn(),
  },
  toastSucesso: vi.fn(),
  toastErro: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (banco.leituraControlada) {
              return banco.leituraControlada();
            }
            return { data: banco.linha, error: null };
          },
        }),
      }),
    }),
    rpc: (...args: unknown[]) => banco.rpc(...args),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: toastSucesso, error: toastErro },
}));

import {
  CartaoPeloAppBloco,
  FormasDePagamentoSection,
} from "@/components/admin/settings/FormasDePagamentoCard";
import { haptic } from "@/utils/haptic";

function interruptor(raizDom: ParentNode, rotulo: string): HTMLButtonElement {
  const el = raizDom.querySelector<HTMLButtonElement>(
    `[role="switch"][aria-label="${rotulo}"]`,
  );
  if (!el) throw new Error(`Switch "${rotulo}" não encontrado`);
  return el;
}

describe("FormasDePagamentoSection — trava síncrona contra lost-update", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    toastSucesso.mockReset();
    toastErro.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  it("dois cliques síncronos no mesmo tick em switches diferentes disparam apenas um updateConfig", async () => {
    let resolverUpdate!: (ok: boolean) => void;
    const updateConfig = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolverUpdate = resolve;
        }),
    );

    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div />}
          formasNaEntrega={["pix"]}
          pixLigado={true}
          pixChaveOk={true}
          isOffline={false}
          updateConfig={updateConfig}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });

    const swCartao = interruptor(hospedeiro, "Cartão na entrega ou retirada");
    const swDinheiro = interruptor(
      hospedeiro,
      "Dinheiro na entrega ou retirada",
    );

    // Dois cliques no MESMO tick antes de o React desabilitar os switches.
    await act(async () => {
      swCartao.click();
      swDinheiro.click();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolverUpdate(true);
    });
  });

  it("early returns (última forma sem Pix e offline) e falha não travam salvandoRef", async () => {
    const updateConfig = vi.fn().mockRejectedValueOnce(new Error("falha"));

    // 1) Tentar desligar última forma sem Pix ligado -> early return de validação.
    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div />}
          formasNaEntrega={["pix"]}
          pixLigado={false}
          pixChaveOk={false}
          isOffline={false}
          updateConfig={updateConfig}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });
    await act(async () => {
      interruptor(hospedeiro, "Pix na entrega ou retirada").click();
    });
    expect(updateConfig).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledTimes(1);

    // 2) Tentar salvar offline -> early return de offline.
    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div />}
          formasNaEntrega={["pix"]}
          pixLigado={true}
          pixChaveOk={true}
          isOffline={true}
          updateConfig={updateConfig}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });
    await act(async () => {
      interruptor(hospedeiro, "Cartão na entrega ou retirada").click();
    });
    expect(updateConfig).not.toHaveBeenCalled();

    // 3) Volta online: primeira chamada falha, `finally` libera a ref e segunda funciona.
    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div />}
          formasNaEntrega={["pix"]}
          pixLigado={true}
          pixChaveOk={true}
          isOffline={false}
          updateConfig={updateConfig}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });
    await act(async () => {
      interruptor(hospedeiro, "Cartão na entrega ou retirada").click();
    });
    expect(updateConfig).toHaveBeenCalledTimes(1);

    updateConfig.mockResolvedValueOnce(true);
    await act(async () => {
      interruptor(hospedeiro, "Cartão na entrega ou retirada").click();
    });
    expect(updateConfig).toHaveBeenCalledTimes(2);
  });

  it("se haptic.light lançar, finally libera salvandoRef e onDirtyMudou(false) para a tentativa seguinte", async () => {
    const updateConfig = vi.fn().mockResolvedValue(true);
    const onDirtyMudou = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div />}
          formasNaEntrega={["pix"]}
          pixLigado={true}
          pixChaveOk={true}
          isOffline={false}
          updateConfig={updateConfig}
          onDirtyMudou={onDirtyMudou}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });

    vi.spyOn(haptic, "light").mockImplementationOnce(() => {
      throw new Error("haptic indisponível");
    });

    await act(async () => {
      interruptor(hospedeiro, "Cartão na entrega ou retirada").click();
    });

    expect(updateConfig).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledWith("Erro ao atualizar a configuração");
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
    expect(
      interruptor(hospedeiro, "Cartão na entrega ou retirada").disabled,
    ).toBe(false);

    // Próximo clique não fica preso em salvandoRef e grava normalmente.
    await act(async () => {
      interruptor(hospedeiro, "Cartão na entrega ou retirada").click();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});

describe("CartaoPeloAppBloco — trava síncrona contra lost-update de Crédito/Débito", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    banco.linha = { credito: false, debito: false, parcelas_max: 6 };
    banco.leituraControlada = null;
    banco.rpc.mockReset();
    banco.rpc.mockImplementation(async (_nome: string, p: any) => {
      banco.linha = {
        credito: p.p_credito,
        debito: p.p_debito,
        parcelas_max: p.p_parcelas_max,
      };
      return {
        data: {
          id: 1,
          ...p,
          credito: p.p_credito,
          debito: p.p_debito,
          parcelas_max: p.p_parcelas_max,
        },
        error: null,
      };
    });
    toastSucesso.mockReset();
    toastErro.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function esperar() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }

  it("cliques síncronos no mesmo tick em Crédito e Débito disparam apenas uma leitura+gravação (sem lost-update)", async () => {
    await act(async () => {
      raiz.render(<CartaoPeloAppBloco pixLigado={true} isOffline={false} />);
    });
    await esperar();

    let leiturasPreSave = 0;
    const liberadores: Array<() => void> = [];
    banco.leituraControlada = () => {
      leiturasPreSave += 1;
      return new Promise((resolve) => {
        liberadores.push(() => resolve({ data: banco.linha, error: null }));
      });
    };

    const swCredito = interruptor(hospedeiro, "Cartão de crédito pelo app");
    const swDebito = interruptor(hospedeiro, "Cartão de débito pelo app");

    // Dispara Crédito e Débito no MESMO tick (antes de `salvando` virar true).
    await act(async () => {
      swCredito.click();
      swDebito.click();
    });

    expect(leiturasPreSave).toBe(1);

    await act(async () => {
      for (const liberar of liberadores) liberar();
    });
    await esperar();

    expect(banco.rpc).toHaveBeenCalledTimes(1);
    expect(banco.linha).toEqual({
      credito: true,
      debito: false,
      parcelas_max: 6,
    });
  });

  it("early return offline e falha na conferência prévia não travam salvandoRef", async () => {
    await act(async () => {
      raiz.render(<CartaoPeloAppBloco pixLigado={true} isOffline={true} />);
    });
    await esperar();

    // 1) Offline: early return não trava a ref.
    await act(async () => {
      interruptor(hospedeiro, "Cartão de crédito pelo app").click();
    });
    expect(banco.rpc).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledWith("Você está offline");

    // 2) Online, mas conferência prévia falha: `finally` deve liberar a ref.
    banco.leituraControlada = async () => ({
      data: null,
      error: { message: "erro" },
    });
    await act(async () => {
      raiz.render(<CartaoPeloAppBloco pixLigado={true} isOffline={false} />);
    });
    await act(async () => {
      interruptor(hospedeiro, "Cartão de crédito pelo app").click();
    });
    await esperar();
    expect(banco.rpc).not.toHaveBeenCalled();

    // 3) Conferência volta a funcionar: novo clique grava normalmente.
    banco.leituraControlada = null;
    await act(async () => {
      interruptor(hospedeiro, "Cartão de crédito pelo app").click();
    });
    await esperar();
    expect(banco.rpc).toHaveBeenCalledTimes(1);
  });

  it("se haptic.light lançar, finally libera salvandoRef e onDirtyMudou(false) para a tentativa seguinte", async () => {
    const onDirtyMudou = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <CartaoPeloAppBloco
          pixLigado={true}
          isOffline={false}
          onDirtyMudou={onDirtyMudou}
        />,
      );
    });
    await esperar();

    vi.spyOn(haptic, "light").mockImplementationOnce(() => {
      throw new Error("haptic indisponível");
    });

    await act(async () => {
      interruptor(hospedeiro, "Cartão de crédito pelo app").click();
    });
    await esperar();

    expect(banco.rpc).not.toHaveBeenCalled();
    expect(toastErro).toHaveBeenCalledWith("haptic indisponível");
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
    expect(interruptor(hospedeiro, "Cartão de crédito pelo app").disabled).toBe(
      false,
    );

    // Próximo clique grava normalmente (salvandoRef foi solto no finally).
    await act(async () => {
      interruptor(hospedeiro, "Cartão de crédito pelo app").click();
    });
    await esperar();

    expect(banco.rpc).toHaveBeenCalledTimes(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});
