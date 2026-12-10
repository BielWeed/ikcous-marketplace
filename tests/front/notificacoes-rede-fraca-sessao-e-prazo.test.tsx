// @vitest-environment jsdom
//
// Achado 3 — Sino de avisos em rede fraca (celular da cliente):
// 1. Janela de 60 s de falha na renovação de token (supabase-js 2.117):
//    `getSession()` devolve `session: null` sem SIGNED_OUT e as requisições
//    saem como `anon`. Sob RLS `TO authenticated`, SELECT volta `[]` sem erro e
//    UPDATE/DELETE afetam 0 linhas sem erro.
//    - Lista vazia sem a sessão da dona NÃO pode apagar os avisos nem anunciar
//      "Sua caixa está limpa! Tudo em ordem.": preserva a lista, expõe erro
//      recuperável e relê quando a sessão da mesma conta voltar.
//    - `markAsRead`, `markOrderAsRead`, `markAllAsRead` e `deleteNotification`
//      conferem `.select("id")` + `sessaoAindaEhDoDono` quando 0 linhas são
//      afetadas: sem a sessão da dona, falham sem mentir no estado local.
// 2. Conexão móvel pendurada: `markAsRead`, `markOrderAsRead` e
//    `deleteNotification` respeitam prazo (`aguardarComPrazo`), mantêm o estado
//    honesto e destravam o botão de excluir e `pedidosEmMarcacaoRef`.
import { NotificationProvider } from "@/contexts/NotificationContext";
import { useNotificationCenter } from "@/contexts/NotificationContextCore";
import { NotificationsView } from "@/views/customer/NotificationsView";
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Ouvinte = (evento: string, sessao: unknown) => void;
type RespostaMutacao = { data: { id: string }[] | null; error: unknown };

const toastErro = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { error: toastErro, success: vi.fn() },
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/components/pwa/AvisosDoAparelhoDaCliente", () => ({
  AvisosDoAparelhoDaCliente: () => null,
}));

const mundo = vi.hoisted(() => ({
  user: { id: "conta-a" } as { id: string } | null,
  proprias: [] as Record<string, unknown>[],
  campanhas: [] as Record<string, unknown>[],
  leituras: 0,
  sessaoDe: "conta-a" as string | null,
  erroDaSessao: null as unknown,
  ouvintes: new Set<Ouvinte>(),
  updates: 0,
  deletes: 0,
  proximaMutacao: null as (() => Promise<RespostaMutacao>) | null,
  respostaMutacaoPadrao: {
    data: [{ id: "ok" }],
    error: null,
  } as RespostaMutacao,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.user, loading: false }),
}));

function executarMutacao(): Promise<RespostaMutacao> {
  const fabrica = mundo.proximaMutacao;
  return fabrica ? fabrica() : Promise.resolve(mundo.respostaMutacaoPadrao);
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      let ehCampanha = false;
      const consulta = {
        eq: () => consulta,
        is: () => {
          ehCampanha = true;
          return consulta;
        },
        order: () => consulta,
        limit: () => {
          if (ehCampanha) {
            return Promise.resolve({ data: mundo.campanhas, error: null });
          }
          mundo.leituras += 1;
          return Promise.resolve({ data: mundo.proprias, error: null });
        },
      };
      const mutacao = {
        eq: () => mutacao,
        in: () => mutacao,
        contains: () => mutacao,
        select: () => executarMutacao(),
      };
      return {
        select: () => consulta,
        update: () => {
          mundo.updates += 1;
          return mutacao;
        },
        delete: () => {
          mundo.deletes += 1;
          return mutacao;
        },
      };
    },
    channel: () => ({
      on() {
        return this;
      },
      subscribe() {
        return this;
      },
    }),
    removeChannel: () => Promise.resolve(),
    auth: {
      getSession: async () => ({
        data: {
          session: mundo.sessaoDe ? { user: { id: mundo.sessaoDe } } : null,
        },
        error: mundo.erroDaSessao,
      }),
      onAuthStateChange: (ouvinte: Ouvinte) => {
        mundo.ouvintes.add(ouvinte);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                mundo.ouvintes.delete(ouvinte);
              },
            },
          },
        };
      },
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function aviso(
  id: string,
  orderId: string | null = null,
  usuarioId: string | null = "conta-a",
) {
  return {
    id,
    usuario_id: usuarioId,
    titulo: id,
    mensagem: "Seu pedido foi atualizado.",
    tipo: "info",
    lida: false,
    created_at: new Date(Date.now() - 60_000).toISOString(),
    acao: null,
    dados: orderId ? { order_id: orderId } : null,
  };
}

function renovacaoFalhando() {
  mundo.sessaoDe = null;
  mundo.erroDaSessao = new AuthRetryableFetchError("Failed to fetch", 0);
}

function renovacaoVoltou() {
  mundo.sessaoDe = "conta-a";
  mundo.erroDaSessao = null;
}

function avisarAuth(evento: string, userId: string | null) {
  for (const ouvinte of [...mundo.ouvintes]) {
    ouvinte(evento, userId ? { user: { id: userId } } : null);
  }
}

