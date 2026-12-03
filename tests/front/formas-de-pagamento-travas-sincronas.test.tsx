// @vitest-environment jsdom
//
// Blindagem L12 — travas síncronas e proteções contra corrida em
// `FormasDePagamentoSection` e `CartaoPeloAppBloco`:
//  - cliques simultâneos/mesmo tick em Crédito + Débito (ou duplo clique no
//    mesmo interruptor) disparam 1 única conferência e 1 única gravação;
//  - `onDirtyMudou` mantém paridade exata [[true], [false]] mesmo sob clique
//    duplo, erro, timeout ou unmount durante o voo (contrato de contador em
//    AdminSettingsView.registrarGravacaoDePagamento);
//  - releitura atrasada após timeout não sobrescreve gravação mais nova nem
//    atualiza componente desmontado;
//  - duplo clique síncrono nos switches `pix`/`card`/`cash` dispara 1 única
//    `updateConfig` e libera no `finally`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type LinhaCartao = {
  credito: boolean;
  debito: boolean;
  parcelas_max: number;
};

type RespostaLeitura = { data: LinhaCartao | null; error: unknown };
type RespostaRpc = { data: unknown; error: unknown };

const { banco, toastErro, toastSucesso } = vi.hoisted(() => ({
  banco: {
    linha: { credito: false, debito: false, parcelas_max: 6 } as LinhaCartao,
    leituras: [] as ((r: RespostaLeitura) => void)[],
    segurarProximaLeitura: false,
    maybeSingle: vi.fn(),
    rpc: vi.fn(),
  },
  toastErro: vi.fn(),
  toastSucesso: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => banco.maybeSingle(),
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
import type { FormaDePagamentoNaEntrega } from "@/lib/formas-de-pagamento-na-entrega";
import { PRAZO_DA_CONSULTA_DO_PAINEL_MS } from "@/lib/prazo-da-requisicao";
import type { StoreConfig } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type UpdateConfig = (
  updates: Partial<StoreConfig>,
  options?: {
    readonly silentSuccess?: boolean;
    readonly vistos?: {
      readonly formasPagamentoEntrega?: readonly FormaDePagamentoNaEntrega[];
    };
  },
) => Promise<boolean>;

describe("CartaoPeloAppBloco — travas síncronas, gerações e paridade de onDirtyMudou", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onDirtyMudou = vi.fn<(dirty: boolean) => void>();

  beforeEach(() => {
    banco.linha = { credito: false, debito: false, parcelas_max: 6 };
    banco.leituras.length = 0;
    banco.segurarProximaLeitura = false;
    banco.maybeSingle.mockReset();
    banco.maybeSingle.mockImplementation((): Promise<RespostaLeitura> => {
      if (banco.segurarProximaLeitura) {
        banco.segurarProximaLeitura = false;
        return new Promise<RespostaLeitura>((resolve) => {
          banco.leituras.push(resolve);
        });
      }
      return Promise.resolve({ data: { ...banco.linha }, error: null });
    });
    banco.rpc.mockReset();
    banco.rpc.mockImplementation(
      async (
        _nome: string,
        p: { p_credito: boolean; p_debito: boolean; p_parcelas_max: number },
      ): Promise<RespostaRpc> => {
        banco.linha = {
          credito: p.p_credito,
          debito: p.p_debito,
          parcelas_max: p.p_parcelas_max,
        };
        return { data: { id: 1, ...banco.linha }, error: null };
      },
    );
    onDirtyMudou.mockReset();
    toastErro.mockReset();
    toastSucesso.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function assentar() {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(10);
      else await new Promise((r) => setTimeout(r, 10));
    });
  }

  async function montar(props?: {
    isOffline?: boolean;
    relerGatilho?: number;
  }) {
    await act(async () => {
      raiz.render(
        <CartaoPeloAppBloco
          pixLigado={true}
          isOffline={props?.isOffline ?? false}
          onDirtyMudou={onDirtyMudou}
          relerGatilho={props?.relerGatilho ?? 0}
        />,
      );
    });
    await assentar();
  }

  function interruptor(rotulo: string): HTMLButtonElement {
    const alvo = hospedeiro.querySelector<HTMLButtonElement>(
      `[role="switch"][aria-label="${rotulo}"]`,
    );
    if (!alvo) throw new Error(`Interruptor "${rotulo}" não encontrado.`);
    return alvo;
  }

  const credito = () => interruptor("Cartão de crédito pelo app");
  const debito = () => interruptor("Cartão de débito pelo app");

  it("cliques simultâneos no mesmo tick em Crédito + Débito disparam 1 única gravação e balanceiam onDirtyMudou", async () => {
    await montar();
    banco.maybeSingle.mockClear();

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      (
        _nome: string,
        p: { p_credito: boolean; p_debito: boolean; p_parcelas_max: number },
      ) =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () => {
            banco.linha = {
              credito: p.p_credito,
              debito: p.p_debito,
              parcelas_max: p.p_parcelas_max,
            };
            resolve({ data: { id: 1, ...banco.linha }, error: null });
          };
        }),
    );

    await act(async () => {
      credito().click();
      debito().click();
    });
    await assentar();

    try {
      expect(banco.maybeSingle).toHaveBeenCalledTimes(1);
      expect(banco.rpc).toHaveBeenCalledTimes(1);
      expect(banco.rpc.mock.calls[0][1]).toEqual({
        p_credito: true,
        p_debito: false,
        p_parcelas_max: 6,
      });
      expect(onDirtyMudou.mock.calls).toEqual([[true]]);
    } finally {
      await act(async () => {
        concluirRpc();
      });
    }
    await assentar();

    expect(banco.rpc).toHaveBeenCalledTimes(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
    expect(credito().getAttribute("data-state")).toBe("checked");
    expect(debito().getAttribute("data-state")).toBe("unchecked");

    // Após o finally, o próximo clique em Débito volta a funcionar.
    await act(async () => {
      debito().click();
    });
    await assentar();

    expect(banco.rpc).toHaveBeenCalledTimes(2);
    expect(banco.rpc.mock.calls[1][1]).toEqual({
      p_credito: true,
      p_debito: true,
      p_parcelas_max: 6,
    });
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("duplo clique síncrono no mesmo interruptor de Crédito dispara apenas 1 gravação", async () => {
    await montar();
    banco.maybeSingle.mockClear();

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      (
        _nome: string,
        p: { p_credito: boolean; p_debito: boolean; p_parcelas_max: number },
      ) =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () => {
            banco.linha = {
              credito: p.p_credito,
              debito: p.p_debito,
              parcelas_max: p.p_parcelas_max,
            };
            resolve({ data: { id: 1, ...banco.linha }, error: null });
          };
        }),
    );

    await act(async () => {
      credito().click();
      credito().click();
    });
    await assentar();

    try {
      expect(banco.maybeSingle).toHaveBeenCalledTimes(1);
      expect(banco.rpc).toHaveBeenCalledTimes(1);
      expect(onDirtyMudou.mock.calls).toEqual([[true]]);
    } finally {
      await act(async () => {
        concluirRpc();
      });
    }
    await assentar();

    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
  });

  it("offline não trava salvandoRef e permite gravar assim que volta a ficar online", async () => {
    await montar({ isOffline: true });

    await act(async () => {
      credito().click();
    });
    await assentar();

    expect(toastErro).toHaveBeenCalledWith("Você está offline");
    expect(banco.rpc).not.toHaveBeenCalled();
    expect(onDirtyMudou).not.toHaveBeenCalled();

    await montar({ isOffline: false });
    await act(async () => {
      credito().click();
    });
    await assentar();

    expect(banco.rpc).toHaveBeenCalledTimes(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
  });

  it("unmount durante gravação em voo ainda solta onDirtyMudou(false) ao finalizar", async () => {
    await montar();

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      (
        _nome: string,
        p: { p_credito: boolean; p_debito: boolean; p_parcelas_max: number },
      ) =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () => {
            banco.linha = {
              credito: p.p_credito,
              debito: p.p_debito,
              parcelas_max: p.p_parcelas_max,
            };
            resolve({ data: { id: 1, ...banco.linha }, error: null });
          };
        }),
    );

    await act(async () => {
      credito().click();
    });
    await assentar();
    expect(onDirtyMudou.mock.calls).toEqual([[true]]);

    // Desmonta antes da RPC responder.
    act(() => {
      raiz.unmount();
    });

    await act(async () => {
      concluirRpc();
    });
    await assentar();

    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
  });

  it("unmount antes de estourar timeout ainda solta onDirtyMudou(false) e não dispara releitura órfã", async () => {
    vi.useFakeTimers();
    await montar();
    banco.maybeSingle.mockClear();

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      () =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () =>
            resolve({ data: { id: 1, ...banco.linha }, error: null });
        }),
    );

    await act(async () => {
      credito().click();
    });
    await assentar();
    expect(onDirtyMudou.mock.calls).toEqual([[true]]);
    expect(banco.maybeSingle).toHaveBeenCalledTimes(1);

    act(() => {
      raiz.unmount();
    });

    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS);
      });

      expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
      // Não dispara releitura extra depois de desmontado.
      expect(banco.maybeSingle).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        concluirRpc();
      });
    }
  });

  it("releitura atrasada após timeout não sobrescreve gravação mais nova confirmada depois", async () => {
    vi.useFakeTimers();
    banco.linha = { credito: false, debito: false, parcelas_max: 6 };
    await montar();

    let concluirPrimeiraRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      () =>
        new Promise<RespostaRpc>((resolve) => {
          concluirPrimeiraRpc = () =>
            resolve({ data: { id: 1, ...banco.linha }, error: null });
        }),
    );

    await act(async () => {
      credito().click();
    });
    await assentar();

    // A releitura disparada pelo catch de timeout vai ficar pendente.
    banco.segurarProximaLeitura = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS);
    });
    expect(banco.leituras).toHaveLength(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);

    // A primeira RPC enfim termina para liberar a fila de config-do-cartao.
    await act(async () => {
      concluirPrimeiraRpc();
    });

    // O painel dispara uma releitura mais nova (relerGatilho) trazendo o estado
    // atual e a lojista grava crédito=true.
    await montar({ relerGatilho: 1 });
    expect(credito().getAttribute("data-state")).toBe("unchecked");

    await act(async () => {
      credito().click();
    });
    await assentar();
    expect(credito().getAttribute("data-state")).toBe("checked");

    // A releitura atrasada do timeout enfim chega trazendo crédito=false (velho).
    await act(async () => {
      banco.leituras[0]({
        data: { credito: false, debito: false, parcelas_max: 6 },
        error: null,
      });
    });
    await assentar();

    // O estado confirmado mais novo (crédito ligado) permanece intocado.
    expect(credito().getAttribute("data-state")).toBe("checked");
  });

  it("leitura disparada por relerGatilho durante gravação em voo não sobrescreve a gravação confirmada depois", async () => {
    banco.linha = { credito: false, debito: false, parcelas_max: 6 };
    await montar({ relerGatilho: 0 });
    expect(credito().getAttribute("data-state")).toBe("unchecked");

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      (
        _nome: string,
        p: { p_credito: boolean; p_debito: boolean; p_parcelas_max: number },
      ) =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () => {
            banco.linha = {
              credito: p.p_credito,
              debito: p.p_debito,
              parcelas_max: p.p_parcelas_max,
            };
            resolve({ data: { id: 1, ...banco.linha }, error: null });
          };
        }),
    );

    // 1) Lojista clica em Crédito; a RPC fica em voo.
    await act(async () => {
      credito().click();
    });
    await assentar();
    expect(banco.rpc).toHaveBeenCalledTimes(1);

    // 2) Enquanto a RPC está em voo, relerGatilho muda (ex.: seção reaberta) e
    // dispara uma leitura que fica pendente (vivo === true até o fim do teste).
    banco.segurarProximaLeitura = true;
    await act(async () => {
      raiz.render(
        <CartaoPeloAppBloco
          pixLigado={true}
          isOffline={false}
          onDirtyMudou={onDirtyMudou}
          relerGatilho={1}
        />,
      );
    });
    await assentar();
    expect(banco.leituras).toHaveLength(1);

    // 3) A gravação de Crédito=true confirma antes de a releitura responder.
    await act(async () => {
      concluirRpc();
    });
    await assentar();
    expect(credito().getAttribute("data-state")).toBe("checked");

    // 4) A releitura disparada no passo 2 chega atrasada com Crédito=false.
    await act(async () => {
      banco.leituras[0]({
        data: { credito: false, debito: false, parcelas_max: 6 },
        error: null,
      });
    });
    await assentar();

    // A geração mais nova (da gravação confirmada) prevalece.
    expect(credito().getAttribute("data-state")).toBe("checked");
  });

  it("releitura atrasada após timeout não atualiza estado se o componente já foi desmontado", async () => {
    vi.useFakeTimers();
    await montar();

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      () =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () =>
            resolve({ data: { id: 1, ...banco.linha }, error: null });
        }),
    );

    await act(async () => {
      credito().click();
    });
    await assentar();

    banco.segurarProximaLeitura = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS);
    });
    expect(banco.leituras).toHaveLength(1);

    // Desmonta enquanto a releitura pós-timeout ainda está pendente.
    act(() => {
      raiz.unmount();
    });

    try {
      await act(async () => {
        banco.leituras[0]({
          data: { credito: true, debito: false, parcelas_max: 6 },
          error: null,
        });
      });
      await assentar();
      expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
    } finally {
      await act(async () => {
        concluirRpc();
      });
    }
  });

  it("falha na conferência prévia e erro de permissão na RPC liberam salvandoRef e balanceiam onDirtyMudou", async () => {
    await montar();

    // 1) Conferência prévia (buscarConfigDoCartao(true)) retorna erro -> early return no try.
    banco.maybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "falha temporária" },
    });
    await act(async () => {
      credito().click();
    });
    await assentar();

    expect(banco.rpc).not.toHaveBeenCalled();
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);

    // 2) RPC rejeita com erro 42501 (sem permissão) -> catch não-timeout + finally.
    banco.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "permission denied" },
    });
    await act(async () => {
      credito().click();
    });
    await assentar();

    expect(banco.rpc).toHaveBeenCalledTimes(1);
    expect(toastErro).toHaveBeenCalledWith(
      "Só o administrador da loja pode mudar o cartão pelo app.",
    );
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true], [false]]);

    // 3) Após os dois erros, salvandoRef está livre e nova gravação confirma normalmente.
    await act(async () => {
      credito().click();
    });
    await assentar();

    expect(banco.rpc).toHaveBeenCalledTimes(2);
    expect(credito().getAttribute("data-state")).toBe("checked");
    expect(onDirtyMudou.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
      [true],
      [false],
    ]);
  });

  it("relerGatilho pendente antes do timeout não sobrescreve a releitura pós-timeout", async () => {
    vi.useFakeTimers();
    banco.linha = { credito: false, debito: false, parcelas_max: 6 };
    await montar({ relerGatilho: 0 });

    let concluirRpc!: () => void;
    banco.rpc.mockImplementationOnce(
      () =>
        new Promise<RespostaRpc>((resolve) => {
          concluirRpc = () =>
            resolve({ data: { id: 1, ...banco.linha }, error: null });
        }),
    );

    await act(async () => {
      credito().click();
    });
    await assentar();

    // relerGatilho dispara uma leitura enquanto a RPC ainda está em voo.
    banco.segurarProximaLeitura = true;
    await act(async () => {
      raiz.render(
        <CartaoPeloAppBloco
          pixLigado={true}
          isOffline={false}
          onDirtyMudou={onDirtyMudou}
          relerGatilho={1}
        />,
      );
    });
    await assentar();
    expect(banco.leituras).toHaveLength(1);

    // Timeout dispara releitura pós-timeout que traz o estado verdadeiro (crédito=true).
    banco.linha = { credito: true, debito: false, parcelas_max: 6 };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS);
    });
    await assentar();
    expect(credito().getAttribute("data-state")).toBe("checked");

    try {
      // A leitura velha do relerGatilho=1 chega atrasada com crédito=false.
      await act(async () => {
        banco.leituras[0]({
          data: { credito: false, debito: false, parcelas_max: 6 },
          error: null,
        });
      });
      await assentar();

      // A geração incrementada na releitura pós-timeout descarta a leitura velha.
      expect(credito().getAttribute("data-state")).toBe("checked");
    } finally {
      await act(async () => {
        concluirRpc();
      });
    }
  });
});

