// @vitest-environment jsdom
//
// O sino da cliente guarda `dados.evento` de cada aviso (src/contexts/
// NotificationContext.tsx, `eventoDoAviso`): é por ele que a tela do pedido
// sabe que a loja registrou o "Já estornei" (`estorno_manual_registrado`,
// migration 20261686000000) sem consultar o banco de novo. Sem o campo, a tela
// voltava a falar em "contestado no cartão" para quem recebeu o aviso.
// `dados` vem do banco como JSON livre: o que não for objeto com `evento` texto
// vira `undefined`, sem derrubar a lista.
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NotificationProvider } from "@/contexts/NotificationContext";
import { useNotificationCenter } from "@/contexts/NotificationContextCore";
import type { Notification } from "@/types";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const usuario: {
  user: { id: string; created_at?: string } | null;
  loading?: boolean;
} = { user: null };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => usuario }));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

type Linha = Record<string, unknown>;
let fila: Linha[][] = [];

function builder(linhas: Linha[]) {
  const b = {
    select: vi.fn(() => b),
    eq: vi.fn(() => b),
    is: vi.fn(() => b),
    order: vi.fn(() => b),
    limit: vi.fn(async () => ({ data: linhas, error: null })),
  };
  return b;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => builder(fila.shift() ?? []),
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

const proprio = (id: string, dados: unknown): Linha => ({
  id,
  usuario_id: "cliente-1",
  titulo: `aviso ${id}`,
  mensagem: "texto",
  tipo: "info",
  lida: false,
  created_at: new Date(0).toISOString(),
  dados,
});

async function montar(): Promise<Notification[]> {
  let capturado: Notification[] | null = null;
  function Sonda() {
    const { notifications } = useNotificationCenter();
    useEffect(() => {
      capturado = notifications;
    }, [notifications]);
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <NotificationProvider>
        <Sonda />
      </NotificationProvider>,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  const resultado = capturado as Notification[] | null;
  act(() => root.unmount());
  container.remove();
  if (!resultado) throw new Error("a sonda não leu nada");
  return resultado;
}

beforeEach(() => {
  usuario.user = { id: "cliente-1", created_at: new Date(0).toISOString() };
  usuario.loading = false;
  localStorage.clear();
});
afterEach(() => {
  fila = [];
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("sino da cliente — evento do aviso", () => {
  it("guarda `dados.evento` junto com o pedido do aviso", async () => {
    fila = [
      [
        proprio("ja-estornei", {
          order_id: "pedido-1",
          evento: "estorno_manual_registrado",
        }),
      ],
      [],
    ];
    const [aviso] = await montar();
    expect(aviso?.order_id).toBe("pedido-1");
    expect(aviso?.evento).toBe("estorno_manual_registrado");
  });

  it("sem `dados`, com `dados` em lista ou com `evento` que não é texto: sem evento", async () => {
    fila = [
      [
        proprio("sem-dados", null),
        proprio("lista", ["estorno_manual_registrado"]),
        proprio("numero", { order_id: "pedido-1", evento: 7 }),
      ],
      [],
    ];
    const lista = await montar();
    expect(lista).toHaveLength(3);
    for (const aviso of lista) expect(aviso.evento).toBeUndefined();
  });
});
