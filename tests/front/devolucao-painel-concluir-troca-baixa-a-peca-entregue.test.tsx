// @vitest-environment jsdom
//
// A TROCA tira do estoque a peça que a loja entrega (20261683000000). Com
// "Troca" escolhida, a ficha mostra os tamanhos do produto devolvido (tamanho
// sem estoque desligado, tamanho desligado fora) e "Outro produto" (a busca do
// PDV). Sem peça escolhida a conclusão nem sai; com peça, `p_entregues` vai na
// chamada e o aviso diz o que saiu do estoque. No reembolso e no vale a chamada
// segue igual à de antes (sem o campo novo). A diferença de preço só informa.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  fraseDasPecasEntregues,
  lerResultadoConclusaoDoPainel as lerResultadoConclusao,
} from "@/lib/devolucao-troca";

const { rpc, invoke, createSignedUrl, toast, respostas, tabelas, falhaDe } =
  vi.hoisted(() => ({
    rpc: vi.fn(),
    invoke: vi.fn(),
    createSignedUrl: vi.fn(),
    toast: Object.assign(vi.fn(), {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
    }),
    respostas: new Map<string, unknown>(),
    tabelas: new Map<string, unknown[]>(),
    falhaDe: new Set<string>(),
  }));

/** `from(tabela).select().in().order()` — devolve as linhas da tabela (o filtro é do servidor). */
function consulta(tabela: string) {
  const resultado = () =>
    Promise.resolve(
      falhaDe.has(tabela)
        ? { data: null, error: { message: "sem rede" } }
        : { data: tabelas.get(tabela) ?? [], error: null },
    );
  const construtor = {
    select: () => construtor,
    in: () => construtor,
    eq: () => construtor,
    order: () => construtor,
    // biome-ignore lint/suspicious/noThenProperty: o construtor do supabase-js é "thenable"
    then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
      resultado().then(ok, erro),
  };
  return construtor;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => {
      const resposta = rpc(...args);
      return args[0] === "devolucoes_do_pedido"
        ? { abortSignal: () => resposta }
        : resposta;
    },
    from: (tabela: string) => consulta(tabela),
    functions: { invoke },
    storage: { from: () => ({ createSignedUrl }) },
  },
}));

vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LINHA = {
  id: "00000000-0000-4000-8000-000000000001",
  protocolo: "DV261129-TROCA",
  order_id: "o-1",
  cliente_nome: "Maria",
  cliente_whatsapp: "34999999999",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  status: "recebida",
  resolucao_desejada: "troca",
  metodo_retorno: "entrega_na_loja",
  modalidade: "local",
  valor_itens: 100,
  prazo_ate: "2026-12-05",
  created_at: "2026-11-28T10:00:00Z",
};

const ITEM = {
  id: "di-1",
  order_item_id: "oi-1",
  product_id: "p-1",
  variant_id: "v-m",
  product_name: "Blusa",
  image_url: null,
  quantidade: 1,
  valor_unitario: 100,
  condicao: null,
  reestocar: null,
  reestocado_em: null,
};

const DETALHE = {
  ...LINHA,
  detalhe: "Ficou apertada.",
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
  entregue_em: "2026-11-20T15:00:00Z",
  politica: null,
  aprovada_em: "2026-11-28T11:00:00Z",
  postada_em: null,
  recebida_em: "2026-11-29T12:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [ITEM],
  eventos: [],
  pedido: {
    id: "o-1",
    total: 100,
    shipping: 0,
    payment_method: "online",
    payment_status: "pago",
    canal: "online",
    customer_name: "Maria",
    whatsapp: "34999999999",
    shipping_label_id: null,
    shipping_option_id: null,
  },
};

const variacao = (
  id: string,
  value: string,
  estoque: number,
  { ativa = true, preco = null as number | null } = {},
) => ({
  id,
  product_id: "p-1",
  name: "Tamanho",
  value,
  price_override: preco,
  stock_increment: estoque,
  active: ativa,
});

const CONCLUIDA_COM_G = {
  id: "00000000-0000-4000-8000-000000000001",
  status: "concluida",
  resolucao: "troca",
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  reestocados: 1,
  sem_tamanho: 0,
  fora_do_estoque: 0,
  entregues: [
    {
      product_id: "p-1",
      variant_id: "v-g",
      quantidade: 1,
      produto: "Blusa",
      tamanho: "G",
    },
  ],
};

