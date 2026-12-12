// @vitest-environment jsdom
//
// Issue #98 (ADMIN-060) — dois defeitos do ciclo de vida do formulário de
// produto, cobertos neste arquivo:
//
// 1. Duplo clique em "Publicar"/"Salvar" cria produto duplicado: depois do
//    sucesso, `setIsSubmitting(false)` roda ANTES do `setTimeout` de
//    navegação (1,5s) — nessa janela o botão mostra "Salvo" mas o `disabled`
//    só olhava `isSubmitting`, não `showSuccess`. Segundo clique real,
//    disparado pelo próprio DOM, reentra em `handleSubmit`.
// 2. Ao ABRIR um produto para edição, `formData` nasce igual a `initialData`
//    (os dois vêm do mesmo `product` carregado). O efeito de auto-save (a
//    cada 1s) via `isProductFormDirty(formData, initialData)` conclui que o
//    formulário está "limpo" e removia a chave do rascunho do localStorage —
//    enquanto o toast "Rascunho não salvo encontrado" ainda promete
//    restauração por 10s. O consertado: o auto-save nunca remove a chave;
//    remoção só acontece por decisão explícita (Restaurar ou Descartar).
//
// Segue o padrão já usado em address-form-cep-race.test.tsx e
// checkout-view-flag-on.test.tsx: sem @testing-library/react (não instalado
// neste projeto) — createRoot + act do React puro, localStorage stubado com
// um Map de verdade (não um mock estático), e os hooks de dados
// (useProducts, useCategories, useOnlineStatus, useStore) mockados para
// isolar exatamente o estado do componente que tem o bug.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherCategoriaDoProduto } from "./helpers/escolher-categoria-do-produto";

const addProduct = vi.fn();
const updateProduct = vi.fn();
const fetchProduct = vi.fn();
const onNavigate = vi.fn();
const onSetDirty = vi.fn();

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct,
    updateProduct,
    upsertVariants: vi.fn().mockResolvedValue(undefined),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn().mockResolvedValue([]),
    fetchProduct,
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

// Isola o teste da implementação real do Radix Select (que precisa de
// ResizeObserver/PointerEvent para abrir o dropdown em jsdom) — o que este
// arquivo testa é o ciclo de vida do formulário, não o componente de select.
// Um <select> nativo tem a mesma interface observável (value + onChange) que
// o handleSubmit e o auto-save precisam.
const toastInfo = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    info: toastInfo,
    success: toastSuccess,
    error: toastError,
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão já
// usado em address-form-cep-race.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A ação persistente é um portal, fora do hospedeiro do formulário. */
function acoesDoProduto(): HTMLElement {
  const barra = document.querySelector<HTMLElement>(
    '[aria-label="Ações do produto"]',
  );
  if (!barra) throw new Error("Barra de ações do produto ausente");
  return barra;
}

function localizarBotaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

