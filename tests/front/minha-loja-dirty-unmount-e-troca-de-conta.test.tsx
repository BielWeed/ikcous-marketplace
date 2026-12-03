// @vitest-environment jsdom
//
// L19b-2 — AdminAboutStoreView, EnderecoDaLoja e ContatoDaLoja:
// 1) ContatoDaLoja: RascunhosBufferizados (<350ms), troca de referência de
//    onDirtyChange sem falso false, e cleanup com último callback no unmount.
// 2) EnderecoDaLoja: RascunhosBufferizados (<200ms) sem falsamente sinalizar
//    remoção de endereço vazio, e cleanup no unmount.
// 3) AdminAboutStoreView: boot frio ("" -> "admin-1") preserva rascunho
//    restaurado; troca real ("admin-1" -> "admin-2" ou "") incrementa
//    geracaoDaConta e limpa descrição, endereço e contato; unmount limpa dirty.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pararABuscaDeCep } from "./duble-busca-de-cep";

let usuarioAtual = "admin-1";
let configAtual: Record<string, unknown>;

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: configAtual,
    updateConfig: vi.fn(async () => true),
    isLoaded: true,
    configIndisponivel: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: usuarioAtual ? { id: usuarioAtual } : null,
    session: usuarioAtual ? { user: { id: usuarioAtual } } : null,
    isAdmin: Boolean(usuarioAtual),
    adminStatus: usuarioAtual ? "admin" : "unknown",
  }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitarInput(campo: HTMLInputElement, valor: string) {
  act(() => {
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function digitarTextarea(campo: HTMLTextAreaElement, valor: string) {
  act(() => {
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("ContatoDaLoja e EnderecoDaLoja — rascunho bufferizado e cleanup", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    usuarioAtual = "admin-1";
    configAtual = {
      storeName: "Loja Teste",
      storeCity: "",
      storeState: "",
      originCep: "",
      storeAddress: "",
      whatsappNumber: "",
      shareText: "",
      storeDescription: "",
    };
    pararABuscaDeCep();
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("ContatoDaLoja sinaliza pendente antes dos 350ms, ignora troca de callback e limpa no unmount", async () => {
    const { ContatoDaLoja } = await import(
      "@/components/admin/minha-loja/ContatoDaLoja"
    );
    const spy1 = vi.fn<(dirty: boolean) => void>();
    const spy2 = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(<ContatoDaLoja onDirtyChange={spy1} />);
    });
    expect(spy1).toHaveBeenLastCalledWith(false);
    spy1.mockClear();

    const campoWhatsapp = hospedeiro.querySelector(
      "#settings-whatsapp",
    ) as HTMLInputElement;
    digitarInput(campoWhatsapp, "3499999");

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(spy1).toHaveBeenLastCalledWith(true);
    spy1.mockClear();

    // Troca a referência de onDirtyChange com o bloco sujo: NÃO pode chamar spy1(false).
    await act(async () => {
      raiz.render(<ContatoDaLoja onDirtyChange={spy2} />);
    });
    expect(spy1).not.toHaveBeenCalledWith(false);
    expect(spy2).not.toHaveBeenCalledWith(false);

    act(() => {
      raiz.unmount();
    });
    expect(spy2).toHaveBeenLastCalledWith(false);
  });

  it("EnderecoDaLoja sinaliza rascunho pendente antes dos 200ms sem vazar remoção e limpa no unmount", async () => {
    const { EnderecoDaLoja } = await import(
      "@/components/admin/minha-loja/EnderecoDaLoja"
    );
    const onMudou = vi.fn();
    const onRascunhoMudou = vi.fn<(pendente: boolean) => void>();

    await act(async () => {
      raiz.render(
        <EnderecoDaLoja
          originCep=""
          storeAddress=""
          storeCity=""
          storeState=""
          onMudou={onMudou}
          onRascunhoMudou={onRascunhoMudou}
        />,
      );
    });

    const rua = hospedeiro.querySelector("#endereco-rua") as HTMLInputElement;
    digitarInput(rua, "Rua");

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(onRascunhoMudou).toHaveBeenLastCalledWith(true);
    expect(hospedeiro.textContent).not.toContain(
      "Ao salvar, o endereço sai da vitrine",
    );

    act(() => {
      raiz.unmount();
    });

    expect(onRascunhoMudou).toHaveBeenLastCalledWith(false);
    expect(onMudou).toHaveBeenLastCalledWith({
      valores: null,
      motivo: null,
      alterado: false,
    });
  });
});

describe("AdminAboutStoreView — boot frio, troca real de conta e unmount", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    usuarioAtual = "";
    configAtual = {
      storeName: "Ateliê da Serra",
      storeCity: "Monte Carmelo",
      storeState: "MG",
      originCep: "38500-000",
      businessHours: "Seg-Sex: 8h às 19h",
      whatsappNumber: "5534999999999",
      shareText: "Confira",
      storeAddress: null,
      storeDescription: "<p>Texto salvo</p>",
      storeLegalName: "Empresa Salva",
      storeLegalDocument: "",
      storeSupportEmail: "salvo@loja.test",
    };
    pararABuscaDeCep();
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("boot frio ('' -> 'admin-1') preserva digitação e rascunho; troca real ('admin-1' -> 'admin-2') limpa tudo", async () => {
    const { AdminAboutStoreView } = await import(
      "@/views/admin/AdminAboutStoreView"
    );
    const onSetDirty = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });

    const descricaoEl = () =>
      hospedeiro.querySelector("#store-description") as HTMLTextAreaElement;
    const ruaEl = () =>
      hospedeiro.querySelector("#endereco-rua") as HTMLInputElement;
    const whatsappEl = () =>
      hospedeiro.querySelector("#settings-whatsapp") as HTMLInputElement;

    digitarTextarea(descricaoEl(), "Texto digitado no boot");
    digitarInput(ruaEl(), "Rua das Flores");
    act(() => {
      vi.advanceTimersByTime(250);
    });

    // Boot frio: auth hidrata "" -> "admin-1"
    usuarioAtual = "admin-1";
    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });

    expect(descricaoEl().value).toBe("Texto digitado no boot");
    expect(ruaEl().value).toBe("Rua das Flores");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    // Também suja o WhatsApp antes da troca real de conta
    digitarInput(whatsappEl(), "34988887777");
    act(() => {
      vi.advanceTimersByTime(400);
    });

    // Troca real de conta: "admin-1" -> "admin-2"
    usuarioAtual = "admin-2";
    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });

    expect(descricaoEl().value).toBe("Texto salvo");
    expect(ruaEl().value).toBe("");
    expect(whatsappEl().value).toBe("(34) 99999-9999");
    expect(onSetDirty).toHaveBeenLastCalledWith(false);

    // Saída da conta ("admin-2" -> "") também limpa tudo
    digitarTextarea(descricaoEl(), "Edição de admin-2");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    usuarioAtual = "";
    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });
    expect(descricaoEl().value).toBe("Texto salvo");
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });

  it("Bloco 6 (DadosDaEmpresa): boot frio preserva edição; troca real A -> B e saída A -> '' limpam campos e dirty", async () => {
    const { AdminAboutStoreView } = await import(
      "@/views/admin/AdminAboutStoreView"
    );
    const onSetDirty = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });

    const razaoEl = () =>
      hospedeiro.querySelector("#empresa-razao-social") as HTMLInputElement;
    const documentoEl = () =>
      hospedeiro.querySelector("#empresa-documento") as HTMLInputElement;
    const emailEl = () =>
      hospedeiro.querySelector("#empresa-email") as HTMLInputElement;

    digitarInput(razaoEl(), "Empresa Digitada Rascunho");
    digitarInput(documentoEl(), "12345678000195");
    digitarInput(emailEl(), "rascunho@loja.test");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    // Boot frio ("" -> "admin-1"): NÃO deve remontar DadosDaEmpresa nem apagar a digitação
    usuarioAtual = "admin-1";
    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });
    expect(razaoEl().value).toBe("Empresa Digitada Rascunho");
    expect(documentoEl().value).toBe("12.345.678/0001-95");
    expect(emailEl().value).toBe("rascunho@loja.test");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    // Troca real ("admin-1" -> "admin-2"): remonta DadosDaEmpresa e limpa empresaPendente
    usuarioAtual = "admin-2";
    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });
    expect(razaoEl().value).toBe("Empresa Salva");
    expect(documentoEl().value).toBe("");
    expect(emailEl().value).toBe("salvo@loja.test");
    expect(onSetDirty).toHaveBeenLastCalledWith(false);

    // Saída da conta ("admin-2" -> "") também limpa DadosDaEmpresa
    digitarInput(emailEl(), "outro@loja.test");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    usuarioAtual = "";
    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });
    expect(emailEl().value).toBe("salvo@loja.test");
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });

  it("não dispara onSetDirty(false) ao trocar referência do callback e limpa no unmount", async () => {
    usuarioAtual = "admin-1";
    const { AdminAboutStoreView } = await import(
      "@/views/admin/AdminAboutStoreView"
    );
    const spy1 = vi.fn<(dirty: boolean) => void>();
    const spy2 = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={spy1} />,
      );
    });

    const rua = hospedeiro.querySelector("#endereco-rua") as HTMLInputElement;
    digitarInput(rua, "Avenida Brasil");
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(spy1).toHaveBeenLastCalledWith(true);
    spy1.mockClear();

    await act(async () => {
      raiz.render(
        <AdminAboutStoreView onNavigate={vi.fn()} onSetDirty={spy2} />,
      );
    });
    expect(spy1).not.toHaveBeenCalledWith(false);
    expect(spy2).not.toHaveBeenCalledWith(false);

    act(() => {
      raiz.unmount();
    });
    expect(spy2).toHaveBeenLastCalledWith(false);
  });
});
