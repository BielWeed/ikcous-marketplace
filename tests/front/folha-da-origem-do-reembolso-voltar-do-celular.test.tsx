// @vitest-environment jsdom
//
// Voltar do celular com a folha "Como você devolveu o dinheiro?"
// (FolhaDaOrigemDoReembolso) aberta.
// Antes: a folha não usava `useVoltarFechaAFolha` (nem `antesDaGuarda`),
// então o Voltar passava direto para o pai: fechava a ficha inteira
// (`backOverride` em AdminDevolucoesView) ou abria "Alterações não salvas"
// (guarda de dirty do App).
// Agora: o Voltar fecha SÓ a folha, preservando tudo o que foi marcado por
// baixo, devolve a entrada ao fechar por Cancelar, bloqueia o Voltar durante
// o envio, e não afeta outras telas que usam FolhaDoPainel.
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FolhaDaOrigemDoReembolso } from "@/components/admin/devolucoes/FolhaDaOrigemDoReembolso";
import { FolhaDoPainel } from "@/components/admin/primitivos/FolhaDoPainel";
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";

const { rpc, respostas } = vi.hoisted(() => ({
  rpc: vi.fn(),
  respostas: new Map<string, unknown>(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke: vi.fn() },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));

const LINHA_BASE = {
  id: "00000000-0000-4000-8000-000000000d01",
  protocolo: "DV261201-VOLTA",
  order_id: "ord-1",
  cliente_nome: "Maria",
  cliente_whatsapp: "34999999999",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  status: "recebida",
  resolucao_desejada: "reembolso",
  metodo_retorno: "envio_proprio",
  modalidade: "nacional",
  valor_itens: 100,
  prazo_ate: "2026-12-08",
  created_at: "2026-12-01T10:00:00Z",
};

const DETALHE_RECEBIDA_FORA_DO_APP = {
  ...LINHA_BASE,
  detalhe: "Ficou apertado.",
  resolucao_final: null,
  valor_frete_ida: 0,
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  fotos: [],
  codigo_rastreio: "AB123456789BR",
  codigo_postagem: null,
  etiqueta_url: null,
  me_reverse_id: null,
  coleta_em: null,
  mensagem_loja: null,
  observacao_inspecao: null,
  entregue_em: "2026-11-28T15:00:00Z",
  politica: null,
  aprovada_em: "2026-12-01T11:00:00Z",
  postada_em: "2026-12-01T12:00:00Z",
  recebida_em: "2026-12-02T12:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [
    {
      id: "di-1",
      order_item_id: "oi-1",
      product_id: "p-1",
      variant_id: null,
      product_name: "Camiseta azul",
      image_url: null,
      quantidade: 1,
      valor_unitario: 100,
      condicao: null,
      reestocar: null,
      reestocado_em: null,
    },
  ],
  eventos: [],
  pedido: {
    id: "ord-1",
    total: 100,
    shipping: 0,
    payment_method: "cash",
    payment_status: "recebido_na_entrega",
    canal: "online",
    customer_name: "Maria",
    whatsapp: "34999999999",
    shipping_label_id: null,
    shipping_option_id: null,
  },
};

const DETALHE_CONCLUIDA_FALHOU_MP = {
  ...DETALHE_RECEBIDA_FORA_DO_APP,
  status: "concluida",
  resolucao_final: "reembolso",
  valor_reembolso: 100,
  refund_id: "refund-falho",
  reembolso_manual: false,
  concluida_em: "2026-12-03T10:00:00Z",
  pedido: {
    ...DETALHE_RECEBIDA_FORA_DO_APP.pedido,
    payment_method: "online",
    payment_status: "pago",
  },
};

const SALDO_FALHO = {
  total: 100,
  valor_estornado: 0,
  em_voo: 0,
  em_duvida: 0,
  manual: 0,
  disponivel: 100,
  reservado_por_fora: 0,
  linhas: [
    {
      id: "refund-falho",
      status: "falhou",
      amount: 100,
      pode_ter_saido: false,
      por_fora_liberado_em: null,
      por_fora_apos_espera_liberado: false,
      substituida_por_manual: false,
      eh_pix: true,
    },
  ],
};

let raiz: Root;
let hospedeiro: HTMLDivElement;
let backOverride: (() => void) | null;
let sujoDoApp: boolean;
let alteracoesNaoSalvasDisparadas: number;
let navegacoesForaDoOverride: string[];
const onNavigate = vi.fn();
const ouvintes: Array<(e: PopStateEvent) => void> = [];

const definirBackOverride = (
  proximo:
    | (() => void)
    | null
    | ((atual: (() => void) | null) => (() => void) | null),
) => {
  backOverride =
    typeof proximo === "function"
      ? (proximo as (atual: (() => void) | null) => (() => void) | null)(
          backOverride,
        )
      : proximo;
};

const definirSujo = (valor: boolean) => {
  sujoDoApp = valor;
};

