// @vitest-environment jsdom
//
// Painel da lojista com a letra do celular aumentada (e a ficha da devolução
// com letra normal). jsdom não mede layout: as medidas vieram do navegador
// real em 360 px; aqui ficam presos (a) as regras de CSS que corrigem, com o
// seletor de cada uma conferido contra o DOM que os componentes REAIS
// desenham, e (b) as classes dos elementos reais.
import { readFileSync } from "node:fs";
import { BarraDeBusca } from "@/components/admin/BarraDeBusca";
import { MetricasDoPainel } from "@/components/admin/MetricasDoPainel";
import { DetalheDaDevolucao } from "@/components/admin/devolucoes/DetalheDaDevolucao";
import { AtalhosDoInicio } from "@/components/admin/inicio/AtalhosDoInicio";
import { HojeNaLoja } from "@/components/admin/inicio/HojeNaLoja";
import { AcaoDaBarra, ContextoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { ShoppingBag } from "lucide-react";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke: vi.fn() },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// CSS por `readFileSync`: o `?raw` de folha de estilo volta vazio no vitest.
const FONTES = import.meta.glob<string>(
  [
    "/src/components/layouts/AdminLayout.tsx",
    "/src/views/admin/AdminDevolucoesView.tsx",
    "/src/views/admin/AdminOrdersView.tsx",
    "/src/views/admin/AdminCustomersView.tsx",
    "/src/components/admin/pdv/FechamentoDaVenda.tsx",
    "/src/views/admin/AdminProductsView.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
);
const fontes = new Map(Object.entries(FONTES));
function fonte(caminho: string): string {
  const texto = caminho.endsWith(".css")
    ? // eslint-disable-next-line security/detect-non-literal-fs-filename -- só caminhos de CSS fixos deste arquivo.
      readFileSync(caminho.slice(1), "utf8")
    : fontes.get(caminho);
  expect(texto, caminho).toBeTruthy();
  return texto as string;
}

/** Declarações da regra com EXATAMENTE este seletor (espaços normalizados). */
function regra(caminho: string, seletor: string): string {
  const css = fonte(caminho).replace(/\/\*[\s\S]*?\*\//g, "");
  for (const bloco of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (bloco[1].trim().replace(/\s+/g, " ") === seletor)
      return bloco[2].replace(/\s+/g, " ");
  }
  return "";
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    matches: false,
    media: consulta,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function montar(ui: ReactNode) {
  await act(async () => root.render(ui));
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
}

describe("ficha da devolução não fica atrás do topo do painel", () => {
  const ARQUIVO = "/src/views/admin/devolucoes-desktop.css";
  const SELETOR = "#conteudo-do-painel:has([data-devolucoes-ficha])";

  it("no celular, com a ficha aberta, o <main> solta o view-transition-name", () => {
    expect(regra(ARQUIVO, SELETOR)).toContain(
      "view-transition-name: none !important;",
    );
    expect(fonte(ARQUIVO)).toMatch(
      /@media \(width < 1024px\) \{\s*#conteudo-do-painel:has\(\[data-devolucoes-ficha\]\)/,
    );
  });

  it("o seletor casa com o <main> real só enquanto há ficha", async () => {
    // O id e o nome de transição são do AdminLayout; o atributo, da view.
    expect(fonte("/src/components/layouts/AdminLayout.tsx")).toMatch(
      /<main\s+id="conteudo-do-painel"[\s\S]{0,300}viewTransitionName/,
    );
    expect(fonte("/src/views/admin/AdminDevolucoesView.tsx")).toContain(
      'data-devolucoes-ficha=""',
    );
    await montar(<main id="conteudo-do-painel" />);
    const main = host.querySelector("main")!;
    expect(main.matches(SELETOR)).toBe(false);
    await montar(
      <main id="conteudo-do-painel">
        <div>
          <div data-devolucoes-ficha="" />
        </div>
      </main>,
    );
    expect(host.querySelector("main")!.matches(SELETOR)).toBe(true);
  });
});

describe("a barra de baixo solta do pé da tela quando toma espaço demais", () => {
  // O jsdom não mede: 1rem (a sonda da letra) e a barra vêm daqui.
  let umRem = 16;
  let alturaDaBarra = 76;
  // Solta a barra é mais larga, e por isso mais baixa, que no pé.
  let alturaSolta: number | null = null;
  let destino: HTMLDivElement;
  const alturaOriginal = window.innerHeight;
  const telaCom = (altura: number) =>
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: altura,
    });

  beforeEach(() => {
    umRem = 16;
    alturaDaBarra = 76;
    alturaSolta = null;
    telaCom(640);
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains("admin-acoes-da-barra")) return umRem;
        // Pílula de 278 px: no pé a barra tem 258; solta, 340.
        const largura = this.style.width
          ? Number.parseFloat(this.style.width)
          : this.parentElement === destino
            ? 258
            : 340;
        return largura > 258 ? (alturaSolta ?? alturaDaBarra) : alturaDaBarra;
      },
    });
    destino = document.createElement("div");
    destino.className = "admin-prateleira";
    const pilula = document.createElement("div");
    Object.defineProperty(pilula, "clientWidth", { value: 278 });
    pilula.appendChild(destino);
    document.body.appendChild(pilula);
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
    telaCom(alturaOriginal);
  });

  async function naBarra(
    props: { ativa?: boolean; fixaEmTelaBaixa?: boolean } = {},
    aviso: ReactNode = null,
    tecladoAberto = false,
  ) {
    const barra = {
      // Com o teclado aberto a pílula some e não há prateleira.
      destino: tecladoAberto ? null : destino,
      receberPrateleira: () => {},
      larga: false,
      altura: 0,
    };
    await montar(
      <ContextoDaBarra.Provider value={barra}>
        <AcaoDaBarra aria-label="Ações do produto" {...props}>
          {aviso}
          <input />
          <button type="button">Salvar</button>
        </AcaoDaBarra>
      </ContextoDaBarra.Provider>,
    );
  }
  const grupo = () =>
    document.querySelector<HTMLElement>('[aria-label="Ações do produto"]')!;
  const solta = () =>
    host.contains(grupo()) &&
    grupo().parentElement!.classList.contains("admin-prateleira-solta");
  const girarPara = async (altura: number) => {
    telaCom(altura);
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
  };

  it("letra normal em pé: fica na prateleira, igual a antes, por alta que seja", async () => {
    alturaDaBarra = 275; // formulário de produto com "Peso e medidas" aberto
    await naBarra();
    expect(grupo().parentElement).toBe(destino);
    expect(grupo().className).toBe("admin-acoes-da-barra");
    expect(grupo().getAttribute("role")).toBe("group");
    expect(host.querySelector(".admin-prateleira-solta")).toBeNull();
  });

  it("letra grande e barra alta: vai para o fim do fluxo, sem área que rola", async () => {
    umRem = 32;
    alturaDaBarra = 300;
    await naBarra();
    expect(solta()).toBe(true);
    expect(destino.childElementCount).toBe(0);
    expect(grupo().querySelector("button")!.textContent).toBe("Salvar");
  });

  it("letra grande e barra baixa: continua fixa", async () => {
    umRem = 32;
    alturaDaBarra = 150;
    await naBarra();
    expect(grupo().parentElement).toBe(destino);
  });

  it("celular deitado: solta mesmo com letra normal, salvo quem pede para ficar", async () => {
    telaCom(360);
    await naBarra();
    expect(solta()).toBe(true);
    act(() => root.unmount());
    expect(destino.childElementCount).toBe(0);
    root = createRoot(host);
    await naBarra({ fixaEmTelaBaixa: true });
    expect(grupo().parentElement).toBe(destino);
  });

  it("girar o celular muda o lugar sem remontar: texto e foco ficam", async () => {
    await naBarra();
    const antes = grupo();
    const campo = antes.querySelector("input")!;
    campo.value = "rascunho";
    campo.focus();
    await girarPara(360);
    expect(solta()).toBe(true);
    expect(grupo()).toBe(antes);
    expect(grupo().querySelector("input")!.value).toBe("rascunho");
    expect(document.activeElement).toBe(campo);
    await girarPara(640);
    expect(grupo()).toBe(antes);
    expect(grupo().parentElement).toBe(destino);
  });

  it("no limite decide pela altura no pé, e não fica indo e voltando", async () => {
    umRem = 25.6; // letra a 160%
    telaCom(791); // 40% = 316 px
    alturaDaBarra = 319;
    alturaSolta = 250;
    await naBarra();
    const lugares = [solta()];
    for (let i = 0; i < 4; i++) {
      await girarPara(791);
      lugares.push(solta());
    }
    expect(lugares).toEqual([true, true, true, true, true]);
    expect(grupo().style.width).toBe("");
    // O aviso saiu: no pé ela cabe de novo.
    alturaDaBarra = 150;
    alturaSolta = 120;
    await girarPara(791);
    expect(grupo().parentElement).toBe(destino);
  });

  describe("aviso urgente numa barra solta", () => {
    const AVISO = <p role="alert">Nada foi salvo.</p>;
    const original = Element.prototype.scrollIntoView;
    const rolar = vi.fn();
    beforeEach(() => {
      rolar.mockClear();
      Element.prototype.scrollIntoView = rolar;
      umRem = 32;
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = original;
    });

    it("o aviso cresce a barra, ela solta e é rolada para a vista", async () => {
      alturaDaBarra = 150;
      await naBarra();
      alturaDaBarra = 300;
      await naBarra({}, AVISO);
      await girarPara(640); // o que o ResizeObserver faz no aparelho
      expect(solta()).toBe(true);
      expect(rolar).toHaveBeenCalledTimes(1);
      expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
      expect(rolar.mock.contexts[0]).toBe(grupo());
      // Redesenhar com o mesmo aviso não puxa a tela de novo.
      await naBarra({}, AVISO);
      expect(rolar).toHaveBeenCalledTimes(1);
    });

    it("barra já solta: o aviso que chega também é rolado para a vista", async () => {
      alturaDaBarra = 300;
      await naBarra();
      expect(rolar).not.toHaveBeenCalled(); // soltar sem aviso não mexe
      await naBarra({}, AVISO);
      expect(rolar).toHaveBeenCalledTimes(1);
    });

    it("fechar o teclado não puxa a tela de volta para o aviso já visto", async () => {
      alturaDaBarra = 300;
      await naBarra({}, AVISO);
      expect(rolar).toHaveBeenCalledTimes(1);
      await naBarra({}, AVISO, true);
      await naBarra({}, AVISO);
      expect(solta()).toBe(true);
      expect(rolar).toHaveBeenCalledTimes(1);
      // Aviso que saiu e voltou é novo.
      await naBarra({});
      await naBarra({}, AVISO);
      expect(rolar).toHaveBeenCalledTimes(2);
    });

    it("barra fixa com aviso está à vista: não rola", async () => {
      alturaDaBarra = 150;
      await naBarra({}, AVISO);
      expect(rolar).not.toHaveBeenCalled();
    });
  });

  it("tela inativa não deixa barra em lugar nenhum", async () => {
    telaCom(360);
    await naBarra();
    await naBarra({ ativa: false });
    expect(grupo()).toBeNull();
    expect(destino.childElementCount).toBe(0);
  });

  it("barra declarada no título solta para o lugar que a tela marcou", async () => {
    telaCom(360);
    const barra = {
      destino,
      receberPrateleira: () => {},
      larga: false,
      altura: 0,
    };
    await montar(
      <ContextoDaBarra.Provider value={barra}>
        <div>
          <header>
            <AcaoDaBarra aria-label="Ações do produto">
              <button type="button">Novo</button>
            </AcaoDaBarra>
          </header>
          <div data-lugar-da-barra="" />
        </div>
      </ContextoDaBarra.Provider>,
    );
    expect(grupo().parentElement!.hasAttribute("data-lugar-da-barra")).toBe(
      true,
    );
    for (const tela of ["AdminProductsView", "AdminCustomersView"]) {
      // Entre o título e o conteúdo da tela.
      expect(fonte(`/src/views/admin/${tela}.tsx`)).toMatch(
        /<div\s+data-lugar-da-barra=""\s+className="admin-prateleira admin-prateleira-solta"\s*\/>\s*<div className="[^"]*admin-topo-conteudo/,
      );
    }
  });

  it("a prateleira voltou a ser a de antes: sem teto, sem rolagem, sem inverter", () => {
    expect(regra("/src/index.css", ".admin-prateleira").trim()).toBe(
      "position: relative; padding: 10px;",
    );
    expect(regra("/src/index.css", ".admin-prateleira > *")).toBe("");
    const corpo = regra("/src/index.css", ".admin-prateleira-solta");
    expect(corpo).toContain("max-width: 32rem;");
    expect(corpo).toContain("margin-inline: auto;");
  });

  it("campo focado não para atrás da navegação de baixo", () => {
    const seletor = ".admin-scroll-container:not(:has(.produto-formulario))";
    // O formulário de produto já reserva no próprio campo (scroll-margin).
    expect(regra("/src/index.css", seletor)).toContain(
      "scroll-padding-bottom: var(--admin-tab-pb, 6.25rem);",
    );
  });

  it("no produto, a barra solta é levada à vista entre o título e a navegação", () => {
    const corpo = regra(
      "/src/components/admin/products/formulario-produto.css",
      ".admin-prateleira-solta > .admin-acoes-da-barra:has(> .produto-acoes)",
    );
    expect(corpo).toContain("scroll-margin-top: calc(2rem + 32px);");
    expect(corpo).toContain(
      "scroll-margin-bottom: var(--admin-tab-pb, 6.25rem);",
    );
  });

  it("o fechamento da venda, que já tem layout deitado próprio, segue fixo", () => {
    expect(fonte("/src/components/admin/pdv/FechamentoDaVenda.tsx")).toMatch(
      /<AcaoDaBarra\s+aria-label="Registrar a venda"\s+fixaEmTelaBaixa/,
    );
  });
});

