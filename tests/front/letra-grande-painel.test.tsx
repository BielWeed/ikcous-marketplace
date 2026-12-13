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
import { ContextoDaBarra } from "@/components/layouts/AcaoDaBarra";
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

describe("a barra de baixo não cobre o formulário", () => {
  it("a prateleira tem teto, rola e começa pelo fim (botão principal à vista)", () => {
    const corpo = regra("/src/index.css", ".admin-prateleira");
    // Piso em px: com letra normal nenhuma barra comum chega a rolar.
    expect(corpo).toContain("max-height: max(30dvh, 160px);");
    expect(corpo).toContain("overflow-y: auto;");
    expect(corpo).toContain("display: flex;");
    expect(corpo).toContain("flex-direction: column-reverse;");
    expect(regra("/src/index.css", ".admin-prateleira > *")).toContain(
      "flex-shrink: 0;",
    );
    // Vazia continua sumindo.
    expect(regra("/src/index.css", ".admin-prateleira:empty")).toContain(
      "display: none;",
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
