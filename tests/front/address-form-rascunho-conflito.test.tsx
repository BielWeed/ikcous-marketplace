// @vitest-environment jsdom
//
// Ao restaurar o rascunho de edição de endereço, se um campo mantido do
// rascunho (ou o bloco do CEP) também mudou no banco desde `rascunho.base`,
// o `original` da edição precisa refletir a base nesses campos para que salvar
// caia no aviso de conflito ("Este endereço foi alterado em outro aparelho"),
// em vez de sobrescrever silenciosamente a correção feita em outro aparelho.
import { AddressForm } from "@/components/ui/custom/AddressForm";
import { useAddresses } from "@/hooks/useAddresses";
import {
  lerRascunhoDoEndereco,
  limparTodosOsRascunhosDoEndereco,
} from "@/lib/rascunho-do-endereco";
import type { Address } from "@/types";
import { AddressFormView } from "@/views/customer/AddressFormView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  linhas: [] as Address[],
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja de Teste",
      shippingCoverage: "national",
      originCep: "38500-000",
    },
    isLoaded: true,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "conta-a", user_metadata: { name: "Maria Silva" } },
    profile: {
      id: "conta-a",
      full_name: "Maria Silva",
      whatsapp: "11999998888",
    },
    loading: false,
  }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => {
  const lerCampo = (linha: Address, campo: keyof Address) =>
    Object.entries(linha).find(([nome]) => nome === campo)?.[1];

  function consulta(atualizacoes?: Partial<Address>) {
    const filtros: ((linha: Address) => boolean)[] = [];
    let unico = false;
    const executar = () => {
      const encontradas = banco.linhas.filter((linha) =>
        filtros.every((filtro) => filtro(linha)),
      );
      if (atualizacoes) {
        const atualizadas: Address[] = [];
        banco.linhas = banco.linhas.map((linha) => {
          if (!filtros.every((filtro) => filtro(linha))) return linha;
          const nova = { ...linha, ...atualizacoes };
          atualizadas.push(nova);
          return nova;
        });
        return {
          data: unico ? (atualizadas[0] ?? null) : atualizadas,
          error: null,
        };
      }
      const primeira = encontradas[0] ? { ...encontradas[0] } : null;
      return {
        data: unico ? primeira : encontradas.map((linha) => ({ ...linha })),
        error: null,
      };
    };
    const operacao = {
      eq(campo: keyof Address, valor: unknown) {
        filtros.push((linha) => lerCampo(linha, campo) === valor);
        return operacao;
      },
      is(campo: keyof Address, valor: null) {
        filtros.push((linha) => (lerCampo(linha, campo) ?? null) === valor);
        return operacao;
      },
      or(expressao: string) {
        const campo = expressao.split(".")[0] as keyof Address;
        if (expressao !== `${campo}.is.null,${campo}.eq.`) {
          throw new Error("filtro inesperado");
        }
        filtros.push((linha) => (lerCampo(linha, campo) ?? "") === "");
        return operacao;
      },
      order: () => operacao,
      select: () => operacao,
      single() {
        unico = true;
        return operacao;
      },
      // biome-ignore lint/suspicious/noThenProperty: contrato do query builder
      then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, erro),
    };
    return operacao;
  }

  return {
    supabase: {
      auth: {
        getSession: vi.fn(async () => ({
          data: { session: { user: { id: "conta-a" } } },
          error: null,
        })),
        onAuthStateChange: vi.fn(() => ({
          data: { subscription: { unsubscribe: vi.fn() } },
        })),
      },
      from: () => ({
        select: () => consulta(),
        update: (atualizacoes: Partial<Address>) => consulta(atualizacoes),
      }),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const END_1: Address = {
  id: "end-1",
  user_id: "conta-a",
  name: "Casa",
  recipient_name: "Maria Silva",
  cep: "38500-000",
  street: "Rua Tiradentes",
  number: "10",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "",
  is_default: true,
};

const END_2: Address = {
  id: "end-2",
  user_id: "conta-a",
  name: "Trabalho",
  recipient_name: "Maria Silva",
  cep: "01310-100",
  street: "Av. Paulista",
  number: "500",
  complement: "Conjunto 12",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  state: "SP",
  reference: "",
  is_default: false,
};

const END_1_OUTRO_CEP: Address = {
  ...END_1,
  cep: "01310-100",
  street: "Av. Paulista",
  number: "500",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  state: "SP",
};

function EdicaoComUseAddresses({
  initialData,
  enderecoId,
}: Readonly<{
  initialData?: Address;
  enderecoId: string;
}>) {
  const { updateAddress } = useAddresses();
  return (
    <AddressForm
      initialData={initialData}
      usuarioId="conta-a"
      enderecoId={enderecoId}
      nomeDaConta="Maria Silva"
      onSubmit={(dados, alteracoes, confronto) =>
        updateAddress(enderecoId, alteracoes ?? dados, confronto)
      }
      onCancel={vi.fn()}
    />
  );
}

describe("AddressForm — rascunho de edição acusa conflito quando há sobreposição com o banco", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 30; i++) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  async function digitar(id: string, valor: string) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el, `campo #${id} deveria existir`).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(el, valor);
      el?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await drenar();
  }

  function valor(id: string): string {
    const el = document.getElementById(id) as HTMLInputElement | null;
    expect(el, `campo #${id} deveria existir`).not.toBeNull();
    return el!.value;
  }

  function botao(texto: string): HTMLButtonElement | undefined {
    return [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    ) as HTMLButtonElement | undefined;
  }

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el, "elemento clicável deveria existir").toBeTruthy();
    await act(async () => {
      el?.click();
    });
    await drenar();
  }

  async function enviarFormulario() {
    const form = hospedeiro.querySelector("form");
    expect(form).not.toBeNull();
    await act(async () => {
      form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await drenar();
  }

  function desmontarERemontarRaiz() {
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
  }

  async function abrirAddressFormView(addressId: string, onBack = vi.fn()) {
    await act(async () => {
      raiz.render(<AddressFormView addressId={addressId} onBack={onBack} />);
    });
    await drenar();
    return onBack;
  }

  function enderecoNoBanco(id: string): Address | undefined {
    return banco.linhas.find((item) => item.id === id);
  }

  beforeEach(() => {
    banco.linhas = [{ ...END_1 }, { ...END_2 }];
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    limparTodosOsRascunhosDoEndereco();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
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
    localStorage.clear();
    sessionStorage.clear();
    limparTodosOsRascunhosDoEndereco();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rascunho com número 12 sobre base 10 e banco agora 100: salvar acusa conflito e preserva 100", async () => {
    await abrirAddressFormView("end-1");
    await digitar("number", "12");
    await clicar(botao("Cancelar"));

    // Outro aparelho corrigiu o número de 10 para 100 antes de reabrir aqui.
    banco.linhas = [{ ...END_1, number: "100" }, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    const onBack = await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("12");

    await enviarFormulario();

    expect(enderecoNoBanco("end-1")?.number).toBe("100");
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Este endereço foi alterado em outro aparelho"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(valor("number")).toBe("100");
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1"),
    ).toBeNull();
  });

  it("rua editada aqui e CEP trocado em outro aparelho: salvar acusa conflito e preserva o endereço novo", async () => {
    await abrirAddressFormView("end-1");
    await clicar(
      document.querySelector<HTMLButtonElement>(
        '[data-testid="cartao-do-endereco"] button',
      ),
    );
    await digitar("street", "Rua Tiradentes, lado B");
    await clicar(botao("Cancelar"));

    // Outro aparelho trocou o CEP e o endereço inteiro antes de reabrir aqui.
    banco.linhas = [{ ...END_1_OUTRO_CEP }, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    const onBack = await abrirAddressFormView("end-1");
    expect(valor("cep")).toBe("38500-000");
    expect(valor("street")).toBe("Rua Tiradentes, lado B");
    expect(valor("number")).toBe("10");

    await enviarFormulario();

    expect(enderecoNoBanco("end-1")).toMatchObject({
      cep: "01310-100",
      street: "Av. Paulista",
      number: "500",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    });
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Este endereço foi alterado em outro aparelho"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(valor("cep")).toBe("01310-100");
    expect(valor("number")).toBe("500");
    expect(
      document.querySelector('[data-testid="cartao-do-endereco"]')?.textContent,
    ).toContain("Av. Paulista");
    expect(
      lerRascunhoDoEndereco(sessionStorage, "conta-a", "end-1"),
    ).toBeNull();
  });

  it("chegada tardia e troca de endereço no AddressForm montado: salvar acusa conflito nos dois cenários", async () => {
    // 1) Número 12 sobre base 10, banco agora 100 — chegada tardia (initialData
    //    chega depois de hasInitializedRef já ter subido).
    await abrirAddressFormView("end-1");
    await digitar("number", "12");
    await clicar(botao("Cancelar"));

    const end1Com100: Address = { ...END_1, number: "100" };
    banco.linhas = [end1Com100, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    await act(async () => {
      raiz.render(
        <EdicaoComUseAddresses initialData={undefined} enderecoId="end-1" />,
      );
    });
    await drenar();
    await act(async () => {
      raiz.render(
        <EdicaoComUseAddresses initialData={end1Com100} enderecoId="end-1" />,
      );
    });
    await drenar();
    expect(valor("number")).toBe("12");

    await enviarFormulario();

    expect(enderecoNoBanco("end-1")?.number).toBe("100");
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Este endereço foi alterado em outro aparelho"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(valor("number")).toBe("100");

    // 2) Rua editada aqui e CEP trocado lá — troca de end-2 para end-1 na
    //    mesma instância montada do AddressForm.
    vi.clearAllMocks();
    banco.linhas = [{ ...END_1 }, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    await abrirAddressFormView("end-1");
    await clicar(
      document.querySelector<HTMLButtonElement>(
        '[data-testid="cartao-do-endereco"] button',
      ),
    );
    await digitar("street", "Rua Tiradentes, lado B");
    await clicar(botao("Cancelar"));

    banco.linhas = [{ ...END_1_OUTRO_CEP }, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    await act(async () => {
      raiz.render(
        <EdicaoComUseAddresses initialData={END_2} enderecoId="end-2" />,
      );
    });
    await drenar();
    await act(async () => {
      raiz.render(
        <EdicaoComUseAddresses
          initialData={END_1_OUTRO_CEP}
          enderecoId="end-1"
        />,
      );
    });
    await drenar();
    expect(valor("cep")).toBe("38500-000");
    expect(valor("street")).toBe("Rua Tiradentes, lado B");

    await enviarFormulario();

    expect(enderecoNoBanco("end-1")).toMatchObject({
      cep: "01310-100",
      street: "Av. Paulista",
      number: "500",
    });
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Este endereço foi alterado em outro aparelho"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(valor("cep")).toBe("01310-100");
  });

  it("editar outro campo após restauração com sobreposição e reabrir ainda acusa conflito", async () => {
    await abrirAddressFormView("end-1");
    await digitar("number", "12");
    await clicar(botao("Cancelar"));

    banco.linhas = [{ ...END_1, number: "100" }, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("12");
    await digitar("complement", "Apto 5");
    await clicar(botao("Cancelar"));

    localStorage.clear();
    desmontarERemontarRaiz();

    const onBack = await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("12");
    expect(valor("complement")).toBe("Apto 5");

    await enviarFormulario();

    expect(enderecoNoBanco("end-1")).toMatchObject({
      number: "100",
      complement: "",
    });
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Este endereço foi alterado em outro aparelho"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("sem sobreposição (rascunho só no complemento, banco mudou número para 100): salva sem conflito", async () => {
    await abrirAddressFormView("end-1");
    await digitar("complement", "Fundos");
    await clicar(botao("Cancelar"));

    banco.linhas = [{ ...END_1, number: "100" }, { ...END_2 }];
    localStorage.clear();
    desmontarERemontarRaiz();

    const onBack = await abrirAddressFormView("end-1");
    expect(valor("number")).toBe("100");
    expect(valor("complement")).toBe("Fundos");

    await enviarFormulario();

    expect(enderecoNoBanco("end-1")).toMatchObject({
      number: "100",
      complement: "Fundos",
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Endereço atualizado");
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