describe("atalhos Relatórios e Financeiro não quebram letra a letra", () => {
  const GRUPO = '.admin-prateleira > [aria-label="Atalhos do painel"]';

  it("empilham quando não cabem e o ícone não cresce com a letra", async () => {
    const destino = document.createElement("div");
    destino.className = "admin-prateleira";
    document.body.appendChild(destino);
    const barra = {
      destino,
      receberPrateleira: () => {},
      larga: false,
      altura: 0,
    };
    await montar(
      <ContextoDaBarra.Provider value={barra}>
        <AtalhosDoInicio onNavigate={() => {}} />
      </ContextoDaBarra.Provider>,
    );
    expect(destino.querySelector(GRUPO.split(" > ")[1])).not.toBeNull();
    expect(destino.querySelectorAll(`${GRUPO} > button`)).toHaveLength(2);
    expect(
      destino.querySelectorAll(`${GRUPO} > button > span[aria-hidden]`),
    ).toHaveLength(2);

    expect(regra("/src/index.css", GRUPO)).toContain("flex-wrap: wrap;");
    expect(regra("/src/index.css", `${GRUPO} > button`)).toContain(
      "flex-basis: 7.5rem;",
    );
    const selo = regra(
      "/src/index.css",
      `${GRUPO} > button > span[aria-hidden]`,
    );
    expect(selo).toContain("width: 36px;");
    expect(selo).toContain("height: 36px;");
  });
});

