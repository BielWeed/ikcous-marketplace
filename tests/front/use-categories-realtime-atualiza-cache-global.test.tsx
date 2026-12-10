// @vitest-environment jsdom
//
// Regressão do achado 6 (useCategories + Realtime):
// quando outro aparelho cria, renomeia, esconde ou apaga uma categoria, o
// `useSyncListener(["categories"])` atualizava só o estado local e deixava
// `globalCategoriesCache` velho. Qualquer tela montada nos próximos 60 s
// (janela do `FETCH_THROTTLE`) e `categoriasEmMemoria()` voltavam à lista velha.
//
// Molde: tests/front/banner-do-realtime-vale-na-proxima-montagem.test.tsx.
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Category } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  noBanco: [] as Array<Record<string, unknown>>,
  noCofre: [] as Category[],
  consultas: 0,
  rede: null as null | Promise<void>,
  sincronizar: undefined as undefined | (() => Promise<void>),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        order: async () => {
          h.consultas += 1;
          await h.rede;
          return { data: [...h.noBanco], error: null };
        },
      }),
    }),
  },
}));
vi.mock("@/hooks/useDataVault", () => ({
  useSyncListener: (_tabelas: string[], callback: () => Promise<void>) => {
    h.sincronizar = callback;
  },
}));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: async () => ({
      getAll: async () => [],
      getAllOrThrow: async () => h.noCofre,
      replaceAll: async () => {},
      setLastSync: () => {},
    }),
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

const linhaDoBanco = (id: string, nome: string) => ({
  id,
  nome,
  slug: nome.toLowerCase(),
  descricao: "",
  ativo: true,
  created_at: "2026-01-01T00:00:00Z",
});

const categoria = (id: string, name: string): Category => ({
  id,
  name,
  slug: name.toLowerCase(),
  description: "",
  isActive: true,
  createdAt: "2026-01-01T00:00:00Z",
});

let nomesNaTela: string[] = [];

async function montarConsumidor() {
  const { useCategories } = await import("@/hooks/useCategories");
  const hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  const raiz = createRoot(hospedeiro);
  function Sonda() {
    const { categories } = useCategories();
    useEffect(() => {
      nomesNaTela = categories.map((c) => c.name);
    });
    return null;
  }
  await act(async () => {
    raiz.render(<Sonda />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return async () => {
    await act(async () => raiz.unmount());
    hospedeiro.remove();
  };
}

describe("useCategories — atualização via Realtime atualiza o cache global", () => {
  beforeEach(() => {
    vi.resetModules();
    h.noBanco = [linhaDoBanco("c1", "Vestuário")];
    h.noCofre = [];
    h.consultas = 0;
    h.rede = null;
    h.sincronizar = undefined;
    nomesNaTela = [];
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("nova tela montada dentro dos 60 s e categoriasEmMemoria() enxergam a lista do Realtime sem nova consulta", async () => {
    const { categoriasEmMemoria } = await import("@/hooks/useCategories");
    const desmontarPrimeira = await montarConsumidor();
    expect(nomesNaTela).toEqual(["Vestuário"]);
    expect(categoriasEmMemoria()?.map((c) => c.name)).toEqual(["Vestuário"]);
    const consultasDaAbertura = h.consultas;

    // Outro aparelho renomeia "Vestuário" -> "Moda Praia" e cria "Calçados".
    h.noCofre = [categoria("c1", "Moda Praia"), categoria("c2", "Calçados")];
    await act(async () => {
      await h.sincronizar?.();
    });

    expect(nomesNaTela).toEqual(["Calçados", "Moda Praia"]);
    expect(categoriasEmMemoria()?.map((c) => c.name)).toEqual([
      "Calçados",
      "Moda Praia",
    ]);
    await desmontarPrimeira();

    // Outra tela monta nos próximos 60 s: já nasce com a lista nova, sem ir à rede.
    const desmontarSegunda = await montarConsumidor();
    expect(nomesNaTela).toEqual(["Calçados", "Moda Praia"]);
    expect(h.consultas).toBe(consultasDaAbertura);
    await desmontarSegunda();
  });

  it("excluir a última categoria via Realtime limpa o cache global e a próxima montagem nasce vazia", async () => {
    const { categoriasEmMemoria } = await import("@/hooks/useCategories");
    const desmontarPrimeira = await montarConsumidor();
    expect(nomesNaTela).toEqual(["Vestuário"]);
    const consultasDaAbertura = h.consultas;

    h.noCofre = [];
    await act(async () => {
      await h.sincronizar?.();
    });

    expect(nomesNaTela).toEqual([]);
    expect(categoriasEmMemoria()).toEqual([]);
    await desmontarPrimeira();

    const desmontarSegunda = await montarConsumidor();
    expect(nomesNaTela).toEqual([]);
    expect(h.consultas).toBe(consultasDaAbertura);
    await desmontarSegunda();
  });

  it("em cofre frio (antes da primeira resposta da rede), Realtime não promove registro solto para cache global", async () => {
    let liberarRede: (() => void) | undefined;
    h.rede = new Promise<void>((resolver) => {
      liberarRede = resolver;
    });
    const { categoriasEmMemoria } = await import("@/hooks/useCategories");
    const desmontar = await montarConsumidor();

    h.noCofre = [categoria("c-solto", "Registro solto")];
    await act(async () => {
      await h.sincronizar?.();
    });

    expect(nomesNaTela).toEqual(["Registro solto"]);
    expect(categoriasEmMemoria()).toBeNull();

    liberarRede?.();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(categoriasEmMemoria()?.map((c) => c.name)).toEqual(["Vestuário"]);
    await desmontar();
  });
});
