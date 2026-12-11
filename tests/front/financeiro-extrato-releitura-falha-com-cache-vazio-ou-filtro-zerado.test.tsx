// @vitest-environment jsdom
//
// Financeiro — Extrato: releitura que falha com cache vazio (`[]`) ou com
// filtro que zera a lista (`quantidade === 0`) não pode esconder o erro nem
// mostrar "R$ 0,00" / "Nenhum lançamento no período" como verdade.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso } = vi.hoisted(() => ({ rpcFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AbaExtrato } from "@/components/admin/financeiro/AbaExtrato";
import { ContextoDoCacheFinanceiro } from "@/hooks/useFinanceiro";
import { CONTA_BANCARIA } from "@/types/financeiro";

const INTERVALO = { inicio: "2026-10-01", fim: "2026-10-31" } as const;
const HOJE = "2026-10-23" as const;

const ENTRADA = {
  id: "ent-1",
  origem: "manual",
  tipo: "entrada",
  status: "realizado",
  valor: 120,
  data: "2026-10-20",
  conta_id: CONTA_BANCARIA,
  conta_nome: "Conta bancária",
  categoria_nome: "Vendas",
  descricao: "Venda no balcão",
  editavel: false,
};

const SAIDA = {
  id: "sai-1",
  origem: "manual",
  tipo: "saida",
  status: "realizado",
  valor: 50,
  data: "2026-10-21",
  conta_id: CONTA_BANCARIA,
  conta_nome: "Conta bancária",
  categoria_nome: "Despesas",
  descricao: "Aluguel da loja",
  editavel: true,
};

const FALHA_DE_REDE = {
  data: null,
  error: new Error("Failed to fetch"),
};

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ").trim();

async function esperar() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("Financeiro — Extrato: falha na releitura com cache vazio ou filtro zerado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let cache: Map<string, unknown>;

  beforeEach(() => {
    rpcFalso.mockReset();
    cache = new Map();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizar(versao: number) {
    await act(async () => {
      raiz.render(
        <ContextoDoCacheFinanceiro.Provider value={cache}>
          <AbaExtrato
            ativo
            intervalo={INTERVALO}
            hoje={HOJE}
            versao={versao}
            contas={[]}
            rotuloDoPeriodo="Outubro de 2026"
            abrirFolha={vi.fn()}
            aoNovoLancamento={vi.fn()}
          />
        </ContextoDoCacheFinanceiro.Provider>,
      );
    });
    await esperar();
  }

  const botao = (rotulo: string) =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => normalizar(b.textContent) === rotulo,
    );

  it("cache vazio ([]): falha na releitura esconde R$ 0,00 e o vazio, mostra erro e permite tentar de novo", async () => {
    rpcFalso
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce(FALHA_DE_REDE)
      .mockResolvedValueOnce({ data: [ENTRADA], error: null });

    await renderizar(0);
    expect(
      hospedeiro.querySelector('section[aria-label="Resultado do período"]'),
    ).not.toBeNull();
    expect(normalizar(hospedeiro.textContent)).toContain(
      "Nenhum lançamento no período",
    );
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();

    // Releitura falha sobre o cache vazio (`[]`).
    await renderizar(1);
    expect(
      hospedeiro.querySelector('section[aria-label="Resultado do período"]'),
    ).toBeNull();
    expect(normalizar(hospedeiro.textContent)).not.toContain("R$ 0,00");
    expect(normalizar(hospedeiro.textContent)).not.toContain(
      "Nenhum lançamento no período",
    );
    expect(hospedeiro.querySelector('[role="alert"]')).not.toBeNull();

    const tentar = botao("Tentar de novo");
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });
    await esperar();

    expect(rpcFalso).toHaveBeenCalledTimes(3);
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(normalizar(hospedeiro.textContent)).toContain("Venda no balcão");
    expect(normalizar(hospedeiro.textContent)).toContain("120,00");
  });

  it("filtro zerado sobre dado velho: falha na releitura mostra aviso de erro com tentar de novo junto do dado velho", async () => {
    rpcFalso
      .mockResolvedValueOnce({ data: [ENTRADA], error: null })
      .mockResolvedValueOnce(FALHA_DE_REDE)
      .mockResolvedValueOnce({ data: [ENTRADA, SAIDA], error: null });

    await renderizar(0);
    const filtroSaidas = botao("Saídas");
    expect(filtroSaidas).toBeDefined();
    await act(async () => {
      filtroSaidas?.click();
    });
    await esperar();

    expect(normalizar(hospedeiro.textContent)).toContain(
      "Nada com esse filtro",
    );
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();

    // Releitura falha com o filtro "Saídas" (0 linhas visíveis), mantendo os
    // totais velhos e o aviso de filtro junto do alerta de erro.
    await renderizar(1);
    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta).not.toBeNull();
    expect(normalizar(alerta?.textContent)).toContain("Dados anteriores");
    expect(normalizar(hospedeiro.textContent)).toContain(
      "Nada com esse filtro",
    );
    expect(
      normalizar(
        hospedeiro.querySelector('section[aria-label="Resultado do período"]')
          ?.textContent,
      ),
    ).toContain("120,00");

    const tentar = botao("Tentar de novo");
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });
    await esperar();

    expect(rpcFalso).toHaveBeenCalledTimes(3);
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(normalizar(hospedeiro.textContent)).toContain("Aluguel da loja");
  });
});
