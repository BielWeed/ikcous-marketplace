// @vitest-environment jsdom
//
// A TROCA (20261683000000) e o que voltou de verdade (LOTE-776):
// - item marcado "Não veio" não entra na troca: os produtos oferecidos, a
//   quantidade sugerida e a diferença de preço contam só o que voltou (a MESMA
//   conta do vale e do reembolso, `centavosDosItensQueNaoVieram`), e o aviso
//   do "Não veio" aparece também na troca;
// - marcar "Não veio" DEPOIS de escolher a peça desfaz a escolha (nada velho);
// - tudo "Não veio": a troca não conclui (nenhuma peça voltou);
// - dois produtos diferentes: as duas peças vão em `p_entregues` e a diferença
//   compara a SOMA das entregues com o que voltou.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, invoke, createSignedUrl, toast, respostas, tabelas } = vi.hoisted(
  () => ({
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
  }),
);

/** `from(tabela).select().in().order()` — devolve as linhas da tabela (o filtro é do servidor). */
function consulta(tabela: string) {
  const resultado = () =>
    Promise.resolve({ data: tabelas.get(tabela) ?? [], error: null });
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
  protocolo: "DV261129-TROCA2",
  order_id: "o-1",
  cliente_nome: "Maria",
  cliente_whatsapp: "34999999999",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  status: "recebida",
  resolucao_desejada: "troca",
  metodo_retorno: "entrega_na_loja",
  modalidade: "local",
  valor_itens: 140,
  prazo_ate: "2026-12-05",
  created_at: "2026-11-28T10:00:00Z",
};

