// Foto que a lojista ENVIOU e nunca salvou (desistiu do produto, descartou o
// rascunho, tirou a foto antes de salvar) ficava no armazenamento para sempre:
// a original e as 3 cópias reduzidas, pagas por loja. `apagarFotosQueNinguemSalvou`
// apaga essas -- e só elas. Apagar é irreversível, então o centro destes testes
// é o que NÃO pode sair: a foto que um produto (até excluído), uma variação, um
// pedido, uma devolução ou um banner salvos usam, a que outro rascunho guarda,
// e qualquer dúvida (banco sem resposta, armazenamento do aparelho ilegível).
//
// Storage e banco são DUBLÊS: nada aqui fala com o Supabase de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Linha = Record<string, unknown>;
// Map em vez de indexar o objeto com chave variável (regra de lint).
const celula = (l: Linha, coluna: string) =>
  new Map(Object.entries(l)).get(coluna);

const mocks = vi.hoisted(() => ({
  tabelas: new Map<string, Linha[]>(),
  erroNa: new Set<string>(),
  consultas: [] as string[],
  remove: vi.fn(),
}));

/** Dublê mínimo do construtor de consulta: `select` + `in`/`filter(ov)`. */
function consulta(tabela: string) {
  const filtros: Array<(l: Linha) => boolean> = [];
  const resposta = () => {
    mocks.consultas.push(tabela);
    if (mocks.erroNa.has(tabela)) {
      return Promise.resolve({ data: null, error: { message: "falhou" } });
    }
    const linhas = (mocks.tabelas.get(tabela) ?? []).filter((l) =>
      filtros.every((f) => f(l)),
    );
    return Promise.resolve({ data: linhas, error: null });
  };
  const construtor = {
    select: () => construtor,
    in: (coluna: string, valores: string[]) => {
      filtros.push((l) => valores.includes(celula(l, coluna) as string));
      return construtor;
    },
    filter: (coluna: string, operador: string, literal: string) => {
      if (operador !== "ov") throw new Error(`operador ${operador}`);
      const valores = JSON.parse(`[${literal.slice(1, -1)}]`) as string[];
      filtros.push(
        (l) =>
          Array.isArray(celula(l, coluna)) &&
          (celula(l, coluna) as string[]).some((v) => valores.includes(v)),
      );
      return construtor;
    },
    // biome-ignore lint/suspicious/noThenProperty: dublê de builder "thenable" do PostgREST.
    then: (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) =>
      resposta().then(ok, falha),
  };
  return construtor;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => consulta(tabela),
    storage: { from: () => ({ remove: mocks.remove }) },
  },
}));

import { apagarFotosQueNinguemSalvou } from "@/lib/fotos-que-ninguem-salvou";

const ORIGEM = "https://loja.supabase.co";
const BASE = `${ORIGEM}/storage/v1/object/public/products/`;
const UUID_A = "3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d";
const UUID_B = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const FOTO_A = `${BASE}${UUID_A}-vw.jpg`;
const FOTO_B = `${BASE}${UUID_B}.png`;
const COPIAS_A = [240, 480, 960].map((l) => `${UUID_A}-${l}.webp`);

const nomesApagados = () => mocks.remove.mock.calls.flatMap((c) => c[0]);

