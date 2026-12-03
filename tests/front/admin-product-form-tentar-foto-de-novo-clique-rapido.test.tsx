// @vitest-environment jsdom
//
// `tentarFotoDeNovo` + `processAndUploadImages` com trava síncrona (Achado #5):
// Dois cliques síncronos no mesmo `act` em "Tentar de novo" de duas fotos
// falhas (`b.jpg` e `c.jpg`) não podem engolir `c.jpg`: ela permanece em
// `fotosComFalha` enquanto `b.jpg` envia e pode ser reenviada quando o envio
// termina. Early returns síncronos (arquivo inválido / vagas === 0) nunca
// deixam a trava presa.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadProductImages: vi.fn(),
  fetchProduct: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: mocks.uploadProductImages,
    fetchProduct: mocks.fetchProduct,
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) },
}));
vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));
vi.mock("@/components/ui/custom/ImageAdjuster", () => ({
  ImageAdjuster: ({
    isOpen,
    onConfirm,
  }: {
    isOpen: boolean;
    onConfirm: (blob: Blob) => Promise<void>;
  }) =>
    isOpen ? (
      <button
        type="button"
        onClick={() =>
          void onConfirm(new Blob(["foto"], { type: "image/webp" }))
        }
      >
        Confirmar recorte de teste
      </button>
    ) : null,
}));
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: vi.fn(),
    loading: vi.fn(() => "envio"),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const foto = (nome: string, tipo = "image/jpeg") =>
  new File(["x"], nome, { type: tipo, lastModified: 1 });

function adiar<T>() {
  let resolver!: (valor: T) => void;
  const promessa = new Promise<T>((r) => {
    resolver = r;
  });
  return { promessa, resolver };
}

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
}