describe("a busca de pedidos e produtos não some", () => {
  it("os botões ao lado têm 48 px fixos e a faixa cresce em vez de sobrepor", async () => {
    await montar(
      <BarraDeBusca
        id="b"
        rotulo="Buscar"
        placeholder="Buscar"
        value=""
        onChange={() => {}}
        modo="compact"
        onMudarModo={() => {}}
        grupo="Status"
        opcoes={[]}
      />,
    );
    const linha = host
      .querySelector("input")!
      .closest("[data-barra-de-busca]")!;
    const botoes = [...linha.querySelectorAll(":scope > div > button")];
    expect(botoes).toHaveLength(2);
    for (const botao of botoes) {
      expect(botao.classList.contains("size-[48px]")).toBe(true);
      expect(botao.classList.contains("size-12")).toBe(false);
    }
    expect(linha.classList.contains("min-h-[117px]")).toBe(true);
    expect(linha.classList.contains("h-[117px]")).toBe(false);
    // No computador nada muda: os CSS de cada tela usam `height: auto`.
    expect(linha.classList.contains("lg:h-[117px]")).toBe(true);
    expect(linha.classList.contains("lg:min-h-0")).toBe(true);
  });
});

describe("preço e total não se partem", () => {
  it("o total de hoje tem piso que não passa da largura da tela", async () => {
    await montar(
      <HojeNaLoja
        hoje={
          {
            receita: 12345.67,
            receitaSemanaPassada: 1,
            pedidos: 2,
            online: 1,
            presencial: 1,
          } as never
        }
        carregando={false}
      />,
    );
    const valor = [...host.querySelectorAll("p")].find((p) =>
      p.textContent?.includes("12.345,67"),
    )!;
    expect(
      valor.classList.contains("text-[clamp(min(1.875rem,11vw),9.5vw,3rem)]"),
    ).toBe(true);
  });

  it("a grade compacta de produtos vira uma coluna quando 8rem não cabem em duas", () => {
    const view = fonte("/src/views/admin/AdminProductsView.tsx");
    expect(view).toContain(
      'className="produtos-grade grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] items-stretch gap-4 sm:grid-cols-3"',
    );
  });
});