const onNavigate = vi.fn();
const onSetDirty = vi.fn();
const onSetBackOverride = vi.fn();

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  respostas.clear();
  tabelas.clear();
  falhaDe.clear();
  respostas.set("admin_desistencias_listar", { total: 0, itens: [] });
  respostas.set("admin_devolucoes_listar", {
    total: 1,
    contagem: { recebida: 1 },
    itens: [LINHA],
  });
  respostas.set("devolucao_detalhe", DETALHE);
  respostas.set("admin_devolucao_concluir", CONCLUIDA_COM_G);
  tabelas.set("produtos", [
    {
      id: "p-1",
      nome: "Blusa",
      preco_venda: 100,
      estoque: 0,
      ativo: true,
      deleted_at: null,
    },
  ]);
  tabelas.set("product_variants", [
    variacao("v-p", "P", 0),
    variacao("v-m", "M", 2),
    variacao("v-g", "G", 1),
    variacao("v-gg", "GG", 5, { ativa: false }),
  ]);
  rpc.mockImplementation((nome: string) =>
    Promise.resolve({ data: respostas.get(nome) ?? null, error: null }),
  );
  createSignedUrl.mockResolvedValue({ data: null, error: null });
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
});

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
}

async function montar() {
  const { AdminDevolucoesView } = await import(
    "@/views/admin/AdminDevolucoesView"
  );
  await act(async () => {
    raiz.render(
      <AdminDevolucoesView
        onNavigate={onNavigate}
        active
        onSetDirty={onSetDirty}
        onSetBackOverride={onSetBackOverride}
      />,
    );
  });
  await drenar();
}

function botao(texto: string): HTMLButtonElement | undefined {
  return Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
}

/** O chip do tamanho (o texto dele leva "(N em estoque)" só para o leitor de tela). */
function chip(valor: string): HTMLButtonElement | undefined {
  const grupo = hospedeiro.querySelector('[aria-label="Tamanhos de Blusa"]');
  return Array.from(grupo?.querySelectorAll("button") ?? []).find((b) =>
    b.textContent?.startsWith(`${valor} (`),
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
  await montar();
  await clicar(
    hospedeiro.querySelector<HTMLElement>(
      '[data-devolucao="00000000-0000-4000-8000-000000000001"]',
    ),
  );
  await clicar(botao("Concluir"));
  await clicar(botao("Nova, sem uso"));
}

/** A busca do PDV carrega sob demanda (lazy): espera ela aparecer. */
async function abrirOutroProduto() {
  await clicar(botao("Outro produto"));
  for (let i = 0; i < 50; i++) {
    const pronta = hospedeiro.querySelector(
      '[data-testid="busca-da-peca-entregue"] button',
    );
    if (pronta) break;
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 20));
    });
  }
  await drenar();
}

const chamadasDaConclusao = () =>
  rpc.mock.calls.filter(([nome]) => nome === "admin_devolucao_concluir");

const escolhida = () =>
  hospedeiro.querySelector('[data-testid="peca-entregue-escolhida"]')
    ?.textContent ?? "";