beforeEach(() => {
  vi.clearAllMocks();
  respostas.clear();
  backOverride = null;
  sujoDoApp = false;
  alteracoesNaoSalvasDisparadas = 0;
  navegacoesForaDoOverride = [];

  globalThis.history.replaceState(
    { view: "admin-devolucoes" },
    "",
    "/admin-devolucoes",
  );
  globalThis.history.pushState(
    { view: "admin-devolucoes", id: "00000000-0000-4000-8000-000000000d01" },
    "",
    "/admin-devolucoes?id=dev-1",
  );

  // Mesmo fluxo de App.tsx: registrado ANTES das folhas (captura), chama
  // `consumirVoltarDaFolhaAntesDaGuarda` antes de `backOverride` e antes da
  // guarda de alterações não salvas.
  const ouvinteDoApp = (evento: PopStateEvent) => {
    if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
    if (backOverride) {
      backOverride();
      return;
    }
    if (sujoDoApp) {
      alteracoesNaoSalvasDisparadas += 1;
      return;
    }
    navegacoesForaDoOverride.push(
      `${globalThis.location.pathname}${globalThis.location.search}`,
    );
  };
  ouvintes.push(ouvinteDoApp);
  globalThis.addEventListener("popstate", ouvinteDoApp, true);

  vi.stubGlobal("matchMedia", (consulta: string) => ({
    matches: false,
    media: consulta,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));

  respostas.set("admin_devolucoes_listar", {
    total: 1,
    contagem: { recebida: 1 },
    itens: [LINHA_BASE],
  });
  respostas.set("devolucao_detalhe", DETALHE_RECEBIDA_FORA_DO_APP);
  respostas.set("fin_caixa_historico", [{ id: "sessao-1" }]);
  rpc.mockImplementation((nome: string) =>
    Promise.resolve({ data: respostas.get(nome) ?? null, error: null }),
  );

  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  for (const o of ouvintes.splice(0)) {
    globalThis.removeEventListener("popstate", o, true);
  }
  vi.unstubAllGlobals();
});

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

async function apertarVoltar() {
  await act(async () => {
    globalThis.history.back();
    await esperar();
  });
  await act(async () => {
    await esperar(80);
  });
}

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ").trim();

const folhaOrigem = () =>
  Array.from(document.querySelectorAll('[role="dialog"]')).find((el) =>
    normalizar(el.textContent).includes("Como você devolveu o dinheiro?"),
  );

const botao = (texto: string, onde: ParentNode = document) =>
  Array.from(onde.querySelectorAll("button")).find(
    (b) => normalizar(b.textContent) === texto,
  );

async function clicar(el: HTMLElement | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
  });
  await drenar();
}