describe("apagarFotosQueNinguemSalvou", () => {
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", ORIGEM);
    mocks.tabelas.clear();
    mocks.erroNa.clear();
    mocks.consultas.length = 0;
    mocks.remove.mockReset();
    mocks.remove.mockResolvedValue({ data: [], error: null });
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      get length() {
        return armazem.size;
      },
      key: (i: number) => [...armazem.keys()].at(i) ?? null,
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => armazem.set(c, v),
      removeItem: (c: string) => armazem.delete(c),
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("foto que ninguém usa sai com as 3 cópias reduzidas", async () => {
    const apagadas = await apagarFotosQueNinguemSalvou([FOTO_A, FOTO_B]);
    expect(apagadas).toEqual([FOTO_A, FOTO_B]);
    expect(nomesApagados()).toEqual([
      `${UUID_A}-vw.jpg`,
      ...COPIAS_A,
      `${UUID_B}.png`,
    ]);
  });

  it("a MESMA foto repetida na lista sai uma vez só", async () => {
    await apagarFotosQueNinguemSalvou([FOTO_B, FOTO_B]);
    expect(nomesApagados()).toEqual([`${UUID_B}.png`]);
  });

  describe("o que fica (alguém salvo usa)", () => {
    it.each<[string, string, Linha]>([
      [
        "galeria de produto salvo",
        "vw_produtos_admin",
        { imagem_urls: ["x", FOTO_A], imagem_url: "x" },
      ],
      [
        "capa de produto salvo",
        "vw_produtos_admin",
        { imagem_urls: null, imagem_url: FOTO_A },
      ],
      ["variação salva", "product_variants", { image_url: FOTO_A }],
      ["item de pedido", "marketplace_order_items", { image_url: FOTO_A }],
      ["item de devolução", "devolucao_itens", { image_url: FOTO_A }],
      [
        "banner (celular)",
        "banners",
        { image_url: FOTO_A, desktop_image_url: null },
      ],
      [
        "banner (computador)",
        "banners",
        { image_url: "x", desktop_image_url: FOTO_A },
      ],
      [
        "pedido que guardou a CÓPIA reduzida",
        "marketplace_order_items",
        { image_url: `${BASE}${COPIAS_A[0]}` },
      ],
    ])("%s: não apaga essa, apaga a outra", async (_caso, tabela, linha) => {
      mocks.tabelas.set(tabela, [linha]);
      const apagadas = await apagarFotosQueNinguemSalvou([FOTO_A, FOTO_B]);
      expect(apagadas).toEqual([FOTO_B]);
      expect(nomesApagados()).toEqual([`${UUID_B}.png`]);
    });

    it("outro rascunho de produto no aparelho guarda a foto: fica", async () => {
      armazem.set(
        "ikcous_product_form_draft_edit_p9:u1",
        JSON.stringify({ images: [FOTO_A] }),
      );
      const apagadas = await apagarFotosQueNinguemSalvou([FOTO_A, FOTO_B]);
      expect(apagadas).toEqual([FOTO_B]);
    });

    it("o rascunho que a própria tela está deixando para trás pode ser ignorado", async () => {
      const chave = "ikcous_product_form_draft:u1";
      armazem.set(chave, JSON.stringify({ images: [FOTO_A] }));
      const apagadas = await apagarFotosQueNinguemSalvou([FOTO_A], {
        rascunhoIgnorado: chave,
      });
      expect(apagadas).toEqual([FOTO_A]);
    });

    it("texto qualquer de outra tela no aparelho não conta como rascunho", async () => {
      armazem.set("outra_coisa", FOTO_A);
      expect(await apagarFotosQueNinguemSalvou([FOTO_A])).toEqual([FOTO_A]);
    });
  });

  describe("na dúvida, nada sai", () => {
    it.each([
      "vw_produtos_admin",
      "product_variants",
      "marketplace_order_items",
      "devolucao_itens",
      "banners",
    ])("consulta em %s falhou: não apaga nada", async (tabela) => {
      mocks.erroNa.add(tabela);
      expect(await apagarFotosQueNinguemSalvou([FOTO_A])).toEqual([]);
      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("armazenamento do aparelho ilegível: não apaga nada", async () => {
      vi.stubGlobal("localStorage", {
        get length(): number {
          throw new Error("bloqueado");
        },
        key: () => null,
        getItem: () => null,
      });
      expect(await apagarFotosQueNinguemSalvou([FOTO_A])).toEqual([]);
      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("endereço que não é foto enviada pela tela nem chega ao banco", async () => {
      const apagadas = await apagarFotosQueNinguemSalvou([
        `${BASE}backup/${UUID_A}.jpg`,
        `https://outra.supabase.co/storage/v1/object/public/products/${UUID_A}.jpg`,
        `${BASE}${UUID_A}_copia_${UUID_B}.jpg`,
        "https://placehold.co/600",
      ]);
      expect(apagadas).toEqual([]);
      expect(mocks.consultas).toEqual([]);
      expect(mocks.remove).not.toHaveBeenCalled();
    });

    it("lista vazia não consulta nada", async () => {
      expect(await apagarFotosQueNinguemSalvou([])).toEqual([]);
      expect(mocks.consultas).toEqual([]);
    });
  });
});
