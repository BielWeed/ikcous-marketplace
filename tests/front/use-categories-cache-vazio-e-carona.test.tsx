// @vitest-environment jsdom
import type { Category } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  consultar: vi.fn(),
  ler: vi.fn(),
  salvar: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { from: () => ({ select: () => ({ order: h.consultar }) }) },
}));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: async () => ({
      getAll: h.ler,
      replaceAll: h.salvar,
      setLastSync: async () => {},
    }),
  },
}));
vi.mock("@/hooks/useDataVault", () => ({ useSyncListener: () => {} }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function controlada<T>() {
  let responder!: (valor: T) => void;
  const promessa = new Promise<T>((resolve) => {
    responder = resolve;
  });
  return { promessa, responder };
}

describe("useCategories — cache vazio e carona no boot frio", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    h.consultar.mockReset();
    h.ler.mockReset();
    h.salvar.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  it("loja com 0 categorias: 2a montagem dentro do throttle NAO refaz query e nasce sem isLoading", async () => {
    h.ler.mockResolvedValue([]);
    h.consultar.mockResolvedValue({ data: [], error: null });

    const { useCategories } = await import("@/hooks/useCategories");

    function Sonda({ id }: { id: string }) {
      const { categories, isLoading } = useCategories();
      return (
        <div data-testid={id}>
          {isLoading ? "carregando" : `pronto:${categories.length}`}
        </div>
      );
    }

    await act(async () => {
      raiz.render(<Sonda id="s1" />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(hospedeiro.querySelector('[data-testid="s1"]')?.textContent).toBe(
      "pronto:0",
    );
    expect(h.consultar).toHaveBeenCalledTimes(1);

    // 2a instancia monta dentro do FETCH_THROTTLE (loja segue com 0 categorias)
    await act(async () => {
      raiz.render(
        <>
          <Sonda id="s1" />
          <Sonda id="s2" />
        </>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(hospedeiro.querySelector('[data-testid="s2"]')?.textContent).toBe(
      "pronto:0",
    );
    expect(h.consultar).toHaveBeenCalledTimes(1);
  });

  it("boot frio: DataVault hidrata 0->N com rede em voo e 2a instancia pega carona sem duplicar query", async () => {
    const disco = controlada<Category[]>();
    const rede = controlada<{ data: unknown[]; error: null }>();
    h.ler.mockReturnValue(disco.promessa);
    h.consultar.mockReturnValue(rede.promessa);

    const { useCategories } = await import("@/hooks/useCategories");

    function Sonda({ id }: { id: string }) {
      const { categories, isLoading } = useCategories();
      return (
        <div data-testid={id}>
          {isLoading ? "carregando" : categories.map((c) => c.name).join(",")}
        </div>
      );
    }

    await act(async () => {
      raiz.render(<Sonda id="s1" />);
    });

    expect(h.consultar).toHaveBeenCalledTimes(1);
    expect(hospedeiro.querySelector('[data-testid="s1"]')?.textContent).toBe(
      "carregando",
    );

    // DataVault hidrata 0 -> 2 enquanto a consulta Supabase ainda esta em voo
    const doCofre: Category[] = [
      {
        id: "c1",
        name: "Anéis",
        slug: "aneis",
        description: "",
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "c2",
        name: "Colares",
        slug: "colares",
        description: "",
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    await act(async () => {
      disco.responder(doCofre);
    });

    expect(hospedeiro.querySelector('[data-testid="s1"]')?.textContent).toBe(
      "Anéis,Colares",
    );
    // Nao pode ter duplicado a query quando categories.length foi de 0 -> 2
    expect(h.consultar).toHaveBeenCalledTimes(1);

    // 2a instancia monta enquanto rede ainda esta em voo (globalCategoriesCache != null e lastCategoriesFetchTime === 0)
    await act(async () => {
      raiz.render(
        <>
          <Sonda id="s1" />
          <Sonda id="s2" />
        </>,
      );
    });

    expect(hospedeiro.querySelector('[data-testid="s2"]')?.textContent).toBe(
      "Anéis,Colares",
    );
    // Deve ter pego carona em categoriesFetchPromise, mantendo 1 unica query
    expect(h.consultar).toHaveBeenCalledTimes(1);

    // Rede finalmente responde com dados atualizados
    await act(async () => {
      rede.responder({
        data: [
          {
            id: "c3",
            nome: "Pulseiras",
            slug: "pulseiras",
            descricao: "",
            ativo: true,
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
        error: null,
      });
    });

    expect(hospedeiro.querySelector('[data-testid="s1"]')?.textContent).toBe(
      "Pulseiras",
    );
    expect(hospedeiro.querySelector('[data-testid="s2"]')?.textContent).toBe(
      "Pulseiras",
    );
    expect(h.consultar).toHaveBeenCalledTimes(1);
  });
});
