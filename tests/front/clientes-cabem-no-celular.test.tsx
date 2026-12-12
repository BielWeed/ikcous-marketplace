// @vitest-environment jsdom
//
// Painel simples, onda J (J4) — Clientes no celular de 360px:
//   - o número de "Pedidos" do cartão compacto fica DENTRO do cartão (a linha
//     de baixo é uma grade `minmax(0,1fr)_auto`: o rótulo do total cede, o
//     número não é empurrado para fora);
//   - o tipo de conta aparece em português na lista e na ficha, nunca o valor
//     cru do banco ("customer");
//   - o menu diz "Ver ficha do cliente" e a ficha fala "carrinho"/"itens".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { AdminCustomersView as TipoClientes } from "@/views/admin/AdminCustomersView";
import type { AdminUserDetailView as TipoFicha } from "@/views/admin/AdminUserDetailView";

const h = vi.hoisted(() => ({
  modo: "compact" as "compact" | "detailed",
  // O que a RPC da ficha devolve; cada teste da ficha ajusta.
  papelDaFicha: "customer",
  linhasDoCarrinho: [{ product_id: "p-1", quantity: 3 }] as Array<{
    product_id: string;
    quantity: number;
  }>,
}));

// Nomes SEM as palavras "Cliente"/"Administrador": o texto do selo de papel
// não pode ser confundido com o nome da pessoa.
const NOME_DA_FICHA = "Marina Souza";

function conta(
  id: string,
  nome: string,
  role: string,
  ordens: number,
  gasto: number,
) {
  return {
    id,
    email: `${id}@teste.com`,
    full_name: nome,
    phone: null,
    role,
    created_at: "2026-08-01T00:00:00Z",
    orders_count: ordens,
    total_spent: gasto,
    last_order_date: null,
  };
}

// Um de cada papel que o CHECK do banco aceita.
const clientes = [
  conta("a1", "Paulo Lima", "customer", 3, 150.5),
  conta("a2", "Rita Gomes", "admin", 0, 0),
  conta("a3", "Caio Alves", "gerente", 1, 20),
  conta("a4", "Tania Reis", "vendedor", 2, 40),
];

const PAPEL_ESPERADO_POR_NOME: ReadonlyArray<readonly [string, string]> = [
  ["Paulo Lima", "Cliente"],
  ["Rita Gomes", "Administrador"],
  ["Caio Alves", "Gerente"],
  ["Tania Reis", "Vendedor"],
];

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string) => {
      if (nome === "get_admin_customers_paged") {
        return Promise.resolve({
          data: {
            data: clientes,
            total_count: 4,
            stats: {
              total_customers: 4,
              global_ltv: 150.5,
              global_orders: 3,
              new_customers_30d: 0,
            },
          },
          error: null,
        });
      }
      return Promise.resolve({
        data: {
          profile: {
            id: "00000000-0000-4000-8000-000000000001",
            full_name: NOME_DA_FICHA,
            role: h.papelDaFicha,
            created_at: "2026-02-07T00:00:00Z",
            email: "prova@exemplo.com",
            whatsapp: "34999999999",
          },
          orders: [],
          cart_items: h.linhasDoCarrinho.map((l, i) => ({
            id: `ci-${i}`,
            product_id: l.product_id,
            quantity: l.quantity,
            created_at: "2026-09-01T00:00:00Z",
          })),
          addresses: [],
        },
        error: null,
      });
    },
    from: () => ({
      select: () => {
        const resposta = Promise.resolve({ data: [], error: null });
        return Object.assign(resposta, {
          in: () => resposta,
          eq: () => resposta,
          order: () => resposta,
        });
      },
      delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
    }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "admin-1" } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/utils/admin_cache", () => ({
  cachedCustomersData: null,
  setCachedCustomersData: vi.fn(),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({
    prefetchView: vi.fn(),
    prefetchAll: vi.fn(),
    prefetchViewPromise: vi.fn(),
    prefetchImage: vi.fn(),
  }),
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

let AdminCustomersView: typeof TipoClientes;
let AdminUserDetailView: typeof TipoFicha;

beforeAll(async () => {
  ({ AdminCustomersView } = await import("@/views/admin/AdminCustomersView"));
  ({ AdminUserDetailView } = await import("@/views/admin/AdminUserDetailView"));
}, 60_000);