describe("a ficha não transforma a data em coluna", () => {
  it("cada linha rótulo/valor pode descer o valor para a linha de baixo", async () => {
    rpc.mockImplementation((nome: string) =>
      Promise.resolve({
        data:
          nome === "devolucao_detalhe"
            ? {
                id: "00000000-0000-4000-8000-0000000000d1",
                protocolo: "DV261213-AAAAA",
                order_id: "o-1",
                cliente_nome: "Cliente Teste",
                cliente_whatsapp: "34900000000",
                tipo: "arrependimento",
                motivo: "tamanho_pequeno",
                status: "recebida",
                resolucao_desejada: "reembolso",
                metodo_retorno: "envio_proprio",
                modalidade: "nacional",
                valor_itens: 10,
                prazo_ate: "2026-12-20",
                detalhe: null,
                resolucao_final: null,
                valor_frete_ida: 0,
                valor_reembolso: null,
                refund_id: null,
                reembolso_manual: false,
                codigo_rastreio: null,
                codigo_postagem: null,
                etiqueta_url: null,
                me_reverse_id: null,
                coleta_em: null,
                mensagem_loja: null,
                observacao_inspecao: null,
                politica: null,
                aprovada_em: null,
                postada_em: null,
                recebida_em: null,
                concluida_em: null,
                encerrada_em: null,
                created_at: "2026-12-10T10:00:00Z",
                entregue_em: null,
                fotos: [],
                itens: [],
                eventos: [],
                pedido: null,
              }
            : null,
        error: null,
      }),
    );
    await montar(
      <DetalheDaDevolucao
        id="00000000-0000-4000-8000-0000000000d1"
        onFechar={() => {}}
        onMudou={() => {}}
        onSujoMudou={() => {}}
        onAbrirPedido={() => {}}
      />,
    );
    const linhas = [...host.querySelectorAll("dl > div")].filter((d) =>
      d.querySelector(":scope > dt + dd"),
    );
    const pedidoEm = linhas.find((d) => d.textContent?.includes("Pedido em"))!;
    expect(pedidoEm, host.textContent ?? "").toBeTruthy();
    expect(pedidoEm.classList.contains("flex-wrap")).toBe(true);
    const valor = pedidoEm.querySelector("dd")!;
    expect(valor.classList.contains("grow")).toBe(true);
    expect(valor.classList.contains("basis-32")).toBe(true);
  });
});

