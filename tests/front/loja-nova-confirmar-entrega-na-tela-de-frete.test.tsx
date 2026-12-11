// @vitest-environment jsdom
//
// Defeito 1 (loja nova — entrega_confirmada_em NULL):
//   1. Em "Entrega e frete", se a lojista concorda com o padrão o botão do topo
//      ficava "Salvo" desabilitado e não havia forma clara de confirmar na
//      própria tela.
//   2. A prévia mandava tocar "Está certo" no Início, mas esse botão não existe
//      quando o CEP da loja não termina em 000 e a faixa está vazia (loop).
//   3. O selo do topo dizia "Pronta para vender" enquanto a prévia dizia
//      "Ainda desligada".
//   4. Salvar só mototáxi ou só transportadoras não confirmava a entrega.
//   5. Nunca pode confirmar nada sem toque explícito da lojista.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ENTREGA_AINDA_NAO_APARECE_PARA_AS_CLIENTES,
  entradaDosSeisPassos,
  estadoDaEntrega,
  seisPassosDaLojaPronta,
} from "@/lib/loja-pronta";
import { situacaoDaEntrega, statusDaEntrega } from "@/lib/status-da-entrega";
import type { StoreConfig } from "@/types";

const { estado, updateConfig, rpc, invoke, toastSuccess, toastError } =
  vi.hoisted(() => ({
    estado: {
      config: {} as StoreConfig,
      offline: false,
      mototaxi: {
        whatsapp: null as string | null,
        nome: null as string | null,
      },
    },
    updateConfig:
      vi.fn<
        (updates: Partial<StoreConfig>, opcoes?: unknown) => Promise<boolean>
      >(),
    rpc: vi.fn(),
    invoke: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estado.config,
    isLoaded: true,
    updateConfig,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => estado.offline,
}));

