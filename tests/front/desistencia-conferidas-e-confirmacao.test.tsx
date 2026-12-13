// @vitest-environment jsdom
//
// "Marcar como conferida" era um toque só, e o pedido da cliente sumia para
// sempre: a lista só lê `a_conferir`. Agora a tela pergunta antes (dizendo o
// que acontece) e há uma lista "Conferidas", só de leitura. Loja cujo banco
// ainda não tem a função nova não ganha a lista, e a pergunta não promete o
// que não existe.
import { DesistenciasPorContato } from "@/components/admin/devolucoes/DesistenciasPorContato";
import { pedirDesistenciasConferidas } from "@/lib/desistencias-do-painel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ID = "00000000-0000-4000-8000-000000000001";
const PENDENTE = {
  id: ID,
  protocolo: "DES-ABC234",
  recebida_em: "2026-11-28T21:20:00Z",
  numero_digitado: "A1B2C3",
  contato_tipo: "email",
  contato: "visitante@example.com",
  motivo: "Preferi devolver",
  pedido_id: null,
};
const CONFERIDA = {
  ...PENDENTE,
  id: "00000000-0000-4000-8000-000000000002",
  protocolo: "DES-XYZ789",
  contato_tipo: "whatsapp",
  contato: "11900000634",
  motivo: "Veio a cor errada",
  conferida_em: "2026-11-30T13:05:00Z",
};

const FUNCAO_AUSENTE = {
  data: null,
  error: { code: "PGRST202", message: "Could not find the function" },
};

interface Banco {
  /** `false` = loja sem a migration nova. */
  temConferidas: boolean;
  falhaNasConferidas: boolean;
  totalConferidas: number;
}
let banco: Banco;
let marcada: boolean;

function responder(nome: string, args: Record<string, unknown> = {}) {
  if (nome === "admin_desistencia_marcar") {
    marcada = true;
    return { data: true, error: null };
  }
  if (nome === "admin_desistencias_listar") {
    return {
      data: marcada
        ? { total: 0, itens: [] }
        : { total: 1, itens: args.p_ler_itens ? [PENDENTE] : [] },
      error: null,
    };
  }
  if (nome === "admin_desistencias_conferidas") {
    if (!banco.temConferidas) return FUNCAO_AUSENTE;
    if (banco.falhaNasConferidas)
      return { data: null, error: { code: "08006", message: "caiu" } };
    return {
      data: {
        total: banco.totalConferidas,
        itens: args.p_ler_itens ? [CONFERIDA] : [],
      },
      error: null,
    };
  }
  throw new Error(`rpc inesperada: ${nome}`);
}

let raiz: Root;
let host: HTMLDivElement;

async function montar() {
  await act(async () => raiz.render(<DesistenciasPorContato inerte={false} />));
}

const botao = (texto: string) =>
  [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
async function tocar(texto: string) {
  const alvo = botao(texto);
  expect(alvo, `botão "${texto}"`).toBeDefined();
  await act(async () => alvo?.click());
}
const pergunta = () =>
  document.body.querySelector('[data-testid="confirmar-acao"]');
const marcacoes = () =>
  rpc.mock.calls.filter(([nome]) => nome === "admin_desistencia_marcar");

beforeEach(() => {
  banco = {
    temConferidas: true,
    falhaNasConferidas: false,
    totalConferidas: 1,
  };
  marcada = false;
  rpc.mockReset();
  rpc.mockImplementation(async (nome: string, args) => responder(nome, args));
  host = document.createElement("div");
  document.body.append(host);
  raiz = createRoot(host);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  host.remove();
  document.body.innerHTML = "";
});

describe("Marcar como conferida pergunta antes", () => {
  it("um toque não marca: a pergunta diz o que acontece e o Voltar desiste", async () => {
    await montar();
    await tocar("Marcar como conferida");

    expect(marcacoes()).toHaveLength(0);
    const texto = pergunta()?.textContent ?? "";
    expect(texto).toContain("Marcar DES-ABC234 como conferida?");
    expect(texto).toContain("Não cancela o pedido");
    expect(texto).toContain("não devolve dinheiro");
    expect(texto).toContain("não avisa a cliente");
    expect(texto).toContain("Conferidas");

    await tocar("Voltar");
    expect(marcacoes()).toHaveLength(0);
    expect(host.textContent).toContain("DES-ABC234");
    // Desistir não pode deixar o botão travado.
    await tocar("Marcar como conferida");
    expect(pergunta()).not.toBeNull();
  });

  it("confirmada, marca uma vez só", async () => {
    await montar();
    await tocar("Marcar como conferida");
    await tocar("Sim, já conferi");

    expect(marcacoes()).toEqual([["admin_desistencia_marcar", { p_id: ID }]]);
    expect(host.textContent).not.toContain("DES-ABC234");
  });

  it("loja sem a lista nova: não oferece Conferidas e manda anotar antes", async () => {
    banco.temConferidas = false;
    await montar();

    expect(botao("Ver conferidas")).toBeUndefined();
    await tocar("Marcar como conferida");
    const texto = pergunta()?.textContent ?? "";
    expect(texto).toContain("anote o protocolo e o contato");
    expect(texto).not.toContain("Conferidas");
  });

  it("sem saber se a lista existe (leitura caiu), não promete que dá para rever", async () => {
    banco.falhaNasConferidas = true;
    await montar();
    await tocar("Marcar como conferida");

    expect(pergunta()?.textContent).toContain("anote o protocolo e o contato");
  });
});

describe("Lista de conferidas, só de leitura", () => {
  it("mostra os mesmos dados e a data da conferência, sem botão de marcar", async () => {
    await montar();
    await tocar("Ver conferidas");

    for (const texto of [
      "Desistências por contato — conferidas",
      "DES-XYZ789",
      "28/11/2026",
      "#A1B2C3",
      "11900000634",
      "Veio a cor errada",
      "Pedido não localizado",
      "Conferida em 30/11/2026",
    ]) {
      expect(host.textContent).toContain(texto);
    }
    expect(botao("Marcar como conferida")).toBeUndefined();
    expect(host.textContent).not.toContain("DES-ABC234");

    await tocar("Voltar às que faltam conferir");
    expect(host.textContent).toContain("DES-ABC234");
  });

  it("pagina de 30 em 30", async () => {
    banco.totalConferidas = 31;
    await montar();
    await tocar("Ver conferidas");
    await tocar("Próxima");

    expect(rpc).toHaveBeenCalledWith("admin_desistencias_conferidas", {
      p_ler_itens: true,
      p_pagina: 1,
    });
  });

  it("leitura que falha não vira 'nenhuma conferida'", async () => {
    await montar();
    banco.falhaNasConferidas = true;
    await tocar("Ver conferidas");

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Não consegui carregar",
    );
    expect(host.textContent).not.toContain("Nenhuma desistência conferida");
  });

  it("o atalho de um pedido já conferido abre direto nas conferidas, uma vez só", async () => {
    pedirDesistenciasConferidas();
    await montar();
    expect(host.textContent).toContain("DES-XYZ789");

    await act(async () => raiz.unmount());
    raiz = createRoot(host);
    await montar();
    expect(host.textContent).toContain("DES-ABC234");
    expect(host.textContent).not.toContain("DES-XYZ789");
  });
});
