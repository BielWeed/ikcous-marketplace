// @vitest-environment jsdom
//
// Escala 300 categorias + SeletorDeIcone fechado:
// 1. SeletorDeIcone fechado (!aberto) pula sugerirPeloNome, buscarNoCatalogo e
//    gruposDoCatalogo mesmo com o catálogo já carregado em memória.
// 2. GerenciarCategorias com 300 categorias:
//    - não faz categories.find(...) em loop O(N^2) (usa Map memoizado O(1));
//    - digitar no campo de renomear de 1 categoria NÃO re-renderiza os outros
//      299 cards nem os outros 299 <SeletorDeIcone>;
//    - cancelar / trocar de linha limpa o rascunho local da edição.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const {
  rpcMock,
  renameCategory,
  deleteCategory,
  setCategoryActive,
  updateCategory,
  categoriesState,
  seletorRenders,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  renameCategory: vi.fn(),
  deleteCategory: vi.fn(),
  setCategoryActive: vi.fn(),
  updateCategory: vi.fn(),
  categoriesState: {
    atual: [] as {
      id: string;
      name: string;
      icone?: string | null;
      iconeForma?: string | null;
    }[],
  },
  seletorRenders: { nomes: [] as string[] },
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcMock } }));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: categoriesState.atual,
    renameCategory,
    deleteCategory,
    setCategoryActive,
    updateCategory,
  }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/lib/catalogo-de-icones", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/lib/catalogo-de-icones")>();
  return {
    ...real,
    sugerirPeloNome: vi.fn(real.sugerirPeloNome),
    buscarNoCatalogo: vi.fn(real.buscarNoCatalogo),
    gruposDoCatalogo: vi.fn(real.gruposDoCatalogo),
  };
});

vi.mock(
  "@/components/admin/categorias/SeletorDeIcone",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("@/components/admin/categorias/SeletorDeIcone")
      >();
    return {
      ...real,
      SeletorDeIcone: function SeletorDeIconeEspiado(
        props: Parameters<typeof real.SeletorDeIcone>[0],
      ) {
        seletorRenders.nomes.push(props.nomeDaCategoria);
        return real.SeletorDeIcone(props);
      },
    };
  },
);

import { GerenciarCategorias } from "@/components/admin/categorias/GerenciarCategorias";
import { SeletorDeIcone } from "@/components/admin/categorias/SeletorDeIcone";
import { esquecerOsIconesPeloNome } from "@/hooks/useIconesPeloNome";
import {
  buscarNoCatalogo,
  carregarCatalogo,
  esquecerOCatalogoCarregado,
  gruposDoCatalogo,
  sugerirPeloNome,
} from "@/lib/catalogo-de-icones";
import { ErroDeCategoria } from "@/lib/gestao-de-categorias";

const CATALOGO: { chave: string; nome: string; grupo: string; d: string }[] =
  JSON.parse(
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho fixo do próprio repositório
    readFileSync(
      join(__dirname, "..", "..", "public", "icons", "categorias.json"),
      "utf8",
    ),
  );

const espera = () => new Promise<void>((r) => setTimeout(r, 0));

function digitar(campo: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(campo, valor);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

function botao(nome: string): HTMLButtonElement {
  const achado = [...document.querySelectorAll("button")].find(
    (b) =>
      b.getAttribute("aria-label") === nome || b.textContent?.trim() === nome,
  );
  if (!achado) throw new Error(`botão "${nome}" não está na tela`);
  return achado as HTMLButtonElement;
}

describe("SeletorDeIcone fechado (!aberto) pula trabalho pesado", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(async () => {
    vi.clearAllMocks();
    esquecerOCatalogoCarregado();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => CATALOGO }),
    );
    // Simula catálogo já aquecido em memória (pior caso com 300 seletores montados).
    await carregarCatalogo();
    vi.mocked(sugerirPeloNome).mockClear();
    vi.mocked(buscarNoCatalogo).mockClear();
    vi.mocked(gruposDoCatalogo).mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("com gaveta fechada, não chama sugerirPeloNome, buscarNoCatalogo nem gruposDoCatalogo", async () => {
    await act(async () => {
      raiz.render(
        <SeletorDeIcone
          nomeDaCategoria="Bolsas"
          nomeParaSugerir="Bolsas"
          gravado={{}}
          desabilitado={false}
          aoEscolher={vi.fn()}
        />,
      );
    });
    expect(sugerirPeloNome).not.toHaveBeenCalled();
    expect(buscarNoCatalogo).not.toHaveBeenCalled();
    expect(gruposDoCatalogo).not.toHaveBeenCalled();

    // Re-render fechado continua sem trabalho pesado.
    await act(async () => {
      raiz.render(
        <SeletorDeIcone
          nomeDaCategoria="Bolsas"
          nomeParaSugerir="Tênis"
          gravado={{}}
          desabilitado={true}
          aoEscolher={vi.fn()}
        />,
      );
    });
    expect(sugerirPeloNome).not.toHaveBeenCalled();
    expect(buscarNoCatalogo).not.toHaveBeenCalled();
    expect(gruposDoCatalogo).not.toHaveBeenCalled();

    // Ao abrir a gaveta, calcula normalmente e mostra a sugestão.
    await act(async () => {
      botao("Escolher ícone").click();
      await espera();
    });
    expect(sugerirPeloNome).toHaveBeenCalled();
    expect(buscarNoCatalogo).toHaveBeenCalled();
    expect(gruposDoCatalogo).toHaveBeenCalled();
    expect(host.textContent).toContain("Sugerimos pelo nome “Tênis”");

    // Fechar de novo e re-renderizar volta a pular as contas pesadas.
    await act(async () => {
      botao("Escolher ícone").click();
    });
    vi.mocked(sugerirPeloNome).mockClear();
    vi.mocked(buscarNoCatalogo).mockClear();
    vi.mocked(gruposDoCatalogo).mockClear();
    await act(async () => {
      raiz.render(
        <SeletorDeIcone
          nomeDaCategoria="Bolsas"
          nomeParaSugerir="Calças"
          gravado={{}}
          desabilitado={false}
          aoEscolher={vi.fn()}
        />,
      );
    });
    expect(sugerirPeloNome).not.toHaveBeenCalled();
    expect(buscarNoCatalogo).not.toHaveBeenCalled();
    expect(gruposDoCatalogo).not.toHaveBeenCalled();
  });
});

