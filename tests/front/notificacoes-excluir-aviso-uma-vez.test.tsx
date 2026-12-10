// @vitest-environment jsdom
import { NotificationProvider } from "@/contexts/NotificationContext";
import { useNotificationCenter } from "@/contexts/NotificationContextCore";
import { NotificationsView } from "@/views/customer/NotificationsView";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const conta = { user: { id: "cliente-1" } };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => conta }));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/components/pwa/AvisosDoAparelhoDaCliente", () => ({
  AvisosDoAparelhoDaCliente: () => null,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

function aviso(id: string, usuario_id: string | null) {
  return {
    id,
    usuario_id,
    titulo: id,
    mensagem: "Há novidades.",
    tipo: "system",
    lida: false,
    dados: null,
    created_at: new Date().toISOString(),
  };
}

type RespostaDaExclusao = {
  data?: { id: string }[] | null;
  error: { message: string } | null;
};
const excluirNoBanco = vi.fn<(id: string) => Promise<RespostaDaExclusao>>();

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const consulta = (data: ReturnType<typeof aviso>[]) => ({
        order() {
          return this;
        },
        limit: async () => ({ data, error: null }),
      });
      return {
        select: () => ({
          eq: () =>
            consulta([
              aviso("Pedido confirmado", conta.user.id),
              aviso("Pedido enviado", conta.user.id),
            ]),
          is: () => consulta([aviso("Campanha de teste", null)]),
        }),
        delete: () => ({
          eq: (_campo: string, id: string) => ({
            select: () => excluirNoBanco(id),
          }),
        }),
      };
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Sonda({
  publicar,
}: {
  readonly publicar: (valor: ReturnType<typeof useNotificationCenter>) => void;
}) {
  const valor = useNotificationCenter();
  useEffect(() => publicar(valor), [valor, publicar]);
  return null;
}

describe("excluir um aviso pelo sino", () => {
  let raiz: Root;
  let host: HTMLDivElement;
  let centro: ReturnType<typeof useNotificationCenter>;
  let responder: (valor: RespostaDaExclusao) => void;

  function botao(titulo: string) {
    const encontrado = host.querySelector<HTMLButtonElement>(
      `button[aria-label="Excluir notificação: ${titulo}"]`,
    );
    expect(encontrado).not.toBeNull();
    return encontrado!;
  }

  beforeEach(async () => {
    localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const resposta = new Promise<RespostaDaExclusao>((resolve) => {
      responder = resolve;
    });
    excluirNoBanco.mockReset().mockReturnValue(resposta);
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    await act(async () => {
      raiz.render(
        <NotificationProvider>
          <Sonda
            publicar={(valor) => {
              centro = valor;
            }}
          />
          <NotificationsView />
        </NotificationProvider>,
      );
    });
  });

  afterEach(async () => {
    await act(async () => responder({ data: [{ id: "ok" }], error: null }));
    act(() => raiz.unmount());
    host.remove();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("duas chamadas no mesmo instante só enviam um DELETE para cada aviso", async () => {
    await act(async () => {
      void centro.deleteNotification("Pedido confirmado");
      void centro.deleteNotification("Pedido confirmado");
      void centro.deleteNotification("Pedido enviado");
    });

    expect(excluirNoBanco.mock.calls).toEqual([
      ["Pedido confirmado"],
      ["Pedido enviado"],
    ]);

    await act(async () => responder({ data: [{ id: "ok" }], error: null }));
    expect(centro.notifications.map((n) => n.id)).toEqual([
      "Campanha de teste",
    ]);
  });

  it("só o botão do aviso em exclusão fica ocupado e volta a aceitar toque depois de uma falha", async () => {
    const primeiro = botao("Pedido confirmado");
    const segundo = botao("Pedido enviado");
    await act(async () => primeiro.click());

    expect(primeiro.disabled).toBe(true);
    expect(primeiro.getAttribute("aria-busy")).toBe("true");
    expect(segundo.disabled).toBe(false);

    await act(async () => responder({ error: { message: "rede caiu" } }));
    expect(primeiro.disabled).toBe(false);
    expect(primeiro.getAttribute("aria-busy")).not.toBe("true");

    excluirNoBanco.mockResolvedValueOnce({
      data: [{ id: "Pedido confirmado" }],
      error: null,
    });
    await act(async () => primeiro.click());
    expect(excluirNoBanco).toHaveBeenCalledTimes(2);
    expect(centro.notifications.map((n) => n.id)).not.toContain(
      "Pedido confirmado",
    );
  });

  it("dispensar campanha continua local e não envia DELETE", async () => {
    await act(async () => botao("Campanha de teste").click());

    expect(excluirNoBanco).not.toHaveBeenCalled();
    expect(centro.notifications.map((n) => n.id)).not.toContain(
      "Campanha de teste",
    );
    expect(
      JSON.parse(
        localStorage.getItem("notificacoes-campanha-estado:cliente-1")!,
      ),
    ).toMatchObject({ ocultas: ["Campanha de teste"] });
  });
});
