// @vitest-environment jsdom
//
// Financeiro — aba "Caixa", pela tela inteira: caixa fechado → "Abrir caixa"
// com o dinheiro contado (vai para a conta de sistema Caixa da loja) →
// esperado ao vivo → "Fechar caixa" com a prévia esperado × contado ×
// diferença → resultado do servidor. Também a costura com o roteador: folha
// aberta liga o Voltar do celular (`onSetBackOverride`) e o aviso de
// alterações não salvas (`onSetDirty`).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso, servidor } = vi.hoisted(() => ({
  rpcFalso: vi.fn(),
  servidor: {
    caixa: null as Record<string, unknown> | null,
    contas: null as Record<string, unknown>[] | null,
    falhasAbertura: [] as unknown[],
    falhasMovimento: [] as unknown[],
    falhasFechamento: [] as unknown[],
    falhasLeituraCaixa: [] as unknown[],
    historico: [] as Record<string, unknown>[],
    falhasLeituraHistorico: [] as unknown[],
    leituraHistoricoEmVoo: null as Promise<void> | null,
    statusMovimento: "realizado",
    replay: false,
    autorId: "autor-1" as string | null,
    emVoo: null as Promise<void> | null,
  },
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: servidor.autorId ? { id: servidor.autorId } : null }),
}));
// O gráfico (recharts) não é assunto deste arquivo.
vi.mock("@/components/admin/financeiro/FluxoDeCaixaGrafico", () => ({
  FluxoDeCaixaGrafico: () => null,
}));

import { toast } from "sonner";

import { CONTA_BANCARIA, CONTA_CAIXA_DA_LOJA } from "@/types/financeiro";
import { AdminFinanceiroView } from "@/views/admin/AdminFinanceiroView";
import {
  escolherNaLista,
  opcoesDaLista,
  valorDaLista,
} from "./helpers/lista-de-escolha";

// O aviso de "confira antes de tentar de novo" fica 15 s na tela: o padrão
// (4 s) sumia antes de a lojista terminar de ler (caça 28/11, M5).
const DURACAO_DO_AVISO = { duration: 15_000 };
const AGORA = new Date("2026-09-26T18:00:00Z");

const CONTAS = [
  {
    id: CONTA_CAIXA_DA_LOJA,
    nome: "Caixa da loja",
    tipo: "caixa",
    saldo_inicial: 0,
    saldo_inicial_em: "2026-01-01",
    ativa: true,
    ordem: 1,
    sistema: true,
    saldo: 150,
  },
  {
    id: CONTA_BANCARIA,
    nome: "Conta bancária",
    tipo: "banco",
    saldo_inicial: 0,
    saldo_inicial_em: "2026-01-01",
    ativa: true,
    ordem: 2,
    sistema: true,
    saldo: 5000,
  },
];

// Terceira conta ativa: permite trocar o destino da sangria sem voltar ao banco.
const COFRE = {
  ...CONTAS[1],
  id: "f1000000-0000-4000-8000-0000000000aa",
  nome: "Cofre da loja",
  tipo: "outro",
  ordem: 3,
  sistema: false,
  saldo: 0,
};

const RESUMO = {
  periodo: { inicio: "2026-09-01", fim: "2026-09-30" },
  saldo_total: 5150,
  contas: [],
  entradas: 0,
  saidas: 0,
  resultado: 0,
  a_receber: null,
  a_pagar: null,
  por_forma: [],
  por_canal: { online: 0, presencial: 0 },
  serie: [],
  caixa_aberto: null,
};

const CAIXA_ABERTO = {
  id: "sessao-1",
  conta_id: CONTA_CAIXA_DA_LOJA,
  conta_nome: "Caixa da loja",
  aberto_em: "2026-09-26T12:00:00Z",
  valor_abertura: 150,
  vendas_dinheiro: 330.5,
  devolucoes_dinheiro: 0,
  entradas_manuais: 0,
  saidas_manuais: 0,
  esperado: 480.5,
  movimentos: [],
};

rpcFalso.mockImplementation(async (nome: string) => {
  switch (nome) {
    case "fin_contas_listar":
      return { data: servidor.contas ?? CONTAS, error: null };
    case "fin_categorias_listar":
      return { data: [], error: null };
    case "fin_resumo":
      return { data: RESUMO, error: null };
    case "fin_caixa_atual":
      return {
        data: servidor.caixa,
        error: servidor.falhasLeituraCaixa.shift() ?? null,
      };
    case "fin_caixa_historico":
      await servidor.leituraHistoricoEmVoo;
      return {
        data: servidor.historico,
        error: servidor.falhasLeituraHistorico.shift() ?? null,
      };
    case "fin_caixa_abrir": {
      await servidor.emVoo;
      // Outro aparelho abriu antes: o banco recusa e o caixa JÁ está aberto.
      servidor.caixa = CAIXA_ABERTO;
      const error = servidor.falhasAbertura.shift() ?? null;
      return { data: error ? null : { id: "sessao-1" }, error };
    }
    case "fin_caixa_movimentar_com_chave": {
      await servidor.emVoo;
      const error = servidor.falhasMovimento.shift() ?? null;
      return {
        data: error
          ? null
          : {
              id: "movimento-1",
              replay: servidor.replay,
              status: servidor.statusMovimento,
            },
        error,
      };
    }
    case "fin_caixa_fechar_sessao": {
      await servidor.emVoo;
      const error = servidor.falhasFechamento.shift();
      if (error) return { data: null, error };
      // Replay = o banco achou o MESMO fechamento já feito: nada muda lá.
      if (!servidor.replay) servidor.caixa = null;
      return {
        data: {
          id: "sessao-1",
          esperado: 480.5,
          contado: 470,
          diferenca: -10.5,
          replay: servidor.replay,
        },
        error: null,
      };
    }
    default:
      return { data: null, error: null };
  }
});

// O caixa de HOJE, aberto no celular depois que o de ontem (sessao-1) fechou.
const CAIXA_DE_HOJE = {
  ...CAIXA_ABERTO,
  id: "sessao-2",
  aberto_em: "2026-09-26T11:00:00Z",
  valor_abertura: 200,
  vendas_dinheiro: 799.9,
  esperado: 999.9,
};

// `fin_caixa_historico`: o de ontem fechado às 19:02 (São Paulo) com R$ 470,00.
const HISTORICO_DE_ONTEM = {
  id: "sessao-1",
  conta_nome: "Caixa da loja",
  aberto_em: "2026-09-25T12:00:00Z",
  fechado_em: "2026-09-25T22:02:00Z",
  valor_abertura: 150,
  esperado: 480.5,
  contado: 470,
  diferenca: -10.5,
  status: "fechado",
};

const normalizar = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ");

function folha(): HTMLElement | null {
  return document.querySelector('[data-slot="sheet-content"]');
}

function botaoEm(raiz: ParentNode, rotulo: string): HTMLButtonElement {
  const achado = [...raiz.querySelectorAll("button")].find(
    (b) => normalizar(b.textContent).trim() === rotulo,
  );
  if (!achado) throw new Error(`botão "${rotulo}" não existe`);
  return achado as HTMLButtonElement;
}

// O X do topo é o único botão de fechar da folha (o rodapé leva só a ação).
function botaoX(raiz: ParentNode): HTMLButtonElement {
  const el = raiz.querySelector<HTMLButtonElement>('[aria-label="Fechar"]');
  if (!el) throw new Error("botão X da folha não existe");
  return el;
}

async function esperar() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await esperar();
}

// Fechar uma folha com algo escrito pergunta antes: aqui a lojista descarta.
async function fecharDescartando() {
  await clicar(botaoX(folha() as HTMLElement));
  const pergunta = document.querySelector<HTMLElement>('[role="alertdialog"]');
  if (!pergunta) throw new Error("a pergunta de descartar não apareceu");
  await clicar(botaoEm(pergunta, "Descartar"));
}

async function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

