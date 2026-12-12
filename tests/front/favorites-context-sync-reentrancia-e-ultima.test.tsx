// @vitest-environment jsdom
//
// Trem 15 — Lote 1 (`FavoritesContext.tsx`):
//   1. `syncFavorites`: se a conta mudar (A->B) ou deslogar (A->null) enquanto
//      `fetchDbFavorites()` está em voo, NÃO chama `tentarSincronizarComServidor`
//      para A (evita POST /rest/v1/favorites órfão com JWT de B/anon), preservando
//      a fila pendente em disco de A.
//   2. `limparIndisponiveis`: trava de reentrância por dono no próprio contexto
//      evita que uma 2ª chamada concorrente receba `false` de `removeFromFavorites`
//      e dispare falso `toast.error`, preservando `.delete().eq().eq().select()`
//      e permitindo que outra conta limpe os próprios indisponíveis sem bloqueio.
//   3. `removeFromFavorites`: respeita `ultima` retornado por `enfileirarGravacao`:
//      se uma re-adição já foi enfileirada à frente (`!ultima`), não remove do
//      state (zero flicker) nem dispara `"Removido dos favoritos"`.
import {
  FavoritesContext,
  FavoritesProvider,
} from "@/contexts/FavoritesContext";
import type { Product } from "@/types";
import { type ContextType, act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FAVORITES_KEY = "ikcous_favorites";
const pendingKeyDe = (uid: string) => `ikcous_favorites_pendentes:${uid}`;

type LeituraPendente = {
  uid: string;
  resolver: (res?: {
    data: Array<{ product_id: string }>;
    error: unknown;
  }) => void;
};
type GravacaoPendente = {
  tipo: "upsert" | "delete";
  uid: string;
  pid: string;
  resolver: (res?: { data?: unknown; error: unknown }) => void;
};

const mundo = vi.hoisted(() => ({
  usuario: null as { id: string } | null,
  linhas: new Set<string>(), // `${uid}|${pid}`
  segurarSelectDe: new Set<string>(),
  segurarDeleteDe: new Set<string>(),
  segurarUpsertDe: new Set<string>(),
  leiturasPendentes: [] as LeituraPendente[],
  gravacoesPendentes: [] as GravacaoPendente[],
  chamadasUpsert: [] as Array<{ user_id: string; product_id: string }>,
  chamadasDelete: [] as Array<{ user_id: string; product_id: string }>,
  chamadasSelect: [] as string[],
}));

const p1 = {
  id: "p1",
  name: "Produto p1",
  price: 10,
  stock: 5,
  isActive: true,
  images: [],
} as unknown as Product;
const p2 = {
  id: "p2",
  name: "Produto p2",
  price: 20,
  stock: 5,
  isActive: true,
  images: [],
} as unknown as Product;
const PROD_FALHA_UUID = "11111111-1111-4111-8111-111111111111";
const CONTA_FALHA_SALVAR = "22222222-2222-4222-8222-222222222222";
const CONTA_FALHA_REMOVER = "33333333-3333-4333-8333-333333333333";
const pUuid = {
  id: PROD_FALHA_UUID,
  name: "Produto UUID",
  price: 30,
  stock: 5,
  isActive: true,
  images: [],
} as unknown as Product;

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.usuario }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [p1, p2, pUuid],
    loading: false,
    catalogoDaRedeAplicado: true,
    catalogoErro: null,
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: mundo.usuario ? { user: mundo.usuario } : null },
        error: null,
      }),
    },
    from: (tabela: string) => {
      if (tabela !== "favorites") {
        throw new Error(`Tabela inesperada: ${tabela}`);
      }
      return {
        select: () => ({
          eq: (_col: string, uid: string) => {
            mundo.chamadasSelect.push(uid);
            const gerarResposta = () => ({
              data: [...mundo.linhas]
                .filter((k) => k.startsWith(`${uid}|`))
                .map((k) => ({ product_id: k.split("|")[1] })),
              error: null,
            });
            if (mundo.segurarSelectDe.has(uid)) {
              return new Promise((resolve) => {
                mundo.leiturasPendentes.push({
                  uid,
                  resolver: (res) => resolve(res ?? gerarResposta()),
                });
              });
            }
            return Promise.resolve(gerarResposta());
          },
        }),
        upsert: (
          entrada:
            | { user_id: string; product_id: string }
            | Array<{ user_id: string; product_id: string }>,
        ) => {
          const itens = Array.isArray(entrada) ? entrada : [entrada];
          for (const item of itens) mundo.chamadasUpsert.push({ ...item });
          const retido = itens.find((item) =>
            mundo.segurarUpsertDe.has(`${item.user_id}|${item.product_id}`),
          );
          if (retido) {
            return new Promise((resolve) => {
              mundo.gravacoesPendentes.push({
                tipo: "upsert",
                uid: retido.user_id,
                pid: retido.product_id,
                resolver: (res) => {
                  const resposta = res ?? { data: [{}], error: null };
                  if (!resposta.error) {
                    for (const item of itens) {
                      mundo.linhas.add(`${item.user_id}|${item.product_id}`);
                    }
                  }
                  resolve(resposta);
                },
              });
            });
          }
          for (const item of itens) {
            mundo.linhas.add(`${item.user_id}|${item.product_id}`);
          }
          return Promise.resolve({ data: [{}], error: null });
        },
        delete: () => ({
          eq: (_col1: string, uid: string) => ({
            eq: (_col2: string, pid: string) => ({
              select: () => {
                mundo.chamadasDelete.push({ user_id: uid, product_id: pid });
                const chave = `${uid}|${pid}`;
                if (mundo.segurarDeleteDe.has(chave)) {
                  return new Promise((resolve) => {
                    mundo.gravacoesPendentes.push({
                      tipo: "delete",
                      uid,
                      pid,
                      resolver: (res) => {
                        if (res) {
                          resolve(res);
                          return;
                        }
                        const apagou = mundo.linhas.delete(chave);
                        resolve({
                          data: apagou ? [{ product_id: pid }] : [],
                          error: null,
                        });
                      },
                    });
                  });
                }
                const apagou = mundo.linhas.delete(chave);
                return Promise.resolve({
                  data: apagou ? [{ product_id: pid }] : [],
                  error: null,
                });
              },
            }),
          }),
        }),
      };
    },
    channel: () => ({
      on() {
        return this;
      },
      subscribe: () => ({}),
    }),
    removeChannel: () => Promise.resolve(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Ctx = NonNullable<ContextType<typeof FavoritesContext>>;
let ultimoCtx: Ctx | undefined;
function Sonda() {
  const ctx = useContext(FavoritesContext);
  useEffect(() => {
    ultimoCtx = ctx;
  });
  return null;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

describe("FavoritesContext — syncFavorites, limparIndisponiveis concorrente e removeFromFavorites com !ultima", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let storageMap: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    mundo.usuario = null;
    mundo.linhas.clear();
    mundo.segurarSelectDe.clear();
    mundo.segurarDeleteDe.clear();
    mundo.segurarUpsertDe.clear();
    mundo.leiturasPendentes.length = 0;
    mundo.gravacoesPendentes.length = 0;
    mundo.chamadasUpsert.length = 0;
    mundo.chamadasDelete.length = 0;
    mundo.chamadasSelect.length = 0;
    ultimoCtx = undefined;
    storageMap = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => void storageMap.set(k, v),
      removeItem: (k: string) => void storageMap.delete(k),
      clear: () => void storageMap.clear(),
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <FavoritesProvider>
          <Sonda />
        </FavoritesProvider>,
      );
    });
  }

  describe("syncFavorites: guarda antes de tentarSincronizarComServidor", () => {
    it.each(["userB", null] as const)(
      "troca de conta (userA -> %s) durante fetchDbFavorites NÃO dispara upsert órfão de userA e preserva fila em disco",
      async (destino) => {
        storageMap.set(FAVORITES_KEY, JSON.stringify(["p1"]));
        await renderizar();
        await flush();

        mundo.segurarSelectDe.add("userA");
        mundo.usuario = { id: "userA" };
        await renderizar();

        // Controle: select de userA está em voo e nenhum upsert começou ainda.
        expect(mundo.leiturasPendentes).toHaveLength(1);
        expect(mundo.leiturasPendentes[0].uid).toBe("userA");
        expect(mundo.chamadasUpsert).toHaveLength(0);

        // Troca de conta / logout antes de o select de userA voltar.
        mundo.usuario = destino ? { id: destino } : null;
        await renderizar();
        await flush();

        // Agora o select atrasado de userA finalmente resolve.
        await act(async () => {
          mundo.leiturasPendentes[0].resolver();
        });
        await flush();

        expect(
          mundo.chamadasUpsert.filter((c) => c.user_id === "userA"),
        ).toHaveLength(0);
        // Write-ahead de userA segue salvo em disco para o próximo login de userA.
        const filaA = JSON.parse(
          storageMap.get(pendingKeyDe("userA")) ?? "[]",
        ) as Product[];
        expect(filaA.map((p) => p.id)).toEqual(["p1"]);
      },
    );

    it("controle positivo: sem troca de conta, após fetchDbFavorites o upsert de userA dispara normalmente", async () => {
      storageMap.set(FAVORITES_KEY, JSON.stringify(["p1"]));
      await renderizar();
      await flush();

      mundo.segurarSelectDe.add("userA");
      mundo.usuario = { id: "userA" };
      await renderizar();

      expect(mundo.chamadasUpsert).toHaveLength(0);
      await act(async () => {
        mundo.leiturasPendentes[0].resolver();
      });
      await flush();

      expect(mundo.chamadasUpsert).toEqual([
        { user_id: "userA", product_id: "p1" },
      ]);
      expect(storageMap.get(pendingKeyDe("userA"))).toBeUndefined();
    });
  });

  describe("limparIndisponiveis: trava de reentrância por conta", () => {
    it("duas chamadas concorrentes para a mesma conta executam 1 limpeza, não disparam toast.error e resolvem juntas", async () => {
      mundo.usuario = { id: "conta-1" };
      mundo.linhas.add("conta-1|p1");
      mundo.linhas.add("conta-1|fora-1");
      mundo.linhas.add("conta-1|fora-2");
      mundo.segurarDeleteDe.add("conta-1|fora-1");

      await renderizar();
      await flush();
      expect(ultimoCtx?.favoritosIndisponiveis).toBe(2);

      let resolvida1 = false;
      let resolvida2 = false;
      let promessa1!: Promise<void>;
      let promessa2!: Promise<void>;

      await act(async () => {
        promessa1 = ultimoCtx!.limparIndisponiveis().then(() => {
          resolvida1 = true;
        });
        promessa2 = ultimoCtx!.limparIndisponiveis().then(() => {
          resolvida2 = true;
        });
      });

      // Enquanto fora-1 está preso, nenhuma das duas resolveu e só houve 1 delete.
      expect(resolvida1).toBe(false);
      expect(resolvida2).toBe(false);
      expect(mundo.chamadasDelete).toEqual([
        { user_id: "conta-1", product_id: "fora-1" },
      ]);

      // Libera fora-1; fora-2 segue e completa sem reentrância.
      await act(async () => {
        mundo.gravacoesPendentes[0].resolver();
      });
      await act(async () => {
        await Promise.all([promessa1, promessa2]);
      });
      await flush();

      expect(resolvida1).toBe(true);
      expect(resolvida2).toBe(true);
      expect(mundo.chamadasDelete).toEqual([
        { user_id: "conta-1", product_id: "fora-1" },
        { user_id: "conta-1", product_id: "fora-2" },
      ]);
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.success).toHaveBeenCalledWith("2 favoritos removidos");
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("após falha parcial a trava solta no finally e uma nova chamada consegue limpar o restante", async () => {
      mundo.usuario = { id: "conta-retry" };
      mundo.linhas.add("conta-retry|fora-1");
      mundo.segurarDeleteDe.add("conta-retry|fora-1");

      await renderizar();
      await flush();

      let primeira!: Promise<void>;
      await act(async () => {
        primeira = ultimoCtx!.limparIndisponiveis();
      });
      await act(async () => {
        mundo.gravacoesPendentes[0].resolver({
          data: null,
          error: { message: "falha temporaria" },
        });
        await primeira;
      });
      await flush();

      expect(toast.error).toHaveBeenCalledTimes(1);
      mundo.segurarDeleteDe.delete("conta-retry|fora-1");
      vi.mocked(toast.error).mockClear();

      await act(async () => {
        await ultimoCtx!.limparIndisponiveis();
      });
      await flush();

      expect(toast.success).toHaveBeenCalledWith("1 favorito removido");
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("limpeza travada de conta A não bloqueia a limpeza da conta B após troca de conta", async () => {
      mundo.usuario = { id: "conta-A" };
      mundo.linhas.add("conta-A|fora-A");
      mundo.linhas.add("conta-B|fora-B");
      mundo.segurarDeleteDe.add("conta-A|fora-A");

      await renderizar();
      await flush();

      let limpezaA!: Promise<void>;
      await act(async () => {
        limpezaA = ultimoCtx!.limparIndisponiveis();
      });
      expect(mundo.chamadasDelete).toEqual([
        { user_id: "conta-A", product_id: "fora-A" },
      ]);

      // Troca para conta B enquanto a remoção de A ainda está presa.
      mundo.usuario = { id: "conta-B" };
      await renderizar();
      await flush();

      await act(async () => {
        await ultimoCtx!.limparIndisponiveis();
      });
      await flush();

      expect(mundo.chamadasDelete).toEqual([
        { user_id: "conta-A", product_id: "fora-A" },
        { user_id: "conta-B", product_id: "fora-B" },
      ]);
      expect(toast.success).toHaveBeenCalledWith("1 favorito removido");

      // Destrava a promessa antiga de A para encerrar limpo.
      await act(async () => {
        mundo.gravacoesPendentes[0].resolver();
        await limpezaA;
      });
    });
  });

  describe("removeFromFavorites: respeita ultima quando há re-adição enfileirada", () => {
    it("remover + re-adicionar com DELETE em voo: ao concluir o DELETE (!ultima), não remove do state (sem flicker) nem dispara 'Removido dos favoritos'", async () => {
      mundo.usuario = { id: "conta-u" };
      mundo.linhas.add("conta-u|p1");
      mundo.segurarDeleteDe.add("conta-u|p1");
      mundo.segurarUpsertDe.add("conta-u|p1");

      await renderizar();
      await flush();
      expect(ultimoCtx?.isFavorite("p1")).toBe(true);

      // 1º toque: inicia DELETE (preso em voo).
      await act(async () => {
        ultimoCtx!.toggleFavorite(p1);
      });
      expect(mundo.gravacoesPendentes).toHaveLength(1);
      expect(mundo.gravacoesPendentes[0].tipo).toBe("delete");

      // 2º toque: re-adiciona p1 na fila à frente do DELETE.
      await act(async () => {
        ultimoCtx!.toggleFavorite(p1);
      });
      expect(ultimoCtx?.isFavorite("p1")).toBe(true);

      // DELETE termina com sucesso enquanto o UPSERT ainda está em voo.
      await act(async () => {
        mundo.gravacoesPendentes[0].resolver();
      });
      await flush();

      // Sem flicker: p1 continua favoritado no state e nenhum toast de "Removido" disparou!
      expect(ultimoCtx?.isFavorite("p1")).toBe(true);
      expect(ultimoCtx?.favorites.map((p) => p.id)).toContain("p1");
      expect(toast.success).not.toHaveBeenCalledWith(
        "Removido dos favoritos",
        expect.anything(),
      );
      expect(toast.success).not.toHaveBeenCalledWith("Removido dos favoritos");

      // Agora o UPSERT enfileirado à frente começa e termina com sucesso.
      const upsertPendente = mundo.gravacoesPendentes.find(
        (g) => g.tipo === "upsert",
      );
      expect(upsertPendente).toBeDefined();
      await act(async () => {
        upsertPendente!.resolver();
      });
      await flush();

      expect(ultimoCtx?.isFavorite("p1")).toBe(true);
      expect(toast.success).toHaveBeenCalledWith("Adicionado aos favoritos");
      expect(toast.success).toHaveBeenCalledTimes(1);
    });

    it("borda: se DELETE conclui (!ultima) mas o UPSERT à frente falha, addToFavorites faz rollback e remove do state", async () => {
      mundo.usuario = { id: "conta-u2" };
      mundo.linhas.add("conta-u2|p1");
      mundo.segurarDeleteDe.add("conta-u2|p1");
      mundo.segurarUpsertDe.add("conta-u2|p1");

      await renderizar();
      await flush();

      await act(async () => {
        ultimoCtx!.toggleFavorite(p1); // DELETE em voo
      });
      await act(async () => {
        ultimoCtx!.toggleFavorite(p1); // re-adição enfileirada
      });

      // DELETE confirma: sem flicker enquanto UPSERT corre.
      await act(async () => {
        mundo.gravacoesPendentes[0].resolver();
      });
      await flush();
      expect(ultimoCtx?.isFavorite("p1")).toBe(true);
      expect(toast.success).not.toHaveBeenCalled();

      // UPSERT falha: rollback deixa o state igual ao banco (sem p1).
      const upsertPendente = mundo.gravacoesPendentes.find(
        (g) => g.tipo === "upsert",
      )!;
      await act(async () => {
        upsertPendente.resolver({ data: null, error: { message: "falhou" } });
      });
      await flush();

      expect(ultimoCtx?.isFavorite("p1")).toBe(false);
      expect(toast.error).toHaveBeenCalledWith("Erro ao salvar favorito");
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("controle positivo: remoção sem re-adição (ultima=true) remove do state e dispara 'Removido dos favoritos'", async () => {
      mundo.usuario = { id: "conta-u3" };
      mundo.linhas.add("conta-u3|p1");

      await renderizar();
      await flush();
      expect(ultimoCtx?.isFavorite("p1")).toBe(true);

      await act(async () => {
        ultimoCtx!.toggleFavorite(p1);
      });
      await flush();

      expect(ultimoCtx?.isFavorite("p1")).toBe(false);
      expect(toast.success).toHaveBeenCalledWith(
        "Removido dos favoritos",
        expect.anything(),
      );
    });
  });

  describe("falha ao salvar (!ultima) e ao remover relê o banco", () => {
    it("salvar falha com !ultima relê do banco e evita coração fantasma", async () => {
      mundo.usuario = { id: CONTA_FALHA_SALVAR };
      const chave = `${CONTA_FALHA_SALVAR}|${PROD_FALHA_UUID}`;
      mundo.segurarUpsertDe.add(chave);
      mundo.segurarDeleteDe.add(chave);

      await renderizar();
      await flush();
      expect(ultimoCtx?.isFavorite(PROD_FALHA_UUID)).toBe(false);

      const leiturasAntes = mundo.chamadasSelect.length;

      // 1º toque otimista (upsert preso) + 2º toque (delete na fila).
      await act(async () => {
        ultimoCtx!.toggleFavorite(pUuid);
      });
      await act(async () => {
        ultimoCtx!.toggleFavorite(pUuid);
      });
      expect(ultimoCtx?.isFavorite(PROD_FALHA_UUID)).toBe(true);

      // Salvar falha com !ultima: dispara releitura do banco.
      const upsertPendente = mundo.gravacoesPendentes.find(
        (g) => g.tipo === "upsert",
      )!;
      await act(async () => {
        upsertPendente.resolver({
          data: null,
          error: { message: "falhou" },
        });
      });
      await flush();

      expect(toast.error).toHaveBeenCalledWith("Erro ao salvar favorito");
      expect(mundo.chamadasSelect.length).toBeGreaterThan(leiturasAntes);

      // Remoção seguinte também falha: a releitura confirma o banco real.
      const deletePendente = mundo.gravacoesPendentes.find(
        (g) => g.tipo === "delete",
      )!;
      await act(async () => {
        deletePendente.resolver({
          data: null,
          error: { message: "falhou" },
        });
      });
      await flush();

      expect(toast.error).toHaveBeenCalledWith("Erro ao remover favorito");
      expect(ultimoCtx?.isFavorite(PROD_FALHA_UUID)).toBe(false);
    });

    it("remoção falha relê do banco e reconcilia a lista real", async () => {
      mundo.usuario = { id: CONTA_FALHA_REMOVER };
      const chave = `${CONTA_FALHA_REMOVER}|${PROD_FALHA_UUID}`;
      mundo.linhas.add(chave);
      mundo.segurarDeleteDe.add(chave);

      await renderizar();
      await flush();
      expect(ultimoCtx?.isFavorite(PROD_FALHA_UUID)).toBe(true);

      // Outro aparelho já removeu no banco; tela ainda mostra marcado.
      mundo.linhas.delete(chave);
      const leiturasAntes = mundo.chamadasSelect.length;

      await act(async () => {
        ultimoCtx!.toggleFavorite(pUuid);
      });
      const deletePendente = mundo.gravacoesPendentes.find(
        (g) => g.tipo === "delete",
      )!;
      await act(async () => {
        deletePendente.resolver({
          data: null,
          error: { message: "falhou" },
        });
      });
      await flush();

      expect(toast.error).toHaveBeenCalledWith("Erro ao remover favorito");
      expect(mundo.chamadasSelect.length).toBeGreaterThan(leiturasAntes);
      expect(ultimoCtx?.isFavorite(PROD_FALHA_UUID)).toBe(false);
    });
  });
});
