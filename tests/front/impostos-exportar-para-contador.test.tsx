// @vitest-environment jsdom
//
// Impostos — "Exportar para o contador": mês e ano geram o CSV e baixam o arquivo;
// período sem nada NÃO baixa arquivo vazio (e diz por quê); erro de leitura NÃO baixa
// arquivo parcial e oferece "Tentar de novo". O componente não lê o banco: recebe
// `buscarLinhas` por prop. Fixtures inventadas (nenhum dado de loja).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { ExportarParaContador } from "@/components/admin/financeiro/impostos/ExportarParaContador";
import { lerLinhasParaOContador } from "@/hooks/useImpostos";
import type { ModoDoCsv } from "@/lib/fiscal/csv-do-contador";
import {
  escolherNaLista,
  opcoesDaLista,
  valorDaLista,
} from "./helpers/lista-de-escolha";

type Linhas = Parameters<typeof ExportarParaContador>[0] extends {
  buscarLinhas: (...args: never[]) => Promise<infer R>;
}
  ? R
  : never;

const AGORA = new Date("2026-10-15T15:00:00Z");
const CONTA = "conta-fixture";

const banco = vi.hoisted(() => ({
  rpc: vi.fn(),
  range: vi.fn(),
  cancelados: vi.fn(),
}));

vi.mock("@/lib/supabase", () => {
  const criarConsulta = (rangeFn: typeof banco.range) => {
    const consulta = {
      select: () => consulta,
      eq: () => consulta,
      neq: () => consulta,
      in: () => consulta,
      gt: () => consulta,
      not: () => consulta,
      gte: () => consulta,
      lte: () => consulta,
      order: () => consulta,
      range: rangeFn,
    };
    return consulta;
  };
  return {
    supabase: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: CONTA } } },
          error: null,
        }),
      },
      rpc: banco.rpc,
      from: (tabela: string) =>
        criarConsulta(
          tabela === "fin_lancamentos" ? banco.range : banco.cancelados,
        ),
    },
  };
});

const COM_VENDA: Linhas = {
  extrato: [
    {
      origem: "venda_online",
      tipo: "entrada",
      status: "realizado",
      valor: 150,
      data: "2026-10-05",
      descricao: "Pedido de teste",
    },
  ],
  guias: [],
};
const SEM_NADA: Linhas = { extrato: [], guias: [] };

let container: HTMLDivElement;
let root: Root;
let arquivosCriados: Blob[];
let cliquesNoLink: { download: string; href: string }[];

beforeEach(() => {
  arquivosCriados = [];
  cliquesNoLink = [];
  URL.createObjectURL = vi.fn((blob: Blob) => {
    arquivosCriados.push(blob);
    return "blob:fake";
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    cliquesNoLink.push({ download: this.download, href: this.href });
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  if (vi.isFakeTimers()) vi.clearAllTimers();
  vi.useRealTimers();
  localStorage.clear();
  vi.restoreAllMocks();
  banco.rpc.mockReset();
  banco.range.mockReset();
  banco.cancelados.mockReset();
});

async function montar(
  buscarLinhas: (p: { modo: ModoDoCsv; referencia: string }) => Promise<Linhas>,
) {
  await act(async () => {
    root.render(
      <ExportarParaContador buscarLinhas={buscarLinhas} agora={AGORA} />,
    );
  });
}

async function esperar() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function botao(texto: RegExp): HTMLButtonElement {
  const achado = [...container.querySelectorAll("button")].find((b) =>
    texto.test(b.textContent ?? ""),
  );
  if (!achado) throw new Error(`botão não achado: ${texto}`);
  return achado as HTMLButtonElement;
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await esperar();
}

/** O id da lista de escolha pelo rótulo que a lojista lê (o id vem de `useId`). */
function idDoCampo(rotulo: string): string {
  const label = [...container.querySelectorAll("label")].find(
    (l) => l.textContent === rotulo,
  );
  if (!label?.htmlFor) throw new Error(`campo não achado: ${rotulo}`);
  return label.htmlFor;
}

/**
 * Escolhe na lista como a lojista: toca no campo e toca na opção. Depois espera
 * a lista terminar de fechar: o foco volta ao campo numa tarefa seguinte
 * (`setTimeout` do Radix), e a lojista nunca toca no próximo botão antes disso.
 */
async function escolher(rotulo: string, valor: string) {
  const id = idDoCampo(rotulo);
  await act(async () => {
    escolherNaLista(id, valor);
  });
  await act(async () => {
    await new Promise((resolver) => setTimeout(resolver, 0));
  });
}

function lerBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(new Uint8Array(leitor.result as ArrayBuffer));
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsArrayBuffer(blob);
  });
}

