// @vitest-environment jsdom
//
// Loja pronta (27/11/2026, migration 20261652000000): a loja nova traz de
// fábrica a entrega na cidade (R$ 10, 1 dia), e o passo "entrega" do Início
// pede confirmação. Salvar a tela de Frete também confirma — no MESMO pedido —
// mas só quando falta (coluna presente e vazia: `entregaConfirmada === false`).
// Banco atrasado (sem a coluna: campo ausente) nunca recebe a chave: a RPC
// velha a descartaria e o "gravou mesmo?" acusaria falha no Salvar inteiro.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateConfig =
  vi.fn<
    (updates: Record<string, unknown>, opcoes?: unknown) => Promise<boolean>
  >();
const { toast } = vi.hoisted(() => ({
  toast: {
    success: vi.fn<(...args: unknown[]) => void>(),
    error: vi.fn<(...args: unknown[]) => void>(),
  },
}));

const { estadoDaLoja } = vi.hoisted(() => ({
  estadoDaLoja: { atual: {} as Record<string, unknown> },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estadoDaLoja.atual,
    isLoaded: true,
    updateConfig,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => {
        const consulta = (): any =>
          Object.assign(Promise.resolve({ data: [], error: null }), {
            not: () => consulta(),
            neq: () => consulta(),
          });
        return consulta();
      },
    }),
    functions: { invoke: vi.fn<() => Promise<unknown>>() },
  },
}));

vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function configSemCep(): Record<string, unknown> {
  return {
    localDeliveryFee: 10,
    localDeliveryDays: 1,
    freeShippingMin: 150,
    enabledShippingMethods: ["sedex", "pac"],
    nationalShippingStrategy: "acima_de_valor",
    nationalShippingMin: 100,
    nationalDiscountType: null,
    nationalDiscountValue: 0,
    nationalBenefitScope: "mais_barata",
  };
}

function configBase(): Record<string, unknown> {
  return {
    originCep: "38500-000",
    ...configSemCep(),
  };
}

describe("AdminShippingView: salvar o Frete confirma a entrega da Loja pronta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    updateConfig.mockResolvedValue(true);
    estadoDaLoja.atual = configBase();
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

  async function abrir() {
    const { AdminShippingView } = await import(
      "@/views/admin/AdminShippingView"
    );
    await act(async () => {
      raiz.render(
        <AdminShippingView
          active={true}
          onSetDirty={vi.fn<(sujo: boolean) => void>()}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  async function digitar(id: string, texto: string) {
    const campo = hospedeiro.querySelector(`#${id}`) as HTMLInputElement;
    expect(campo).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, texto);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function botaoSalvar(): HTMLButtonElement {
    const botao = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Salvar",
    ) as HTMLButtonElement | undefined;
    expect(botao).toBeTruthy();
    return botao as HTMLButtonElement;
  }

  async function salvar() {
    const botao = botaoSalvar();
    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
    });
  }

  it("loja nova COM CEP (falta confirmar): o Salvar leva a confirmação junto, num pedido só", async () => {
    estadoDaLoja.atual = { ...configBase(), entregaConfirmada: false };
    await abrir();
    await digitar("frete-nacional-minimo", "200,00");
    await salvar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(updateConfig.mock.calls[0]?.[0]).toEqual({
      nationalShippingMin: 200,
      entregaConfirmada: true,
    });
    expect(toast.success).toHaveBeenCalledWith("Regras de frete salvas!");
  });

  it.each([
    ["ausente", undefined],
    ["vazio", ""],
    ["incompleto", "38500-00"],
  ])(
    "loja nova SEM CEP completo (%s): o Salvar grava a regra normalmente, mas NÃO envia confirmação",
    async (_caso, originCep) => {
      estadoDaLoja.atual = {
        ...configSemCep(),
        ...(originCep !== undefined ? { originCep } : {}),
        entregaConfirmada: false,
      };
      await abrir();
      await digitar("frete-nacional-minimo", "200,00");
      await salvar();
      expect(updateConfig).toHaveBeenCalledTimes(1);
      expect(updateConfig.mock.calls[0]?.[0]).toEqual({
        nationalShippingMin: 200,
      });
      expect(updateConfig.mock.calls[0]?.[0]).not.toHaveProperty(
        "entregaConfirmada",
      );
      expect(toast.success).toHaveBeenCalledWith("Regras de frete salvas!");
    },
  );

  it("modo 'Só retirada' sem CEP continua barrando o Salvar mesmo com regra alterada", async () => {
    estadoDaLoja.atual = {
      ...configBase(),
      originCep: "",
      storeAddress: "Rua das Flores, 10 - Centro",
      localDeliveryEnabled: false,
      enabledShippingMethods: ["sedex", "pac", "store-pickup"],
      entregaConfirmada: false,
    };
    await abrir();
    await digitar("frete-nacional-minimo", "200,00");
    const botao = botaoSalvar();
    expect(botao.disabled).toBe(true);
    expect(hospedeiro.querySelector("header")?.textContent).toContain(
      "Falta o CEP da loja para vender só com retirada",
    );
    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
    });
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it.each([
    ["já confirmada", { entregaConfirmada: true }],
    ["banco sem a coluna (campo ausente)", {}],
  ])("%s: o Salvar grava só o que mudou", async (_nome, extra) => {
    estadoDaLoja.atual = { ...configBase(), ...extra };
    await abrir();
    await digitar("frete-nacional-minimo", "200,00");
    await salvar();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(updateConfig.mock.calls[0]?.[0]).toEqual({
      nationalShippingMin: 200,
    });
  });

  it("Salvar recusado (valor inválido) não confirma nada", async () => {
    estadoDaLoja.atual = { ...configBase(), entregaConfirmada: false };
    await abrir();
    await digitar("frete-nacional-minimo", "79,996");
    await salvar();
    expect(updateConfig).not.toHaveBeenCalled();
  });
});