describe("troca: a peça entregue sai do estoque", () => {
  it("M->G com G=1: mostra os tamanhos com estoque, manda p_entregues e o aviso diz o que saiu", async () => {
    await abrirConclusao();

    // Troca é o que a cliente pediu: o campo da peça já aparece.
    expect(
      hospedeiro.querySelector('[data-testid="peca-entregue-na-troca"]'),
    ).not.toBeNull();
    expect(chip("P")?.disabled).toBe(true);
    expect(chip("M")?.disabled).toBe(false);
    expect(chip("G")?.disabled).toBe(false);
    // Tamanho desligado não aparece: o servidor recusaria.
    expect(chip("GG")).toBeUndefined();

    await clicar(chip("G"));
    expect(chip("G")?.getAttribute("aria-pressed")).toBe("true");
    expect(escolhida()).toContain("Sai do estoque: 1 Blusa G");
    // Mesmo preço: nada a combinar.
    expect(
      hospedeiro.querySelector('[data-testid="diferenca-da-troca"]'),
    ).toBeNull();
    // Só 1 G em estoque: não dá para entregar 2.
    expect(
      hospedeiro.querySelector<HTMLButtonElement>(
        '[aria-label="Uma peça a mais"]',
      )?.disabled,
    ).toBe(true);

    await clicar(botao("Concluir devolução"));

    expect(chamadasDaConclusao()).toHaveLength(1);
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_id: "00000000-0000-4000-8000-000000000001",
        p_resolucao: "troca",
        p_entregues: [{ product_id: "p-1", variant_id: "v-g", quantidade: 1 }],
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(
      "Devolução concluída. Saiu do estoque: 1 Blusa G. 1 unidade voltou ao estoque.",
    );
  });

  it("troca sem peça escolhida não chama o servidor e diz o que falta", async () => {
    await abrirConclusao();
    await clicar(botao("Concluir devolução"));

    expect(chamadasDaConclusao()).toHaveLength(0);
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Escolha a peça que a cliente leva na troca.",
    );
  });

  it("tamanho sem estoque fica desligado e não é escolhido", async () => {
    await abrirConclusao();
    await clicar(chip("P"));
    expect(escolhida()).toBe("");
    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()).toHaveLength(0);
  });

  it("duas peças devolvidas: sugere 2, para no estoque e deixa diminuir", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 200,
      itens: [{ ...ITEM, quantidade: 2 }],
    });
    await abrirConclusao();
    await clicar(chip("M"));
    expect(escolhida()).toContain("Sai do estoque: 2 Blusa M");
    const mais = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label="Uma peça a mais"]',
    );
    expect(mais?.disabled).toBe(true);
    await clicar(
      hospedeiro.querySelector<HTMLElement>('[aria-label="Uma peça a menos"]'),
    );
    expect(escolhida()).toContain("Sai do estoque: 1 Blusa M");
    // Uma peça de 100 entregue por duas devolvidas (200): a diferença só informa.
    expect(
      hospedeiro.querySelector('[data-testid="diferenca-da-troca"]')
        ?.textContent,
    ).toMatch(
      /A peça entregue custa R\$\s100,00 a menos que a devolvida: combine a diferença com a cliente\./,
    );

    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [{ product_id: "p-1", variant_id: "v-m", quantidade: 1 }],
      }),
    );
  });

  it("devolução com dois produtos: a peça de cada um sugere as unidades DELE", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 300,
      itens: [
        ITEM,
        {
          ...ITEM,
          id: "di-2",
          order_item_id: "oi-2",
          product_id: "p-9",
          variant_id: null,
          product_name: "Calça",
          quantidade: 2,
        },
      ],
    });
    tabelas.set("produtos", [
      ...(tabelas.get("produtos") ?? []),
      {
        id: "p-9",
        nome: "Calça",
        preco_venda: 100,
        estoque: 5,
        ativo: true,
        deleted_at: null,
      },
    ]);
    await montar();
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[data-devolucao="00000000-0000-4000-8000-000000000001"]',
      ),
    );
    await clicar(botao("Concluir"));

    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[aria-label="Tamanhos de Calça"] button',
      ),
    );
    expect(escolhida()).toContain("Sai do estoque: 2 Calça");
    await clicar(chip("G"));
    expect(escolhida()).toContain("Sai do estoque: 1 Blusa G");
  });

  it("tamanho com preço próprio mais caro: avisa a diferença para combinar com a cliente", async () => {
    tabelas.set("product_variants", [
      variacao("v-m", "M", 2),
      variacao("v-g", "G", 1, { preco: 130 }),
    ]);
    await abrirConclusao();
    await clicar(chip("G"));
    expect(
      hospedeiro.querySelector('[data-testid="diferenca-da-troca"]')
        ?.textContent,
    ).toMatch(
      /A peça entregue custa R\$\s30,00 a mais que a devolvida: combine a diferença com a cliente\./,
    );
  });

  it("produto devolvido desligado ou excluído: sem tamanhos, manda escolher em Outro produto", async () => {
    tabelas.set("produtos", [
      {
        id: "p-1",
        nome: "Blusa",
        preco_venda: 100,
        estoque: 0,
        ativo: false,
        deleted_at: null,
      },
    ]);
    await abrirConclusao();
    expect(chip("G")).toBeUndefined();
    expect(hospedeiro.textContent).toContain(
      "O produto devolvido está desligado ou foi excluído.",
    );
  });

  it("leitura dos tamanhos falha: avisa e tenta de novo", async () => {
    falhaDe.add("product_variants");
    await abrirConclusao();
    expect(hospedeiro.textContent).toContain(
      "Não deu para ler os tamanhos do produto.",
    );
    falhaDe.clear();
    await clicar(botao("Tentar de novo"));
    expect(chip("G")?.disabled).toBe(false);
  });

  it("Outro produto: a busca do PDV escolhe a peça (só produtos ativos) e ela vai em p_entregues", async () => {
    respostas.set("get_admin_products_paged", {
      data: [
        {
          id: "p-2",
          nome: "Saia",
          preco_venda: 80,
          estoque: 3,
          imagem_url: null,
          imagem_urls: null,
          product_variants: [],
        },
      ],
      total_count: 1,
    });
    await abrirConclusao();
    await abrirOutroProduto();

    expect(rpc).toHaveBeenCalledWith(
      "get_admin_products_paged",
      expect.objectContaining({ p_status: "active" }),
    );
    const saia = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        '[data-testid="busca-da-peca-entregue"] button',
      ),
    ).find((b) => b.querySelector("strong")?.textContent === "Saia");
    await clicar(saia);

    expect(escolhida()).toContain("Sai do estoque: 1 Saia");
    expect(
      hospedeiro.querySelector('[data-testid="busca-da-peca-entregue"]'),
    ).toBeNull();
    expect(
      hospedeiro.querySelector('[data-testid="diferenca-da-troca"]')
        ?.textContent,
    ).toMatch(/custa R\$\s20,00 a menos que a devolvida/);

    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [{ product_id: "p-2", variant_id: null, quantidade: 1 }],
      }),
    );
  });

  it("Outro produto sem estoque: avisa, não escolhe e a busca continua aberta", async () => {
    respostas.set("get_admin_products_paged", {
      data: [
        {
          id: "p-3",
          nome: "Cinto",
          preco_venda: 50,
          estoque: 0,
          imagem_url: null,
          imagem_urls: null,
          product_variants: [],
        },
      ],
      total_count: 1,
    });
    await abrirConclusao();
    await abrirOutroProduto();
    const cinto = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        '[data-testid="busca-da-peca-entregue"] button',
      ),
    ).find((b) => b.querySelector("strong")?.textContent === "Cinto");
    await clicar(cinto);

    expect(escolhida()).toBe("");
    expect(hospedeiro.textContent).toContain(
      "Não há Cinto no estoque. Escolha outra peça.",
    );
    expect(
      hospedeiro.querySelector('[data-testid="busca-da-peca-entregue"]'),
    ).not.toBeNull();
  });

  it("vale: a chamada segue igual à de antes, sem p_entregues, mesmo com uma peça escolhida antes", async () => {
    respostas.set("admin_devolucao_concluir", {
      ...CONCLUIDA_COM_G,
      resolucao: "vale",
      entregues: [],
    });
    await abrirConclusao();
    await clicar(chip("G"));
    await clicar(botao("Vale-troca"));
    expect(
      hospedeiro.querySelector('[data-testid="peca-entregue-na-troca"]'),
    ).toBeNull();
    await clicar(botao("Concluir devolução"));

    expect(chamadasDaConclusao()).toHaveLength(1);
    expect(chamadasDaConclusao()[0][1]).not.toHaveProperty("p_entregues");
    expect(toast.success).toHaveBeenCalledWith(
      "Devolução concluída. 1 unidade voltou ao estoque.",
    );
  });
});

