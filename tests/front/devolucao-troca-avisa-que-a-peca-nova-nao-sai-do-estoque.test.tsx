// @vitest-environment jsdom
//
// Devolução concluída com TROCA: o app soma de volta a peça que voltou, mas
// NÃO tira do estoque a peça nova entregue. Até o conserto no banco existir,
// a tela avisa a lojista — no bloco da resolução, antes de confirmar, e no
// aviso de sucesso da conclusão. Só com Troca: reembolso e vale não entregam
// peça nova. Ids e nomes inventados.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, invoke, toast, respostas } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  }),
  respostas: new Map<string, unknown>(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "lojista-1" } } },
      }),
    },
    functions: { invoke },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AVISO =
  "A peça nova NÃO sai do estoque sozinha. Depois de concluir, abra Produtos e diminua 1 no tamanho que você entregou. Se não fizer isso, o app pode vender uma peça que não está mais na prateleira.";

const LINHA = {
  id: "d-1",
  protocolo: "DV261129-TROCA",
  order_id: "o-1",
  cliente_nome: "Cliente Inventada",
  cliente_whatsapp: "34999990000",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  status: "recebida",
  resolucao_desejada: "troca",
  metodo_retorno: "envio_proprio",
  modalidade: "nacional",
  valor_itens: 80,
  prazo_ate: "2026-12-05",
  created_at: "2026-11-28T10:00:00Z",
};

const DETALHE = {
  ...LINHA,
  detalhe: null,
  resolucao_final: null,
  valor_frete_ida: 0,
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  fotos: [],
  codigo_rastreio: null,
  codigo_postagem: null,
  etiqueta_url: null,
  me_reverse_id: null,
  coleta_em: null,
  mensagem_loja: null,
  observacao_inspecao: null,
  entregue_em: "2026-11-26T15:00:00Z",
  politica: null,
  aprovada_em: "2026-11-28T11:00:00Z",
  postada_em: "2026-11-28T12:00:00Z",
  recebida_em: "2026-11-29T09:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [
    {
      id: "di-1",
      order_item_id: "oi-1",
      product_id: "p-1",
      variant_id: null,
      product_name: "Vestido",
      image_url: null,
      quantidade: 1,
      valor_unitario: 80,
      condicao: null,
      reestocar: null,
      reestocado_em: null,
    },
  ],
  eventos: [],
  pedido: {
    id: "o-1",
    total: 80,
    shipping: 0,
    payment_method: "online",
    payment_status: "pago",
    canal: "online",
    customer_name: "Cliente Inventada",
    whatsapp: "34999990000",
    shipping_label_id: null,
    shipping_option_id: null,
  },
};

function conclusao(resolucao: "troca" | "vale" | "reembolso") {
  return {
    id: "d-1",
    status: "concluida",
    resolucao,
    valor_reembolso: resolucao === "reembolso" ? 80 : null,
    refund_id: null,
    reembolso_manual: false,
    reestocados: 1,
    sem_tamanho: 0,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://exemplo.supabase.co");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
  vi.clearAllMocks();
  respostas.clear();
  respostas.set("admin_devolucoes_listar", {
    total: 1,
    contagem: { recebida: 1 },
    itens: [LINHA],
  });
  respostas.set("devolucao_detalhe", DETALHE);
  respostas.set("pecas_sem_tamanho_pendentes", []);
  respostas.set("pecas_sem_tamanho_da_devolucao", []);
  rpc.mockImplementation((nome: string) =>
    Promise.resolve({ data: respostas.get(nome) ?? null, error: null }),
  );
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true),
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

function botao(texto: string): HTMLButtonElement | undefined {
  return Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
}

async function clicar(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
  });
  await drenar();
}

async function abrirConclusao() {
  const { AdminDevolucoesView } = await import(
    "@/views/admin/AdminDevolucoesView"
  );
  await act(async () => {
    raiz.render(
      <AdminDevolucoesView
        onNavigate={vi.fn()}
        active
        onSetDirty={vi.fn()}
        onSetBackOverride={vi.fn()}
      />,
    );
  });
  await drenar();
  await clicar(hospedeiro.querySelector<HTMLElement>('[data-devolucao="d-1"]'));
  await clicar(botao("Concluir"));
  await clicar(botao("Nova, sem uso"));
}

/** Todo texto de aviso que saiu, de qualquer tipo de toast. */
function avisosDoToast(): string {
  return [toast.success, toast.info, toast.warning, toast.error]
    .flatMap((t) => t.mock.calls.map((c) => String(c[0])))
    .join("\n");
}

describe("troca: a peça nova não sai do estoque sozinha", () => {
  it("o aviso aparece no bloco da resolução com Troca, antes de confirmar", async () => {
    await abrirConclusao();
    await clicar(botao("Troca"));

    expect(hospedeiro.textContent).toContain(AVISO);
    expect(globalThis.confirm).not.toHaveBeenCalled();
  });

  it.each(["Reembolso", "Vale-troca"])(
    "o aviso NÃO aparece com %s",
    async (rotulo) => {
      await abrirConclusao();
      await clicar(botao(rotulo));

      expect(hospedeiro.textContent).not.toContain("NÃO sai do estoque");
    },
  );

  it("o aviso de sucesso da troca leva o texto, com a duração longa", async () => {
    respostas.set("admin_devolucao_concluir", conclusao("troca"));
    await abrirConclusao();
    await clicar(botao("Troca"));
    await clicar(botao("Concluir devolução"));

    expect(toast.success).toHaveBeenCalledWith(
      `Devolução concluída. 1 unidade voltou ao estoque. ${AVISO}`,
      { duration: 15_000 },
    );
  });

  it.each([
    ["vale", "Vale-troca"],
    ["reembolso", "Reembolso"],
  ] as const)(
    "o aviso de sucesso sem troca (%s) não leva o texto",
    async (resolucao, rotulo) => {
      respostas.set("admin_devolucao_concluir", conclusao(resolucao));
      await abrirConclusao();
      await clicar(botao(rotulo));
      await clicar(botao("Concluir devolução"));

      expect(toast.success).toHaveBeenCalledWith(
        "Devolução concluída. 1 unidade voltou ao estoque.",
      );
      expect(avisosDoToast()).not.toContain("NÃO sai do estoque");
    },
  );
});
