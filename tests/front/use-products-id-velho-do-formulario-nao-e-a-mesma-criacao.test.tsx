// @vitest-environment jsdom
//
// Produto NOVO publicado com o ID que o formulário guardou no rascunho (lote
// "não duplica quando a rede cai"). O banco recusa o ID repetido
// (`produtos_pkey`) e o hook relê a ficha para reconhecer a gravação anterior.
// Só que o rascunho pode trazer o ID de um produto que JÁ existia por outro
// motivo, e então reconhecer seria errado:
//
// - A ficha foi APAGADA (apagar só marca `deleted_at`, a linha continua e o
//   banco segue recusando o ID): a releitura não acha nada. Antes, toda nova
//   tentativa falhava igual até ela descartar o rascunho. Agora o ID velho é
//   trocado por um novo, avisado ao formulário, e a criação é tentada UMA vez.
// - A ficha EXISTE, mas é de OUTRO produto (ela digitou por cima do rascunho
//   velho): reconhecer levaria o formulário à edição dela, e salvar
//   sobrescreveria o produto antigo. Só é "a mesma criação" quando nome e preço
//   batem com o que foi enviado; senão o produto novo ganha ID novo e a ficha
//   antiga não é tocada.
// Hook REAL, Supabase simulado.
import { useProducts } from "@/hooks/useProducts";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  insereProduto: vi.fn(),
  insereVariantes: vi.fn(),
  atualizaProduto: vi.fn(),
  leProduto: vi.fn(),
  leVariantes: vi.fn(),
  leSkus: vi.fn(),
  refresh: vi.fn(),
  erro: vi.fn(),
  sucesso: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: banco.refresh,
  }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("@/lib/mappers", () => ({
  mapProductFromDB: (linha: any) => ({
    ...linha,
    variants: linha.product_variants ?? [],
    isActive: linha.ativo ?? linha.isActive ?? true,
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: banco.sucesso, error: banco.erro },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: (tabela: string) => {
      if (tabela === "vw_produtos_admin") {
        return {
          insert: (payload: unknown) => ({
            select: () => ({ single: () => banco.insereProduto(payload) }),
          }),
          update: (patch: unknown) => {
            const cadeia: any = {
              eq: () => cadeia,
              is: () => cadeia,
              select: () => cadeia,
              single: () => banco.atualizaProduto(patch),
            };
            return cadeia;
          },
          select: () => {
            let filtro: [string, string] | undefined;
            const cadeia = {
              eq: (coluna: string, valor: string) => {
                filtro = [coluna, valor];
                return cadeia;
              },
              is: () => cadeia,
              single: () => banco.leProduto(filtro),
            };
            return cadeia;
          },
        };
      }
      if (tabela === "product_variants") {
        return {
          insert: (linhas: unknown) => ({
            select: () => banco.insereVariantes(linhas),
          }),
          select: () => ({
            in: (coluna: string, valores: string[]) =>
              coluna === "sku"
                ? banco.leSkus(valores)
                : Promise.resolve({ data: [], error: null }),
            eq: () =>
              Object.assign(banco.leVariantes(), {
                in: () => Promise.resolve({ data: [], error: null }),
              }),
          }),
        };
      }
      throw new Error(`Tabela inesperada: ${tabela}`);
    },
    storage: { from: () => ({ copy: vi.fn() }) },
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let api: ReturnType<typeof useProducts>;
let raiz: Root;
let host: HTMLDivElement;
function Sonda() {
  const produtos = useProducts();
  useEffect(() => {
    api = produtos;
  });
  return null;
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID_VELHO = "2c54c53f-bcb9-46ca-80fb-12f7ed6dbabc";
const conflitoDaChave = {
  code: "23505",
  message: 'duplicate key value violates unique constraint "produtos_pkey"',
};
const NAO_ACHOU = {
  data: null,
  error: { code: "PGRST116", message: "0 rows" },
};

const dadosNovos = (extra: Record<string, unknown> = {}) =>
  ({
    name: "Camiseta",
    description: "Algodão",
    price: 50,
    stock: 3,
    category: "Geral",
    images: [],
    isActive: true,
    sold: 0,
    isBestseller: false,
    freeShipping: false,
    tags: [],
    ...extra,
  }) as any;

const fichaDoBanco = (extra: Record<string, unknown> = {}) => ({
  id: ID_VELHO,
  name: "Camiseta",
  price: 50,
  stock: 3,
  images: [],
  ativo: true,
  ...extra,
});

function disparar<T>(acao: () => Promise<T>) {
  const desfecho: { settled: boolean; valor?: T; erro?: unknown } = {
    settled: false,
  };
  const promessa = acao().then(
    (valor) => {
      desfecho.settled = true;
      desfecho.valor = valor;
    },
    (erro: unknown) => {
      desfecho.settled = true;
      desfecho.erro = erro;
    },
  );
  return { desfecho, promessa };
}

async function rodar<T>(acao: () => Promise<T>) {
  const { desfecho, promessa } = disparar(acao);
  await act(async () => {
    await promessa;
  });
  return desfecho;
}

describe("ID velho do rascunho de produto novo: só é a mesma criação se o conteúdo bate", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    banco.insereProduto.mockReset();
    banco.leProduto.mockReset();
    localStorage.clear();
    banco.insereVariantes.mockImplementation(async (linhas) => ({
      data: linhas.map((linha: object, i: number) => ({
        ...linha,
        id: `v-${i + 1}`,
      })),
      error: null,
    }));
    banco.atualizaProduto.mockResolvedValue({ data: null, error: null });
    banco.leVariantes.mockResolvedValue({ data: [], error: null });
    banco.leSkus.mockResolvedValue({ data: [], error: null });
    banco.refresh.mockResolvedValue(undefined);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    await act(async () => raiz.render(<Sonda />));
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  /** Primeiro INSERT: o banco recusa o ID; os seguintes gravam com o ID enviado. */
  function primeiroInsertRecusaOId() {
    banco.insereProduto
      .mockResolvedValueOnce({ data: null, error: conflitoDaChave })
      .mockImplementation(async (linha) => ({
        data: { ...linha, ativo: linha.ativo },
        error: null,
      }));
  }

  describe("A: a ficha do ID velho foi apagada", () => {
    it("troca o ID, avisa o formulário e cria UMA vez com o ID novo", async () => {
      primeiroInsertRecusaOId();
      banco.leProduto.mockResolvedValue(NAO_ACHOU);
      const aoTrocar = vi.fn();

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(desfecho.erro).toBeUndefined();
      expect(banco.insereProduto).toHaveBeenCalledTimes(2);
      expect(banco.insereProduto.mock.calls[0][0].id).toBe(ID_VELHO);
      const idNovo = banco.insereProduto.mock.calls[1][0].id;
      expect(idNovo).toMatch(UUID_V4);
      expect(idNovo).not.toBe(ID_VELHO);
      expect(aoTrocar).toHaveBeenCalledExactlyOnceWith(idNovo);
      // O produto criado é um produto NOVO (não "recuperado"), com o aviso normal.
      expect(desfecho.valor).toMatchObject({ id: idNovo });
      expect((desfecho.valor as any).recuperadoAposConflito).toBeUndefined();
      expect(banco.sucesso).toHaveBeenCalledWith(
        "Produto cadastrado com sucesso!",
      );
      expect(banco.erro).not.toHaveBeenCalled();
    });

    it("o aviso do ID novo chega ANTES da segunda tentativa (se a resposta se perder, o rascunho já tem o ID certo)", async () => {
      primeiroInsertRecusaOId();
      banco.leProduto.mockResolvedValue(NAO_ACHOU);
      const aoTrocar = vi.fn();

      await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(aoTrocar.mock.invocationCallOrder[0]).toBeLessThan(
        banco.insereProduto.mock.invocationCallOrder[1],
      );
    });

    it("se a segunda tentativa também falha, repassa o erro e NÃO tenta uma terceira vez", async () => {
      const recusa = { code: "42501", message: "permission denied" };
      banco.insereProduto
        .mockResolvedValueOnce({ data: null, error: conflitoDaChave })
        .mockResolvedValue({ data: null, error: recusa });
      banco.leProduto.mockResolvedValue(NAO_ACHOU);
      const aoTrocar = vi.fn();

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(desfecho.erro).toBe(recusa);
      expect(banco.insereProduto).toHaveBeenCalledTimes(2);
      expect(aoTrocar).toHaveBeenCalledTimes(1);
      expect(banco.sucesso).not.toHaveBeenCalled();
    });

    it("se o ID novo também for recusado como repetido, repassa o erro sem laço", async () => {
      banco.insereProduto.mockResolvedValue({
        data: null,
        error: conflitoDaChave,
      });
      banco.leProduto.mockResolvedValue(NAO_ACHOU);

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: vi.fn(),
        }),
      );

      expect(desfecho.erro).toBe(conflitoDaChave);
      expect(banco.insereProduto).toHaveBeenCalledTimes(2);
      expect(banco.leProduto).toHaveBeenCalledTimes(1);
    });

    it("sem o aviso ao formulário (quem chama não passou) a criação com ID novo ainda acontece", async () => {
      primeiroInsertRecusaOId();
      banco.leProduto.mockResolvedValue(NAO_ACHOU);

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), { idDoFormulario: ID_VELHO }),
      );

      expect(desfecho.erro).toBeUndefined();
      expect(banco.insereProduto).toHaveBeenCalledTimes(2);
    });
  });

  describe("B: a ficha do ID velho existe", () => {
    it("OUTRO produto (nome diferente): cria item novo com ID novo e não toca na ficha antiga", async () => {
      primeiroInsertRecusaOId();
      banco.leProduto.mockResolvedValue({
        data: fichaDoBanco({ name: "Bolsa de Couro", price: 50 }),
        error: null,
      });
      const aoTrocar = vi.fn();

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(desfecho.erro).toBeUndefined();
      expect(banco.insereProduto).toHaveBeenCalledTimes(2);
      const idNovo = banco.insereProduto.mock.calls[1][0].id;
      expect(idNovo).toMatch(UUID_V4);
      expect(idNovo).not.toBe(ID_VELHO);
      expect(aoTrocar).toHaveBeenCalledExactlyOnceWith(idNovo);
      expect((desfecho.valor as any).id).toBe(idNovo);
      expect((desfecho.valor as any).recuperadoAposConflito).toBeUndefined();
      // A ficha antiga não foi regravada nem ganhou grade.
      expect(banco.atualizaProduto).not.toHaveBeenCalled();
      expect(banco.insereVariantes).not.toHaveBeenCalled();
      expect(banco.sucesso).toHaveBeenCalledWith(
        "Produto cadastrado com sucesso!",
      );
    });

    it("mesmo nome mas PREÇO diferente também é outro produto", async () => {
      primeiroInsertRecusaOId();
      banco.leProduto.mockResolvedValue({
        data: fichaDoBanco({ name: "Camiseta", price: 80 }),
        error: null,
      });

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: vi.fn(),
        }),
      );

      expect(banco.insereProduto).toHaveBeenCalledTimes(2);
      expect((desfecho.valor as any).id).not.toBe(ID_VELHO);
      expect((desfecho.valor as any).recuperadoAposConflito).toBeUndefined();
    });

    it("com grade, a grade nova vai para o produto NOVO e nunca para a ficha antiga", async () => {
      primeiroInsertRecusaOId();
      banco.leProduto.mockResolvedValue({
        data: fichaDoBanco({ name: "Bolsa de Couro" }),
        error: null,
      });
      banco.atualizaProduto.mockImplementation(async () => ({
        data: fichaDoBanco({ id: "qualquer", ativo: true }),
        error: null,
      }));

      await rodar(() =>
        api.addProduct(
          dadosNovos({
            variants: [
              {
                id: "temp-1",
                name: "Cor",
                value: "Rosa",
                stockIncrement: 1,
                active: true,
              },
            ],
          }),
          { idDoFormulario: ID_VELHO, aoTrocarOIdDoFormulario: vi.fn() },
        ),
      );

      const idNovo = banco.insereProduto.mock.calls[1][0].id;
      expect(banco.insereVariantes).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ product_id: idNovo }),
      ]);
    });
  });

  describe("a mesma criação continua sendo reconhecida (fluxo do lote anterior)", () => {
    it("nome e preço batem (ignorando maiúsculas, acento e espaços): reconhece a gravação anterior", async () => {
      banco.insereProduto.mockResolvedValue({
        data: null,
        error: conflitoDaChave,
      });
      banco.leProduto.mockResolvedValue({
        data: fichaDoBanco({ name: "  CAMISÉTA  ", price: 50 }),
        error: null,
      });
      const aoTrocar = vi.fn();

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos({ name: "Camiseta " }), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(desfecho.erro).toBeUndefined();
      expect(desfecho.valor).toMatchObject({
        id: ID_VELHO,
        recuperadoAposConflito: true,
      });
      expect(banco.insereProduto).toHaveBeenCalledTimes(1);
      expect(aoTrocar).not.toHaveBeenCalled();
      expect(banco.atualizaProduto).not.toHaveBeenCalled();
      expect(banco.erro).not.toHaveBeenCalled();
    });
  });

  describe("conferir a ficha falhou na rede: segue como antes", () => {
    it("o erro da releitura é repassado, sem segunda tentativa nem ID novo", async () => {
      banco.insereProduto.mockResolvedValue({
        data: null,
        error: conflitoDaChave,
      });
      const quedaDeRede = { code: "", message: "Failed to fetch" };
      banco.leProduto.mockResolvedValue({ data: null, error: quedaDeRede });
      const aoTrocar = vi.fn();

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(desfecho.erro).toBe(quedaDeRede);
      expect(banco.insereProduto).toHaveBeenCalledTimes(1);
      expect(aoTrocar).not.toHaveBeenCalled();
    });
  });

  describe("outras recusas não mexem no ID", () => {
    it("recusa que não é a chave repetida não relê nem troca o ID", async () => {
      const recusa = { code: "42501", message: "permission denied" };
      banco.insereProduto.mockResolvedValue({ data: null, error: recusa });
      const aoTrocar = vi.fn();

      const desfecho = await rodar(() =>
        api.addProduct(dadosNovos(), {
          idDoFormulario: ID_VELHO,
          aoTrocarOIdDoFormulario: aoTrocar,
        }),
      );

      expect(desfecho.erro).toBe(recusa);
      expect(banco.insereProduto).toHaveBeenCalledTimes(1);
      expect(banco.leProduto).not.toHaveBeenCalled();
      expect(aoTrocar).not.toHaveBeenCalled();
    });
  });
});
