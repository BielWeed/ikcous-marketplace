// @vitest-environment jsdom
import { useAddresses } from "@/hooks/useAddresses";
import type { Address } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({ linha: null as Address | null }));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "conta-a" } }),
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/lib/supabase", () => {
  const lerCampo = (linha: Address, campo: keyof Address) =>
    Object.entries(linha).find(([nome]) => nome === campo)?.[1];

  function consulta(atualizacoes?: Partial<Address>) {
    const filtros: ((linha: Address) => boolean)[] = [];
    const executar = () => {
      const linha = banco.linha;
      if (!linha || !filtros.every((filtro) => filtro(linha))) {
        return { data: [], error: null };
      }
      const nova = { ...linha, ...atualizacoes };
      if (atualizacoes) banco.linha = nova;
      return { data: [nova], error: null };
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
        // Imita o filtro PostgREST de NULO ou string vazia.
        const campo = expressao.split(".")[0] as keyof Address;
        if (expressao !== `${campo}.is.null,${campo}.eq.`) {
          throw new Error("filtro inesperado");
        }
        filtros.push((linha) => (lerCampo(linha, campo) ?? "") === "");
        return operacao;
      },
      order: () => operacao,
      select: () => operacao,
      // biome-ignore lint/suspicious/noThenProperty: contrato do query builder
      then: (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, erro),
    };
    return operacao;
  }
  return {
    supabase: {
      from: () => ({
        select: () => consulta(),
        update: (atualizacoes: Partial<Address>) => consulta(atualizacoes),
      }),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CASA = {
  id: "endereco-a",
  user_id: "conta-a",
  name: "Casa",
  recipient_name: "Cliente Teste",
  cep: "38500-001",
  street: "Rua Teste",
  number: "1",
  neighborhood: "Centro",
  city: "Cidade Teste",
  state: "MG",
  is_default: true,
  reference: "Portão da frente",
} satisfies Address;

describe("useAddresses — referência editada em outra aba", () => {
  let raiz: Root;
  let hook: ReturnType<typeof useAddresses>;

  function Sonda() {
    guardar(useAddresses());
    return null;
  }

  function guardar(atual: typeof hook) {
    hook = atual;
  }

  beforeEach(() => {
    banco.linha = { ...CASA };
    raiz = createRoot(document.createElement("div"));
  });

  afterEach(() => {
    act(() => raiz.unmount());
    localStorage.clear();
    vi.clearAllMocks();
  });

  async function abrir() {
    await act(async () => raiz.render(<Sonda />));
    await act(async () => {
      await hook.fetchAddresses();
    });
    return hook.addresses[0];
  }

  async function salvar(original: Address, updates: Partial<Address>) {
    const aoConflitar = vi.fn();
    let ok = false;
    await act(async () => {
      ok = await hook.updateAddress(original.id, updates, {
        original,
        aoConflitar,
      });
    });
    return { ok, aoConflitar };
  }

  it("não sobrescreve a referência que mudou depois de abrir a edição", async () => {
    const original = await abrir();
    banco.linha = { ...CASA, reference: "Portão dos fundos" };

    const { ok, aoConflitar } = await salvar(original, { reference: "" });

    expect(banco.linha.reference).toBe("Portão dos fundos");
    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("alterado em outro aparelho"),
    );
    expect(aoConflitar).toHaveBeenCalledWith(
      expect.objectContaining({ reference: "Portão dos fundos" }),
    );
  });

  it("permite editar outro campo sem sobrescrever a referência atual", async () => {
    const original = await abrir();
    banco.linha = { ...CASA, reference: "Portão dos fundos" };

    expect((await salvar(original, { number: "2" })).ok).toBe(true);
    expect(banco.linha).toMatchObject({
      number: "2",
      reference: "Portão dos fundos",
    });
  });

  it.each([
    ["", null],
    [null, ""],
  ])(
    "considera as referências %j e %j igualmente vazias",
    async (aberta, noBanco) => {
      banco.linha = { ...CASA, reference: aberta };
      const original = await abrir();
      banco.linha = { ...CASA, reference: noBanco };

      expect((await salvar(original, { reference: "Portão lateral" })).ok).toBe(
        true,
      );
      expect(banco.linha.reference).toBe("Portão lateral");
    },
  );
});