describe("lerResultadoConclusaoDoPainel: a lista 'entregues'", () => {
  const base = {
    id: "00000000-0000-4000-8000-000000000001",
    status: "concluida",
    resolucao: "troca",
    reestocados: 0,
  };

  it("ausente (loja sem a migration) vira lista vazia, e o aviso não fala de estoque", () => {
    const r = lerResultadoConclusao(base);
    expect(r?.entregues).toEqual([]);
    expect(fraseDasPecasEntregues(r?.entregues ?? [])).toBe("");
  });

  it("linha sem produto, sem nome ou com quantidade inválida fica de fora", () => {
    const r = lerResultadoConclusao({
      ...base,
      entregues: [
        { product_id: "p-1", quantidade: 1, produto: "Blusa", tamanho: "G" },
        { quantidade: 1, produto: "Sem id" },
        { product_id: "p-2", quantidade: 0, produto: "Zero" },
        { product_id: "p-3", quantidade: "x", produto: "Texto" },
        { product_id: "p-4", quantidade: 2 },
        "lixo",
        { product_id: "p-5", quantidade: 2, produto: "Bolsa", tamanho: "  " },
      ],
    });
    expect(r?.entregues).toEqual([
      {
        product_id: "p-1",
        variant_id: null,
        quantidade: 1,
        produto: "Blusa",
        tamanho: "G",
      },
      {
        product_id: "p-5",
        variant_id: null,
        quantidade: 2,
        produto: "Bolsa",
        tamanho: null,
      },
    ]);
    expect(fraseDasPecasEntregues(r?.entregues ?? [])).toBe(
      "Saiu do estoque: 1 Blusa G, 2 Bolsa.",
    );
  });

  it("entregues que não é lista vira lista vazia", () => {
    expect(
      lerResultadoConclusao({ ...base, entregues: { product_id: "p-1" } })
        ?.entregues,
    ).toEqual([]);
  });
});