const BLUSA = {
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

const CINTO = {
  ...BLUSA,
  id: "di-2",
  order_item_id: "oi-2",
  product_id: "p-9",
  variant_id: null,
  product_name: "Cinto",
  valor_unitario: 40,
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
  itens: [BLUSA, CINTO],
  eventos: [],
  pedido: {
    id: "o-1",
    total: 140,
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

const variacao = (id: string, value: string, estoque: number) => ({
  id,
  product_id: "p-1",
  name: "Tamanho",
  value,
  price_override: null,
  stock_increment: estoque,
  active: true,
});

const CONCLUIDA = {
  id: "00000000-0000-4000-8000-000000000001",
  status: "concluida",
  resolucao: "troca",
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  reestocados: 0,
  sem_tamanho: 0,
  fora_do_estoque: 0,
  entregues: [],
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
  respostas.set("admin_desistencias_listar", { total: 0, itens: [] });
  respostas.set("admin_devolucoes_listar", {
    total: 1,
    contagem: { recebida: 1 },
    itens: [LINHA],
  });
  respostas.set("devolucao_detalhe", DETALHE);
  respostas.set("admin_devolucao_concluir", CONCLUIDA);
  tabelas.set("produtos", [
    {
      id: "p-1",
      nome: "Blusa",
      preco_venda: 100,
      estoque: 0,
      ativo: true,
      deleted_at: null,
    },
    {
      id: "p-9",
      nome: "Cinto",
      preco_venda: 40,
      estoque: 5,
      ativo: true,
      deleted_at: null,
    },
  ]);
  tabelas.set("product_variants", [
    variacao("v-p", "P", 3),
    variacao("v-m", "M", 3),
    variacao("v-g", "G", 3),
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

/** O chip do tamanho da Blusa (o texto leva "(N em estoque)" só para o leitor de tela). */
function chip(valor: string): HTMLButtonElement | undefined {
  const grupo = hospedeiro.querySelector('[aria-label="Tamanhos de Blusa"]');
  return Array.from(grupo?.querySelectorAll("button") ?? []).find((b) =>
    b.textContent?.startsWith(`${valor} (`),
  );
}

/** O botão de condição do item N (na ordem da ficha). */
function condicao(n: number, rotulo: string): HTMLButtonElement | undefined {
  const grupo = hospedeiro
    .querySelectorAll('[aria-label^="Condição de"]')
    .item(n);
  return Array.from(grupo?.querySelectorAll("button") ?? []).find(
    (b) => b.textContent?.trim() === rotulo,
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
}

const chamadasDaConclusao = () =>
  rpc.mock.calls.filter(([nome]) => nome === "admin_devolucao_concluir");

const escolhida = () =>
  hospedeiro.querySelector('[data-testid="peca-entregue-escolhida"]')
    ?.textContent ?? "";

const diferenca = () =>
  hospedeiro.querySelector('[data-testid="diferenca-da-troca"]')?.textContent ??
  null;

describe("troca: o que 'Não veio' fica fora", () => {
  it("Cinto 'Não veio': não é oferecido, a diferença compara só a Blusa que voltou e o aviso aparece na troca", async () => {
    await abrirConclusao();
    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(condicao(1, "Não veio"));

    // O Cinto não voltou: nada de "Tamanhos de Cinto" para escolher.
    expect(hospedeiro.querySelector('[aria-label="Tamanhos de Cinto"]')).toBe(
      null,
    );
    await clicar(chip("G"));
    // Blusa G (100) por uma Blusa que voltou (100): nada a combinar. Antes, a
    // tela comparava com os 140 cheios e mandava "combinar" R$ 40.
    expect(diferenca()).toBeNull();
    expect(
      hospedeiro.querySelector('[data-testid="aviso-item-fora-do-valor"]')
        ?.textContent,
    ).toMatch(
      /Cinto como "Não veio": a diferença da troca já desconta R\$\s40,00 desse item\./,
    );

    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [{ product_id: "p-1", variant_id: "v-g", quantidade: 1 }],
      }),
    );
  });

  it("duas linhas da Blusa, uma 'Não veio': a quantidade sugerida é 1, não 2", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 200,
      itens: [
        BLUSA,
        { ...BLUSA, id: "di-3", order_item_id: "oi-3", variant_id: "v-p" },
      ],
    });
    await abrirConclusao();
    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(condicao(1, "Não veio"));
    await clicar(chip("M"));

    expect(escolhida()).toContain("Sai do estoque: 1 Blusa M");
    expect(diferenca()).toBeNull();
  });

  it("marcar 'Não veio' DEPOIS de escolher a peça desfaz a escolha e avisa", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 200,
      itens: [
        BLUSA,
        { ...BLUSA, id: "di-3", order_item_id: "oi-3", variant_id: "v-p" },
      ],
    });
    await abrirConclusao();
    await clicar(chip("M"));
    expect(escolhida()).toContain("Sai do estoque: 2 Blusa M");

    await clicar(condicao(1, "Não veio"));
    // A escolha de 2 ficou velha: some, e a lojista escolhe de novo.
    expect(escolhida()).toBe("");
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Você mudou o que voltou: escolha de novo a peça que a cliente leva.",
    );
    await clicar(chip("M"));
    expect(escolhida()).toContain("Sai do estoque: 1 Blusa M");
  });

  it("tudo 'Não veio': a troca não conclui, diz por quê e não chama o servidor", async () => {
    await abrirConclusao();
    await clicar(chip("G"));
    await clicar(condicao(0, "Não veio"));
    await clicar(condicao(1, "Não veio"));

    const frase =
      "Nenhuma peça voltou: não dá para trocar. Use Reprovar ou marque o que chegou.";
    expect(
      hospedeiro.querySelector('[data-testid="troca-sem-peca-que-voltou"]')
        ?.textContent,
    ).toBe(frase);
    expect(
      hospedeiro.querySelector('[data-testid="peca-entregue-na-troca"]'),
    ).toBeNull();
    const concluir = botao("Concluir devolução");
    expect(concluir?.disabled).toBe(true);
    expect(concluir?.getAttribute("aria-describedby")).toBe(
      hospedeiro.querySelector('[data-testid="troca-sem-peca-que-voltou"]')?.id,
    );
    await clicar(concluir);
    expect(chamadasDaConclusao()).toHaveLength(0);

    // No vale o botão continua: o "tudo Não veio" só trava a TROCA.
    await clicar(botao("Vale-troca"));
    expect(botao("Concluir devolução")?.disabled).toBe(false);
  });
});

