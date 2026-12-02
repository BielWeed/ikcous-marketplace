// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReembolsoDaDevolucao } from "@/components/admin/devolucoes/ReembolsoDaDevolucao";
import { lerDevolucaoDetalhe } from "@/lib/devolucao";

const { rpc, sucesso } = vi.hoisted(() => ({
  rpc: vi.fn(),
  sucesso: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("sonner", () => ({
  toast: { success: sucesso, error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SALDO = {
  total: 120,
  valor_estornado: 0,
  em_voo: 0,
  em_duvida: 0,
  manual: 0,
  disponivel: 120,
  reservado_por_fora: 0,
  linhas: [
    {
      id: "refund-falho",
      status: "falhou",
      amount: 40,
      pode_ter_saido: false,
      por_fora_liberado_em: null,
      por_fora_apos_espera_liberado: false,
      substituida_por_manual: false,
      eh_pix: true,
    },
  ],
};

const ORIGENS = [
  ["Dinheiro do caixa (gaveta)", "gaveta"],
  ["PIX ou transferência da conta da loja", "banco_pix"],
  ["Estorno na maquininha", "maquininha"],
  ["Pelo Mercado Pago (no site ou app dele)", "mp_painel"],
] as const;

let raiz: Root;
let recipiente: HTMLDivElement;
let gravar: () => Promise<unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true),
  );
  gravar = () =>
    Promise.resolve({ data: { resultado: "combinado" }, error: null });
  rpc.mockImplementation((nome: string) => {
    if (nome === "pedido_reembolsos_e_saldo") {
      return Promise.resolve({ data: SALDO, error: null });
    }
    if (nome === "fin_caixa_historico") {
      return Promise.resolve({ data: [{ id: "sessao-1" }], error: null });
    }
    return gravar();
  });
  recipiente = document.createElement("div");
  document.body.appendChild(recipiente);
  raiz = createRoot(recipiente);
});

afterEach(() => {
  act(() => raiz.unmount());
  recipiente.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function botao(texto: string, onde: ParentNode = document) {
  const alvo = Array.from(onde.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
  if (!alvo) throw new Error(`Botão não encontrado: ${texto}`);
  return alvo;
}

function gravacoes() {
  return rpc.mock.calls.filter(([nome]) =>
    String(nome).startsWith("admin_devolucao_reembolso_por_fora"),
  );
}

async function abrirFolha() {
  const detalhe = lerDevolucaoDetalhe({
    id: "dev-1",
    protocolo: "DV261128-ABCDE",
    order_id: "abc123-1",
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    resolucao_desejada: "reembolso",
    resolucao_final: "reembolso",
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "concluida",
    valor_itens: 40,
    valor_reembolso: 40,
    refund_id: "refund-falho",
    reembolso_manual: false,
    created_at: "2026-11-28T10:00:00Z",
    itens: [],
    eventos: [],
  });
  if (!detalhe) throw new Error("Fixture inválida");
  await act(async () => {
    raiz.render(<ReembolsoDaDevolucao detalhe={detalhe} aoMudar={() => {}} />);
  });
  await act(async () => botao("Já devolvi por fora").click());
  const folha = document.querySelector('[role="dialog"]');
  expect(folha).not.toBeNull();
  if (!folha) throw new Error("Folha de origem não abriu");
  return folha;
}

describe("Origem do reembolso por fora", () => {
  it("abre as quatro opções sem pré-seleção e sem registrar", async () => {
    const folha = await abrirFolha();
    expect(folha.textContent).toContain("Como você devolveu o dinheiro?");
    for (const [texto] of ORIGENS) {
      expect(botao(texto, folha).getAttribute("aria-pressed")).not.toBe("true");
    }
    expect(gravacoes()).toEqual([]);
  });

  it.each(ORIGENS)("%s registra a origem %s", async (texto, origem) => {
    const folha = await abrirFolha();
    await act(async () => botao(texto, folha).click());
    expect(gravacoes()).toEqual([
      [
        "admin_devolucao_reembolso_por_fora_com_origem",
        {
          p_devolucao_id: "dev-1",
          p_refund_esperado: "refund-falho",
          p_origem_saida: origem,
        },
      ],
    ]);
  });

  it("cancela sem registrar", async () => {
    const folha = await abrirFolha();
    await act(async () => botao("Cancelar", folha).click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(gravacoes()).toEqual([]);
  });

  it("trava todas as opções enquanto dois toques disputam o envio", async () => {
    let liberar: (v: unknown) => void = () => {};
    gravar = () =>
      new Promise((resolve) => {
        liberar = resolve;
      });
    const folha = await abrirFolha();
    const dinheiro = botao(ORIGENS[0][0], folha);
    await act(async () => {
      dinheiro.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      dinheiro.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(gravacoes()).toHaveLength(1);
    expect(ORIGENS.every(([texto]) => botao(texto, folha).disabled)).toBe(true);
    await act(async () =>
      liberar({ data: { resultado: "combinado" }, error: null }),
    );
  });

  it("sem conexão não grava; só tenta de novo com um novo toque", async () => {
    const conectado = vi
      .spyOn(navigator, "onLine", "get")
      .mockReturnValue(false);
    const folha = await abrirFolha();
    await act(async () => botao(ORIGENS[1][0], folha).click());
    expect(folha.querySelector('[role="alert"]')?.textContent).toMatch(
      /sem conexão/i,
    );
    expect(gravacoes()).toEqual([]);
    conectado.mockReturnValue(true);
    await act(async () => botao("Tentar de novo", folha).click());
    expect(gravacoes()).toHaveLength(1);
  });

  it("só confirma vínculo quando o retorno do servidor o comprova", async () => {
    gravar = () =>
      Promise.resolve({
        data: { resultado: "combinado", aviso_origem_saida: null },
        error: null,
      });
    const folha = await abrirFolha();
    await act(async () => botao(ORIGENS[3][0], folha).click());
    expect(sucesso).toHaveBeenCalledWith(
      expect.stringContaining("Pronto, o Mercado Pago já tinha avisado"),
    );
  });

  it.each(["mp_nao_conferido", "possivel_pagamento_em_dobro"])(
    "com aviso %s do servidor não diz que o Mercado Pago já tinha avisado",
    async (aviso) => {
      gravar = () =>
        Promise.resolve({
          data: { resultado: "combinado", aviso_origem_saida: aviso },
          error: null,
        });
      const folha = await abrirFolha();
      await act(async () => botao(ORIGENS[3][0], folha).click());
      expect(gravacoes()).toHaveLength(1);
      for (const chamada of sucesso.mock.calls) {
        expect(String(chamada[0])).not.toContain(
          "o Mercado Pago já tinha avisado",
        );
      }
    },
  );

  it("loja sem histórico de caixa troca o rótulo para 'Dinheiro em espécie' e ainda grava 'gaveta'", async () => {
    rpc.mockImplementation((nome: string) => {
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({ data: SALDO, error: null });
      }
      if (nome === "fin_caixa_historico") {
        return Promise.resolve({ data: [], error: null });
      }
      return gravar();
    });
    const folha = await abrirFolha();
    expect(folha.textContent).toContain("Dinheiro em espécie");
    expect(folha.textContent).not.toContain("Dinheiro do caixa (gaveta)");
    await act(async () => botao("Dinheiro em espécie", folha).click());
    expect(gravacoes()).toEqual([
      [
        "admin_devolucao_reembolso_por_fora_com_origem",
        {
          p_devolucao_id: "dev-1",
          p_refund_esperado: "refund-falho",
          p_origem_saida: "gaveta",
        },
      ],
    ]);
  });

  it("falha ao consultar o caixa mantém o rótulo padrão e não impede o registro", async () => {
    rpc.mockImplementation((nome: string) => {
      if (nome === "pedido_reembolsos_e_saldo") {
        return Promise.resolve({ data: SALDO, error: null });
      }
      if (nome === "fin_caixa_historico") {
        return Promise.reject(new Error("sem permissão"));
      }
      return gravar();
    });
    const folha = await abrirFolha();
    await act(async () => botao(ORIGENS[0][0], folha).click());
    expect(gravacoes()).toEqual([
      [
        "admin_devolucao_reembolso_por_fora_com_origem",
        {
          p_devolucao_id: "dev-1",
          p_refund_esperado: "refund-falho",
          p_origem_saida: "gaveta",
        },
      ],
    ]);
  });
});
