// @vitest-environment jsdom

import { montarAvisos } from "@/utils/avisos-do-lojista";
import { AdminDevolucoesView } from "@/views/admin/AdminDevolucoesView";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc, functions: { invoke: vi.fn() }, storage: { from: vi.fn() } },
}));
vi.mock("@/components/admin/devolucoes/DetalheDaDevolucao", () => ({
  DetalheDaDevolucao: () => null,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it("mostra solicitações no painel e só tira da fila após a loja conferir", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  let conferida = false;
  rpc.mockImplementation(async (nome: string) => {
    if (nome === "admin_desistencia_marcar") {
      conferida = true;
      return { data: true, error: null };
    }
    if (nome === "admin_desistencias_listar") {
      return {
        data: conferida
          ? { itens: [], total: 0 }
          : {
              total: 1,
              itens: [
                {
                  id,
                  protocolo: "DES-ABC234",
                  recebida_em: "2026-11-28T21:20:00Z",
                  numero_digitado: "A1B2C3",
                  contato_tipo: "email",
                  contato: "visitante@example.com",
                  motivo: "Preferi devolver",
                  pedido_id: null,
                },
              ],
            },
        error: null,
      };
    }
    return { data: { itens: [], total: 0 }, error: null };
  });
  const host = document.createElement("div");
  document.body.append(host);
  const raiz = createRoot(host);
  try {
    await act(async () =>
      raiz.render(<AdminDevolucoesView onNavigate={() => {}} />),
    );
    for (const texto of [
      "Desistências por contato — a conferir",
      "DES-ABC234",
      "28/11/2026",
      "#A1B2C3",
      "visitante@example.com",
      "Preferi devolver",
      "Pedido não localizado",
    ]) {
      expect(host.textContent).toContain(texto);
    }
    const botao = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Marcar como conferida",
    );
    expect(botao).toBeDefined();
    await act(async () => botao?.click());
    // Um toque só não marca: a janela pergunta antes.
    const sim = [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Sim, já conferi",
    );
    expect(sim).toBeDefined();
    await act(async () => sim?.click());
    expect(rpc).toHaveBeenCalledWith("admin_desistencia_marcar", { p_id: id });
    expect(host.textContent).not.toContain("DES-ABC234");
  } finally {
    await act(async () => raiz.unmount());
    host.remove();
  }
});

it("leva da contagem no sino à fila de desistências, sem incluir dados de cliente", () => {
  const avisos = montarAvisos({
    pedidos: [],
    perguntasPendentes: 0,
    avaliacoes: [],
    produtos: [],
    desistenciasPorConferir: 3,
  });
  expect(avisos).toMatchObject([
    {
      tipo: "desistencia",
      titulo: "3 desistências por contato a conferir",
      destino: { view: "admin-devolucoes" },
      contaNoCracha: true,
    },
  ]);
});

it("o Atualizar do topo de Devoluções relê também as desistências", async () => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: { itens: [], total: 0 }, error: null });
  const leituras = () =>
    rpc.mock.calls.filter(([nome]) => nome === "admin_desistencias_listar")
      .length;
  const host = document.createElement("div");
  document.body.append(host);
  const raiz = createRoot(host);
  try {
    await act(async () =>
      raiz.render(<AdminDevolucoesView onNavigate={() => {}} />),
    );
    const antes = leituras();
    expect(antes).toBeGreaterThan(0);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>("[data-devolucoes-atualizar]")
        ?.click(),
    );
    expect(leituras()).toBe(antes + 1);
  } finally {
    act(() => raiz.unmount());
    host.remove();
  }
});