describe("troca: mais de uma peça entregue", () => {
  it("dois produtos devolvidos: as duas peças vão em p_entregues e a diferença compara a soma", async () => {
    await abrirConclusao();
    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(condicao(1, "Nova, sem uso"));
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[aria-label="Tamanhos de Cinto"] button',
      ),
    );
    await clicar(chip("G"));

    expect(escolhida()).toContain("Sai do estoque: 1 Cinto");
    expect(escolhida()).toContain("Sai do estoque: 1 Blusa G");
    // 100 + 40 entregues por 140 que voltaram: nada a combinar.
    expect(diferenca()).toBeNull();

    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()).toHaveLength(1);
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [
          { product_id: "p-9", variant_id: null, quantidade: 1 },
          { product_id: "p-1", variant_id: "v-g", quantidade: 1 },
        ],
      }),
    );
  });

  it("outro tamanho do MESMO produto troca a escolha (M -> G), não soma duas peças", async () => {
    await abrirConclusao();
    await clicar(chip("M"));
    await clicar(chip("G"));

    expect(chip("M")?.getAttribute("aria-pressed")).toBe("false");
    expect(chip("G")?.getAttribute("aria-pressed")).toBe("true");
    expect(escolhida()).not.toContain("Blusa M");
    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(condicao(1, "Nova, sem uso"));
    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [{ product_id: "p-1", variant_id: "v-g", quantidade: 1 }],
      }),
    );
  });

  it("borda: 20 peças é o teto do servidor; a 21ª não entra e a tela diz por quê", async () => {
    const vinte = Array.from({ length: 20 }, (_, i) => `p-x${i}`);
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 200,
      itens: vinte.map((id, i) => ({
        ...CINTO,
        id: `di-x${i}`,
        order_item_id: `oi-x${i}`,
        product_id: id,
        product_name: `Peça ${i}`,
        valor_unitario: 10,
      })),
    });
    tabelas.set(
      "produtos",
      vinte.map((id, i) => ({
        id,
        nome: `Peça ${i}`,
        preco_venda: 10,
        estoque: 1,
        ativo: true,
        deleted_at: null,
      })),
    );
    tabelas.set("product_variants", []);
    respostas.set("get_admin_products_paged", {
      data: [
        {
          id: "p-saia",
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
    for (const botaoDaPeca of Array.from(
      hospedeiro.querySelectorAll<HTMLElement>(
        '[aria-label^="Tamanhos de Peça"] button',
      ),
    )) {
      await clicar(botaoDaPeca);
    }
    expect(
      hospedeiro.querySelectorAll('[data-testid="tirar-peca-entregue"]'),
    ).toHaveLength(20);

    await clicar(botao("Outro produto"));
    for (let i = 0; i < 50; i++) {
      if (
        hospedeiro.querySelector(
          '[data-testid="busca-da-peca-entregue"] button',
        )
      )
        break;
      await act(async () => {
        await new Promise((ok) => setTimeout(ok, 20));
      });
    }
    await drenar();
    const saia = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        '[data-testid="busca-da-peca-entregue"] button',
      ),
    ).find((b) => b.querySelector("strong")?.textContent === "Saia");
    await clicar(saia);

    expect(escolhida()).not.toContain("Saia");
    expect(
      hospedeiro.querySelectorAll('[data-testid="tirar-peca-entregue"]'),
    ).toHaveLength(20);
    expect(hospedeiro.textContent).toContain(
      "Uma troca leva até 20 peças diferentes. Tire uma antes de escolher outra.",
    );
  });

  it("'Tirar' tira só aquela peça; a quantidade de cada uma muda sozinha", async () => {
    await abrirConclusao();
    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(condicao(1, "Nova, sem uso"));
    await clicar(
      hospedeiro.querySelector<HTMLElement>(
        '[aria-label="Tamanhos de Cinto"] button',
      ),
    );
    await clicar(chip("G"));
    // "Uma peça a mais" da Blusa G (a segunda linha).
    const mais = hospedeiro.querySelectorAll<HTMLElement>(
      '[aria-label="Uma peça a mais"]',
    );
    expect(mais).toHaveLength(2);
    await clicar(mais[1]);
    expect(escolhida()).toContain("Sai do estoque: 2 Blusa G");
    expect(escolhida()).toContain("Sai do estoque: 1 Cinto");
    // 200 + 40 por 140: a diferença é da SOMA.
    expect(diferenca()).toMatch(
      /As peças entregues custam R\$\s100,00 a mais que as devolvidas: combine a diferença com a cliente\./,
    );

    const tirar = hospedeiro.querySelectorAll<HTMLElement>(
      '[data-testid="tirar-peca-entregue"]',
    );
    await clicar(tirar[0]);
    expect(escolhida()).not.toContain("Cinto");
    expect(escolhida()).toContain("Sai do estoque: 2 Blusa G");
    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [{ product_id: "p-1", variant_id: "v-g", quantidade: 2 }],
      }),
    );
  });
});

