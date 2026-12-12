// @vitest-environment jsdom
//
// Regressão (defeito 3): "Sair" do lojista não esvaziava a gaveta `banners` do
// cofre local (IndexedDB `ikcous-datavault`), que guarda banners pausados,
// agendados e vencidos visíveis apenas para o admin. Cliente comum guarda só os
// banners públicos da vitrine offline, que permanecem ao sair.
//
// Modelo: tests/front/sair-apaga-resumo-de-vendas-do-cofre.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

const cofre = vi.hoisted(() => {
  const gavetas = new Map<string, Map<string, unknown>>();
  const estado = {
    gavetas,
    falhaAoAbrir: false,
    /** gavetas cujo `clear` falha (rejeita). */
    limpezasQueFalham: new Set<string>(),
    limparChamadas: [] as string[],
    apagarChamadas: [] as string[],
    vault: {
      clear: async (loja: string) => {
        estado.limparChamadas.push(loja);
        if (estado.limpezasQueFalham.has(loja)) {
          throw new Error("limpeza negada");
        }
        gavetas.set(loja, new Map());
      },
      deleteById: async (loja: string, id: string) => {
        estado.apagarChamadas.push(`${loja}/${id}`);
        gavetas.get(loja)?.delete(id);
      },
      getById: async (loja: string, id: string) => gavetas.get(loja)?.get(id),
    },
  };
  return estado;
});

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn(async () => {
      if (cofre.falhaAoAbrir) throw new Error("IndexedDB indisponível");
      return cofre.vault;
    }),
  },
}));

function gravar(gaveta: string, id: string, resto: object = {}) {
  if (!cofre.gavetas.has(gaveta)) cofre.gavetas.set(gaveta, new Map());
  cofre.gavetas.get(gaveta)?.set(id, { id, ...resto });
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** O que o painel deixa no cofre numa sessão de lojista. */
function encherOCofre() {
  gravar("banners", "banner-ativo", { title: "No ar", active: true });
  gravar("banners", "banner-pausado", {
    title: "Campanha secreta pausada",
    active: false,
  });
  gravar("banners", "banner-agendado", {
    title: "Black Friday futura",
    active: true,
    startDate: "2099-11-25T00:00:00.000Z",
  });
  gravar("products", "p1", { name: "Camiseta", costPrice: 20 });
  gravar("categories", "cat-1", { name: "Verão" });
  gravar("store_config", "singleton", { nomeDaLoja: "Loja pública" });
}

describe("esquecerCofreDeQuemSaiu — gaveta banners do painel", () => {
  beforeEach(() => {
    cofre.gavetas.clear();
    cofre.limparChamadas.length = 0;
    cofre.apagarChamadas.length = 0;
    cofre.limpezasQueFalham.clear();
    cofre.falhaAoAbrir = false;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("lojista que sai: a gaveta banners (pausados/agendados/vencidos) é esvaziada; categorias e singleton público ficam", async () => {
    const { esquecerCofreDeQuemSaiu } = await import(
      "@/lib/cofre-de-quem-saiu"
    );
    encherOCofre();

    esquecerCofreDeQuemSaiu(true);
    await esperarMicrotarefas();

    expect(cofre.limparChamadas).toContain("banners");
    expect(
      await cofre.vault.getById("banners", "banner-pausado"),
    ).toBeUndefined();
    expect(
      await cofre.vault.getById("banners", "banner-agendado"),
    ).toBeUndefined();
    expect(
      await cofre.vault.getById("banners", "banner-ativo"),
    ).toBeUndefined();
    expect(await cofre.vault.getById("products", "p1")).toBeUndefined();
    expect(await cofre.vault.getById("categories", "cat-1")).toBeDefined();
    expect(
      await cofre.vault.getById("store_config", "singleton"),
    ).toBeDefined();
  });

  it("cliente comum que sai: a gaveta banners (vitrine pública offline) FICA", async () => {
    const { esquecerCofreDeQuemSaiu } = await import(
      "@/lib/cofre-de-quem-saiu"
    );
    encherOCofre();

    esquecerCofreDeQuemSaiu(false);
    await esperarMicrotarefas();

    expect(cofre.limparChamadas).not.toContain("banners");
    expect(await cofre.vault.getById("banners", "banner-ativo")).toBeDefined();
  });

  it("falha ao esvaziar banners não impede a limpeza das demais gavetas e nada lança", async () => {
    const { esquecerCofreDeQuemSaiu } = await import(
      "@/lib/cofre-de-quem-saiu"
    );
    encherOCofre();
    gravar("coupons", "c1", { code: "PROMO10" });
    cofre.limpezasQueFalham.add("banners");

    expect(() => esquecerCofreDeQuemSaiu(true)).not.toThrow();
    await esperarMicrotarefas();

    expect(cofre.limparChamadas).toContain("banners");
    expect(await cofre.vault.getById("products", "p1")).toBeUndefined();
    expect(await cofre.vault.getById("coupons", "c1")).toBeUndefined();
  });
});