describe("FormasDePagamentoSection — trava síncrona nos switches da entrega", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onDirtyMudou = vi.fn<(dirty: boolean) => void>();
  const updateConfig = vi.fn<UpdateConfig>();

  beforeEach(() => {
    onDirtyMudou.mockReset();
    updateConfig.mockReset();
    updateConfig.mockResolvedValue(true);
    toastErro.mockReset();
    toastSucesso.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  async function assentar() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }

  async function montar(opcoes?: {
    formas?: readonly FormaDePagamentoNaEntrega[];
    pixLigado?: boolean;
    isOffline?: boolean;
    somenteLeitura?: boolean;
  }) {
    await act(async () => {
      raiz.render(
        <FormasDePagamentoSection
          cartaoPeloApp={<div data-testid="cartao-stub" />}
          formasNaEntrega={opcoes?.formas ?? ["pix", "card", "cash"]}
          pixLigado={opcoes?.pixLigado ?? true}
          pixChaveOk={true}
          isOffline={opcoes?.isOffline ?? false}
          somenteLeitura={opcoes?.somenteLeitura ?? false}
          updateConfig={updateConfig}
          onDirtyMudou={onDirtyMudou}
          onAbrirMercadoPago={() => {}}
        />,
      );
    });
  }

  function interruptor(rotulo: string): HTMLButtonElement {
    const alvo = hospedeiro.querySelector<HTMLButtonElement>(
      `[role="switch"][aria-label="${rotulo}"]`,
    );
    if (!alvo) throw new Error(`Switch "${rotulo}" não encontrado.`);
    return alvo;
  }

  it.each([
    {
      nome: "pix",
      rotulo: "Pix na entrega ou retirada",
      esperado: ["card", "cash"],
    },
    {
      nome: "card",
      rotulo: "Cartão na entrega ou retirada",
      esperado: ["pix", "cash"],
    },
    {
      nome: "cash",
      rotulo: "Dinheiro na entrega ou retirada",
      esperado: ["pix", "card"],
    },
  ])(
    "duplo clique síncrono no switch $nome dispara 1 única updateConfig e libera no finally",
    async ({ rotulo, esperado }) => {
      let resolver!: (ok: boolean) => void;
      updateConfig.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolver = resolve;
          }),
      );
      await montar();

      const alvo = interruptor(rotulo);
      await act(async () => {
        alvo.click();
        alvo.click();
      });

      expect(updateConfig).toHaveBeenCalledTimes(1);
      expect(updateConfig.mock.calls[0][0]).toEqual({
        formasPagamentoEntrega: esperado,
      });
      expect(onDirtyMudou.mock.calls).toEqual([[true]]);

      await act(async () => {
        resolver(true);
      });
      await assentar();

      expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);

      // Libera para o próximo clique após o finally.
      await act(async () => {
        interruptor(rotulo).click();
      });
      await assentar();

      expect(updateConfig).toHaveBeenCalledTimes(2);
      expect(onDirtyMudou.mock.calls).toEqual([
        [true],
        [false],
        [true],
        [false],
      ]);
    },
  );

  it("cliques simultâneos no mesmo tick em switches diferentes (pix + card + cash) disparam 1 única updateConfig", async () => {
    let resolver!: (ok: boolean) => void;
    updateConfig.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolver = resolve;
        }),
    );
    await montar();

    await act(async () => {
      interruptor("Pix na entrega ou retirada").click();
      interruptor("Cartão na entrega ou retirada").click();
      interruptor("Dinheiro na entrega ou retirada").click();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(updateConfig.mock.calls[0][0]).toEqual({
      formasPagamentoEntrega: ["card", "cash"],
    });
    expect(onDirtyMudou.mock.calls).toEqual([[true]]);

    await act(async () => {
      resolver(true);
    });
    await assentar();

    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);
  });

  it("libera salvandoRef e onDirtyMudou(false) mesmo após rejeição ou unmount durante o voo", async () => {
    updateConfig.mockRejectedValueOnce(new Error("falha de rede"));
    await montar();

    await act(async () => {
      interruptor("Cartão na entrega ou retirada").click();
    });
    await assentar();

    expect(toastErro).toHaveBeenCalledWith("Erro ao atualizar a configuração");
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);

    // Após erro, nova tentativa funciona e unmount no meio ainda chama onDirtyMudou(false).
    let resolverSegunda!: (ok: boolean) => void;
    updateConfig.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolverSegunda = resolve;
        }),
    );
    await act(async () => {
      interruptor("Dinheiro na entrega ou retirada").click();
    });
    expect(updateConfig).toHaveBeenCalledTimes(2);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true]]);

    act(() => {
      raiz.unmount();
    });

    await act(async () => {
      resolverSegunda(true);
    });
    await assentar();

    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("early returns (última forma sem pix e offline) não prendem salvandoRef", async () => {
    await montar({ formas: ["cash"], pixLigado: false });
    await act(async () => {
      interruptor("Dinheiro na entrega ou retirada").click();
    });
    expect(updateConfig).not.toHaveBeenCalled();
    expect(onDirtyMudou).not.toHaveBeenCalled();

    // Em seguida, ligar outra forma funciona normalmente.
    await act(async () => {
      interruptor("Pix na entrega ou retirada").click();
    });
    await assentar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);

    // Offline também não prende salvandoRef.
    await montar({ formas: ["pix", "cash"], isOffline: true });
    await act(async () => {
      interruptor("Pix na entrega ou retirada").click();
    });
    expect(updateConfig).toHaveBeenCalledTimes(1);

    await montar({ formas: ["pix", "cash"], isOffline: false });
    await act(async () => {
      interruptor("Pix na entrega ou retirada").click();
    });
    await assentar();
    expect(updateConfig).toHaveBeenCalledTimes(2);
  });

  it("somenteLeitura bloqueia sem prender salvandoRef e updateConfig retornando false libera no finally", async () => {
    await montar({ formas: ["pix", "cash"], somenteLeitura: true });
    await act(async () => {
      interruptor("Pix na entrega ou retirada").click();
    });
    expect(updateConfig).not.toHaveBeenCalled();
    expect(onDirtyMudou).not.toHaveBeenCalled();

    // Sai de somenteLeitura e updateConfig retorna false (early return no try).
    updateConfig.mockResolvedValueOnce(false);
    await montar({ formas: ["pix", "cash"], somenteLeitura: false });
    await act(async () => {
      interruptor("Pix na entrega ou retirada").click();
    });
    await assentar();

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(toastSucesso).not.toHaveBeenCalled();
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false]]);

    // Após retorno false, salvandoRef foi solto e nova tentativa funciona.
    await act(async () => {
      interruptor("Dinheiro na entrega ou retirada").click();
    });
    await assentar();

    expect(updateConfig).toHaveBeenCalledTimes(2);
    expect(toastSucesso).toHaveBeenCalledTimes(1);
    expect(onDirtyMudou.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});