/** Abre "Outro produto" (a busca do PDV carrega sob demanda) e escolhe `nome`. */
async function escolherNaBusca(nome: string) {
  await clicar(botao("Outro produto"));
  for (let i = 0; i < 50; i++) {
    if (
      hospedeiro.querySelector('[data-testid="busca-da-peca-entregue"] button')
    )
      break;
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 20));
    });
  }
  await drenar();
  await clicar(
    Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        '[data-testid="busca-da-peca-entregue"] button',
      ),
    ).find((b) => b.querySelector("strong")?.textContent === nome),
  );
}

// Revisão do #2313: a peça da busca sugeria SEMPRE o total que voltou, mesmo
// com peças já na lista (2 Blusas voltam, Blusa G = 2, Calça sugeria 2 de novo:
// 4 saíam do estoque por 2 devolvidas). Agora sugere o que FALTA (piso 1).
describe("troca: a peça acrescentada sugere o que falta", () => {
  beforeEach(() => {
    respostas.set("get_admin_products_paged", {
      data: [
        {
          id: "p-calca",
          nome: "Calça",
          preco_venda: 50,
          estoque: 9,
          imagem_url: null,
          imagem_urls: null,
          product_variants: [],
        },
      ],
      total_count: 1,
    });
  });

  it("2 Blusas voltam, Blusa G leva as 2: a Calça acrescentada sugere 1 (o piso), não 2", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 200,
      itens: [{ ...BLUSA, quantidade: 2 }],
    });
    await abrirConclusao();
    await clicar(chip("G"));
    expect(escolhida()).toContain("Sai do estoque: 2 Blusa G");

    await escolherNaBusca("Calça");
    expect(escolhida()).toContain("Sai do estoque: 2 Blusa G");
    expect(escolhida()).toContain("Sai do estoque: 1 Calça");
    expect(escolhida()).not.toContain("2 Calça");
  });

  it("3 Blusas voltam, Blusa G fica com 1: a Calça acrescentada sugere as 2 que faltam", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 300,
      itens: [{ ...BLUSA, quantidade: 3 }],
    });
    await abrirConclusao();
    await clicar(chip("G"));
    const menos = () =>
      hospedeiro.querySelector<HTMLElement>('[aria-label="Uma peça a menos"]');
    await clicar(menos());
    await clicar(menos());
    expect(escolhida()).toContain("Sai do estoque: 1 Blusa G");

    await escolherNaBusca("Calça");
    expect(escolhida()).toContain("Sai do estoque: 2 Calça");

    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [
          { product_id: "p-1", variant_id: "v-g", quantidade: 1 },
          { product_id: "p-calca", variant_id: null, quantidade: 2 },
        ],
      }),
    );
  });

  it("escolher de novo na busca a MESMA peça não conta ela contra ela mesma", async () => {
    respostas.set("devolucao_detalhe", {
      ...DETALHE,
      valor_itens: 200,
      itens: [{ ...BLUSA, quantidade: 2 }],
    });
    await abrirConclusao();
    await escolherNaBusca("Calça");
    expect(escolhida()).toContain("Sai do estoque: 2 Calça");
    // A mesma Calça de novo substitui a linha: sugere as 2 que voltaram, e não
    // 2 - 2 (a linha que está sendo trocada não é "outra peça já escolhida").
    await escolherNaBusca("Calça");
    expect(escolhida()).toContain("Sai do estoque: 2 Calça");
    expect(
      hospedeiro.querySelectorAll('[data-testid="tirar-peca-entregue"]'),
    ).toHaveLength(1);
  });
});