const faixaDoAviso = () =>
  container.querySelector<HTMLElement>("[aria-live]")?.textContent ?? "";

describe("ExportarParaContador", () => {
  it("mês: busca o período mensal e baixa o CSV com o nome do gerador", async () => {
    const buscar = vi.fn(async () => COM_VENDA);
    await montar(buscar);
    await escolher("Mês", "10");
    await escolher("Ano", "2026");

    await clicar(botao(/Exportar mês/));

    expect(buscar).toHaveBeenCalledTimes(1);
    expect(buscar).toHaveBeenCalledWith({
      modo: "mensal",
      referencia: "2026-10",
    });
    expect(cliquesNoLink).toHaveLength(1);
    expect(cliquesNoLink[0].download).toMatch(
      /^impostos-mensal-2026-10-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.csv$/,
    );
    expect(arquivosCriados).toHaveLength(1);
    const bytes = await lerBlob(arquivosCriados[0]);
    // BOM + conteúdo do gerador (separador `;`, vírgula decimal).
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const texto = new TextDecoder().decode(bytes);
    expect(texto).toContain("Tipo;Data;Competência;Vencimento;Valor (R$)");
    expect(texto).toContain("Receita do dia;05/10/2026;;;150,00;");
    expect(faixaDoAviso()).toMatch(/baixado/i);
  });

  it("ano: busca o período anual e baixa o CSV anual", async () => {
    const buscar = vi.fn(async () => COM_VENDA);
    await montar(buscar);
    await escolher("Ano", "2026");

    await clicar(botao(/Exportar ano/));

    expect(buscar).toHaveBeenCalledWith({
      modo: "anual",
      referencia: "2026",
    });
    expect(cliquesNoLink).toHaveLength(1);
    expect(cliquesNoLink[0].download).toMatch(
      /^impostos-anual-2026-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.csv$/,
    );
  });

  it("período sem nada não baixa arquivo e diz por quê", async () => {
    await montar(vi.fn(async () => SEM_NADA));
    await clicar(botao(/Exportar mês/));

    expect(arquivosCriados).toHaveLength(0);
    expect(cliquesNoLink).toHaveLength(0);
    expect(faixaDoAviso()).toMatch(/nenhum arquivo foi baixado/i);
    expect(faixaDoAviso()).toMatch(/vendas, devoluções ou guias/i);
    expect(container.textContent).not.toMatch(/Tentar de novo/);
  });

  it("erro de leitura não baixa arquivo parcial e deixa tentar de novo", async () => {
    const buscar = vi
      .fn<() => Promise<Linhas>>()
      .mockRejectedValueOnce(new Error("rede caiu"))
      .mockResolvedValueOnce(COM_VENDA);
    await montar(buscar);
    await escolher("Mês", "10");
    await clicar(botao(/Exportar mês/));

    expect(arquivosCriados).toHaveLength(0);
    expect(cliquesNoLink).toHaveLength(0);
    expect(faixaDoAviso()).toMatch(/não deu para ler/i);
    expect(faixaDoAviso()).toMatch(/nenhum arquivo foi baixado/i);
    // O foco vai para a saída do erro (o botão que o corrige).
    expect(document.activeElement).toBe(botao(/Tentar de novo/));

    await clicar(botao(/Tentar de novo/));

    expect(buscar).toHaveBeenCalledTimes(2);
    expect(buscar).toHaveBeenLastCalledWith({
      modo: "mensal",
      referencia: "2026-10",
    });
    expect(cliquesNoLink).toHaveLength(1);
    expect(container.textContent).not.toMatch(/Tentar de novo/);
    // Com a saída do erro sumindo, o foco volta ao botão que originou o pedido.
    expect(document.activeElement).toBe(botao(/Exportar mês/));
  });

  it("mostra carregando no botão e ignora o segundo clique enquanto lê", async () => {
    let liberar: (linhas: Linhas) => void = () => {};
    const buscar = vi.fn(
      () =>
        new Promise<Linhas>((resolve) => {
          liberar = resolve;
        }),
    );
    await montar(buscar);
    botao(/Exportar mês/).focus();

    await clicar(botao(/Exportar mês/));

    expect(botao(/Gerando/).getAttribute("aria-busy")).toBe("true");
    expect(botao(/Exportar ano/).getAttribute("aria-disabled")).toBe("true");
    await clicar(botao(/Exportar ano/));
    await clicar(botao(/Gerando/));
    expect(buscar).toHaveBeenCalledTimes(1);
    // O foco não some quando o botão passa a "ocupado".
    expect(document.activeElement).toBe(botao(/Gerando/));

    await act(async () => {
      liberar(COM_VENDA);
    });
    await esperar();

    expect(cliquesNoLink).toHaveLength(1);
    expect(botao(/Exportar mês/).getAttribute("aria-busy")).toBeNull();
  });

  it.each(["extrato", "guias", "cancelamentos"])(
    "sem resposta de %s, sai de Gerando no prazo e permite baixar ao tentar de novo",
    async (origem) => {
      const semResposta = new Promise<never>(() => {});
      banco.rpc.mockResolvedValue({
        data: [{ id: "venda-fixture", ...COM_VENDA.extrato[0] }],
        error: null,
      });
      banco.range.mockResolvedValue({ data: [], count: 0, error: null });
      banco.cancelados.mockResolvedValue({ data: [], count: 0, error: null });
      const leitura =
        origem === "extrato"
          ? banco.rpc
          : origem === "guias"
            ? banco.range
            : banco.cancelados;
      leitura.mockReturnValueOnce(semResposta);
      await montar((periodo) => lerLinhasParaOContador(periodo, CONTA));

      vi.useFakeTimers();
      await clicar(botao(/Exportar mês/));
      expect(leitura).toHaveBeenCalledTimes(1);
      expect(botao(/Gerando/).getAttribute("aria-busy")).toBe("true");
      await act(async () => vi.advanceTimersByTimeAsync(20_000));

      expect(container.textContent).not.toMatch(/Gerando/);
      expect(cliquesNoLink).toHaveLength(0);
      await clicar(botao(/Tentar de novo/));
      expect(cliquesNoLink).toHaveLength(1);
    },
  );

  it("tela fechada antes da resposta não baixa nada", async () => {
    let liberar: (linhas: Linhas) => void = () => {};
    const buscar = vi.fn(
      () =>
        new Promise<Linhas>((resolve) => {
          liberar = resolve;
        }),
    );
    await montar(buscar);
    await clicar(botao(/Exportar mês/));

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      liberar(COM_VENDA);
    });
    await esperar();

    expect(cliquesNoLink).toHaveLength(0);
  });

  it("libera o endereço do arquivo depois do download", async () => {
    vi.useFakeTimers();
    try {
      await montar(vi.fn(async () => COM_VENDA));
      await clicar(botao(/Exportar mês/));
      expect(cliquesNoLink).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake");
    } finally {
      vi.useRealTimers();
    }
  });

  it('C.2 mês e ano são listas de escolha: "Março" e 2026 geram 2026-03', async () => {
    const buscar = vi.fn(async () => COM_VENDA);
    await montar(buscar);
    const idMes = idDoCampo("Mês");
    const idAno = idDoCampo("Ano");
    // Os dois campos são a lista nova, não o <select> nativo.
    for (const id of [idMes, idAno]) {
      const campo = document.getElementById(id);
      expect(campo?.tagName).toBe("BUTTON");
      expect(campo?.getAttribute("aria-haspopup")).toBe("listbox");
    }
    expect(container.querySelector("select")).toBeNull();
    // O padrão continua sendo o mês e o ano de hoje (outubro de 2026).
    expect(valorDaLista(idMes)).toBe("10");
    expect(valorDaLista(idAno)).toBe("2026");

    // A lojista lê "Março" na lista; é por esse rótulo que ela escolhe.
    const marco = opcoesDaLista(idMes).find((o) => o.rotulo === "Março");
    expect(marco?.valor).toBe("03");
    await escolher("Mês", marco?.valor ?? "");
    await escolher("Ano", "2026");
    expect(valorDaLista(idMes)).toBe("03");
    // O campo fechado mostra o mês escolhido.
    expect(document.getElementById(idMes)?.textContent).toContain("Março");

    await clicar(botao(/Exportar mês/));

    expect(buscar).toHaveBeenCalledTimes(1);
    expect(buscar).toHaveBeenCalledWith({
      modo: "mensal",
      referencia: "2026-03",
    });
  });

  it("borda: escolher o MESMO mês não muda nada e trocar só o ano mantém o mês", async () => {
    const buscar = vi.fn(async () => COM_VENDA);
    await montar(buscar);
    await escolher("Mês", "10");
    await escolher("Ano", "2024");
    expect(valorDaLista(idDoCampo("Mês"))).toBe("10");
    await clicar(botao(/Exportar mês/));
    expect(buscar).toHaveBeenLastCalledWith({
      modo: "mensal",
      referencia: "2024-10",
    });
    // Ano fora da janela (atual e os 5 anteriores) não existe na lista.
    expect(() => escolherNaLista(idDoCampo("Ano"), "2020")).toThrowError(
      /Não há a opção "2020"/,
    );
  });

  it("a região que o leitor de tela escuta já existe antes de qualquer aviso", async () => {
    await montar(vi.fn(async () => COM_VENDA));
    expect(container.querySelector("[aria-live]")).not.toBeNull();
  });
});