// LocalBufferedInput/LocalBufferedTextarea só propagam o valor digitado para
// `formData` depois de `delay` (200ms por padrão) — bater o "input" e seguir
// em frente não é o que um usuário real alcança nem o que o componente lê.
function digitarInput(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function digitarTextarea(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function selecionarCategoria(valor: string) {
  escolherCategoriaDoProduto(valor);
}

describe("AdminProductFormView — #98 duplo clique cria produto duplicado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    addProduct.mockResolvedValue({ id: "novo-produto-1" });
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function preencherFormularioValido() {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );

    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          onNavigate={onNavigate}
          onSetDirty={onSetDirty}
        />,
      );
    });

    await act(async () => {
      digitarInput("product-name", "Produto Teste");
      digitarTextarea("product-description", "Descrição de teste");
      digitarInput("product-sale-price", "1000"); // vira R$ 10,00 (mask currency)
      digitarInput("product-stock", "5");
      selecionarCategoria("Geral");
      // Flush do debounce (200ms) do LocalBufferedInput/LocalBufferedTextarea.
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(300);
      else await new Promise((resolve) => setTimeout(resolve, 300));
    });
  }

  async function digitarPrecoTeclaATecla(texto: string) {
    const campo = document.getElementById(
      "product-sale-price",
    ) as HTMLInputElement;
    const alterar = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => campo.focus());
    for (const [i, tecla] of [...texto].entries()) {
      await act(async () => {
        const apagar = tecla === "\b";
        const anterior = i === 0 ? "" : campo.value;
        alterar.call(campo, apagar ? anterior.slice(0, -1) : anterior + tecla);
        campo.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: apagar ? "deleteContentBackward" : "insertText",
            data: apagar ? null : tecla,
          }),
        );
      });
    }
    return campo;
  }

  it.each([
    ["12,5", "12,50", 12.5],
    ["12.5", "12,50", 12.5],
    ["1.25", "1,25", 1.25],
    ["12.345", "12.345,00", 12345],
    ["1250", "12,50", 12.5],
    ["1.250,00", "1.250,00", 1250],
    ["1.250", "1.250,00", 1250],
    ["12,5\b\b", "12,00", 12],
  ])("digitar %j mostra R$ %s e grava %d", async (texto, exibido, preco) => {
    await preencherFormularioValido();
    const campo = await digitarPrecoTeclaATecla(texto);
    await act(async () => campo.blur());
    expect(campo.value).toBe(exibido);

    await act(async () => {
      localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!.click();
      await esperarMicrotarefas();
    });
    expect(addProduct).toHaveBeenCalledWith(
      expect.objectContaining({ price: preco }),
      expect.objectContaining({ idDoFormulario: expect.any(String) }),
    );
  });

  it.each(["1,250.00", "12, 5", "12,505", "1.2500", "1.2.3"])(
    "digitar %j mantém o texto inválido e não publica o último preço válido",
    async (texto) => {
      await preencherFormularioValido();
      const campo = await digitarPrecoTeclaATecla(texto);
      await act(async () => campo.blur());

      expect(campo.value).toBe(texto);
      expect(document.getElementById("product-price-error")?.textContent).toBe(
        "Use um preço válido, como 1.250,00.",
      );
      const publicar = localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!;
      expect(publicar.disabled).toBe(true);
      await act(async () => publicar.click());
      expect(addProduct).not.toHaveBeenCalled();
    },
  );

  it("avisa que preço negativo é inválido e não publica", async () => {
    await preencherFormularioValido();
    await act(async () => {
      digitarInput("product-sale-price", "-1000");
    });

    expect(document.getElementById("product-price-error")?.textContent).toBe(
      "Preço de venda deve ser maior que zero.",
    );
    const publicar = localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!;
    expect(publicar.disabled).toBe(true);
    await act(async () => publicar.click());
    expect(addProduct).not.toHaveBeenCalled();
  });

  it("clicar duas vezes rápido em Publicar chama addProduct UMA vez só", async () => {
    await preencherFormularioValido();

    const botao = localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!;
    expect(botao).toBeDefined();
    expect(botao.disabled).toBe(false);

    // Primeiro clique: submete, addProduct resolve, e entra na janela de
    // "Salvo" (showSuccess=true) que dura 1,5s antes de navegar.
    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(botao.textContent).toContain("Salvo");

    // Critério de aceite: o disabled do botão inclui showSuccess — na janela
    // "Salvo" o botão tem de estar desabilitado, não só durante isSubmitting.
    expect(botao.disabled).toBe(true);

    // Segundo clique, ainda dentro da janela de 1,5s. Um botão disabled não
    // dispara onClick nem em jsdom nem em navegador real — é exatamente essa
    // barreira que faltava antes do conserto.
    await act(async () => {
      botao.click();
      await esperarMicrotarefas();
    });

    expect(addProduct).toHaveBeenCalledTimes(1);
  });

  it("sair com cadastro em andamento não deixa rascunho nem navega depois", async () => {
    vi.useFakeTimers();
    await preencherFormularioValido();
    const chaveDeCadastro = "ikcous_product_form_draft:lojista-1";
    expect(armazem.has(chaveDeCadastro)).toBe(false);
    let concluirGravacao!: (produto: { id: string }) => void;
    addProduct.mockImplementationOnce(
      () =>
        new Promise<{ id: string }>((resolve) => {
          concluirGravacao = resolve;
        }),
    );

    await act(async () => {
      localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!.click();
    });
    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
    const rascunhoDuranteCadastro = armazem.get(chaveDeCadastro);

    await act(async () => {
      raiz.unmount();
    });
    // Conta só chamadas depois de sair, não as que marcam o formulário sujo.
    onSetDirty.mockClear();

    await act(async () => {
      concluirGravacao({ id: "novo-produto-1" });
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1500);
    });

    // Recria a raiz antes das asserções para o afterEach também rodar no vermelho.
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    expect(onNavigate).not.toHaveBeenCalled();
    expect(onSetDirty).not.toHaveBeenCalled();
    expect(armazem.has(chaveDeCadastro)).toBe(false);
    // Durante o Publicar o rascunho carrega o código de idempotência (para um F5
    // sem resposta reenviar o MESMO UUID); o que não pode é ele sobreviver à
    // saída da tela depois da gravação confirmada (asserção acima).
    expect(
      JSON.parse(rascunhoDuranteCadastro as string).idDoFormulario,
    ).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("desmontar durante a janela de 'Salvo' cancela a navegação pendente", async () => {
    // preencherFormularioValido() espera 300ms REAIS para o debounce do
    // LocalBufferedInput flushar — vira fake timers só DEPOIS disso, senão
    // aquele setTimeout nunca dispara e o teste trava até o timeout do
    // runner (foi exatamente isso que aconteceu na primeira versão deste
    // arquivo).
    await preencherFormularioValido();
    vi.useFakeTimers();

    const botao = localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!;

    await act(async () => {
      botao.click();
      // addProduct() é uma Promise nativa (microtarefa) — não depende de
      // timer nenhum, então basta ceder o loop de eventos, não avançar
      // tempo fake.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();

    // Sai da tela ANTES do setTimeout de 1,5s dar a navegação por conta
    // própria — como um admin que clica em "Voltar" logo depois de salvar.
    await act(async () => {
      raiz.unmount();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    // Critério de aceite: o setTimeout de navegação é guardado em ref e
    // cancelado no unmount — sem isso, onNavigate dispararia depois que a
    // tela já não existe mais.
    expect(onNavigate).not.toHaveBeenCalled();

    // Recria a raiz para o afterEach não tentar desmontar de novo.
    hospedeiro.remove();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  // Achado da re-revisão (antes de crescer): o `else` que a #98 removeu era
  // o único coletor de lixo da chave de rascunho de produto NOVO. O
  // `handleSubmit` remove a chave antes de o timer de auto-save já agendado
  // (schedulado na última edição, antes do clique) disparar — e esse timer
  // grava tudo de volta 1s depois, porque `isDirty` compara `formData` (que
  // ainda tem os dados digitados) contra o `initialData` de nascença
  // (formulário vazio), não contra o produto recém-publicado.
  //
  // Fake timers ATIVADOS ANTES do render (não depois) — é essa ordem que
  // faz o setTimeout(1s) do auto-save existir de verdade no relógio fake,
  // em vez de ficar preso no relógio real e nunca disparar dentro da vida
  // do teste.
  it("publicar não deixa o auto-save já agendado replantar o rascunho depois", async () => {
    vi.useFakeTimers();

    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );

    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          onNavigate={onNavigate}
          onSetDirty={onSetDirty}
        />,
      );
    });

    await act(async () => {
      digitarInput("product-name", "Produto Teste");
      digitarTextarea("product-description", "Descrição de teste");
      digitarInput("product-sale-price", "1000"); // vira R$ 10,00 (mask currency)
      digitarInput("product-stock", "5");
      selecionarCategoria("Geral");
      // Flush do debounce (200ms) do LocalBufferedInput/LocalBufferedTextarea
      // — o auto-save agenda seu próprio setTimeout(1000) logo em seguida,
      // AINDA PENDENTE quando o clique abaixo acontece.
      await vi.advanceTimersByTimeAsync(300);
    });

    const botao = localizarBotaoPorTexto(acoesDoProduto(), "Publicar")!;
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
      // addProduct() é uma Promise nativa — basta ceder o loop de eventos
      // para o handleSubmit terminar o bloco try/catch, sem depender de
      // avançar tempo fake.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(armazem.has("ikcous_product_form_draft:lojista-1")).toBe(false);

    // Avança além de 1s: o timer de auto-save agendado ANTES do clique
    // dispara agora.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    // Critério de aceite: a chave não voltou — não que foi removida no
    // instante do clique (isso já acontecia antes do conserto), mas que
    // ela continua ausente depois que o timer pendente tinha a chance de
    // regravá-la.
    expect(armazem.has("ikcous_product_form_draft:lojista-1")).toBe(false);
  });
});

describe("AdminProductFormView — #98 auto-save apaga rascunho ao abrir para edição", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  // L10: o rascunho é do usuário (`:<uid>`).
  const draftKey = "ikcous_product_form_draft_edit_prod-edit-1:lojista-1";
  const rascunhoDivergente = {
    name: "Produto Editado (rascunho não salvo)",
  };

  const produtoDoBanco = {
    id: "prod-edit-1",
    name: "Produto Existente",
    description: "Descrição existente",
    price: 100,
    costPrice: 50,
    originalPrice: null,
    stock: 10,
    category: "Geral",
    images: [] as string[],
    freeShipping: false,
    isBestseller: false,
    isActive: true,
    metaTitle: "",
    metaDescription: "",
    sku: "",
    variants: [] as unknown[],
    weightKg: null,
    widthCm: null,
    heightCm: null,
    lengthCm: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    fetchProduct.mockResolvedValue(produtoDoBanco);
    armazem = new Map();
    armazem.set(draftKey, JSON.stringify(rascunhoDivergente));
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // `comFakeTimers`: o efeito de auto-save agenda o próprio setTimeout(1s)
  // assim que o componente monta — para o teste de 30s conseguir avançar ESSE
  // timer específico com `vi.advanceTimersByTimeAsync`, os fake timers têm
  // que estar ativos ANTES do render, não depois. (Ativar depois deixa aquele
  // setTimeout(1s) preso no relógio REAL, e o teste passaria por acidente,
  // sem nunca deixar o auto-save rodar de verdade — foi o que aconteceu na
  // primeira versão deste arquivo.) Os outros três testes deste describe não
  // dependem desse timer específico, então usam o flush por microtarefa real
  // de sempre.
  async function abrirProdutoParaEdicao({ comFakeTimers = false } = {}) {
    if (comFakeTimers) vi.useFakeTimers();

    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );

    await act(async () => {
      raiz.render(
        <AdminProductFormView
          userId="lojista-1"
          productId="prod-edit-1"
          onNavigate={onNavigate}
          onSetDirty={onSetDirty}
        />,
      );
    });

    // Flush do loadProduct() (fire-and-forget dentro do useEffect) e do
    // efeito de verificação do rascunho, que depende de isLoading virar
    // false.
    await act(async () => {
      if (comFakeTimers) {
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
      } else {
        await esperarMicrotarefas();
        await esperarMicrotarefas();
        await esperarMicrotarefas();
      }
    });
  }

  it.each([",", "."])(
    "digitar %j no fim do preço de venda já salvo não envia mudança de preço",
    async (separador) => {
      armazem.delete(draftKey);
      fetchProduct.mockResolvedValue({ ...produtoDoBanco, price: 12.5 });
      updateProduct.mockResolvedValue(undefined);
      await abrirProdutoParaEdicao();

      const campo = document.getElementById(
        "product-sale-price",
      ) as HTMLInputElement;
      expect(campo.value).toBe("12,50");
      await act(async () => campo.focus());
      await act(async () => {
        const valor = campo.value + separador;
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(campo, valor);
        campo.setSelectionRange(valor.length, valor.length);
        campo.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: separador,
          }),
        );
      });
      await act(async () => campo.blur());
      // Mudar o nome força um salvamento real; o preço não deve ir junto.
      await act(async () => {
        const nome = document.getElementById(
          "product-name",
        ) as HTMLInputElement;
        nome.focus();
        digitarInput("product-name", "Produto renomeado");
      });
      await act(async () => document.getElementById("product-name")?.blur());

      const salvar = localizarBotaoPorTexto(
        acoesDoProduto(),
        "Salvar alterações",
      )!;
      await act(async () => {
        salvar.click();
        await esperarMicrotarefas();
      });

      expect(updateProduct).toHaveBeenCalledTimes(1);
      const [id, alteracoes] = updateProduct.mock.calls[0];
      expect(id).toBe("prod-edit-1");
      expect(alteracoes).toMatchObject({ name: "Produto renomeado" });
      expect(alteracoes).not.toHaveProperty("price");
      expect(campo.value).toBe("12,50");
    },
  );

  it("o toast de rascunho pendente aparece ao abrir o produto", async () => {
    await abrirProdutoParaEdicao();

    expect(toastInfo).toHaveBeenCalledWith(
      "Rascunho não salvo encontrado para este produto",
      expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
    );
  });

  it("#98 espera 30s sem digitar nada: o rascunho continua no localStorage, intocado", async () => {
    await abrirProdutoParaEdicao({ comFakeTimers: true });

    // Sanidade: neste ponto formData === initialData (o produto acabou de
    // carregar), então o auto-save calcula isDirty=false — é exatamente a
    // condição que antes disparava o `localStorage.removeItem(draftKey)`.
    expect(armazem.get(draftKey)).toBe(JSON.stringify(rascunhoDivergente));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });

    // Critério de aceite da #98: abrir um produto com rascunho pendente,
    // esperar 30s (bem mais que o debounce de 1s do auto-save) sem digitar
    // nada — o rascunho ainda está lá, intocado, porque o formulário nunca
    // ficou sujo (isDirty=false). O auto-save NUNCA remove; só uma decisão
    // explícita do usuário (Restaurar/Descartar) remove.
    expect(armazem.has(draftKey)).toBe(true);
    expect(armazem.get(draftKey)).toBe(JSON.stringify(rascunhoDivergente));
  });

  it("achado que bloqueou a #99, revisto em 08/11/2026: digitar com o aviso aberto (sem decisão) NÃO grava por cima do rascunho antigo; decidiu, volta a gravar", async () => {
    // A #99 temia a guarda presa para sempre com um aviso de 10 s que sumia sem
    // decisão (o admin digitava 15 minutos e nada era gravado). O outro lado
    // dessa troca era pior em silêncio: o auto-save gravava por cima e o
    // rascunho antigo (fotos já enviadas, variações digitadas) se perdia sem
    // escolha dela. Agora o aviso NÃO some (duração infinita, sem fechar por
    // gesto): a decisão está sempre ao alcance e a guarda cai ao decidir.
    // (Os testes de cair ao sair da tela e ao salvar estão em
    // admin-product-form-rascunho-antigo-espera-a-decisao.test.tsx.)
    await abrirProdutoParaEdicao({ comFakeTimers: true });

    // Sanidade: o aviso de rascunho pendente está aberto, ninguém decidiu.
    expect(toastInfo).toHaveBeenCalledWith(
      "Rascunho não salvo encontrado para este produto",
      expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
    );
    expect(armazem.get(draftKey)).toBe(JSON.stringify(rascunhoDivergente));

    // Admin digita, sem clicar em nada do aviso.
    await act(async () => {
      digitarInput("product-name", "Editado depois de 15 minutos");
      // Flush do debounce de 200ms do LocalBufferedInput.
      await vi.advanceTimersByTimeAsync(200);
    });

    // Flush do debounce de 1s do auto-save: não grava por cima.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(armazem.get(draftKey)).toBe(JSON.stringify(rascunhoDivergente));

    // Decidiu (Descartar): a guarda cai e o que ela digitou passa a ser guardado.
    const chamada = toastInfo.mock.calls.find(
      (c) => c[0] === "Rascunho não salvo encontrado para este produto",
    );
    await act(async () => {
      // Botão próprio (JSX): o `cancel` comum não roda num aviso não dismissible.
      chamada![1].cancel.props.onClick();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const gravado = armazem.get(draftKey);
    expect(gravado).toBeDefined();
    expect(gravado).not.toBe(JSON.stringify(rascunhoDivergente));
    expect(JSON.parse(gravado!).name).toBe("Editado depois de 15 minutos");
  });

  it("Restaurar aplica o rascunho no formulário (decisão explícita nº1)", async () => {
    await abrirProdutoParaEdicao();

    const chamada = toastInfo.mock.calls.find(
      (c) => c[0] === "Rascunho não salvo encontrado para este produto",
    );
    expect(chamada).toBeDefined();
    const acaoRestaurar = chamada![1].action;
    expect(acaoRestaurar.label).toBe("Restaurar");

    await act(async () => {
      acaoRestaurar.onClick();
    });

    const nome = document.getElementById("product-name") as HTMLInputElement;
    expect(nome.value).toBe(rascunhoDivergente.name);
  });

  it("Descartar remove o rascunho do localStorage (decisão explícita nº2)", async () => {
    await abrirProdutoParaEdicao();

    const chamada = toastInfo.mock.calls.find(
      (c) => c[0] === "Rascunho não salvo encontrado para este produto",
    );
    // Botão próprio (JSX): o `cancel` comum não roda num aviso não dismissible.
    const acaoDescartar = chamada![1].cancel.props;
    expect(acaoDescartar).toBeDefined();
    expect(acaoDescartar.children).toBe("Descartar");

    expect(armazem.has(draftKey)).toBe(true);

    await act(async () => {
      acaoDescartar.onClick();
    });

    // Aqui a remoção É esperada — não é o auto-save fazendo isso sozinho, é
    // a decisão explícita do usuário.
    expect(armazem.has(draftKey)).toBe(false);
  });
  describe("rascunho por usuário (L10)", () => {
    const chaveDeA = "ikcous_product_form_draft_edit_prod-edit-1:admin-a";

    async function abrirComo(userId: string | undefined) {
      const { AdminProductFormView } = await import(
        "@/views/admin/AdminProductFormView"
      );
      await act(async () => {
        raiz.render(
          <AdminProductFormView
            productId="prod-edit-1"
            userId={userId}
            onNavigate={onNavigate}
            onSetDirty={onSetDirty}
          />,
        );
      });
      await act(async () => {
        await esperarMicrotarefas();
        await esperarMicrotarefas();
        await esperarMicrotarefas();
      });
    }

    it("o rascunho de OUTRO usuário não é oferecido nem apagado", async () => {
      armazem.delete(draftKey);
      const deA = JSON.stringify({ name: "Do admin A" });
      armazem.set(chaveDeA, deA);

      await abrirComo("admin-b");

      expect(toastInfo).not.toHaveBeenCalledWith(
        "Rascunho não salvo encontrado para este produto",
        expect.anything(),
      );
      expect(armazem.get(chaveDeA)).toBe(deA);
    });

    it("a chave ANTIGA (sem :<uid>) nunca é lida", async () => {
      armazem.delete(draftKey);
      armazem.set(
        "ikcous_product_form_draft_edit_prod-edit-1",
        JSON.stringify({ name: "Chave antiga" }),
      );

      await abrirComo("lojista-1");

      expect(toastInfo).not.toHaveBeenCalledWith(
        "Rascunho não salvo encontrado para este produto",
        expect.anything(),
      );
    });

    it("digitar grava só na chave do usuário", async () => {
      vi.useFakeTimers();
      armazem.delete(draftKey);
      const deA = JSON.stringify({ name: "Do admin A" });
      armazem.set(chaveDeA, deA);
      const { AdminProductFormView } = await import(
        "@/views/admin/AdminProductFormView"
      );
      await act(async () => {
        raiz.render(
          <AdminProductFormView
            productId="prod-edit-1"
            userId="admin-b"
            onNavigate={onNavigate}
            onSetDirty={onSetDirty}
          />,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        digitarInput("product-name", "Editado pelo B");
        await vi.advanceTimersByTimeAsync(200);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(
        JSON.parse(
          armazem.get("ikcous_product_form_draft_edit_prod-edit-1:admin-b") ??
            "{}",
        ).name,
      ).toBe("Editado pelo B");
      expect(armazem.get(chaveDeA)).toBe(deA);
      expect(armazem.has("ikcous_product_form_draft_edit_prod-edit-1")).toBe(
        false,
      );
    });

    it("SEM uid: não lê nem grava rascunho nenhum", async () => {
      vi.useFakeTimers();
      const { AdminProductFormView } = await import(
        "@/views/admin/AdminProductFormView"
      );
      await act(async () => {
        raiz.render(
          <AdminProductFormView
            productId="prod-edit-1"
            onNavigate={onNavigate}
            onSetDirty={onSetDirty}
          />,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        digitarInput("product-name", "Sem sessão");
        await vi.advanceTimersByTimeAsync(200);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });

      expect(toastInfo).not.toHaveBeenCalledWith(
        "Rascunho não salvo encontrado para este produto",
        expect.anything(),
      );
      // o rascunho do beforeEach (de lojista-1) segue intacto e nada novo foi gravado
      expect([...armazem.keys()]).toEqual([draftKey]);
      expect(armazem.get(draftKey)).toBe(JSON.stringify(rascunhoDivergente));
    });
  });
});
