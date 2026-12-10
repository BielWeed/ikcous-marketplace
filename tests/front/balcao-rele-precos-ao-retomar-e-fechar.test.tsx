// @vitest-environment jsdom
//
// Balcão — releitura preventiva de preços antes de a lojista cobrar:
// 1. Retomar rascunho antigo ("Continuar esta venda") relê o catálogo,
//    atualiza o preço/subtotal do cupom e avisa o que mudou.
// 2. Entrar na etapa de fechamento (clicando "Fechar venda" ou restaurando um
//    rascunho recente já em fechamento) relê o catálogo antes de cobrar e
//    avisa o que mudou.
// 3. Sem mudança, não mostra aviso; sem internet ou com erro na rede, não
//    trava a venda.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const {
  rpcMock,
  invokeMock,
  fromMock,
  toastError,
  toastSuccess,
  toastWarning,
  codigoBipadoRef,
  produtosNoBancoRef,
  variacoesNoBancoRef,
  falhaNaReleituraRef,
  isOfflineRef,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  invokeMock: vi.fn(),
  fromMock: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  codigoBipadoRef: { atual: "" },
  produtosNoBancoRef: {
    atual: [] as Array<{ id: string; preco_venda: number }>,
  },
  variacoesNoBancoRef: {
    atual: [] as Array<{
      id: string;
      product_id: string;
      price_override: number | null;
    }>,
  },
  falhaNaReleituraRef: { atual: false },
  isOfflineRef: { atual: false },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    from: fromMock,
    functions: { invoke: invokeMock },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastError,
    success: toastSuccess,
    warning: toastWarning,
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => isOfflineRef.atual,
}));

vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: ({
    aberto,
    aoLer,
  }: {
    aberto: boolean;
    aoLer: (leitura: { codigo: string; formato: string }) => void;
  }) =>
    aberto ? (
      <button
        type="button"
        onClick={() =>
          aoLer({ codigo: codigoBipadoRef.atual, formato: "ean_13" })
        }
      >
        bipar
      </button>
    ) : null,
}));