describe("Financeiro — abrir e fechar o caixa", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onSetDirty: Mock<(dirty: boolean) => void>;
  let onSetBackOverride: Mock<(fn: (() => void) | null) => void>;

  // Ao fechar, a entrada de histórico da folha é devolvida com `history.back()` e o
  // desvio do Voltar vira um de USO ÚNICO (só engole o popstate dessa devolução);
  // quando o popstate chega, ele se desfaz e o Voltar volta a ser de ninguém.
  async function desvioDeUsoUnicoSeDesfaz() {
    const desvio = onSetBackOverride.mock.calls.at(-1)?.[0];
    expect(desvio).toBeTypeOf("function");
    await act(async () => (desvio as unknown as () => () => void)()());
    expect(onSetBackOverride).toHaveBeenLastCalledWith(null);
  }

  const guardado = new Map<string, string>();
  let armazenamento: Storage;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AGORA);
    guardado.clear();
    armazenamento = {
      getItem: vi.fn((chave: string) => guardado.get(chave) ?? null),
      setItem: vi.fn((chave: string, valor: string) => {
        guardado.set(chave, valor);
      }),
      removeItem: vi.fn((chave: string) => {
        guardado.delete(chave);
      }),
      key: vi.fn((indice: number) => [...guardado.keys()].at(indice) ?? null),
      get length() {
        return guardado.size;
      },
      clear: vi.fn(() => guardado.clear()),
    };
    vi.stubGlobal("localStorage", armazenamento);
    // O pedido de fechamento lembrado fica na aba: cada teste começa sem ele.
    sessionStorage.clear();
    servidor.caixa = null;
    servidor.contas = null;
    servidor.falhasAbertura = [];
    servidor.falhasMovimento = [];
    servidor.falhasFechamento = [];
    servidor.falhasLeituraCaixa = [];
    servidor.historico = [];
    servidor.falhasLeituraHistorico = [];
    servidor.leituraHistoricoEmVoo = null;
    servidor.statusMovimento = "realizado";
    servidor.replay = false;
    servidor.autorId = "autor-1";
    servidor.emVoo = null;
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.success).mockClear();
    rpcFalso.mockClear();
    onSetDirty = vi.fn<(dirty: boolean) => void>();
    onSetBackOverride = vi.fn<(fn: (() => void) | null) => void>();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await montar();
  });

  async function montar(raizDaAba = raiz, hospedeiroDaAba = hospedeiro) {
    await act(async () => {
      raizDaAba.render(
        <AdminFinanceiroView
          onNavigate={vi.fn()}
          active
          onSetDirty={onSetDirty}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await esperar();
    const aba = [...hospedeiroDaAba.querySelectorAll('[role="tab"]')].find(
      (t) => t.textContent === "Caixa",
    ) as HTMLElement;
    await act(async () => {
      aba.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await esperar();
  }

  async function remontar() {
    await act(async () => raiz.unmount());
    raiz = createRoot(hospedeiro);
    await montar();
  }

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("explica o estorno externo em dinheiro sem descontar novamente do esperado", async () => {
    servidor.caixa = {
      ...CAIXA_ABERTO,
      valor_abertura: 100,
      vendas_dinheiro: 200,
      estornos_externos_dinheiro: 200,
      esperado: 100,
    };
    await remontar();
    const composicao = hospedeiro.querySelector("#fin-composicao-do-caixa");
    expect(normalizar(composicao?.textContent)).toContain(
      "Estornos em dinheiro−R$ 200,00",
    );
    expect(normalizar(composicao?.textContent)).toContain("EsperadoR$ 100,00");
  });

  it.each([
    { entra: false, tipo: "entrada", sinal: "−", cor: "text-red-400" },
    { entra: true, tipo: "saida", sinal: "+", cor: "text-emerald-400" },
    { entra: undefined, tipo: "saida", sinal: "−", cor: "text-red-400" },
    { entra: undefined, tipo: "entrada", sinal: "+", cor: "text-emerald-400" },
  ])(
    "movimento respeita entra=$entra e mantém fallback tipo=$tipo",
    async ({ entra, tipo, sinal, cor }) => {
      servidor.caixa = {
        ...CAIXA_ABERTO,
        movimentos: [
          {
            id: "transferencia-1",
            tipo,
            entra,
            origem: "manual",
            descricao: "Transferência entre contas",
            valor: 100,
          },
        ],
      };
      await remontar();
      const movimento = [...hospedeiro.querySelectorAll("li")].find((el) =>
        el.textContent?.includes("Transferência entre contas"),
      );
      expect(normalizar(movimento?.textContent)).toContain(`${sinal}R$ 100,00`);
      // Desenho de 22/10/2026: o movimento é texto + valor com sinal na cor do
      // significado (sem o ícone redondo de antes); o sinal vem escrito.
      expect(movimento?.querySelector(`span.${cor}`)).not.toBeNull();
      expect(movimento?.querySelector("svg")).toBeNull();
    },
  );

  it.each([true, false])(
    "abre somente a conta de sistema mesmo com caixa personalizado (sistema listado: %s)",
    async (comSistema) => {
      const personalizadas = [
        {
          ...CONTAS[0],
          id: "f1000000-0000-4000-8000-000000000099",
          nome: "Caixa reserva",
          sistema: false,
        },
        ...(comSistema ? CONTAS : []),
      ];
      servidor.contas = personalizadas;
      await remontar();
      await clicar(botaoEm(hospedeiro, "Abrir caixa"));
      const abertura = folha() as HTMLElement;
      expect(abertura.querySelector("#fin-caixa-conta")).toBeNull();
      expect(abertura.textContent).not.toContain("Caixa reserva");
      await digitar("fin-caixa-abertura", "15000");
      await clicar(botaoEm(abertura, "Abrir caixa"));
      expect(rpcFalso).toHaveBeenCalledWith("fin_caixa_abrir", {
        p_valor_abertura: 150,
        p_conta_id: CONTA_CAIXA_DA_LOJA,
      });
    },
  );

  it("abre com o contado na conta Caixa da loja e fecha mostrando a quebra", async () => {
    expect(normalizar(hospedeiro.textContent)).toContain("Caixa fechado");

    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    const folhaAbrir = folha();
    expect(folhaAbrir).not.toBeNull();
    // Folha aberta: o Voltar do celular passa a fechar a folha.
    expect(typeof onSetBackOverride.mock.calls.at(-1)?.[0]).toBe("function");

    await digitar("fin-caixa-abertura", "15000");
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    await clicar(botaoEm(folhaAbrir as HTMLElement, "Abrir caixa"));

    expect(rpcFalso).toHaveBeenCalledWith("fin_caixa_abrir", {
      p_valor_abertura: 150,
      p_conta_id: CONTA_CAIXA_DA_LOJA,
    });
    expect(folha()).toBeNull();
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
    await desvioDeUsoUnicoSeDesfaz();

    // Depois da escrita a tela busca de novo: agora o caixa está aberto.
    const aberto = normalizar(hospedeiro.textContent);
    expect(aberto).toContain("Esperado na gaveta agora");
    expect(aberto).toContain("R$ 480,50");
    expect(aberto).toContain("+R$ 330,50");

    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    const folhaFechar = folha() as HTMLElement;
    expect(normalizar(folhaFechar.textContent)).toContain("Quebra de caixa");

    await digitar("fin-caixa-contado", "47000");
    const previa = normalizar(folhaFechar.textContent);
    expect(previa).toMatch(/Contado ?R\$ 470,00/);
    expect(previa).toMatch(/Quebra ?−R\$ 10,50/);
    const quebra = [...folhaFechar.querySelectorAll("dt")].find(
      (el) => el.textContent === "Quebra",
    );
    expect(quebra?.nextElementSibling?.classList.contains("text-red-400")).toBe(
      true,
    );
    expect(quebra?.parentElement?.className).not.toMatch(/bg-red-|border-red-/);

    await confirmarFechamentoComDiferenca();

    expect(rpcFalso).toHaveBeenCalledWith("fin_caixa_fechar_sessao", {
      p_sessao_id: CAIXA_ABERTO.id,
      p_valor_contado: 470,
      p_observacao: undefined,
    });
    const resultado = normalizar(folha()?.textContent);
    expect(resultado).toContain("Fechamento registrado.");
    expect(resultado).toMatch(/Esperado ?R\$ 480,50/);
    expect(resultado).toMatch(/Quebra ?−R\$ 10,50/);
    // O resultado já não é formulário sujo, e a tela por baixo já sabe que fechou.
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
    expect(normalizar(hospedeiro.textContent)).toContain("Caixa fechado");

    await clicar(botaoEm(folha() as HTMLElement, "Concluir"));
    expect(folha()).toBeNull();
  });

  it("abrir caixa mostra o que o sistema tem e avisa da quebra antes de gravar", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    const abertura = folha() as HTMLElement;
    // Conta Caixa da loja do cenário: R$ 150,00 no sistema.
    expect(normalizar(abertura.textContent)).toContain(
      "O sistema tem na gaveta",
    );
    expect(normalizar(abertura.textContent)).toMatch(/R\$\s?150,00/);
    // Sem digitar nada, nada a avisar.
    expect(abertura.querySelector('[role="status"]')).toBeNull();

    await digitar("fin-caixa-abertura", "10000");
    const falta = normalizar(
      abertura.querySelector('[role="status"]')?.textContent,
    );
    expect(falta).toMatch(/Faltam R\$\s?50,00/);
    expect(falta).toContain("quebra de caixa");
    expect(rpcFalso).not.toHaveBeenCalledWith(
      "fin_caixa_abrir",
      expect.anything(),
    );

    await digitar("fin-caixa-abertura", "20000");
    const sobra = normalizar(
      abertura.querySelector('[role="status"]')?.textContent,
    );
    expect(sobra).toMatch(/Sobram R\$\s?50,00/);
    expect(sobra).not.toContain("quebra de caixa");

    await digitar("fin-caixa-abertura", "15000");
    expect(abertura.querySelector('[role="status"]')).toBeNull();
  });

  it("a falta na abertura manda registrar uma transferência (com o caixa fechado não há sangria)", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitar("fin-caixa-abertura", "10000");
    const aviso = normalizar(
      (folha() as HTMLElement).querySelector('[role="status"]')?.textContent,
    );
    expect(aviso).toContain("Faltam");
    expect(aviso).toContain("transferência do Caixa para essa conta");
    expect(aviso).toContain("Novo lançamento");
    expect(aviso).toContain("evita a quebra");
    expect(aviso).not.toMatch(/sangria|registrou a saída/i);
  });

  it("quando falta dinheiro, orienta lançar a saída antes de abrir sem oferecer atalho", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitar("fin-caixa-abertura", "10000");
    const abertura = folha() as HTMLElement;
    const aviso = normalizar(
      abertura.querySelector('[role="status"]')?.textContent,
    );

    expect(aviso).toMatch(
      /Se saiu dinheiro da gaveta antes de abrir[^.]*registre a saída em Novo lançamento/i,
    );
    expect(
      [...abertura.querySelectorAll("button")].some(
        (b) => b.textContent?.trim() === "Registrar essa saída",
      ),
    ).toBe(false);
  });

  it("sangria acima do esperado avisa e não promete que o registro passa nem que falha", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Sangria"));
    await digitar("fin-caixa-mov-valor", "50000");
    const texto = normalizar(folha()!.textContent);
    expect(texto).toContain("É mais do que o esperado na gaveta");
    expect(texto).toContain("só recusa se não houver o suficiente");
    expect(texto).not.toContain("não impede o registro");
    expect(texto).not.toContain("não registra uma sangria");
  });

  it("sangria acima do esperado da abertura da folha chega ao servidor (o saldo pode ter subido em outro aparelho)", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Sangria"));
    await digitar("fin-caixa-mov-valor", "50000");
    expect(botaoEm(folha() as HTMLElement, "Registrar sangria").disabled).toBe(
      false,
    );
    await digitar("fin-caixa-mov-descricao", "Depósito");
    await escolherConta(CONTA_BANCARIA);
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()).toHaveLength(1);
    expect(movimentos()[0]).toMatchObject({ p_valor: 500 });
  });

  it("a recusa do servidor por saldo aparece na folha, sem registrar nada", async () => {
    servidor.falhasMovimento.push({
      code: "22023",
      message:
        "A sangria (R$ 500.00) é maior que o dinheiro esperado no caixa (R$ 150.00).",
    });
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Sangria"));
    await digitar("fin-caixa-mov-valor", "50000");
    await escolherConta(CONTA_BANCARIA);
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(normalizar(folha()?.textContent)).toContain(
      "A sangria (R$ 500,00) é maior que o dinheiro esperado no caixa (R$ 150,00).",
    );
    expect(vi.mocked(toast.success)).not.toHaveBeenCalledWith(
      "Sangria registrada.",
    );
    expect(folha()).not.toBeNull();
  });

  it("aviso de sangria acima do esperado usa âmbar sem bloco pintado", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Sangria"));
    await digitar("fin-caixa-mov-valor", "50000");
    const aviso = [...folha()!.querySelectorAll("p")].find((el) =>
      el.textContent?.includes("É mais do que o esperado"),
    )!;
    expect.soft(aviso.classList.contains("text-amber-400")).toBe(true);
    expect.soft(aviso.className).not.toMatch(/bg-orange-|border-orange-/);
  });

  it.each([
    { valor: "49050", rotulo: "Sobra", cor: "text-amber-400" },
    { valor: "48050", rotulo: "Bateu", cor: "text-zinc-400" },
  ])("prévia $rotulo usa $cor", async ({ valor, rotulo, cor }) => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", valor);
    const dt = [...folha()!.querySelectorAll("dt")].find(
      (el) => el.textContent === rotulo,
    )!;
    expect(dt.nextElementSibling?.classList.contains(cor)).toBe(true);
  });

  it("a observação do fechamento guarda o espaço do rótulo flutuante no topo", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    const campo = document.getElementById("fin-caixa-observacao");
    // `py-2` depois de `pt-7` faz o tailwind-merge descartar o `pt-7`, e o
    // texto digitado sobe para baixo do rótulo absoluto.
    expect(campo?.className).toMatch(/(^|\s)pt-7(\s|$)/);
    expect(campo?.className).not.toMatch(/(^|\s)py-2(\s|$)/);
  });

  // Contado ≠ esperado: o 1º toque só arma o aviso e o 2º, depois da trava de
  // 700 ms, fecha. O relógio já é falso desde o `beforeEach` (Date em AGORA);
  // avançá-lo basta para vencer a trava — não se reinstala nem se desinstala
  // o relógio aqui, para a data do teste não voltar à real no meio do caso.
  async function confirmarFechamentoComDiferenca(
    rotuloFinal = "Fechar com falta de R$ 10,50",
  ) {
    const painel = folha() as HTMLElement;
    await clicar(botaoEm(painel, "Fechar caixa"));
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    await clicar(botaoEm(painel, rotuloFinal));
  }

  async function abrirSessao() {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitar("fin-caixa-abertura", "15000");
    await clicar(botaoEm(folha() as HTMLElement, "Abrir caixa"));
  }

  async function prepararMovimento(movimento = "Sangria") {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, movimento));
    await digitar("fin-caixa-mov-valor", "5000");
    await digitar("fin-caixa-mov-descricao", "  Guardar no cofre  ");
    await escolherConta(CONTA_BANCARIA);
  }

  // A conta é a lista de escolha do painel: tocar no campo e na opção.
  async function escolherConta(id: string) {
    await act(async () => escolherNaLista("fin-caixa-mov-conta", id));
  }

  function movimentos() {
    return rpcFalso.mock.calls
      .filter(([nome]) => nome === "fin_caixa_movimentar_com_chave")
      .map(([, args]) => args);
  }

  function semRpcAntiga() {
    expect(
      rpcFalso.mock.calls.some(
        ([nome]) =>
          nome === "fin_caixa_movimentar" || nome === "fin_caixa_fechar",
      ),
    ).toBe(false);
  }

  it.each(["Sangria", "Suprimento"])(
    "envia sessão exibida e UUID v4 na %s",
    async (movimento) => {
      await prepararMovimento(movimento);
      await clicar(
        botaoEm(folha() as HTMLElement, `Registrar ${movimento.toLowerCase()}`),
      );
      expect(movimentos()).toEqual([
        {
          p_sessao_id: CAIXA_ABERTO.id,
          p_chave: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
          ),
          p_tipo: movimento.toLowerCase(),
          p_valor: 50,
          p_descricao: "Guardar no cofre",
          p_conta_contrapartida: CONTA_BANCARIA,
        },
      ]);
      semRpcAntiga();
      expect(folha()).toBeNull();
    },
  );

  describe("conta de destino da sangria e do suprimento é obrigatória", () => {
    const CAMPO = "fin-caixa-mov-conta";

    function campo() {
      return document.getElementById(CAMPO) as HTMLButtonElement;
    }

    /** O que o campo fechado mostra (a conta escolhida ou o placeholder). */
    function textoDoCampo() {
      return normalizar(document.getElementById(`${CAMPO}-valor`)?.textContent);
    }

    function valores() {
      let lidas: ReturnType<typeof opcoesDaLista> = [];
      act(() => {
        lidas = opcoesDaLista(CAMPO);
      });
      return lidas.map((o) => o.valor);
    }

    async function abrirMovimento(movimento: string) {
      await abrirSessao();
      await clicar(botaoEm(hospedeiro, movimento));
    }

    it.each([
      { movimento: "Sangria", rotulo: "Para onde foi" },
      { movimento: "Suprimento", rotulo: "De onde veio" },
    ])(
      "$movimento: sem opção vazia, rótulo sem 'opcional' e Conta bancária já marcada",
      async ({ movimento, rotulo }) => {
        await abrirMovimento(movimento);
        const texto = normalizar(folha()?.textContent);
        expect(texto).toContain(rotulo);
        expect(texto).not.toContain("opcional");
        expect(texto).not.toContain("Nenhuma conta da loja");
        expect(valorDaLista(CAMPO)).toBe(CONTA_BANCARIA);
        expect(textoDoCampo()).toBe("Conta bancária");
        expect(valores()).not.toContain("");
        expect(valores()).toEqual([CONTA_BANCARIA]);
      },
    );

    it.each(["Sangria", "Suprimento"])(
      "%s sem mexer no destino envia a Conta bancária ao servidor",
      async (movimento) => {
        await abrirMovimento(movimento);
        await digitar("fin-caixa-mov-valor", "5000");
        await clicar(
          botaoEm(
            folha() as HTMLElement,
            `Registrar ${movimento.toLowerCase()}`,
          ),
        );
        expect(movimentos()).toHaveLength(1);
        expect(movimentos()[0].p_conta_contrapartida).toBe(CONTA_BANCARIA);
      },
    );

    it("o comprovante sempre diz o nome da conta de contrapartida", async () => {
      await abrirMovimento("Sangria");
      await digitar("fin-caixa-mov-valor", "5000");
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(1);
      const texto = normalizar(document.body.textContent);
      expect(texto).toContain("Contrapartida");
      expect(texto).toContain("Conta bancária");
      expect(texto).not.toContain("Nenhuma conta da loja");
    });

    it("a folha não nasce suja só porque o destino já vem marcado", async () => {
      servidor.contas = [...CONTAS, COFRE];
      await remontar();
      await abrirSessao();
      onSetDirty.mockClear();
      await clicar(botaoEm(hospedeiro, "Sangria"));
      expect(valorDaLista(CAMPO)).toBe(CONTA_BANCARIA);
      expect(onSetDirty).not.toHaveBeenCalledWith(true);
      await escolherConta(COFRE.id);
      expect(onSetDirty).toHaveBeenLastCalledWith(true);
      await escolherConta(CONTA_BANCARIA);
      expect(onSetDirty).toHaveBeenLastCalledWith(false);
      await digitar("fin-caixa-mov-valor", "5000");
      expect(onSetDirty).toHaveBeenLastCalledWith(true);
    });

    it("sem nenhuma outra conta ativa avisa e não deixa registrar", async () => {
      servidor.contas = [CONTAS[0], { ...CONTAS[1], ativa: false }];
      await remontar();
      await abrirMovimento("Sangria");
      vi.mocked(toast.success).mockClear();
      await digitar("fin-caixa-mov-valor", "5000");
      expect(normalizar(folha()?.textContent)).toContain(
        "Não há outra conta ativa",
      );
      // Nada para escolher: o campo diz isso e não abre uma lista vazia.
      expect(textoDoCampo()).toBe("Nenhuma outra conta ativa");
      expect(campo().disabled).toBe(true);
      expect(campo().getAttribute("aria-invalid")).toBe("true");
      const registrar = botaoEm(folha() as HTMLElement, "Registrar sangria");
      expect(registrar.disabled).toBe(true);
      await clicar(registrar);
      expect(movimentos()).toHaveLength(0);
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("lista de contas que não chegou não vira o aviso falso de falta de conta", async () => {
      servidor.contas = [];
      await remontar();
      await abrirMovimento("Sangria");
      await digitar("fin-caixa-mov-valor", "5000");
      const texto = normalizar(folha()?.textContent);
      expect(texto).toContain("As contas ainda não carregaram");
      expect(texto).not.toContain("Não há outra conta ativa");
      // A lista não chegou: não afirma que falta conta.
      expect(textoDoCampo()).toBe("Escolha uma conta");
      const registrar = botaoEm(folha() as HTMLElement, "Registrar sangria");
      expect(registrar.disabled).toBe(true);
      await clicar(registrar);
      expect(movimentos()).toHaveLength(0);
    });

    it("sem a Conta bancária ativa nada vem marcado e escolher a conta é obrigatório", async () => {
      servidor.contas = [CONTAS[0], { ...CONTAS[1], ativa: false }, COFRE];
      await remontar();
      await abrirMovimento("Sangria");
      await digitar("fin-caixa-mov-valor", "5000");
      expect(valorDaLista(CAMPO)).toBe("");
      expect(textoDoCampo()).toBe("Escolha uma conta");
      // O placeholder não é opção: não dá para "escolher" o vazio.
      expect(valores()).not.toContain("");
      expect(valores()).toContain(COFRE.id);
      expect(campo().getAttribute("aria-invalid")).toBeNull();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(0);
      expect(normalizar(folha()?.textContent)).toContain(
        "Escolha a conta de destino",
      );
      // O erro é do campo: borda, `aria-invalid` e a mensagem ligada a ele.
      expect(campo().getAttribute("aria-invalid")).toBe("true");
      expect(campo().getAttribute("aria-describedby")).toBe(`${CAMPO}-erro`);
      expect(
        normalizar(document.getElementById(`${CAMPO}-erro`)?.textContent),
      ).toBe("Escolha a conta de destino.");
      await escolherConta(COFRE.id);
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(1);
      expect(movimentos()[0].p_conta_contrapartida).toBe(COFRE.id);
    });
  });

  it("resposta perdida e retry preservam chave e todos os dados congelados", async () => {
    servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()).toHaveLength(1);
    const primeira = { ...movimentos()[0] };
    expect(normalizar(folha()?.textContent)).toContain("Confira a conexão");
    // Sem recarga: o ID pertence ao estado da folha que já estava aberta.
    servidor.replay = true;
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()).toEqual([primeira, primeira]);
    expect(primeira.p_sessao_id).toBe("sessao-1");
    semRpcAntiga();
  });

  it.each(["valor", "descricao", "conta", "editar e voltar"])(
    "edição de %s depois da falha conserva a identidade da intenção",
    async (campo) => {
      servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
      if (campo === "conta") {
        servidor.contas = [...CONTAS, COFRE];
        await remontar();
      }
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(1);
      const primeira = { ...movimentos()[0] };
      if (campo === "valor") await digitar("fin-caixa-mov-valor", "6000");
      if (campo === "descricao")
        await digitar("fin-caixa-mov-descricao", "Outro destino");
      if (campo === "conta") await escolherConta(COFRE.id);
      if (campo === "editar e voltar") {
        await digitar("fin-caixa-mov-descricao", "Outro destino");
        await digitar("fin-caixa-mov-descricao", "  Guardar no cofre  ");
      }
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(2);
      expect(movimentos()[1].p_chave).toBe(primeira.p_chave);
      expect(movimentos()[1]).toMatchObject({
        p_sessao_id: primeira.p_sessao_id,
        p_tipo: primeira.p_tipo,
        p_valor: campo === "valor" ? 60 : 50,
        p_descricao:
          campo === "descricao" ? "Outro destino" : "Guardar no cofre",
        p_conta_contrapartida: campo === "conta" ? COFRE.id : CONTA_BANCARIA,
      });
    },
  );

  it("divergência reconcilia: avisa, recarrega o original, fecha e apaga a chave sem reenviar", async () => {
    servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    const primeira = { ...movimentos()[0] };
    servidor.falhasMovimento.push({
      code: "22023",
      details: "tentativa_divergente",
      message: "conflito técnico",
    });
    servidor.caixa = {
      ...CAIXA_ABERTO,
      movimentos: [
        {
          id: "original-1",
          tipo: "sangria",
          valor: 50,
          descricao: "Original do servidor",
        },
      ],
    };
    const leiturasAntes = rpcFalso.mock.calls.filter(
      ([nome]) => nome === "fin_caixa_atual",
    ).length;
    await digitar("fin-caixa-mov-valor", "6000");
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()).toHaveLength(2);
    expect(movimentos()[1].p_chave).toBe(primeira.p_chave);
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("Confira o histórico antes de tentar de novo"),
      DURACAO_DO_AVISO,
    );
    expect(folha()).toBeNull();
    expect(guardado.size).toBe(0);
    expect(
      rpcFalso.mock.calls.filter(([nome]) => nome === "fin_caixa_atual").length,
    ).toBeGreaterThan(leiturasAntes);
    expect(normalizar(hospedeiro.textContent)).toContain(
      "Original do servidor",
    );
    await reabrirMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()[2].p_chave).not.toBe(primeira.p_chave);
    semRpcAntiga();
  });

  it.each([
    { code: "PGRST202", message: "Could not find the function" },
    { code: "42883", message: "function does not exist" },
    {
      message:
        "Could not find the function public.fin_caixa_movimentar_com_chave",
    },
  ])(
    "RPC ausente recusa sem fallback e preserva a tentativa (%j)",
    async (falha) => {
      servidor.falhasMovimento.push(falha);
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(1);
      expect(normalizar(folha()?.textContent)).toContain(
        "O Financeiro ainda não foi instalado no banco desta loja",
      );
      expect(vi.mocked(toast.success)).not.toHaveBeenCalledWith(
        "Sangria registrada.",
      );
      const primeira = { ...movimentos()[0] };
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toEqual([primeira, primeira]);
      semRpcAntiga();
    },
  );

  it("fechamento com RPC ausente preserva a sessão da folha sem usar a antiga", async () => {
    const falha = { code: "PGRST202", message: "Could not find the function" };
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.falhasFechamento.push(falha);
    await confirmarFechamentoComDiferenca();
    const texto = normalizar(folha()?.textContent);
    expect(texto).toContain("O Financeiro ainda não foi instalado");
    // A sessão é a capturada pela folha; não simulamos recarga neste caso.
    servidor.replay = true;
    await clicar(
      botaoEm(folha() as HTMLElement, "Fechar com falta de R$ 10,50"),
    );
    const chamadas = rpcFalso.mock.calls.filter(
      ([nome]) => nome === "fin_caixa_fechar_sessao",
    );
    expect(chamadas).toHaveLength(2);
    expect(chamadas[0][1]).toEqual({
      p_sessao_id: "sessao-1",
      p_valor_contado: 470,
      p_observacao: undefined,
    });
    expect(chamadas[1][1]).toEqual(chamadas[0][1]);
    expect(normalizar(folha()?.textContent)).toContain(
      "Fechamento registrado.",
    );
    semRpcAntiga();
  });

  // Tela velha: o computador ficou no caixa de ontem; no celular ela fechou esse
  // caixa (mesmo valor, sem observação) e abriu o de hoje. O banco devolve o
  // fechamento de ONTEM com replay; a tela não pode dizer "Caixa fechado".
  it("tela velha: replay de um caixa fechado em outro aparelho diz a verdade e mostra o caixa de agora", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.replay = true;
    servidor.caixa = CAIXA_DE_HOJE;
    servidor.historico = [
      {
        ...HISTORICO_DE_ONTEM,
        id: "sessao-2",
        aberto_em: CAIXA_DE_HOJE.aberto_em,
        fechado_em: null,
        status: "aberto",
      },
      HISTORICO_DE_ONTEM,
    ];
    vi.mocked(toast.success).mockClear();
    const leiturasAntes = rpcFalso.mock.calls.filter(
      ([nome]) => nome === "fin_caixa_atual",
    ).length;

    await confirmarFechamentoComDiferenca();

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain("Caixa já estava fechado");
    expect(texto).toContain(
      "Esse caixa já tinha sido fechado em 25/09 às 19:02 (R$ 470,00 contados).",
    );
    expect(texto).toContain("A tela estava desatualizada");
    expect(texto).toContain("Nada foi fechado agora.");
    expect(texto).toContain(
      "Há outro caixa aberto agora, e ele continua aberto.",
    );
    expect(toast.success).not.toHaveBeenCalledWith("Caixa fechado.");
    // A consulta do caixa foi relida (conferência + releitura da tela).
    expect(
      rpcFalso.mock.calls.filter(([nome]) => nome === "fin_caixa_atual").length,
    ).toBeGreaterThan(leiturasAntes + 1);
    expect(
      rpcFalso.mock.calls.filter(
        ([nome]) => nome === "fin_caixa_fechar_sessao",
      ),
    ).toHaveLength(1);

    await clicar(botaoEm(folha() as HTMLElement, "Concluir"));
    expect(folha()).toBeNull();
    const depois = normalizar(hospedeiro.textContent);
    expect(depois).toContain("Esperado na gaveta agora");
    // O esperado do caixa de HOJE (o de ontem segue só no histórico).
    expect(depois).toContain("R$ 999,90");
    semRpcAntiga();
  });

  // Tela velha + rede ruim: o 1º pedido desta folha perdeu a resposta e o 2º
  // volta com replay. "Esta folha já pediu" não basta: o caixa de hoje aberto
  // (outro id) prova que o fechamento não foi o desta folha.
  it("tela velha com a 1ª resposta perdida: o caixa de hoje aberto ainda vence a repetição", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.caixa = CAIXA_DE_HOJE;
    servidor.historico = [HISTORICO_DE_ONTEM];
    servidor.falhasFechamento.push(new TypeError("Failed to fetch"));
    await confirmarFechamentoComDiferenca();
    servidor.replay = true;
    vi.mocked(toast.success).mockClear();

    await clicar(
      botaoEm(folha() as HTMLElement, "Fechar com falta de R$ 10,50"),
    );

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain(
      "Há outro caixa aberto agora, e ele continua aberto.",
    );
    expect(toast.success).not.toHaveBeenCalledWith("Caixa fechado.");
  });

  it("tela velha sem caixa aberto agora: diz que já estava fechado, nunca 'registrado'", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.replay = true;
    servidor.caixa = null;
    servidor.historico = [HISTORICO_DE_ONTEM];
    vi.mocked(toast.success).mockClear();

    await confirmarFechamentoComDiferenca();

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain(
      "Esse caixa já tinha sido fechado em 25/09 às 19:02 (R$ 470,00 contados).",
    );
    expect(texto).toContain("Nenhum caixa está aberto agora.");
    expect(toast.success).not.toHaveBeenCalledWith("Caixa fechado.");
  });

  it("replay sem conseguir conferir o caixa de agora: não afirma fechamento e manda conferir", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.replay = true;
    servidor.caixa = CAIXA_DE_HOJE;
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    // A folha relê o caixa antes de fechar: essa leitura também falha.
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    vi.mocked(toast.success).mockClear();

    await confirmarFechamentoComDiferenca();

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain(
      "Esse caixa já tinha sido fechado (R$ 470,00 contados).",
    );
    expect(texto).toContain("Não deu para conferir o caixa de agora.");
    expect(texto).toContain("Caixa já estava fechado");
    expect(texto).not.toContain("Não deu para confirmar se foi agora ou antes");
    expect(toast.success).not.toHaveBeenCalledWith("Caixa fechado.");
  });

  it("replay com histórico sem resposta: o prazo solta a folha de fechamento", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.replay = true;
    servidor.caixa = null;
    servidor.leituraHistoricoEmVoo = new Promise<void>(() => {});
    vi.useFakeTimers();
    vi.setSystemTime(AGORA);

    const painel = folha() as HTMLElement;
    await confirmarFechamentoComDiferenca();
    expect(botaoX(painel).disabled).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_001);
    });
    const resultado = folha() as HTMLElement;
    expect(normalizar(resultado.textContent)).toContain(
      "Não deu para conferir o caixa de agora.",
    );
    expect(botaoEm(resultado, "Concluir").disabled).toBe(false);
  });

  // A 1ª resposta desta folha se perdeu, a 2ª volta com replay e a conferência
  // também cai: pode ter sido ela mesma, segundos antes, ou outro aparelho. A
  // folha não afirma nenhum dos dois lados.
  it("1ª resposta perdida + replay + conferência falhou: não afirma que já estava fechado", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.falhasFechamento.push(new TypeError("Failed to fetch"));
    await confirmarFechamentoComDiferenca();
    // O banco fechou na primeira; a resposta é que se perdeu.
    servidor.caixa = null;
    servidor.historico = [HISTORICO_DE_ONTEM];
    servidor.replay = true;
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    // A folha relê o caixa antes de fechar: essa leitura também falha.
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.info).mockClear();

    await clicar(
      botaoEm(folha() as HTMLElement, "Fechar com falta de R$ 10,50"),
    );

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).not.toContain("Caixa já estava fechado");
    expect(texto).not.toContain("Nada foi fechado agora.");
    expect(texto).not.toContain("já tinha sido fechado");
    expect(texto).not.toContain("A tela estava desatualizada");
    expect(texto).toContain(
      "O caixa está fechado (R$ 470,00 contados). Não deu para confirmar se foi agora ou antes. Confira o histórico.",
    );
    expect(toast.success).not.toHaveBeenCalledWith("Caixa fechado.");
    expect(toast.info).not.toHaveBeenCalledWith(
      "Esse caixa já estava fechado. A tela foi atualizada.",
    );
    expect(toast.info).toHaveBeenCalledWith(
      "O caixa está fechado. Não deu para confirmar se foi agora ou antes; confira o histórico.",
    );
    expect(
      rpcFalso.mock.calls.filter(
        ([nome]) => nome === "fin_caixa_fechar_sessao",
      ),
    ).toHaveLength(2);
  });

  // Repetição legítima: a rede caiu no fechamento de AGORA (o banco gravou, a
  // resposta não chegou) e ela toca de novo na mesma folha. Continua igual.
  it("queda de rede no fechamento de agora: o replay da mesma folha continua 'Fechamento registrado'", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.falhasFechamento.push(new TypeError("Failed to fetch"));
    await confirmarFechamentoComDiferenca();
    expect(normalizar(folha()?.textContent)).not.toContain(
      "Fechamento registrado.",
    );
    // O banco fechou na primeira; a resposta é que se perdeu.
    servidor.caixa = null;
    servidor.historico = [
      { ...HISTORICO_DE_ONTEM, fechado_em: new Date().toISOString() },
    ];
    servidor.replay = true;
    vi.mocked(toast.success).mockClear();

    await clicar(
      botaoEm(folha() as HTMLElement, "Fechar com falta de R$ 10,50"),
    );

    const texto = normalizar(folha()?.textContent);
    expect(texto).toContain("Fechamento registrado.");
    expect(texto).not.toContain("já tinha sido fechado");
    expect(toast.success).toHaveBeenCalledWith("Caixa fechado.");
  });

  // A resposta do fechamento se perdeu, ela fechou a folha, abriu de novo e
  // mandou o MESMO valor. O banco devolve o fechamento com replay, mas foi o
  // pedido dela, segundos antes, neste aparelho: "Caixa fechado", com a quebra.
  async function fecharPerdendoResposta() {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.falhasFechamento.push(new TypeError("Failed to fetch"));
    await confirmarFechamentoComDiferenca();
    expect(normalizar(folha()?.textContent)).not.toContain(
      "Fechamento registrado.",
    );
    await fecharDescartando();
    expect(folha()).toBeNull();
  }

  async function reabrirEFecharDeNovo() {
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    // O banco fechou na primeira; a resposta é que se perdeu.
    servidor.caixa = null;
    servidor.historico = [
      { ...HISTORICO_DE_ONTEM, fechado_em: new Date().toISOString() },
    ];
    servidor.replay = true;
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.info).mockClear();
    await confirmarFechamentoComDiferenca();
  }

  it("resposta perdida + folha fechada e reaberta + mesmo valor: o fechamento é dela, 'Caixa fechado' com a quebra", async () => {
    await fecharPerdendoResposta();
    await reabrirEFecharDeNovo();

    const texto = normalizar(folha()?.textContent);
    expect(texto).toContain("Fechamento registrado.");
    expect(texto).toMatch(/Esperado ?R\$ 480,50/);
    expect(texto).toMatch(/Quebra ?−R\$ 10,50/);
    expect(texto).not.toContain("Caixa já estava fechado");
    expect(texto).not.toContain("Nada foi fechado agora.");
    expect(texto).not.toContain("A tela estava desatualizada");
    expect(toast.success).toHaveBeenCalledWith("Caixa fechado.");
    expect(
      rpcFalso.mock.calls.filter(
        ([nome]) => nome === "fin_caixa_fechar_sessao",
      ),
    ).toHaveLength(2);
  });

  it("folha reaberta com a conferência do caixa falhando: não afirma nem 'agora' nem 'antes'", async () => {
    await fecharPerdendoResposta();
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    // A folha relê o caixa antes de fechar: essa leitura também falha.
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    await reabrirEFecharDeNovo();

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).not.toContain("Nada foi fechado agora.");
    expect(texto).toContain("Não deu para confirmar se foi agora ou antes.");
  });

  it("o pedido lembrado é de quem pediu: outra conta no mesmo aparelho não o herda", async () => {
    await fecharPerdendoResposta();
    servidor.autorId = "autor-2";
    await reabrirEFecharDeNovo();

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain("Nada foi fechado agora.");
  });

  it("outro valor na folha reaberta não é o mesmo pedido", async () => {
    await fecharPerdendoResposta();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "46000");
    servidor.caixa = null;
    servidor.historico = [HISTORICO_DE_ONTEM];
    servidor.replay = true;
    await confirmarFechamentoComDiferenca("Fechar com falta de R$ 20,50");

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain("Nada foi fechado agora.");
  });

  it("o pedido lembrado vence em poucos minutos: depois disso o replay não é 'de agora'", async () => {
    const inicio = Date.now();
    await fecharPerdendoResposta();
    vi.setSystemTime(inicio + 11 * 60_000);
    await reabrirEFecharDeNovo();

    const texto = normalizar(folha()?.textContent);
    expect(texto).not.toContain("Fechamento registrado.");
    expect(texto).toContain("Nada foi fechado agora.");
  });

  async function reabrirMovimento(movimento = "Sangria") {
    await clicar(botaoEm(hospedeiro, movimento));
    await digitar("fin-caixa-mov-valor", "5000");
  }

  it.each([false, true])(
    "falha + fechar + reabrir conserva chave (remonta tela: %s)",
    async (remonta) => {
      servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      const primeira = { ...movimentos()[0] };
      expect([...guardado.values()]).toEqual([primeira.p_chave]);
      const nome = [...guardado.keys()][0];
      expect(nome).toContain("autor-1");
      expect(nome).toContain("sessao-1");
      expect(nome).toContain("sangria");
      await clicar(botaoX(folha() as HTMLElement));
      if (remonta) await remontar();
      await reabrirMovimento();
      await digitar("fin-caixa-mov-valor", "6000");
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(2);
      expect(movimentos()[1].p_chave).toBe(primeira.p_chave);
      expect(movimentos()[1].p_valor).toBe(60);
    },
  );

  it.each([false, true])(
    "confirmação/replay limpa a chave e próxima intenção é nova (replay: %s)",
    async (replay) => {
      servidor.replay = replay;
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      const primeira = { ...movimentos()[0] };
      expect(guardado.size).toBe(0);
      await reabrirMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()[1].p_chave).not.toBe(primeira.p_chave);
    },
  );

  it.each(["Sangria", "Suprimento"])(
    "replay realizado de %s informa que nada novo foi gravado; próxima intenção igual é nova",
    async (movimento) => {
      servidor.replay = true;
      await prepararMovimento(movimento);
      vi.mocked(toast.success).mockClear();
      vi.mocked(toast.info).mockClear();
      const registrar = `Registrar ${movimento.toLowerCase()}`;
      const sucesso =
        movimento === "Sangria"
          ? "Sangria registrada."
          : "Suprimento registrado.";
      const aviso =
        movimento === "Sangria"
          ? "Esta sangria já estava registrada por uma tentativa anterior; nada novo foi gravado. Se esta é outra sangria, registre de novo."
          : "Este suprimento já estava registrado por uma tentativa anterior; nada novo foi gravado. Se este é outro suprimento, registre de novo.";
      const leiturasAntes = rpcFalso.mock.calls.filter(
        ([nome]) => nome === "fin_caixa_atual",
      ).length;
      await clicar(botaoEm(folha() as HTMLElement, registrar));
      expect(toast.info).toHaveBeenCalledWith(aviso, DURACAO_DO_AVISO);
      expect(toast.success).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain(sucesso);
      expect(document.body.textContent).not.toContain("Saiu de");
      expect(guardado.size).toBe(0);
      expect(folha()).toBeNull();
      expect(
        rpcFalso.mock.calls.filter(([nome]) => nome === "fin_caixa_atual")
          .length,
      ).toBeGreaterThan(leiturasAntes);
      const primeira = { ...movimentos()[0] };

      servidor.replay = false;
      await reabrirMovimento(movimento);
      await digitar("fin-caixa-mov-descricao", "  Guardar no cofre  ");
      await escolherConta(CONTA_BANCARIA);
      await clicar(botaoEm(folha() as HTMLElement, registrar));
      expect(movimentos()).toHaveLength(2);
      expect(movimentos()[1].p_chave).not.toBe(primeira.p_chave);
      expect({ ...movimentos()[1], p_chave: primeira.p_chave }).toEqual(
        primeira,
      );
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(sucesso);
      expect(guardado.size).toBe(0);
    },
  );

  it("duas abas: abrir folha com leitura velha S1 não apaga a chave pendente de S2", async () => {
    // A aba B fica com S1 em memória; o mesmo localStorage atende às duas raízes.
    await abrirSessao();
    servidor.caixa = { ...CAIXA_ABERTO, id: "sessao-2" };
    const hospedeiroA = document.createElement("div");
    document.body.appendChild(hospedeiroA);
    const raizA = createRoot(hospedeiroA);
    try {
      await montar(raizA, hospedeiroA);
      servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
      await clicar(botaoEm(hospedeiroA, "Sangria"));
      await digitar("fin-caixa-mov-valor", "5000");
      await digitar("fin-caixa-mov-descricao", "Guardar no cofre");
      await escolherConta(CONTA_BANCARIA);
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      const primeira = { ...movimentos()[0] };
      expect(primeira.p_sessao_id).toBe("sessao-2");
      const enderecoS2 = [...guardado.keys()].find((nome) =>
        nome.includes("sessao-2"),
      ) as string;
      expect(guardado.get(enderecoS2)).toBe(primeira.p_chave);
      await fecharDescartando();
      const leituras = rpcFalso.mock.calls.filter(([nome]) =>
        ["fin_caixa_atual", "fin_caixa_historico"].includes(nome),
      ).length;

      await clicar(botaoEm(hospedeiro, "Sangria"));
      expect(
        rpcFalso.mock.calls.filter(([nome]) =>
          ["fin_caixa_atual", "fin_caixa_historico"].includes(nome),
        ),
      ).toHaveLength(leituras);
      expect(guardado.get(enderecoS2)).toBe(primeira.p_chave);
      await clicar(botaoX(folha() as HTMLElement));

      // Reabrir A usa a mesma identidade; não libera uma segunda transferência.
      await clicar(botaoEm(hospedeiroA, "Sangria"));
      await digitar("fin-caixa-mov-valor", "5000");
      await digitar("fin-caixa-mov-descricao", "Guardar no cofre");
      await escolherConta(CONTA_BANCARIA);
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(2);
      expect(movimentos()[1]).toEqual(primeira);
    } finally {
      await act(async () => raizA.unmount());
      hospedeiroA.remove();
    }
  });

  it("não expira identidade pelo relógio", async () => {
    servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    const primeira = { ...movimentos()[0] };
    await clicar(botaoX(folha() as HTMLElement));
    const futuro = Date.now() + 365 * 86400000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(futuro);
    expect(Date.now()).toBe(futuro);
    expect(new Date().getTime()).toBe(futuro);
    await remontar();
    await reabrirMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()[1].p_chave).toBe(primeira.p_chave);
  });

  it.each(["sessao-2", null])(
    "leitura nova comprova sessão anterior fechada (atual: %s): elimina a chave",
    async (id) => {
      servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      const primeira = { ...movimentos()[0] };
      expect(guardado.size).toBe(1);
      servidor.caixa = id ? { ...CAIXA_ABERTO, id } : null;
      servidor.historico = [
        {
          ...CAIXA_ABERTO,
          status: "fechado",
          fechado_em: "2026-09-26T13:00:00Z",
        },
      ];
      await remontar();
      expect(guardado.size).toBe(0);
      if (!id) await abrirSessao();
      await reabrirMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()[1].p_chave).not.toBe(primeira.p_chave);
      expect(movimentos()[1].p_sessao_id).toBe(id ?? "sessao-1");
    },
  );

  it.each(["ausente", "aberta", "sem data", "erro"])(
    "leitura nova sem prova de fechamento (%s) conserva a chave de sessão desconhecida",
    async (caso) => {
      servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      const primeira = { ...movimentos()[0] };
      servidor.caixa = { ...CAIXA_ABERTO, id: "sessao-2" };
      if (caso !== "ausente") {
        servidor.historico = [
          {
            ...CAIXA_ABERTO,
            status: caso === "aberta" ? "aberto" : "fechado",
            fechado_em: caso === "sem data" ? null : "2026-09-26T13:00:00Z",
          },
        ];
      }
      if (caso === "erro")
        servidor.falhasLeituraHistorico.push(new TypeError("Failed to fetch"));
      await remontar();
      expect([...guardado.values()]).toEqual([primeira.p_chave]);
    },
  );

  it("outro autor e outro tipo não herdam a chave pendente", async () => {
    servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    const primeira = { ...movimentos()[0] };
    await clicar(botaoX(folha() as HTMLElement));
    await reabrirMovimento("Suprimento");
    await clicar(botaoEm(folha() as HTMLElement, "Registrar suprimento"));
    expect(movimentos()[1].p_chave).not.toBe(primeira.p_chave);
    servidor.autorId = "autor-2";
    await remontar();
    await reabrirMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()[2].p_chave).not.toBe(primeira.p_chave);
  });

  it.each(["leitura", "escrita", "remoção", "acesso"])(
    "armazenamento bloqueado na %s mantém chave em memória e tela utilizável",
    async (etapa) => {
      if (etapa === "acesso")
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          get: () => {
            throw new Error("blocked");
          },
        });
      if (etapa === "leitura")
        vi.mocked(armazenamento.getItem).mockImplementation(() => {
          throw new Error("blocked");
        });
      if (etapa === "escrita")
        vi.mocked(armazenamento.setItem).mockImplementation(() => {
          throw new Error("quota");
        });
      if (etapa === "remoção")
        vi.mocked(armazenamento.removeItem).mockImplementation(() => {
          throw new Error("blocked");
        });
      servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
      await prepararMovimento();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      await digitar("fin-caixa-mov-valor", "6000");
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(2);
      expect(movimentos()[1].p_chave).toBe(movimentos()[0].p_chave);
      expect(folha()).toBeNull();
    },
  );

  it("sem autor usa memória e não grava UUID no armazenamento", async () => {
    servidor.autorId = null;
    await remontar();
    servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    await digitar("fin-caixa-mov-valor", "6000");
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()).toHaveLength(2);
    expect(movimentos()[1].p_chave).toBe(movimentos()[0].p_chave);
    expect(guardado.size).toBe(0);
  });

  it("HTTP local sem randomUUID gera UUID v4 com getRandomValues", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: globalThis.crypto.getRandomValues.bind(
        globalThis.crypto,
      ),
    });
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()).toHaveLength(1);
    expect(movimentos()[0].p_chave).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it.each(["movimento", "fechamento"])(
    "Voltar e fechar ficam bloqueados durante envio do %s",
    async (tipo) => {
      if (tipo === "movimento") await prepararMovimento();
      else {
        await abrirSessao();
        await clicar(botaoEm(hospedeiro, "Fechar caixa"));
        await digitar("fin-caixa-contado", "47000");
      }
      let liberar!: () => void;
      servidor.emVoo = new Promise<void>((resolve) => {
        liberar = resolve;
      });
      const painel = folha() as HTMLElement;
      if (tipo === "movimento") {
        await clicar(botaoEm(painel, "Registrar sangria"));
      } else {
        await confirmarFechamentoComDiferenca();
      }
      await clicar(botaoX(painel));
      expect(folha()).toBe(painel);
      const atualizador = onSetBackOverride.mock.calls.at(
        -1,
      )?.[0] as unknown as () => () => void;
      await act(async () => atualizador()());
      expect(folha()).toBe(painel);
      await clicar(botaoX(painel));
      expect(folha()).toBe(painel);
      await act(async () => liberar());
      await esperar();
      expect(
        tipo === "movimento"
          ? folha() === null
          : normalizar(folha()?.textContent).includes("Fechamento registrado."),
      ).toBe(true);
    },
  );

  it("Voltar, Esc e X ficam bloqueados enquanto o caixa abre, e a falha aparece na folha", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitar("fin-caixa-abertura", "15000");
    let liberar!: () => void;
    servidor.emVoo = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    servidor.falhasAbertura.push(new TypeError("Failed to fetch"));
    const painel = folha() as HTMLElement;
    await clicar(botaoEm(painel, "Abrir caixa"));
    // Pergunta de descartar não entra em cena: o envio já está no ar.
    expect(botaoX(painel).disabled).toBe(true);
    await clicar(botaoX(painel));
    await act(async () => {
      painel.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await esperar();
    expect(folha()).toBe(painel);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    const atualizador = onSetBackOverride.mock.calls.at(
      -1,
    )?.[0] as unknown as () => () => void;
    await act(async () => atualizador()());
    await esperar();
    expect(folha()).toBe(painel);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    // A resposta chega com a folha ainda aqui: a lojista vê o que aconteceu.
    await act(async () => liberar());
    await esperar();
    expect(folha()).toBe(painel);
    expect(botaoX(painel).disabled).toBe(false);
    expect(normalizar(painel.textContent)).toMatch(/internet|conex|tente/i);
  });

  it("divergência do fechamento avisa, fecha e recarrega sem reenvio automático", async () => {
    await abrirSessao();
    await clicar(botaoEm(hospedeiro, "Fechar caixa"));
    await digitar("fin-caixa-contado", "47000");
    servidor.falhasFechamento.push({
      code: "22023",
      details: "fechamento_divergente",
      message: "conflito técnico",
    });
    servidor.caixa = null;
    const antes = rpcFalso.mock.calls.filter(
      ([nome]) => nome === "fin_caixa_atual",
    ).length;
    await confirmarFechamentoComDiferenca();
    expect(folha()).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("Confira o histórico antes de tentar de novo"),
      DURACAO_DO_AVISO,
    );
    expect(normalizar(hospedeiro.textContent)).toContain("Caixa fechado");
    expect(
      rpcFalso.mock.calls.filter(([nome]) => nome === "fin_caixa_atual").length,
    ).toBeGreaterThan(antes);
    expect(
      rpcFalso.mock.calls.filter(
        ([nome]) => nome === "fin_caixa_fechar_sessao",
      ),
    ).toHaveLength(1);
    semRpcAntiga();
  });

  it("divergência sem recarga confiável não apaga a identidade nem libera outra transferência", async () => {
    servidor.falhasMovimento.push(new TypeError("Failed to fetch"));
    await prepararMovimento();
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    const primeira = { ...movimentos()[0] };
    servidor.falhasMovimento.push({
      code: "22023",
      details: "tentativa_divergente",
      message: "conflito técnico",
    });
    servidor.falhasLeituraCaixa.push(new TypeError("Failed to fetch"));
    await digitar("fin-caixa-mov-valor", "6000");
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()[1].p_chave).toBe(primeira.p_chave);
    expect([...guardado.values()]).toEqual([primeira.p_chave]);
    expect(folha()).not.toBeNull();
    expect(normalizar(folha()?.textContent)).toContain(
      "Confira o histórico antes de tentar de novo",
    );
    expect(movimentos()).toHaveLength(2);
  });

  it("limita a descrição a 140 caracteres", async () => {
    await prepararMovimento();
    expect(
      (document.getElementById("fin-caixa-mov-descricao") as HTMLInputElement)
        .maxLength,
    ).toBe(140);
    await digitar("fin-caixa-mov-descricao", "a".repeat(140));
    await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
    expect(movimentos()[0].p_descricao).toHaveLength(140);
  });

  it.each(["cancelado", "previsto", "desconhecido"])(
    "replay com status %s não anuncia movimento realizado",
    async (status) => {
      servidor.replay = true;
      servidor.statusMovimento = status;
      await prepararMovimento();
      vi.mocked(toast.success).mockClear();
      await clicar(botaoEm(folha() as HTMLElement, "Registrar sangria"));
      expect(movimentos()).toHaveLength(1);
      expect(toast.info).toHaveBeenCalledWith(
        "Operação localizada no histórico. Confira a situação do lançamento antes de tentar de novo.",
        DURACAO_DO_AVISO,
      );
      expect(toast.success).not.toHaveBeenCalledWith("Sangria registrada.");
      expect(document.body.textContent).not.toContain("Saiu de");
    },
  );

  it("o Voltar do celular fecha a folha, e não a tela", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    expect(folha()).not.toBeNull();

    // O roteador guarda a função com setState: o argumento é o "updater"
    // que devolve a função de fechar.
    const atualizador = onSetBackOverride.mock.calls.at(
      -1,
    )?.[0] as unknown as () => () => void;
    await act(async () => {
      atualizador()();
    });
    await esperar();

    expect(folha()).toBeNull();
    await desvioDeUsoUnicoSeDesfaz();
    expect(normalizar(hospedeiro.textContent)).toContain("Caixa fechado");
  });

  it("o banco recusa 'já está aberto' (outro aparelho abriu): a tela se atualiza para o caixa aberto", async () => {
    servidor.falhasAbertura = [
      { code: "23505", message: "Este caixa já está aberto." },
    ];
    expect(normalizar(hospedeiro.textContent)).toContain("Caixa fechado");

    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitar("fin-caixa-abertura", "15000");
    await clicar(botaoEm(folha() as HTMLElement, "Abrir caixa"));

    expect(folha()).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(
      "Este caixa já está aberto.",
      DURACAO_DO_AVISO,
    );
    const depois = normalizar(hospedeiro.textContent);
    expect(depois).toContain("Esperado na gaveta agora");
    expect(depois).not.toContain("Caixa fechado");
  });

  it("rede pendurada: a folha libera no prazo e, ao fechar, a tela relê o caixa que abriu", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await digitar("fin-caixa-abertura", "15000");
    // O servidor gravou, mas a resposta nunca chega.
    servidor.caixa = CAIXA_ABERTO;
    servidor.emVoo = new Promise<void>(() => {});
    vi.useFakeTimers();
    vi.setSystemTime(AGORA);
    const painel = folha() as HTMLElement;
    await clicar(botaoEm(painel, "Abrir caixa"));
    expect(botaoX(painel).disabled).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_001);
    });
    expect(botaoX(painel).disabled).toBe(false);
    expect(normalizar(painel.textContent)).toMatch(/demorou demais/);
    expect(normalizar(painel.textContent)).toMatch(/caixa foi aberto/);
    // Ainda mostra o caixa velho: nada foi relido nem regravado sozinho.
    expect(normalizar(hospedeiro.textContent)).toContain("Caixa fechado");
    expect(
      rpcFalso.mock.calls.filter(([n]) => n === "fin_caixa_abrir"),
    ).toHaveLength(1);

    const leiturasAntes = rpcFalso.mock.calls.filter(
      ([n]) => n === "fin_caixa_atual",
    ).length;
    await fecharDescartando();
    expect(folha()).toBeNull();
    // Fechar depois de uma gravação sem desfecho relê tudo: a conferência vê o caixa aberto.
    expect(
      rpcFalso.mock.calls.filter(([n]) => n === "fin_caixa_atual").length,
    ).toBeGreaterThan(leiturasAntes);
    expect(normalizar(hospedeiro.textContent)).toContain(
      "Esperado na gaveta agora",
    );
    expect(
      rpcFalso.mock.calls.filter(([n]) => n === "fin_caixa_abrir"),
    ).toHaveLength(1);
  });

  it("rede pendurada em Nova conta: Salvar não reabre, e ao fechar a tela relê as contas (sem 2ª conta)", async () => {
    const original = rpcFalso.getMockImplementation() as (
      n: string,
      ...r: unknown[]
    ) => unknown;
    rpcFalso.mockImplementation((nome: string, ...resto: unknown[]) =>
      nome === "fin_conta_salvar"
        ? new Promise(() => {})
        : original(nome, ...resto),
    );
    try {
      await clicar(botaoEm(hospedeiro, "Contas"));
      await clicar(botaoEm(hospedeiro, "Nova conta"));
      await digitar("fin-conta-nome", "Nubank");
      const leiturasDeContas = () =>
        rpcFalso.mock.calls.filter(([n]) => n === "fin_contas_listar").length;
      const gravacoes = () =>
        rpcFalso.mock.calls.filter(([n]) => n === "fin_conta_salvar").length;
      const antes = leiturasDeContas();
      vi.useFakeTimers();
      vi.setSystemTime(AGORA);
      const painel = folha() as HTMLElement;
      await clicar(botaoEm(painel, "Salvar"));
      expect(gravacoes()).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_001);
      });
      // O servidor pode ter gravado: o Salvar não volta, só fechar.
      expect(normalizar(painel.textContent)).toMatch(/demorou demais/);
      expect(botaoEm(painel, "Salvar").disabled).toBe(true);
      await clicar(botaoEm(painel, "Salvar"));
      expect(gravacoes()).toBe(1);

      await fecharDescartando();
      expect(folha()).toBeNull();
      expect(leiturasDeContas()).toBeGreaterThan(antes);
      expect(gravacoes()).toBe(1);
    } finally {
      rpcFalso.mockImplementation(original);
    }
  });

  it("abertura sem valor não vai ao banco", async () => {
    await clicar(botaoEm(hospedeiro, "Abrir caixa"));
    await clicar(botaoEm(folha() as HTMLElement, "Abrir caixa"));

    expect(rpcFalso).not.toHaveBeenCalledWith(
      "fin_caixa_abrir",
      expect.anything(),
    );
    expect(normalizar(folha()?.textContent)).toContain(
      "Conte o dinheiro da gaveta e informe o valor",
    );
  });
});