// Dois tamanhos do MESMO produto: o chip de um produto devolvido TROCA a peça
// daquele produto, mas a busca ACRESCENTA outro tamanho (só troca a do mesmo
// produto E tamanho). Sem isto a cliente leva Blusa M e Blusa G, e só uma das
// duas sai do estoque.
describe("troca: dois tamanhos do mesmo produto escolhidos pela busca", () => {
  const tamanhoDaBusca = (id: string, value: string) => ({
    id,
    name: "Tamanho",
    value,
    price_override: null,
    stock_increment: 3,
    active: true,
    image_url: null,
  });

  beforeEach(() => {
    respostas.set("get_admin_products_paged", {
      data: [
        {
          id: "p-1",
          nome: "Blusa",
          preco_venda: 100,
          estoque: 6,
          imagem_url: null,
          imagem_urls: null,
          product_variants: [
            tamanhoDaBusca("v-m", "M"),
            tamanhoDaBusca("v-g", "G"),
          ],
        },
      ],
      total_count: 1,
    });
  });

  /** Abre a busca, abre o produto (tem tamanhos) e escolhe o tamanho. */
  async function escolherTamanhoNaBusca(produto: string, tamanho: string) {
    await escolherNaBusca(produto);
    await clicar(
      Array.from(
        hospedeiro.querySelectorAll<HTMLButtonElement>(
          '[data-testid="busca-da-peca-entregue"] button',
        ),
      ).find((b) => b.querySelector("strong")?.textContent === tamanho),
    );
  }

  const linhasDaTroca = () =>
    Array.from(
      hospedeiro.querySelectorAll<HTMLElement>(
        '[data-testid="peca-entregue-escolhida"] p',
      ),
    )
      .map((p) => p.textContent ?? "")
      .filter((frase) => frase.startsWith("Sai do estoque"));

  it("Blusa M (chip) e Blusa G (busca) ficam as DUAS; 'Tirar' e +/- mexem só na linha certa", async () => {
    await abrirConclusao();
    await clicar(condicao(0, "Nova, sem uso"));
    await clicar(condicao(1, "Nova, sem uso"));
    await clicar(chip("M"));
    await escolherTamanhoNaBusca("Blusa", "Tamanho G");

    expect(linhasDaTroca()).toEqual([
      "Sai do estoque: 1 Blusa M",
      "Sai do estoque: 1 Blusa G",
    ]);

    // "Uma peça a mais" da G (a segunda linha) não mexe na M.
    const mais = hospedeiro.querySelectorAll<HTMLElement>(
      '[aria-label="Uma peça a mais"]',
    );
    expect(mais).toHaveLength(2);
    await clicar(mais[1]);
    expect(linhasDaTroca()).toEqual([
      "Sai do estoque: 1 Blusa M",
      "Sai do estoque: 2 Blusa G",
    ]);

    // "Tirar" a G não leva a M junto.
    const tirar = hospedeiro.querySelectorAll<HTMLElement>(
      '[data-testid="tirar-peca-entregue"]',
    );
    expect(tirar).toHaveLength(2);
    await clicar(tirar[1]);
    expect(linhasDaTroca()).toEqual(["Sai do estoque: 1 Blusa M"]);

    await clicar(botao("Concluir devolução"));
    expect(chamadasDaConclusao()[0][1]).toEqual(
      expect.objectContaining({
        p_entregues: [{ product_id: "p-1", variant_id: "v-m", quantidade: 1 }],
      }),
    );
  });

  it("escolher na busca o MESMO tamanho de novo troca a linha, não duplica", async () => {
    await abrirConclusao();
    await escolherTamanhoNaBusca("Blusa", "Tamanho G");
    await escolherTamanhoNaBusca("Blusa", "Tamanho G");
    expect(linhasDaTroca()).toEqual(["Sai do estoque: 1 Blusa G"]);
  });
});