describe("FolhaDaOrigemDoReembolso — o Voltar do celular fecha só a folha", () => {
  it("com ficha suja (AcoesDaDevolucao), Voltar fecha SÓ a folha, não abre 'Alterações não salvas' e preserva o que foi marcado", async () => {
    const { AdminDevolucoesView } = await import(
      "@/views/admin/AdminDevolucoesView"
    );
    await act(async () => {
      raiz.render(
        <AdminDevolucoesView
          onNavigate={onNavigate}
          active
          selectedDevolucaoId="00000000-0000-4000-8000-000000000d01"
          onSetDirty={definirSujo}
          onSetBackOverride={definirBackOverride}
        />,
      );
    });
    await drenar();

    await clicar(botao("Concluir", hospedeiro));
    const botaoNova = botao("Nova, sem uso", hospedeiro);
    await clicar(botaoNova);
    expect(sujoDoApp).toBe(true);
    expect(
      botao("Nova, sem uso", hospedeiro)?.getAttribute("aria-pressed"),
    ).toBe("true");

    await clicar(botao("Concluir devolução", hospedeiro));
    expect(folhaOrigem()).toBeDefined();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();

    expect(folhaOrigem()).toBeUndefined();
    expect(alteracoesNaoSalvasDisparadas).toBe(0);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(
      hospedeiro.querySelector('[data-testid="detalhe-devolucao"]'),
    ).not.toBeNull();
    // O que a lojista já marcou continua preservado.
    expect(
      botao("Nova, sem uso", hospedeiro)?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
  });

  it("com ficha limpa e backOverride ativo (ReembolsoDaDevolucao), Voltar fecha SÓ a folha e mantém a ficha aberta", async () => {
    respostas.set("devolucao_detalhe", DETALHE_CONCLUIDA_FALHOU_MP);
    respostas.set("pedido_reembolsos_e_saldo", SALDO_FALHO);

    const { AdminDevolucoesView } = await import(
      "@/views/admin/AdminDevolucoesView"
    );
    await act(async () => {
      raiz.render(
        <AdminDevolucoesView
          onNavigate={onNavigate}
          active
          selectedDevolucaoId="00000000-0000-4000-8000-000000000d01"
          onSetDirty={definirSujo}
          onSetBackOverride={definirBackOverride}
        />,
      );
    });
    await drenar();

    expect(sujoDoApp).toBe(false);
    expect(backOverride).not.toBeNull();

    await clicar(botao("Já devolvi por fora", hospedeiro));
    expect(folhaOrigem()).toBeDefined();

    await apertarVoltar();

    // Só a folha fechou; o backOverride da ficha NÃO rodou.
    expect(folhaOrigem()).toBeUndefined();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(
      hospedeiro.querySelector('[data-testid="detalhe-devolucao"]'),
    ).not.toBeNull();

    // O Voltar seguinte já é da ficha (backOverride).
    await apertarVoltar();
    expect(onNavigate).toHaveBeenCalledWith(
      "admin-devolucoes",
      undefined,
      true,
    );
  });

  it("fechar por 'Cancelar' devolve a entrada do histórico (o Voltar seguinte fecha a ficha direto)", async () => {
    respostas.set("devolucao_detalhe", DETALHE_CONCLUIDA_FALHOU_MP);
    respostas.set("pedido_reembolsos_e_saldo", SALDO_FALHO);

    const { AdminDevolucoesView } = await import(
      "@/views/admin/AdminDevolucoesView"
    );
    await act(async () => {
      raiz.render(
        <AdminDevolucoesView
          onNavigate={onNavigate}
          active
          selectedDevolucaoId="00000000-0000-4000-8000-000000000d01"
          onSetDirty={definirSujo}
          onSetBackOverride={definirBackOverride}
        />,
      );
    });
    await drenar();

    await clicar(botao("Já devolvi por fora", hospedeiro));
    expect(folhaOrigem()).toBeDefined();

    await clicar(botao("Cancelar", folhaOrigem()));
    await act(async () => {
      await esperar(120);
    });

    expect(folhaOrigem()).toBeUndefined();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);

    // Sem entrada sobrando: um único Voltar já aciona o backOverride da ficha.
    await apertarVoltar();
    expect(onNavigate).toHaveBeenCalledWith(
      "admin-devolucoes",
      undefined,
      true,
    );
  });

  it("concluir pela ficha (a devolução muda de situação) não deixa entrada no histórico", async () => {
    const { AdminDevolucoesView } = await import(
      "@/views/admin/AdminDevolucoesView"
    );
    await act(async () => {
      raiz.render(
        <AdminDevolucoesView
          onNavigate={onNavigate}
          active
          selectedDevolucaoId="00000000-0000-4000-8000-000000000d01"
          onSetDirty={definirSujo}
          onSetBackOverride={definirBackOverride}
        />,
      );
    });
    await drenar();

    await clicar(botao("Concluir", hospedeiro));
    await clicar(botao("Nova, sem uso", hospedeiro));
    await clicar(botao("Concluir devolução", hospedeiro));
    respostas.set("devolucao_detalhe", {
      ...DETALHE_RECEBIDA_FORA_DO_APP,
      status: "concluida",
      resolucao_final: "reembolso",
      valor_reembolso: 100,
      reembolso_manual: true,
      concluida_em: "2026-12-03T10:00:00Z",
    });
    await clicar(botao("PIX ou transferência da conta da loja", folhaOrigem()));
    await act(async () => {
      await esperar(150);
    });

    expect(botao("Concluir devolução", hospedeiro)).toBeUndefined();
    expect(folhaOrigem()).toBeUndefined();
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
  });

  it("enquanto grava, Voltar não fecha a folha e mantém a entrada no histórico", async () => {
    let resolver: () => void = () => {};
    const onEscolher = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    function Hospedeiro() {
      const [aberta, setAberta] = useState(true);
      return (
        <FolhaDaOrigemDoReembolso
          aberta={aberta}
          valor={100}
          pedidoId="ord-1"
          cliente="Maria"
          lerHistoricoDoCaixa={() =>
            Promise.resolve({ data: [{ id: "sessao-1" }], error: null })
          }
          onFechar={() => setAberta(false)}
          onEscolher={onEscolher}
        />
      );
    }

    await act(async () => {
      raiz.render(<Hospedeiro />);
    });
    await drenar();

    await clicar(botao("Dinheiro do caixa (gaveta)", folhaOrigem()));
    expect(onEscolher).toHaveBeenCalledWith("gaveta");

    await apertarVoltar();
    expect(folhaOrigem()).toBeDefined();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
    expect(navegacoesForaDoOverride).toEqual([]);

    await act(async () => {
      resolver();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await esperar(120);
    });
    expect(folhaOrigem()).toBeUndefined();
  });

  it("outras telas que usam FolhaDoPainel diretamente não ganham entrada no histórico", async () => {
    const antes = globalThis.history.length;
    await act(async () => {
      raiz.render(
        <FolhaDoPainel aberta titulo="Ajuda do painel" onFechar={vi.fn()}>
          <p>Conteúdo</p>
        </FolhaDoPainel>,
      );
    });
    expect(globalThis.history.length).toBe(antes);
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
  });
});