describe("o aviso de pagamento recusado aparece inteiro", () => {
  const ARQUIVO = "/src/components/admin/metricas-do-painel.css";
  const NOTA = ".metricas-painel-nota:has([data-aviso])";

  it("no celular a nota com aviso quebra em duas linhas dentro dos 28 px", async () => {
    expect(fonte("/src/views/admin/AdminOrdersView.tsx")).toContain(
      'data-aviso="pagamento-a-conferir"',
    );
    await montar(
      <MetricasDoPainel
        titulo="Pedidos"
        legendasDoResumo={[]}
        cards={
          [
            {
              label: "A",
              value: "1",
              subValue: "",
              icon: ShoppingBag,
              accent: "",
            },
          ] as never
        }
        nota={
          <span data-aviso="pagamento-a-conferir">
            <span>aviso</span>
          </span>
        }
      />,
    );
    expect(host.querySelector(NOTA)).not.toBeNull();
    const nota = regra(ARQUIVO, NOTA);
    expect(nota).toContain("white-space: normal;");
    expect(nota).toContain("line-height: 12px;");
    const selo = regra(ARQUIVO, `${NOTA} [data-aviso] > span`);
    expect(selo).toContain("line-height: 12px;");
    expect(fonte(ARQUIVO)).toMatch(
      /@media \(width < 1024px\) \{\s*\.metricas-painel-nota:has\(\[data-aviso\]\)/,
    );
  });
});