describe("GerenciarCategorias — escala 300 categorias", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  const TOTAL = 300;
  const usos300 = Array.from({ length: TOTAL }, (_, i) => {
    const n = String(i + 1).padStart(3, "0");
    return {
      id: `cat-${n}`,
      nome: `Categoria ${n}`,
      slug: `categoria-${n}`,
      ativo: true,
      produtos: i === 0 ? 2 : 0,
      produtos_excluidos: 0,
      banners: 0,
      regra_devolucao: 0,
    };
  });

  beforeEach(() => {
    vi.clearAllMocks();
    esquecerOCatalogoCarregado();
    esquecerOsIconesPeloNome();
    seletorRenders.nomes = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => CATALOGO }),
    );
    rpcMock.mockResolvedValue({ data: usos300, error: null });
    categoriesState.atual = usos300.map((u) => ({
      id: u.id,
      name: u.nome,
      icone: "casa",
      iconeForma: null,
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  async function abrir() {
    await act(async () => {
      raiz.render(<GerenciarCategorias aberta onFechar={() => {}} />);
    });
    await act(async () => {
      await espera();
    });
  }

  it("não usa categories.find em loop O(N²) e digitar em 1 linha não re-renderiza as outras 299", async () => {
    const findSpy = vi.spyOn(categoriesState.atual, "find");
    await abrir();

    expect(document.querySelectorAll("li")).toHaveLength(TOTAL);
    // Lookup por Map O(1): nenhuma busca linear no array categories.
    expect(findSpy).not.toHaveBeenCalled();
    // Com todos os seletores fechados, nenhuma busca pesada de catálogo foi disparada.
    expect(sugerirPeloNome).not.toHaveBeenCalled();
    expect(buscarNoCatalogo).not.toHaveBeenCalled();
    expect(gruposDoCatalogo).not.toHaveBeenCalled();

    // Abrir "Renomear" em 1 linha só re-renderiza essa linha.
    seletorRenders.nomes = [];
    await act(async () => {
      botao("Renomear Categoria 001").click();
    });
    expect(seletorRenders.nomes).toEqual(["Categoria 001"]);

    // Digitar 5 vezes no input de 1 categoria NÃO re-renderiza os outros 299 cards.
    seletorRenders.nomes = [];
    const campo = document.querySelector<HTMLInputElement>(
      "#nome-da-categoria-cat-001",
    )!;
    expect(campo).not.toBeNull();
    for (const texto of ["N", "No", "Nov", "Novo", "Novo nome"]) {
      await act(async () => {
        digitar(campo, texto);
      });
    }
    expect(seletorRenders.nomes).toEqual([
      "Categoria 001",
      "Categoria 001",
      "Categoria 001",
      "Categoria 001",
      "Categoria 001",
    ]);
    expect(findSpy).not.toHaveBeenCalled();
  });

  it("estado isolado de digitação: cancelar ou trocar de linha reinicia o nome; erro ao salvar preserva o digitado", async () => {
    renameCategory.mockRejectedValueOnce(
      new ErroDeCategoria("Nome repetido.", "23505"),
    );
    await abrir();

    await act(async () => {
      botao("Renomear Categoria 001").click();
    });
    const campo1 = document.querySelector<HTMLInputElement>(
      "#nome-da-categoria-cat-001",
    )!;
    await act(async () => {
      digitar(campo1, "Rascunho descartado");
    });
    await act(async () => {
      botao("Cancelar").click();
    });

    // Reabrir deve começar novamente com o nome atual, não com o rascunho cancelado.
    await act(async () => {
      botao("Renomear Categoria 001").click();
    });
    expect(
      document.querySelector<HTMLInputElement>("#nome-da-categoria-cat-001")
        ?.value,
    ).toBe("Categoria 001");

    // Erro ao salvar mantém o valor digitado no campo para correção.
    await act(async () => {
      digitar(
        document.querySelector<HTMLInputElement>("#nome-da-categoria-cat-001")!,
        "Nome com erro",
      );
    });
    await act(async () => {
      botao("Salvar nome").click();
      await espera();
    });
    expect(
      document.querySelector<HTMLInputElement>("#nome-da-categoria-cat-001")
        ?.value,
    ).toBe("Nome com erro");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Nome repetido.",
    );
  });
});