function escolherFotos(arquivos: File[]) {
  const input = document.getElementById(
    "product-image-upload",
  ) as HTMLInputElement;
  Object.defineProperty(input, "files", {
    value: arquivos,
    configurable: true,
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const itensComFalha = () => [
  ...document.querySelectorAll<HTMLLIElement>(
    '[data-testid="fotos-com-falha"] li',
  ),
];

const botoesTentarDeNovo = () =>
  itensComFalha().map((item) => {
    const botao = [...item.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Tentar de novo",
    );
    if (!botao) throw new Error('Botão "Tentar de novo" não encontrado.');
    return botao;
  });

const urlsNaTela = () =>
  [
    ...document.querySelectorAll(
      '[aria-label="Galeria de fotos do produto"] img[src^="https://cdn/"]',
    ),
  ].map((img) => img.getAttribute("src"));

describe("AdminProductFormView — tentarFotoDeNovo preserva a 2ª foto em clique rápido", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        armazem.set(k, v);
      },
      removeItem: (k: string) => {
        armazem.delete(k);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar(productId?: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId={productId}
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
    });
    if (productId) {
      await drenar();
    }
  }

  it("dois cliques síncronos no mesmo act em Tentar de novo preservam c.jpg e permitem reenviá-la depois", async () => {
    await montar();

    // Sobe a.jpg e falha b.jpg → b.jpg e c.jpg vão para fotosComFalha.
    mocks.uploadProductImages
      .mockResolvedValueOnce(["https://cdn/a.jpg"])
      .mockRejectedValueOnce(new Error("Sem rede"));

    await act(async () => {
      escolherFotos([foto("a.jpg"), foto("b.jpg"), foto("c.jpg")]);
    });
    await drenar();

    expect(itensComFalha()).toHaveLength(2);
    expect(itensComFalha()[0].textContent).toContain('"b.jpg"');
    expect(itensComFalha()[1].textContent).toContain('"c.jpg"');

    // Primeiro reenvio (b.jpg) fica em andamento enquanto o 2º clique acontece no mesmo tick.
    const envioB = adiar<string[]>();
    mocks.uploadProductImages.mockClear();
    mocks.uploadProductImages.mockReturnValueOnce(envioB.promessa);

    const [tentarB, tentarC] = botoesTentarDeNovo();
    await act(async () => {
      tentarB.click();
      tentarC.click();
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    // c.jpg NÃO foi engolida: continua na lista de fotos com falha.
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"c.jpg"');

    // Conclui o envio de b.jpg.
    envioB.resolver(["https://cdn/b.jpg"]);
    await drenar();

    expect(urlsNaTela()).toEqual(["https://cdn/a.jpg", "https://cdn/b.jpg"]);
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"c.jpg"');

    // Agora c.jpg pode ser reenviada normalmente.
    mocks.uploadProductImages.mockResolvedValueOnce(["https://cdn/c.jpg"]);
    const [tentarCAgora] = botoesTentarDeNovo();
    expect(tentarCAgora.disabled).toBe(false);
    await act(async () => {
      tentarCAgora.click();
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(2);
    expect(urlsNaTela()).toEqual([
      "https://cdn/a.jpg",
      "https://cdn/b.jpg",
      "https://cdn/c.jpg",
    ]);
    expect(itensComFalha()).toHaveLength(0);
  });

  it("arquivo inválido (files.length === 0) não trava envioDeFotosEmAndamentoRef", async () => {
    await montar();

    await act(async () => {
      escolherFotos([foto("documento.pdf", "application/pdf")]);
    });
    await drenar();
    expect(mocks.uploadProductImages).not.toHaveBeenCalled();

    mocks.uploadProductImages.mockResolvedValueOnce(["https://cdn/valida.jpg"]);
    await act(async () => {
      escolherFotos([foto("valida.jpg")]);
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(urlsNaTela()).toEqual(["https://cdn/valida.jpg"]);
  });

  it("early return de vagas === 0 não trava envioDeFotosEmAndamentoRef", async () => {
    const dezFotos = Array.from(
      { length: 10 },
      (_, i) => `https://cdn/f${i + 1}.jpg`,
    );
    mocks.fetchProduct.mockResolvedValue({
      id: "prod-cheio",
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      costPrice: 20,
      originalPrice: null,
      stock: 5,
      category: "Geral",
      images: dezFotos,
      freeShipping: false,
      isBestseller: false,
      isActive: true,
      metaTitle: "",
      metaDescription: "",
      sku: "",
      variants: [],
      weightKg: null,
      widthCm: null,
      heightCm: null,
      lengthCm: null,
    });

    await montar("prod-cheio");
    expect(urlsNaTela()).toHaveLength(10);

    // Tenta enviar a 11ª foto → early return de vagas === 0.
    await act(async () => {
      escolherFotos([foto("decima-primeira.jpg")]);
    });
    await drenar();
    expect(mocks.uploadProductImages).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/Limite de imagens atingido/i),
    );

    // Exclui 1 foto para abrir vaga e envia nova foto → deve funcionar normalmente.
    await act(async () => {
      (
        document.querySelector('button[title="Excluir"]') as HTMLButtonElement
      ).click();
    });
    await drenar();

    mocks.uploadProductImages.mockResolvedValueOnce(["https://cdn/nova.jpg"]);
    await act(async () => {
      escolherFotos([foto("nova.jpg")]);
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(urlsNaTela()).toContain("https://cdn/nova.jpg");
  });

  it("dois disparos síncronos no input de fotos no mesmo act iniciam apenas 1 envio e liberam ao terminar", async () => {
    await montar();
    const envio1 = adiar<string[]>();
    mocks.uploadProductImages.mockReturnValueOnce(envio1.promessa);

    await act(async () => {
      escolherFotos([foto("primeira.jpg")]);
      escolherFotos([foto("segunda-no-mesmo-tick.jpg")]);
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);

    envio1.resolver(["https://cdn/primeira.jpg"]);
    await drenar();

    mocks.uploadProductImages.mockResolvedValueOnce([
      "https://cdn/terceira.jpg",
    ]);
    await act(async () => {
      escolherFotos([foto("terceira.jpg")]);
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(2);
    expect(urlsNaTela()).toEqual([
      "https://cdn/primeira.jpg",
      "https://cdn/terceira.jpg",
    ]);
  });

  it("rejeição em tentarFotoDeNovo bloqueia 2o clique síncrono e libera envioDeFotosEmAndamentoRef no finally", async () => {
    await montar();

    mocks.uploadProductImages
      .mockResolvedValueOnce(["https://cdn/a.jpg"])
      .mockRejectedValueOnce(new Error("Sem rede"));

    await act(async () => {
      escolherFotos([foto("a.jpg"), foto("b.jpg"), foto("c.jpg")]);
    });
    await drenar();

    expect(itensComFalha()).toHaveLength(2);

    let rejeitarB!: (erro: Error) => void;
    const promessaB = new Promise<string[]>((_resolve, reject) => {
      rejeitarB = reject;
    });
    mocks.uploadProductImages.mockClear();
    mocks.uploadProductImages.mockReturnValueOnce(promessaB);

    const [tentarB, tentarC] = botoesTentarDeNovo();
    await act(async () => {
      tentarB.click();
      tentarC.click();
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"c.jpg"');

    // Rejeita o reenvio de b.jpg: b.jpg volta às falhas e a trava é liberada no finally.
    rejeitarB(new Error("Falha persistente"));
    await drenar();

    expect(itensComFalha()).toHaveLength(2);
    expect(itensComFalha()[0].textContent).toContain('"c.jpg"');
    expect(itensComFalha()[1].textContent).toContain('"b.jpg"');

    // Reenvia b.jpg (agora no índice 1, pois foi reanexada após c.jpg).
    mocks.uploadProductImages.mockResolvedValueOnce(["https://cdn/b.jpg"]);
    await act(async () => {
      botoesTentarDeNovo()[1].click();
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(2);
    expect(urlsNaTela()).toEqual(["https://cdn/a.jpg", "https://cdn/b.jpg"]);
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"c.jpg"');
  });

  it("tentarFotoDeNovo bloqueia enquanto ajusteEmAndamentoRef está ativo e libera após rejeição do recorte", async () => {
    await montar();

    mocks.uploadProductImages
      .mockResolvedValueOnce(["https://cdn/a.jpg"])
      .mockRejectedValueOnce(new Error("Sem rede"));

    await act(async () => {
      escolherFotos([foto("a.jpg"), foto("b.jpg")]);
    });
    await drenar();

    expect(urlsNaTela()).toEqual(["https://cdn/a.jpg"]);
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"b.jpg"');

    const btnAjustar = document.querySelector<HTMLButtonElement>(
      'button[title="Ajustar e Cortar"]',
    );
    expect(btnAjustar).not.toBeNull();
    await act(async () => {
      btnAjustar!.click();
    });

    const confirmarRecorte = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.trim() === "Confirmar recorte de teste");
    expect(confirmarRecorte).toBeDefined();

    let rejeitarAjuste!: (erro: Error) => void;
    const promessaAjuste = new Promise<string[]>((_resolve, reject) => {
      rejeitarAjuste = reject;
    });
    mocks.uploadProductImages.mockClear();
    mocks.uploadProductImages.mockReturnValueOnce(promessaAjuste);

    const [tentarB] = botoesTentarDeNovo();
    await act(async () => {
      confirmarRecorte!.click();
      tentarB.click();
    });
    await drenar();

    // `ajusteEmAndamentoRef` bloqueou `tentarFotoDeNovo`: só o recorte subiu e b.jpg não foi removida da lista.
    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(itensComFalha()).toHaveLength(1);
    expect(itensComFalha()[0].textContent).toContain('"b.jpg"');

    // Novo clique enquanto o ajuste segue pendente também continua bloqueado.
    await act(async () => {
      botoesTentarDeNovo()[0].click();
    });
    await drenar();
    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);

    // Rejeita o recorte: `finally` de `handleAdjustConfirm` solta `ajusteEmAndamentoRef`.
    rejeitarAjuste(new Error("Falha ao enviar recorte"));
    await drenar();

    mocks.uploadProductImages.mockResolvedValueOnce(["https://cdn/b.jpg"]);
    await act(async () => {
      botoesTentarDeNovo()[0].click();
    });
    await drenar();

    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(2);
    expect(urlsNaTela()).toEqual(["https://cdn/a.jpg", "https://cdn/b.jpg"]);
    expect(itensComFalha()).toHaveLength(0);
  });
});