vi.mock("@/lib/pagamento-pelo-app-no-painel", () => ({
  usePagamentoPeloApp: () => true,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    functions: {
      invoke: (...args: unknown[]) => invoke(...args),
    },
    from: (tabela: string) => ({
      select: () => {
        if (tabela === "config_mototaxi") {
          return {
            eq: () => ({
              maybeSingle: async () => ({
                data: { ...estado.mototaxi },
                error: null,
              }),
            }),
          };
        }
        const consulta = (): Record<string, unknown> =>
          Object.assign(Promise.resolve({ data: [], error: null }), {
            eq: () => consulta(),
            not: () => consulta(),
            neq: () => consulta(),
            order: () => consulta(),
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
          }) as unknown as Record<string, unknown>;
        return consulta();
      },
    }),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function configLojaNova(parcial: Partial<StoreConfig> = {}): StoreConfig {
  return {
    originCep: "30130-010",
    storeCity: "Belo Horizonte",
    storeState: "MG",
    storeAddress:
      "Av. Afonso Pena, 100 - Centro, Belo Horizonte - MG, 30130-010",
    freeShippingMin: 0,
    shippingCoverage: "local",
    localDeliveryFee: 10,
    localDeliveryDays: 1,
    localDeliveryEnabled: true,
    localCepRange: "",
    enabledShippingMethods: ["pac", "sedex"],
    nationalShippingStrategy: "desligado",
    nationalShippingMin: 0,
    nationalDiscountType: null,
    nationalDiscountValue: 0,
    nationalBenefitScope: "mais_barata",
    entregaConfirmada: false,
    ...parcial,
  } as StoreConfig;
}

describe("status-da-entrega e loja-pronta: entrega desligada em loja nova", () => {
  it("situacaoDaEntrega conta entregaPorConfirmar e nunca retorna 0 pendências enquanto entregaConfirmada === false", () => {
    const cepGeral = situacaoDaEntrega(
      configLojaNova({ originCep: "38500-000" }),
      [],
      false,
    );
    expect(cepGeral.entregaPorConfirmar).toBe(true);
    expect(cepGeral.alcanceCurto).toBe(false);
    expect(cepGeral.pendencias).toBe(1);

    const cepDeRua = situacaoDaEntrega(
      configLojaNova({ originCep: "30130-010" }),
      [],
      false,
    );
    expect(cepDeRua.entregaPorConfirmar).toBe(true);
    expect(cepDeRua.alcanceCurto).toBe(true);
    expect(cepDeRua.pendencias).toBe(2);
  });

  it("situacaoDaEntrega: em Só retirada ou sem CEP não duplica entregaPorConfirmar", () => {
    const soRetiro = situacaoDaEntrega(
      configLojaNova({
        localDeliveryEnabled: false,
        enabledShippingMethods: ["store-pickup"],
      }),
      [],
      false,
    );
    expect(soRetiro.entregaPorConfirmar).toBe(false);

    const semCep = situacaoDaEntrega(
      configLojaNova({ originCep: "" }),
      [],
      false,
    );
    expect(semCep.faltaCep).toBe(true);
    expect(semCep.entregaPorConfirmar).toBe(false);
    expect(semCep.pendencias).toBe(1);
  });

  it("statusDaEntrega diz 'Ainda desligada' com tom atenção quando entregaConfirmada === false", () => {
    const [local] = statusDaEntrega({
      config: configLojaNova(),
      credsErro: false,
      nomesLigados: [],
    });
    expect(local.valor).toBe("Ainda desligada");
    expect(local.tom).toBe("atencao");
  });

  it("CEP de rua com faixa vazia e entrega não confirmada não finge que a loja já entrega hoje", () => {
    const cfg = configLojaNova({ originCep: "30130-010", localCepRange: "" });
    const entrega = estadoDaEntrega(cfg, false);
    const passos = seisPassosDaLojaPronta(
      entradaDosSeisPassos(cfg, {
        pixOk: true,
        formasNaEntrega: ["pix"],
        produtos: [{ isActive: true, stock: 5 }],
        configCarregando: false,
        produtosCarregando: false,
        entrega,
      }),
    );
    const passo = passos.find((p) => p.chave === "entrega")!;
    expect(passo.estado).toBe("pendente");
    expect(passo.aConfirmar).toBeUndefined();
    expect(passo.rotuloPendente).toBe("Confirmar até onde você entrega");
    expect(passo.explicacaoPendente).toContain("ainda está desligada");
    expect(passo.explicacaoPendente).toContain("30130");
    expect(passo.explicacaoPendente).not.toContain("Hoje você entrega");
  });
});

describe("AdminShippingView: confirmar entrega na própria tela em loja nova", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onSetDirty: ReturnType<typeof vi.fn<(sujo: boolean) => void>>;

  beforeEach(() => {
    vi.clearAllMocks();
    estado.offline = false;
    estado.mototaxi = { whatsapp: null, nome: null };
    estado.config = configLojaNova();
    onSetDirty = vi.fn<(sujo: boolean) => void>();
    updateConfig.mockImplementation(async (patch) => {
      estado.config = { ...estado.config, ...patch };
      return true;
    });
    rpc.mockImplementation(
      async (
        _nome,
        args: { p_whatsapp: string | null; p_nome: string | null },
      ) => {
        estado.mototaxi = { whatsapp: args.p_whatsapp, nome: args.p_nome };
        return { data: { ...estado.mototaxi }, error: null };
      },
    );
    invoke.mockImplementation(
      async (
        _fn: string,
        opcoes: { body?: { action?: string; ligados?: string[] } },
      ) => {
        if (opcoes?.body?.action === "ler_configuracao_frete") {
          return {
            data: {
              success: true,
              modo: "multi",
              ligados: ["frenet"],
              provedores: {
                melhor_envio: {
                  tem_chave: false,
                  sandbox: false,
                  servicos: null,
                },
                superfrete: {
                  tem_chave: false,
                  sandbox: false,
                  servicos: null,
                },
                frenet: { tem_chave: true, sandbox: false, servicos: ["1"] },
              },
            },
            error: null,
          };
        }
        return {
          data: { success: true, ligados: opcoes?.body?.ligados ?? [] },
          error: null,
        };
      },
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

  async function montar() {
    const { AdminShippingView } = await import(
      "@/views/admin/AdminShippingView"
    );
    await act(async () => {
      raiz.render(<AdminShippingView active={true} onSetDirty={onSetDirty} />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  function botaoComTexto(texto: string): HTMLButtonElement | undefined {
    return Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.trim() === texto);
  }

  async function digitar(id: string, valor: string) {
    const campo = hospedeiro.querySelector<HTMLInputElement>(`#${id}`);
    expect(campo, id).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, valor);
      campo!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("abre sem confirmar sozinho, não diz 'Pronta para vender', não manda para 'Está certo' no Início e oferece confirmação explícita", async () => {
    await montar();

    // Não confirma nada sem toque explícito e não marca formulário como sujo.
    expect(updateConfig).not.toHaveBeenCalled();
    // O primeiro desenho pode piscar `true` antes de ler a configuração (já era
    // assim); o que vale é a tela assentar limpa.
    expect(onSetDirty).toHaveBeenLastCalledWith(false);

    const cabecalho = hospedeiro.querySelector("header")?.textContent ?? "";
    expect(cabecalho).not.toContain("Pronta para vender");
    expect(cabecalho).toContain("Faltam 2 coisas");

    const previa =
      hospedeiro.querySelector('[aria-label="Como fica para o cliente"]')
        ?.textContent ?? "";
    expect(previa).toContain("Ainda desligada");
    expect(previa).toContain(ENTREGA_AINDA_NAO_APARECE_PARA_AS_CLIENTES);
    expect(previa).not.toContain("Está certo");
    expect(previa).not.toContain("Início");

    const botaoTopo = botaoComTexto("Confirmar entrega");
    expect(botaoTopo).toBeDefined();
    expect(botaoTopo!.disabled).toBe(false);

    const botaoAviso = botaoComTexto("Confirmar e ligar entrega");
    expect(botaoAviso).toBeDefined();
    expect(botaoAviso!.disabled).toBe(false);
  });

  it("concordando com o padrão, tocar 'Confirmar entrega' no topo grava entregaConfirmada: true", async () => {
    estado.config = configLojaNova({ originCep: "38500-000" });
    await montar();

    const botaoTopo = botaoComTexto("Confirmar entrega")!;
    await act(async () => {
      botaoTopo.click();
      await esperarMicrotarefas();
    });

    expect(updateConfig).toHaveBeenCalledExactlyOnceWith(
      { entregaConfirmada: true },
      { silentSuccess: true },
    );

    // Re-render com a config já atualizada pelo updateConfig mockado: vira pronta.
    await montar();
    expect(hospedeiro.querySelector("header")?.textContent).toContain(
      "Pronta para vender",
    );
    expect(botaoComTexto("Salvo")?.disabled).toBe(true);
    expect(
      hospedeiro.querySelector('[aria-label="Como fica para o cliente"]')
        ?.textContent,
    ).toContain("R$ 10");
  });

  it("tocar 'Confirmar e ligar entrega' em Antes de vender também confirma explicitamente", async () => {
    await montar();

    const botaoAviso = botaoComTexto("Confirmar e ligar entrega")!;
    await act(async () => {
      botaoAviso.click();
      await esperarMicrotarefas();
    });

    expect(updateConfig).toHaveBeenCalledExactlyOnceWith(
      { entregaConfirmada: true },
      { silentSuccess: true },
    );
  });

  it("salvar SÓ mototáxi em loja nova não liga a entrega sem a lojista pedir", async () => {
    await montar();

    const painelLocal = hospedeiro.querySelector<HTMLButtonElement>(
      "#painel-frete-local > button[aria-expanded]",
    )!;
    await act(async () => {
      painelLocal.click();
    });
    await digitar("mototaxi-whatsapp", "31987654321");

    const botaoSalvar = botaoComTexto("Salvar")!;
    expect(botaoSalvar).toBeDefined();
    expect(botaoSalvar.disabled).toBe(false);
    await act(async () => {
      botaoSalvar.click();
      await esperarMicrotarefas();
    });

    expect(rpc).toHaveBeenCalledExactlyOnceWith("salvar_config_mototaxi", {
      p_whatsapp: "5531987654321",
      p_nome: null,
    });
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it("salvar SÓ transportadoras em loja nova não liga a entrega na cidade", async () => {
    estado.config = configLojaNova({ shippingCoverage: "national" });
    await montar();

    const chaveFrenet = hospedeiro.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Ligar Frenet"]',
    )!;
    expect(chaveFrenet).not.toBeNull();
    await act(async () => {
      chaveFrenet.click();
    });

    const botaoSalvar = botaoComTexto("Salvar")!;
    expect(botaoSalvar).toBeDefined();
    expect(botaoSalvar.disabled).toBe(false);
    await act(async () => {
      botaoSalvar.click();
      await esperarMicrotarefas();
    });

    expect(updateConfig).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("calculate-shipping", {
      body: {
        action: "save_active_providers",
        ligados: [],
        ligadosVistos: ["frenet"],
      },
    });
  });
});
