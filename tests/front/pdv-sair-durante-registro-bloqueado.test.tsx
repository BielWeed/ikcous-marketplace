// @vitest-environment jsdom
//
// Achado 2: sair da tela Vender durante "Registrando…" desmontava o PDV com a
// venda em trânsito (o banco gravava, o recibo sumia e o cupom reabria com
// dúvida falsa de rede). Agora, enquanto `estado.enviando === true`, a tela
// liga `onSetDirty(true)`, trava `#conferi-o-pagamento` (a seta "Voltar à venda" segue: só volta ao cupom travado), e
// segura o `backOverride` (devolvendo `{ modal: "pdv" }` no Voltar físico).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock, invokeMock, toastErrorMock, registrarImplRef } = vi.hoisted(
  () => ({
    rpcMock: vi.fn(),
    invokeMock: vi.fn(),
    toastErrorMock: vi.fn(),
    registrarImplRef: {
      atual: null as
        | ((params: unknown) => Promise<{ data: unknown; error: unknown }>)
        | null,
    },
  }),
);

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    functions: { invoke: invokeMock },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

vi.mock("sonner", () => ({
  toast: { error: toastErrorMock, success: vi.fn() },
}));

vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: () => null,
}));

import {
  type EstadoDaVenda,
  type ItemDoCupom,
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const CHAVE_DO_RASCUNHO = "admin_pdv_venda_draft:lojista-1";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function botaoPorAria(
  raizDom: ParentNode,
  rotulo: string,
): HTMLButtonElement | undefined {
  return (
    raizDom.querySelector<HTMLButtonElement>(
      `button[aria-label="${rotulo}"]`,
    ) ?? undefined
  );
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("AdminPdvView — impede sair da tela durante 'Registrando…'", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  let overrideAtual: (() => void) | null;
  const onSetDirty = vi.fn((_dirty: boolean) => {});
  const onSetBackOverride = vi.fn((fn: unknown) => {
    overrideAtual =
      typeof fn === "function"
        ? (fn as () => (() => void) | null)()
        : (fn as (() => void) | null);
  });

  beforeEach(() => {
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.useFakeTimers();
    overrideAtual = null;
    onSetDirty.mockClear();
    onSetBackOverride.mockClear();
    toastErrorMock.mockReset();
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string, params: unknown) => {
      if (nome === "registrar_venda_presencial") {
        if (!registrarImplRef.atual)
          throw new Error("sem resposta configurada");
        return registrarImplRef.atual(params);
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    registrarImplRef.atual = null;

    window.history.replaceState({ view: "admin-pdv" }, "", "/admin-pdv");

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
    vi.unstubAllGlobals();
  });

  async function montarNoFechamento(
    extra: Partial<EstadoDaVenda> = {},
  ): Promise<void> {
    armazem.set(
      CHAVE_DO_RASCUNHO,
      serializarRascunho({
        ...estadoInicialDaVenda(() => "chave-em-voo"),
        etapa: "fechamento",
        itens: [ITEM],
        pagamento: "pix",
        ...extra,
      }),
    );
    await act(async () => {
      raiz.render(
        <AdminPdvView
          onNavigate={vi.fn()}
          active
          onSetDirty={onSetDirty}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await avancar();
  }

  it("liga dirty, trava a conferência, e segura o Voltar até o recibo chegar", async () => {
    let responder!: (r: { data: unknown; error: unknown }) => void;
    registrarImplRef.atual = () =>
      new Promise((resolve) => {
        responder = resolve;
      });
    await montarNoFechamento({ pagamento: "pix" });

    // Fora do envio, dirty nunca foi ligado.
    expect(onSetDirty).not.toHaveBeenCalledWith(true);

    const conferencia = document.getElementById(
      "conferi-o-pagamento",
    ) as HTMLInputElement;
    expect(conferencia.disabled).toBe(false);
    await act(async () => {
      conferencia.click();
    });
    await avancar();

    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    // Durante o envio: dirty ligado, botões travados e backOverride bloqueado.
    expect(onSetDirty).toHaveBeenCalledWith(true);
    expect(botaoPorAria(hospedeiro, "Voltar à venda")!.disabled).toBe(false);
    expect(
      (document.getElementById("conferi-o-pagamento") as HTMLInputElement)
        .disabled,
    ).toBe(true);
    expect(overrideAtual).toBeInstanceOf(Function);

    // Voltar pelo cabeçalho (state ainda tem modal: "pdv"): não fecha e avisa.
    await act(async () => {
      overrideAtual?.();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("Registrando");
    expect(toastErrorMock).toHaveBeenCalledWith(
      "Aguarde: a venda está sendo registrada.",
    );

    // Voltar físico do celular (navegador já tirou `{ modal: "pdv" }` antes
    // do popstate): override devolve a entrada e mantém o fechamento aberto.
    window.history.replaceState({ view: "admin-pdv" }, "", "/admin-pdv");
    await act(async () => {
      overrideAtual?.();
    });
    await avancar();
    expect(window.history.state?.modal).toBe("pdv");
    expect(hospedeiro.textContent).toContain("Registrando");

    // Servidor conclui: dirty solta, recibo aparece e rascunho some.
    onSetDirty.mockClear();
    await act(async () => {
      responder({
        data: {
          ja_existia: false,
          order: {
            id: "11111111-1111-1111-1111-111111111111",
            created_at: "2026-12-10T12:00:00.000Z",
            total: 39.9,
            subtotal: 39.9,
            discount: 0,
            payment_method: "pix",
            user_id: null,
            customer_name: "Venda no balcão",
            customer_data: { whatsapp: null, canal: "presencial" },
            status: "delivered",
          },
          items: [
            {
              product_id: "produto-1",
              variant_id: null,
              quantity: 1,
              price: 39.9,
              product_name: "Camiseta Lisa",
            },
          ],
        },
        error: null,
      });
    });
    await avancar(50);

    expect(onSetDirty).toHaveBeenCalledWith(false);
    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(armazem.has(CHAVE_DO_RASCUNHO)).toBe(false);
  });

  it("quando o registro falha, solta dirty, destrava controles e o Voltar volta a fechar a cobrança", async () => {
    let responder!: (r: { data: unknown; error: unknown }) => void;
    registrarImplRef.atual = () =>
      new Promise((resolve) => {
        responder = resolve;
      });
    await montarNoFechamento({ pagamento: "pix" });

    await act(async () => {
      (
        document.getElementById("conferi-o-pagamento") as HTMLInputElement
      ).click();
    });
    await avancar();
    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(onSetDirty).toHaveBeenCalledWith(true);

    onSetDirty.mockClear();
    await act(async () => {
      responder({
        data: null,
        error: { code: "40001", message: "serialization failure" },
      });
    });
    await avancar();

    expect(onSetDirty).toHaveBeenCalledWith(false);
    expect(botaoPorAria(hospedeiro, "Voltar à venda")!.disabled).toBe(false);
    expect(
      (document.getElementById("conferi-o-pagamento") as HTMLInputElement)
        .disabled,
    ).toBe(false);

    // Agora o override volta a fechar o fechamento normalmente.
    await act(async () => {
      overrideAtual?.();
    });
    await avancar();
    expect(botao(hospedeiro, "Fechar venda")).toBeDefined();
  });
});