describe("Clientes no celular (J4)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    h.papelDaFicha = "customer";
    h.linhasDoCarrinho = [{ product_id: "p-1", quantity: 3 }];
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    // O modo é lido na montagem da tela (depois do `beforeEach`): o
    // `getItem` consulta `h.modo` na hora, não uma cópia feita aqui.
    vi.stubGlobal("localStorage", {
      getItem: (c: string) =>
        c === "admin_customers_view_mode" ? h.modo : null,
      setItem: () => {},
      removeItem: () => {},
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function abrirLista() {
    await act(async () => {
      raiz.render(<AdminCustomersView active={true} onNavigate={vi.fn()} />);
    });
    // O fetch sai de um timer de 320 ms dentro da tela.
    await act(async () => {
      await esperar(500);
    });
  }

  async function abrirFicha() {
    await act(async () => {
      raiz.render(
        <AdminUserDetailView
          userId="00000000-0000-4000-8000-000000000001"
          onBack={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperar(50);
    });
  }

  /** O selo de papel de CADA linha da lista, achado pelo nome da pessoa
   * (o `h4` e o selo dividem o mesmo contêiner nos dois modos). */
  function selosPorNome(): Map<string, string> {
    const mapa = new Map<string, string>();
    for (const h4 of hospedeiro.querySelectorAll("h4")) {
      const selo = h4.parentElement?.querySelector('[data-slot="badge"]');
      if (selo) mapa.set(h4.textContent?.trim() ?? "", selo.textContent ?? "");
    }
    return mapa;
  }

  it("as duas ações da barra têm o mesmo desenho e ícones soltos", async () => {
    await abrirLista();

    const acoes = document.body.querySelector(
      '[aria-label="Ações dos clientes"]',
    );
    const botoes = [...(acoes?.querySelectorAll("button") ?? [])];
    expect(botoes.map((botao) => botao.textContent)).toEqual([
      "Perguntas e avaliações",
      "Avisar clientes",
    ]);
    for (const botao of botoes) {
      for (const classe of [
        "flex-1",
        "min-h-14",
        "rounded-[1.125rem]",
        "text-sm",
        "leading-tight",
        "text-left",
        "gap-2.5",
        "px-3.5",
      ]) {
        expect(botao.classList.contains(classe), classe).toBe(true);
      }
      expect(botao.className).not.toContain("flex-[0.8]");
      expect(botao.className).not.toContain("text-xs");
      expect(botao.querySelector(".truncate")).toBeNull();
      const icone = botao.querySelector("svg")!;
      expect(icone).not.toBeNull();
      expect(icone.classList.contains("size-[22px]")).toBe(true);
      expect(icone.classList.contains("shrink-0")).toBe(true);
      expect(icone.getAttribute("stroke-width")).toBe("1.9");
      expect(icone.getAttribute("class")).not.toMatch(/rounded|border|bg-|p-/);
    }
    expect(
      botoes[0].querySelector("svg")?.classList.contains("text-violet-300"),
    ).toBe(true);
    // O ícone de "Avisar clientes" herda a cor do botão: o CSS dos temas do
    // painel (`.admin-acoes-da-barra .admin-barra-principal`) troca fundo e
    // texto do botão, e uma cor fixa no ícone sumia no tema Claro (preto sobre preto).
    expect(botoes[1].querySelector("svg")?.getAttribute("class")).not.toMatch(
      /(^|\s)text-/,
    );
  });

  it("(a) a lista compacta mostra o papel EXATO de cada linha, em português", async () => {
    h.modo = "compact";
    await abrirLista();

    const selos = selosPorNome();
    for (const [nome, papel] of PAPEL_ESPERADO_POR_NOME) {
      expect(selos.get(nome), nome).toBe(papel);
    }
    const texto = hospedeiro.textContent ?? "";
    expect(texto).not.toMatch(/customer/i);
    expect(texto).not.toMatch(/\badmin\b/);
  });

  it("(a) o modo detalhado também mostra o papel exato de cada linha", async () => {
    h.modo = "detailed";
    await abrirLista();

    const selos = selosPorNome();
    for (const [nome, papel] of PAPEL_ESPERADO_POR_NOME) {
      expect(selos.get(nome), nome).toBe(papel);
    }
    expect(hospedeiro.textContent ?? "").not.toMatch(/customer/i);
  });

  it("(b) o total e os pedidos usam uma linha flexível, que pode quebrar sem sair do cartão", async () => {
    h.modo = "compact";
    await abrirLista();

    // Sobe do rótulo "Total já comprado" (span > coluna > linha de KPIs).
    const rotuloTotal = [...hospedeiro.querySelectorAll("span")].find(
      (s) => s.textContent?.trim() === "Total já comprado",
    );
    expect(rotuloTotal).toBeDefined();
    const linha = rotuloTotal!.parentElement?.parentElement;
    // A v6 usa toda a largura do celular. Os dois números ficam lado a lado
    // quando cabem e a linha quebra quando o total exige mais espaço.
    expect(linha?.className).toContain("flex");
    expect(linha?.className).toContain("flex-wrap");
    expect(linha?.className).toContain("min-w-0");

    expect(rotuloTotal!.className).not.toContain("tracking-[0.2em]");
    expect(rotuloTotal!.className).toContain("tracking-wide");
    expect(rotuloTotal!.className).toContain("break-words");
    expect(rotuloTotal!.className).toContain("min-w-0");

    // O número de "Pedidos" continua DENTRO do mesmo cartão, ao lado do
    // rótulo (primeira linha: 3 pedidos).
    const rotuloPedidos = [...linha!.querySelectorAll("span")].find(
      (s) => s.textContent?.trim() === "Pedidos",
    );
    expect(rotuloPedidos).toBeDefined();
    const cartao = linha!.closest('[role="button"]');
    expect(cartao).not.toBeNull();
    expect(cartao!.contains(rotuloPedidos!)).toBe(true);
    expect(rotuloPedidos!.nextElementSibling?.textContent?.trim()).toBe("3");
    expect(cartao!.contains(rotuloPedidos!.nextElementSibling)).toBe(true);
  });

  it("(b2) os números ficam legíveis sobre a superfície do cartão compacto", async () => {
    h.modo = "compact";
    await abrirLista();

    const rotuloTotal = [...hospedeiro.querySelectorAll("span")].find(
      (s) => s.textContent?.trim() === "Total já comprado",
    );
    expect(rotuloTotal).toBeDefined();
    const linha = rotuloTotal!.parentElement?.parentElement;
    const cartao = linha!.closest('[role="button"]');
    expect(cartao?.className).toContain("rounded-2xl");
    expect(cartao?.className).toContain("border-admin-border");
    const rotuloPedidos = [...linha!.querySelectorAll("span")].find(
      (s) => s.textContent?.trim() === "Pedidos",
    );
    expect(rotuloPedidos).toBeDefined();
    // Dinheiro segue inteiro e agora usa 18px. O cartão ocupa uma coluna
    // inteira no celular; o par quebra de linha quando necessário.
    const valorTotal = rotuloTotal!.nextElementSibling;
    expect(valorTotal?.className).toContain("whitespace-nowrap");
    expect(valorTotal?.className).toContain("text-lg");
    expect(valorTotal?.className).toContain("text-emerald-400");
    expect(valorTotal?.className).not.toContain("break-words");
    expect(rotuloPedidos!.nextElementSibling?.className).toContain("text-lg");
    expect(cartao?.className).toContain("px-3");
    expect(cartao?.className).toContain("py-2");

    for (const rotulo of [rotuloTotal!, rotuloPedidos!]) {
      // Rótulo em frase normal, 12px, cinza 300 — não uppercase miúdo cinza 600.
      expect(rotulo.className).toContain("text-xs");
      expect(rotulo.className).toContain("text-zinc-300");
      expect(rotulo.className).not.toContain("uppercase");
      expect(rotulo.className).not.toContain("text-zinc-600");
    }
  });

  it("(b3) o total reserva sua largura e Pedidos pode passar para a linha seguinte", async () => {
    h.modo = "compact";
    await abrirLista();

    const rotuloTotal = [...hospedeiro.querySelectorAll("span")].find(
      (s) => s.textContent?.trim() === "Total já comprado",
    );
    expect(rotuloTotal).toBeDefined();
    const linha = rotuloTotal!.parentElement?.parentElement;
    expect(linha?.className).toContain("flex-wrap");
    expect(rotuloTotal!.parentElement?.className).toContain("flex-[1_1_auto]");
    const pedidos = [...linha!.querySelectorAll("span")].find(
      (s) => s.textContent === "Pedidos",
    )!;
    expect(pedidos.parentElement?.className).toContain("flex-[1_1_60px]");
    expect(rotuloTotal!.nextElementSibling?.className).toContain(
      "whitespace-nowrap",
    );
  });

  it("(b4) o compacto usa uma coluna no celular e até três no desktop, com padding enxuto", async () => {
    h.modo = "compact";
    await abrirLista();

    const rotuloTotal = [...hospedeiro.querySelectorAll("span")].find(
      (s) => s.textContent?.trim() === "Total já comprado",
    );
    expect(rotuloTotal).toBeDefined();
    const cartao = rotuloTotal!.closest('[role="button"]');
    expect(cartao).not.toBeNull();
    const classes = (cartao?.className ?? "").split(/\s+/);
    expect(classes).toContain("px-3");
    expect(classes).toContain("min-w-0");
    expect(classes).not.toContain("overflow-hidden");
    expect(cartao!.parentElement?.className).toContain("grid-cols-1");
    expect(cartao!.parentElement?.className).toContain("md:grid-cols-2");
    expect(cartao!.parentElement?.className).toContain(
      "min-[1440px]:grid-cols-3",
    );
  });

  it("o menu diz 'Ver ficha do cliente' e não mais 'Ver Perfil Elite'", async () => {
    h.modo = "compact";
    await abrirLista();

    const menu = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label="Gestão de Cliente: Paulo Lima"]',
    )!;
    await act(async () => menu.click());
    const texto =
      document.body.querySelector('[role="dialog"]')?.textContent ?? "";
    expect(texto).toContain("Ver ficha do cliente");
    expect(texto).not.toContain("Perfil Elite");
  });

  /** O selo de papel da ficha: está no mesmo contêiner do nome (CardTitle). */
  function seloDaFicha(): string | undefined {
    const titulo = [
      ...hospedeiro.querySelectorAll('[data-slot="card-title"]'),
    ].find((t) => t.textContent?.trim() === NOME_DA_FICHA);
    return titulo?.parentElement?.querySelector('[data-slot="badge"]')
      ?.textContent;
  }

  async function abrirAbaCarrinho() {
    const aba = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Carrinho"),
    );
    expect(aba).toBeDefined();
    await act(async () => {
      // Radix troca a aba no mousedown, não no click.
      aba!.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
      aba!.click();
      await esperar(20);
    });
  }

  it("(c) a ficha de um administrador mostra 'Administrador' no selo, e não 'Cliente'", async () => {
    h.papelDaFicha = "admin";
    await abrirFicha();

    expect(seloDaFicha()).toBe("Administrador");
    expect(hospedeiro.textContent ?? "").not.toMatch(/\badmin\b/);
  });

  it("(c) a ficha de um cliente mostra 'Cliente' no selo, nunca o valor cru", async () => {
    h.papelDaFicha = "customer";
    await abrirFicha();

    expect(seloDaFicha()).toBe("Cliente");
    expect(hospedeiro.textContent ?? "").not.toMatch(/customer/i);
  });

  it("(c) a aba do carrinho fala 'carrinho' e conta produtos, no singular", async () => {
    h.papelDaFicha = "customer";
    // Uma linha com quantidade 3: o selo, a aba e o resumo do topo contam a
    // mesma coisa, produtos diferentes ("1 produto"), nunca unidades (J2-D).
    h.linhasDoCarrinho = [{ product_id: "p-1", quantity: 3 }];
    await abrirFicha();
    await abrirAbaCarrinho();

    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("Carrinho do cliente");
    expect(texto).toContain("Itens no carrinho quando você abriu esta ficha");
    expect(texto).toContain("1 produto");
    expect(texto).not.toContain("1 produtos");
    expect(texto).not.toContain("estrutura de checkout");
    expect(texto).not.toContain("Elementos");
    expect(texto).not.toContain("Auditoria de Carrinho");
  });

  it("(c) com duas linhas no carrinho a aba diz '2 produtos'", async () => {
    h.papelDaFicha = "customer";
    h.linhasDoCarrinho = [
      { product_id: "p-1", quantity: 1 },
      { product_id: "p-2", quantity: 1 },
    ];
    await abrirFicha();
    await abrirAbaCarrinho();

    expect(hospedeiro.textContent ?? "").toContain("2 produtos");
  });

  // A ficha só lê o carrinho ao abrir: nada de "agora", "tempo real" nem
  // bolinha pulsando, que prometiam uma atualização que não existe.
  it("(c) a aba do carrinho diz que mostra o carrinho de quando a ficha abriu, sem pulsar", async () => {
    h.papelDaFicha = "customer";
    h.linhasDoCarrinho = [{ product_id: "p-1", quantity: 1 }];
    await abrirFicha();
    await abrirAbaCarrinho();

    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("Itens no carrinho quando você abriu esta ficha");
    expect(texto).not.toContain("carrinho agora");
    expect(hospedeiro.querySelector(".animate-ping")).toBeNull();
  });

  it("(c) a ajuda da ficha não promete carrinho em tempo real nem abandonado", async () => {
    h.papelDaFicha = "customer";
    await abrirFicha();
    const ajuda = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Guia da ficha do cliente e ajuda"]',
    );
    expect(ajuda).not.toBeNull();
    await act(async () => {
      ajuda!.click();
      await esperar(20);
    });

    // A ajuda abre numa folha (Radix Dialog), fora do hospedeiro.
    const folha = document.querySelector('[role="dialog"]');
    expect(folha).not.toBeNull();
    const texto = folha!.textContent ?? "";
    expect(texto).toContain("Carrinho (quando a ficha abriu)");
    expect(texto).not.toMatch(/tempo real/i);
    expect(texto).not.toMatch(/abandonado/i);
  });
});