import {
  CHAVE_DO_RASCUNHO_DA_VENDA,
  type EstadoDaVenda,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const CHAVE_DO_RASCUNHO = `${CHAVE_DO_RASCUNHO_DA_VENDA}:lojista-1`;
const AGORA = Date.parse("2026-12-10T15:00:00Z");
const HORA = 3_600_000;

const PECA_VESTIDO = {
  encontrado: true,
  origem: "produto" as const,
  codigo: "78910000",
  produto: {
    id: "prod-vestido",
    nome: "Vestido Floral",
    ativo: true,
    preco_venda: 100,
    estoque: 5,
    imagem: null,
    codigo_barras: "78910000",
    tem_variantes: false,
  },
  variante: null,
  preco: 100,
  estoque: 5,
  variacoes: [],
};

function localizarBotao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function avancar(ms = 20): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function vendaComVestido(
  etapa: EstadoDaVenda["etapa"],
  preco = 100,
): EstadoDaVenda {
  return {
    ...estadoInicialDaVenda(() => "chave-da-venda-1"),
    etapa,
    itens: [
      {
        chave: chaveDoItemDoCupom("prod-vestido", null),
        productId: "prod-vestido",
        variantId: null,
        nome: "Vestido Floral",
        variacao: null,
        preco,
        quantidade: 1,
        estoque: 5,
        imagem: "",
      },
    ],
    pagamento: etapa === "fechamento" ? "cash" : null,
  };
}

describe("AdminPdvView — releitura de preços ao retomar venda antiga e ao entrar no fechamento", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(AGORA);
    localStorage.clear();
    rpcMock.mockReset();
    fromMock.mockReset();
    invokeMock.mockReset();
    toastError.mockReset();
    toastSuccess.mockReset();
    toastWarning.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    produtosNoBancoRef.atual = [{ id: "prod-vestido", preco_venda: 100 }];
    variacoesNoBancoRef.atual = [];
    falhaNaReleituraRef.atual = false;
    isOfflineRef.atual = false;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });

    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: PECA_VESTIDO, error: null };
      }
      return { data: { data: [], total_count: 0 }, error: null };
    });

    fromMock.mockImplementation((tabela: string) => {
      const criarConsulta = (linhas: unknown[]) => {
        const promessa = Promise.resolve(
          falhaNaReleituraRef.atual
            ? { data: null, error: { message: "falha de rede" } }
            : { data: linhas, error: null },
        );
        const encadeavel = Object.assign(promessa, {
          in: (): unknown => encadeavel,
          eq: (): unknown => encadeavel,
          is: (): unknown => encadeavel,
        });
        return encadeavel;
      };
      return {
        select: () =>
          criarConsulta(
            tabela === "product_variants"
              ? variacoesNoBancoRef.atual
              : produtosNoBancoRef.atual,
          ),
      };
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    localStorage.clear();
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("ao clicar em 'Continuar esta venda' num rascunho antigo, relê o preço, atualiza o cupom e avisa o que mudou", async () => {
    localStorage.setItem(
      CHAVE_DO_RASCUNHO,
      serializarRascunho(vendaComVestido("cupom", 100), AGORA - 24 * HORA),
    );
    produtosNoBancoRef.atual = [{ id: "prod-vestido", preco_venda: 125 }];

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    // Antes de decidir continuar, o aviso está visível e o banco ainda não foi relido.
    expect(localizarBotao(hospedeiro, "Continuar esta venda")).toBeDefined();
    expect(fromMock).not.toHaveBeenCalled();

    await act(async () => {
      localizarBotao(hospedeiro, "Continuar esta venda")!.click();
    });
    await avancar();

    expect(fromMock).toHaveBeenCalledWith("produtos");
    expect(hospedeiro.textContent).toContain("125,00");
    expect(toastWarning).toHaveBeenCalledWith(
      "Preço atualizado: Vestido Floral passou de R$ 100,00 para R$ 125,00.",
      expect.objectContaining({ id: "pdv-precos-atualizados" }),
    );
  });

  it("ao entrar no fechamento ('Fechar venda'), relê os preços antes de cobrar e atualiza o valor mostrado", async () => {
    codigoBipadoRef.atual = PECA_VESTIDO.codigo;
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    await act(async () => {
      localizarBotao(hospedeiro, "bipar")!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("100,00");

    // Preço mudou em outro aparelho antes de entrar no fechamento.
    produtosNoBancoRef.atual = [{ id: "prod-vestido", preco_venda: 85 }];

    await act(async () => {
      localizarBotao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(fromMock).toHaveBeenCalledWith("produtos");
    expect(hospedeiro.textContent).toContain("85,00");
    expect(toastWarning).toHaveBeenCalledWith(
      "Preço atualizado: Vestido Floral passou de R$ 100,00 para R$ 85,00.",
      expect.objectContaining({ id: "pdv-precos-atualizados" }),
    );
  });

  it("ao restaurar rascunho recente já na etapa de fechamento, relê os preços e avisa a mudança", async () => {
    localStorage.setItem(
      CHAVE_DO_RASCUNHO,
      serializarRascunho(vendaComVestido("fechamento", 100), AGORA - 1 * HORA),
    );
    produtosNoBancoRef.atual = [{ id: "prod-vestido", preco_venda: 140 }];

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    expect(fromMock).toHaveBeenCalledWith("produtos");
    expect(hospedeiro.textContent).toContain("140,00");
    expect(toastWarning).toHaveBeenCalledWith(
      "Preço atualizado: Vestido Floral passou de R$ 100,00 para R$ 140,00.",
      expect.objectContaining({ id: "pdv-precos-atualizados" }),
    );
  });

  it("quando os preços não mudaram, entra no fechamento sem exibir aviso", async () => {
    codigoBipadoRef.atual = PECA_VESTIDO.codigo;
    produtosNoBancoRef.atual = [{ id: "prod-vestido", preco_venda: 100 }];

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    await act(async () => {
      localizarBotao(hospedeiro, "bipar")!.click();
    });
    await avancar();

    await act(async () => {
      localizarBotao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(fromMock).toHaveBeenCalledWith("produtos");
    expect(hospedeiro.textContent).toContain("100,00");
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("sem internet ou com falha de rede, não trava a retomada nem o fechamento da venda", async () => {
    localStorage.setItem(
      CHAVE_DO_RASCUNHO,
      serializarRascunho(vendaComVestido("cupom", 100), AGORA - 24 * HORA),
    );
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    // Sem internet, "Continuar esta venda" fecha o aviso sem consultar a rede nem travar.
    await act(async () => {
      localizarBotao(hospedeiro, "Continuar esta venda")!.click();
    });
    await avancar();

    expect(localizarBotao(hospedeiro, "Continuar esta venda")).toBeUndefined();
    expect(fromMock).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain("100,00");

    // Mesmo se a rede parecer online mas a consulta falhar, entrar no fechamento não trava.
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
    falhaNaReleituraRef.atual = true;

    await act(async () => {
      localizarBotao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(
      hospedeiro.querySelector<HTMLElement>("[data-etapa]")?.dataset.etapa,
    ).toBe("fechamento");
    expect(hospedeiro.textContent).toContain("100,00");
    expect(toastWarning).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});