const espelho: { atual: ReturnType<typeof useNotificationCenter> | null } = {
  atual: null,
};

function Sonda() {
  const ctx = useNotificationCenter();
  useEffect(() => {
    espelho.atual = ctx;
  });
  return null;
}

describe("NotificationContext — rede fraca (sessão sem renovação e prazo nas ações)", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    mundo.user = { id: "conta-a" };
    mundo.proprias = [];
    mundo.campanhas = [];
    mundo.leituras = 0;
    mundo.ouvintes.clear();
    mundo.updates = 0;
    mundo.deletes = 0;
    mundo.proximaMutacao = null;
    mundo.respostaMutacaoPadrao = { data: [{ id: "ok" }], error: null };
    renovacaoVoltou();
    espelho.atual = null;

    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
      clear: () => {
        armazem.clear();
      },
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage = null;
        postMessage() {}
        close() {}
      },
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montar(comTela = false) {
    await act(async () => {
      raiz.render(
        <NotificationProvider>
          <Sonda />
          {comTela ? <NotificationsView onNavigate={() => {}} /> : null}
        </NotificationProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  describe("leitura vazia na janela de falha de renovação de token", () => {
    it("preserva os avisos já carregados, expõe erro e relê quando TOKEN_REFRESHED da mesma conta voltar", async () => {
      mundo.proprias = [aviso("aviso-1", "pedido-1")];
      await montar();
      expect(espelho.atual!.notifications.map((n) => n.id)).toEqual([
        "aviso-1",
      ]);
      expect(espelho.atual!.unreadCount).toBe(1);
      expect(espelho.atual!.erro).toBeNull();

      vi.useFakeTimers();
      try {
        renovacaoFalhando();
        mundo.proprias = [];
        window.dispatchEvent(new Event("online"));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(600);
        });

        // Preserva o sino e os avisos em vez de apagar tudo como caixa limpa.
        expect(espelho.atual!.notifications.map((n) => n.id)).toEqual([
          "aviso-1",
        ]);
        expect(espelho.atual!.unreadCount).toBe(1);
        expect(espelho.atual!.erro).toBe(
          "Não conseguimos carregar suas notificações.",
        );

        const leiturasAntes = mundo.leituras;
        avisarAuth("TOKEN_REFRESHED", "outra-conta");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(50);
        });
        expect(mundo.leituras).toBe(leiturasAntes);

        renovacaoVoltou();
        mundo.proprias = [
          aviso("aviso-1", "pedido-1"),
          aviso("aviso-2", "pedido-2"),
        ];
        avisarAuth("TOKEN_REFRESHED", "conta-a");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(50);
        });

        expect(mundo.leituras).toBe(leiturasAntes + 1);
        expect(espelho.atual!.notifications.map((n) => n.id).sort()).toEqual([
          "aviso-1",
          "aviso-2",
        ]);
        expect(espelho.atual!.erro).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("primeira carga sem sessão mostra erro recuperável com 'Tentar de novo', nunca 'Tudo em ordem'", async () => {
      renovacaoFalhando();
      mundo.proprias = [];
      await montar(true);

      expect(espelho.atual!.erro).toBe(
        "Não conseguimos carregar suas notificações.",
      );
      expect(host.textContent).toContain("Não conseguimos carregar");
      expect(host.textContent).toContain("Tentar de novo");
      expect(host.textContent).not.toContain("Sua caixa está limpa!");
      expect(host.textContent).not.toContain("Tudo em ordem");
    });

    it("controle: lista vazia COM a sessão da dona confirmada mostra 'Sua caixa está limpa!' sem erro", async () => {
      mundo.proprias = [];
      await montar(true);

      expect(espelho.atual!.erro).toBeNull();
      expect(espelho.atual!.notifications).toEqual([]);
      expect(host.textContent).toContain("Sua caixa está limpa!");
    });
  });

  describe("mutações com 0 linhas afetadas na janela sem sessão da dona", () => {
    beforeEach(async () => {
      mundo.proprias = [aviso("aviso-1", "pedido-1")];
      mundo.campanhas = [aviso("camp-1", null, null)];
      await montar();
      expect(espelho.atual!.unreadCount).toBe(2);

      renovacaoFalhando();
      mundo.respostaMutacaoPadrao = { data: [], error: null };
    });

    it("markAsRead não finge marcar como lida e avisa a cliente", async () => {
      await act(async () => {
        await espelho.atual!.markAsRead("aviso-1");
      });

      expect(toastErro).toHaveBeenCalledTimes(1);
      expect(
        espelho.atual!.notifications.find((n) => n.id === "aviso-1")?.read,
      ).toBe(false);
      expect(espelho.atual!.unreadCount).toBe(2);
    });

    it("markOrderAsRead não finge marcar, não gera toast e não trava novas tentativas", async () => {
      await act(async () => {
        await espelho.atual!.markOrderAsRead?.("pedido-1");
      });

      expect(toastErro).not.toHaveBeenCalled();
      expect(
        espelho.atual!.notifications.find((n) => n.id === "aviso-1")?.read,
      ).toBe(false);

      // Com a sessão recuperada, o mesmo pedido pode ser marcado normalmente.
      renovacaoVoltou();
      mundo.respostaMutacaoPadrao = { data: [{ id: "aviso-1" }], error: null };
      await act(async () => {
        await espelho.atual!.markOrderAsRead?.("pedido-1");
      });
      expect(
        espelho.atual!.notifications.find((n) => n.id === "aviso-1")?.read,
      ).toBe(true);
    });

    it("markAllAsRead não marca avisos próprios nem campanha local e avisa a cliente", async () => {
      await act(async () => {
        await espelho.atual!.markAllAsRead();
      });

      expect(toastErro).toHaveBeenCalledTimes(1);
      expect(espelho.atual!.unreadCount).toBe(2);
      expect(
        localStorage.getItem("notificacoes-campanha-estado:conta-a"),
      ).toBeNull();
    });

    it("deleteNotification não remove da lista, avisa a cliente e destrava o botão", async () => {
      await act(async () => {
        await espelho.atual!.deleteNotification("aviso-1");
      });

      expect(toastErro).toHaveBeenCalledTimes(1);
      expect(espelho.atual!.notifications.map((n) => n.id)).toContain(
        "aviso-1",
      );
      expect(espelho.atual!.excluindoAviso?.("aviso-1")).toBe(false);
    });

    it("controle: 0 linhas afetadas COM sessão da dona confirmada (já apagado em outro aparelho) conclui sem erro", async () => {
      renovacaoVoltou();
      mundo.respostaMutacaoPadrao = { data: [], error: null };

      await act(async () => {
        await espelho.atual!.deleteNotification("aviso-1");
      });

      expect(toastErro).not.toHaveBeenCalled();
      expect(espelho.atual!.notifications.map((n) => n.id)).not.toContain(
        "aviso-1",
      );
    });
  });

  describe("rede pendurada: prazo nas ações sem travar botão nem ref", () => {
    beforeEach(async () => {
      mundo.proprias = [aviso("aviso-1", "pedido-1")];
      await montar(true);
      expect(espelho.atual!.unreadCount).toBe(1);
    });

    it("deleteNotification pendurado estoura o prazo, avisa erro, mantém o aviso e destrava o botão", async () => {
      vi.useFakeTimers();
      try {
        mundo.proximaMutacao = () => new Promise<RespostaMutacao>(() => {});
        const botaoExcluir = host.querySelector<HTMLButtonElement>(
          'button[aria-label="Excluir notificação: aviso-1"]',
        )!;
        expect(botaoExcluir).not.toBeNull();

        await act(async () => {
          botaoExcluir.click();
        });
        expect(botaoExcluir.disabled).toBe(true);
        expect(espelho.atual!.excluindoAviso?.("aviso-1")).toBe(true);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(15_001);
        });

        expect(toastErro).toHaveBeenCalledTimes(1);
        expect(botaoExcluir.disabled).toBe(false);
        expect(espelho.atual!.excluindoAviso?.("aviso-1")).toBe(false);
        expect(espelho.atual!.notifications.map((n) => n.id)).toEqual([
          "aviso-1",
        ]);

        // Destravou de verdade: novo toque envia novo DELETE e remove o aviso.
        mundo.proximaMutacao = () =>
          Promise.resolve({ data: [{ id: "aviso-1" }], error: null });
        await act(async () => {
          botaoExcluir.click();
        });
        expect(mundo.deletes).toBe(2);
        expect(espelho.atual!.notifications).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("markOrderAsRead pendurado estoura o prazo sem toast e libera o pedido para nova tentativa", async () => {
      vi.useFakeTimers();
      try {
        mundo.proximaMutacao = () => new Promise<RespostaMutacao>(() => {});
        await act(async () => {
          void espelho.atual!.markOrderAsRead?.("pedido-1");
          void espelho.atual!.markOrderAsRead?.("pedido-1");
        });
        expect(mundo.updates).toBe(1);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(15_001);
        });

        expect(toastErro).not.toHaveBeenCalled();
        expect(espelho.atual!.unreadCount).toBe(1);

        // Destravou `pedidosEmMarcacaoRef`: nova chamada chega ao banco e marca.
        mundo.proximaMutacao = () =>
          Promise.resolve({ data: [{ id: "aviso-1" }], error: null });
        await act(async () => {
          await espelho.atual!.markOrderAsRead?.("pedido-1");
        });
        expect(mundo.updates).toBe(2);
        expect(espelho.atual!.unreadCount).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("markAsRead pendurado estoura o prazo, avisa a cliente e mantém o aviso não lido", async () => {
      vi.useFakeTimers();
      try {
        mundo.proximaMutacao = () => new Promise<RespostaMutacao>(() => {});
        let promessa: Promise<void> | undefined;
        await act(async () => {
          promessa = espelho.atual!.markAsRead("aviso-1");
        });

        await act(async () => {
          await vi.advanceTimersByTimeAsync(15_001);
          await promessa;
        });

        expect(toastErro).toHaveBeenCalledTimes(1);
        expect(espelho.atual!.unreadCount).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
