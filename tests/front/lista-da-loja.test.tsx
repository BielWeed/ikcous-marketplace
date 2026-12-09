// @vitest-environment jsdom
//
// LISTAS DE ESCOLHA DA VITRINE (customizable select, só CSS).
//
// O jsdom não desenha nada: aqui se prova o CONTRATO que o CSS precisa para
// funcionar sem estragar o resto.
//
// 1. Favoritos: o select da ordem mora em `.lista-da-loja`, ganha o título
//    "Ordenar por" (optgroup) e continua reordenando.
// 2. Cartão: o nó em que o Brick do Mercado Pago desenha parcelas e CPF/CNPJ
//    tem a classe — e nada além disso muda.
// 3. A classe só nasce em Chromium que não é WebView: no navegador interno do
//    Instagram/Facebook o Voltar pode tirar a pessoa do pagamento com a lista
//    aberta, e o Safari não foi medido — ali fica a lista nativa.
// 4. O arquivo CSS: nada vaza para fora de `.lista-da-loja`, nada vale em
//    navegador sem suporte, nada revela um select que o Brick escondeu e a
//    lista aberta nunca nasce invisível.
import { readFileSync } from "node:fs";
import postcss, { type AtRule, type Declaration, type Rule } from "postcss";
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

import { PagamentoComCartao } from "@/components/checkout/PagamentoComCartao";
import { carregarSdkMercadoPago } from "@/components/checkout/sdk-mercado-pago";
import {
  classeDaListaDaLoja,
  protegerToqueFora,
} from "@/components/ui/custom/lista-da-loja";
import type { Product } from "@/types";
import { FavoritesView } from "@/views/customer/FavoritesView";

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } },
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento: vi.fn() }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { enableReviews: false }, products: [] }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({ erro: null, refresh: vi.fn() }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({
  useDeferredRender: () => true,
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn(), prefetchImage: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const COM_DESENHO = {
  "Chrome no Android":
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",
  "Chrome no computador":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  "Edge no computador":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0",
};

const SEM_DESENHO = {
  "navegador interno do Instagram (Android)":
    "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.7390.43 Mobile Safari/537.36 Instagram 350.0.0.0.0 Android",
  "navegador interno do Facebook (Android)":
    "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.7390.43 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0.0.0.0;]",
  "WebView sem o marcador wv":
    "Mozilla/5.0 (Linux; Android 9; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.0.0 Mobile Safari/537.36",
  "Safari no iPhone":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
  "Chrome no iPhone (CriOS)":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.7390.41 Mobile/15E148 Safari/604.1",
  Firefox:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0",
};

function fingirNavegador(ua: string) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  fingirNavegador(COM_DESENHO["Chrome no Android"]);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function produto(id: string, name: string, price: number): Product {
  return {
    id,
    name,
    price,
    category: "Casa",
    description: "",
    images: [],
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-10-20T12:00:00Z",
    variants: [],
  } as unknown as Product;
}

describe("lista da loja — quem recebe o desenho", () => {
  it.each(Object.entries(COM_DESENHO))("%s: recebe a classe", (_nome, ua) => {
    expect(classeDaListaDaLoja(ua)).toBe("lista-da-loja");
  });

  it.each(Object.entries(SEM_DESENHO))("%s: lista nativa", (_nome, ua) => {
    expect(classeDaListaDaLoja(ua)).toBeUndefined();
  });

  it("sem argumento, lê o navegador atual", () => {
    expect(classeDaListaDaLoja()).toBe("lista-da-loja");
    fingirNavegador(SEM_DESENHO.Firefox);
    expect(classeDaListaDaLoja()).toBeUndefined();
  });
});

describe("lista da loja — ordem dos favoritos", () => {
  function montar() {
    act(() =>
      raiz.render(
        <FavoritesView
          favorites={[
            produto("a", "Caneca", 30),
            produto("b", "Abajur", 40),
            produto("c", "Bule", 20),
          ]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          isActive
        />,
      ),
    );
    const select = hospedeiro.querySelector<HTMLSelectElement>(
      'select[aria-label="Ordem dos favoritos"]',
    );
    if (!select) throw new Error("O seletor da ordem não apareceu.");
    return select;
  }

  const nomes = () =>
    [...hospedeiro.querySelectorAll("section h3 button")].map(
      (el) => el.textContent,
    );

  it("o select mora na lista da loja, sob o título 'Ordenar por', com as 4 opções na ordem", () => {
    const select = montar();

    expect(select.closest(".lista-da-loja")?.tagName).toBe("LABEL");
    // O select continua invisível por cima do chip.
    expect(select.classList.contains("opacity-0")).toBe(true);

    const grupos = select.querySelectorAll("optgroup");
    expect(grupos).toHaveLength(1);
    expect(grupos[0].label).toBe("Ordenar por");
    expect(
      [...grupos[0].querySelectorAll("option")].map((o) => [
        o.value,
        o.textContent,
      ]),
    ).toEqual([
      ["original", "Ordem original"],
      ["menor", "Menor preço"],
      ["maior", "Maior preço"],
      ["nome", "A–Z"],
    ]);
    expect(select.options).toHaveLength(4);
    expect(select.value).toBe("original");
  });

  it("em WebView o chip fica como hoje, sem a classe", () => {
    fingirNavegador(SEM_DESENHO["navegador interno do Instagram (Android)"]);
    const select = montar();

    expect(select.closest(".lista-da-loja")).toBeNull();
    expect(select.parentElement?.classList.contains("favorites-chip")).toBe(
      true,
    );
  });

  it("escolher dentro do grupo ainda reordena, e voltar desfaz", () => {
    const select = montar();
    const escolher = (valor: string) =>
      act(() => {
        select.value = valor;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });

    expect(nomes()).toEqual(["Caneca", "Abajur", "Bule"]);
    escolher("menor");
    expect(nomes()).toEqual(["Bule", "Caneca", "Abajur"]);
    escolher("nome");
    expect(nomes()).toEqual(["Abajur", "Bule", "Caneca"]);
    escolher("original");
    expect(nomes()).toEqual(["Caneca", "Abajur", "Bule"]);
  });
});

describe("lista da loja — contêiner do Brick do cartão", () => {
  const setTimeoutReal = globalThis.setTimeout.bind(globalThis);

  beforeAll(async () => {
    const promessa = carregarSdkMercadoPago();
    // `load` só vale como "SDK chegou" com `MercadoPago` já construtor.
    const global = globalThis as { MercadoPago?: unknown };
    const anterior = global.MercadoPago;
    global.MercadoPago = function MercadoPago() {};
    document
      .querySelector("script[data-mp-sdk]")
      ?.dispatchEvent(new Event("load"));
    global.MercadoPago = anterior;
    await promessa;
  });

  async function conteinerDoBrick() {
    vi.stubEnv("VITE_MP_PUBLIC_KEY", "TEST-000000-0000-0000-0000-000000000000");
    const create = vi.fn(
      async (_brick: string, _id: string, _cfg: unknown) => ({
        unmount: vi.fn(),
      }),
    );
    vi.stubGlobal(
      "MercadoPago",
      vi.fn(function MercadoPagoStub() {
        return { bricks: () => ({ create }) };
      }),
    );

    await act(async () => {
      raiz.render(
        <PagamentoComCartao
          orderId="ped-12345678"
          valor={150}
          config={{ credito: true, debito: false, parcelasMax: 6 }}
          emailDoPagador="cliente@exemplo.com"
          onErro={vi.fn()}
          onPagarComPix={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeoutReal(r, 0));
    });

    const idDoBrick = create.mock.calls.at(-1)?.[1];
    expect(idDoBrick).toMatch(/^mp-cartao-/);
    const conteiner = document.getElementById(idDoBrick as string);
    if (!conteiner) throw new Error("O contêiner do Brick não apareceu.");
    return conteiner;
  }

  it("o nó em que o Brick desenha tem a classe", async () => {
    expect((await conteinerDoBrick()).className).toBe("lista-da-loja");
  });

  it("em WebView o nó fica sem atributo class, como hoje", async () => {
    fingirNavegador(SEM_DESENHO["navegador interno do Facebook (Android)"]);
    expect((await conteinerDoBrick()).hasAttribute("class")).toBe(false);
  });
});

describe("lista da loja — contrato do CSS", () => {
  const CSS = readFileSync(
    "src/components/ui/custom/lista-da-loja.css",
    "utf8",
  );
  const FAVORITOS = readFileSync(
    "src/views/customer/FavoritesView.tsx",
    "utf8",
  );
  const CARTAO = readFileSync(
    "src/components/checkout/PagamentoComCartao.tsx",
    "utf8",
  );
  const arvore = () => postcss.parse(CSS);
  const regras = () => {
    const todas: Rule[] = [];
    arvore().walkRules((regra) => {
      todas.push(regra);
    });
    return todas;
  };
  const dentroDe = (no: Rule | Declaration, nome: string) => {
    let pai = no.parent as Rule["parent"];
    while (pai && pai.type !== "root") {
      if (pai.type === "atrule" && (pai as AtRule).name === nome) return true;
      pai = pai.parent as typeof pai;
    }
    return false;
  };

  // O último elemento do seletor: é nele que a declaração cai.
  const alvo = (seletor: string) => seletor.split(" ").at(-1) ?? "";

  it("as duas telas importam o arquivo", () => {
    const linha = 'import "@/components/ui/custom/lista-da-loja.css";';
    expect(FAVORITOS).toContain(linha);
    expect(CARTAO).toContain(linha);
  });

  it("nada vale fora do @supports (navegador sem suporte fica como hoje)", () => {
    const topo = arvore().nodes.filter((no) => no.type !== "comment");
    expect(topo).toHaveLength(1);
    expect(topo[0]).toMatchObject({
      type: "atrule",
      name: "supports",
      params: "(appearance: base-select)",
    });
    expect(regras().length).toBeGreaterThan(10);
  });

  it("todo seletor é descendente de .lista-da-loja", () => {
    const soltos = regras()
      .flatMap((regra) => regra.selectors)
      .filter((seletor) => !seletor.startsWith(".lista-da-loja "));
    expect(soltos).toEqual([]);
  });

  it("o texto da parcela nunca é cortado, nem fechado nem na lista", () => {
    const cortes: string[] = [];
    arvore().walkDecls((decl) => {
      const corta =
        decl.prop === "text-overflow" ||
        decl.prop === "line-clamp" ||
        decl.prop === "-webkit-line-clamp" ||
        (decl.prop === "white-space" && decl.value !== "normal") ||
        (decl.prop.startsWith("overflow") && decl.value === "hidden");
      if (corta) cortes.push(`${decl.prop}: ${decl.value}`);
    });
    expect(cortes).toEqual([]);
  });

  // O Brick declara `select.svelte-x.svelte-x { appearance: none }`, mais forte
  // que o nosso seletor: sem `!important` a lista de parcelas fica nativa.
  it("o select entra no modo desenhado com !important, para vencer o Brick", () => {
    const aparencias = regras()
      .filter((regra) => regra.selector === ".lista-da-loja select")
      .flatMap((regra) =>
        regra.nodes.flatMap((no) =>
          no.type === "decl" && no.prop === "appearance"
            ? [{ valor: no.value, importante: no.important === true }]
            : [],
        ),
      );
    expect(aparencias).toEqual([{ valor: "base-select", importante: true }]);
  });

  // Quem segura o toque fora é protegerToqueFora: a trava por CSS só alcançava
  // o contêiner e deixava o formulário surdo depois de fechar.
  it("o CSS não mexe em pointer-events", () => {
    const achadas: string[] = [];
    arvore().walkDecls("pointer-events", (decl) => {
      achadas.push((decl.parent as Rule).selector);
    });
    expect(achadas).toEqual([]);
  });

  it("o fundo da lista aberta é transparente e só escurece no celular", () => {
    const fundos = regras()
      .filter((regra) => regra.selector.endsWith("::backdrop"))
      .map((regra) => ({
        noCelular: dentroDe(regra, "media"),
        fundo: regra.nodes.flatMap((no) =>
          no.type === "decl" && no.prop === "background" ? [no.value] : [],
        ),
      }));
    expect(fundos).toEqual([
      { noCelular: false, fundo: ["transparent"] },
      { noCelular: true, fundo: ["rgb(9 9 11 / 45%)"] },
    ]);
  });

  it("não troca o display de um select que o Brick escondeu com `hidden`", () => {
    const comDisplay: string[] = [];
    for (const regra of regras()) {
      const mexe = regra.nodes.some(
        (no) => no.type === "decl" && no.prop === "display",
      );
      if (!mexe) continue;
      // Só interessa o select em si: option, picker e pseudos ficam de fora.
      comDisplay.push(
        ...regra.selectors.filter(
          (s) => alvo(s).startsWith("select") && !alvo(s).includes("::"),
        ),
      );
    }
    expect(comDisplay).toEqual([".lista-da-loja select:not([hidden])"]);
  });

  it("nem o display de uma opção escondida com `hidden`", () => {
    const alcancam = regras()
      .filter((regra) =>
        regra.nodes.some((no) => no.type === "decl" && no.prop === "display"),
      )
      .flatMap((regra) => regra.selectors)
      .filter((s) => alvo(s).startsWith("option") && !alvo(s).includes("::"));
    expect(alcancam).toEqual([".lista-da-loja select option:not([hidden])"]);
  });

  it("a lista aberta nunca nasce invisível: opacity 0 só fechada ou no ponto de partida", () => {
    const invisiveis: Declaration[] = [];
    arvore().walkDecls("opacity", (decl) => {
      if (decl.value === "0") invisiveis.push(decl);
    });
    expect(invisiveis.length).toBeGreaterThan(0);
    for (const decl of invisiveis) {
      const fechada = (decl.parent as Rule).selector?.includes(":not(:open)");
      expect(fechada || dentroDe(decl, "starting-style")).toBe(true);
    }
  });

  it("só a opção desabilitada que é a primeira (o 'Selecione') vira título", () => {
    // Uma parcela que o Mercado Pago desabilitasse no meio da lista não pode
    // parecer um cabeçalho.
    const titulos = regras().filter(
      (regra) =>
        regra.selector.includes("option:disabled") &&
        regra.nodes.some(
          (no) =>
            no.type === "decl" &&
            no.prop === "font-size" &&
            no.value === "17px",
        ),
    );
    expect(titulos.map((regra) => regra.selector)).toEqual([
      ".lista-da-loja select option:disabled:first-child",
    ]);
  });
});

// O jsdom não conhece `:open`: a lista "aberta" é encenada na própria consulta.
function encenarLista() {
  const original = document.querySelector.bind(document);
  const lista = { aberta: null as Element | null };
  vi.spyOn(document, "querySelector").mockImplementation((seletor: string) =>
    seletor === ".lista-da-loja select:open" ? lista.aberta : original(seletor),
  );
  return lista;
}

/** O que um dedo ou mouse faz: aperta e, se não cancelar, clica. */
function tocar(alvo: Element) {
  alvo.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  const clique = new MouseEvent("click", { bubbles: true, cancelable: true });
  act(() => {
    alvo.dispatchEvent(clique);
  });
  return clique;
}

describe("lista da loja — o toque fora só fecha a lista", () => {
  const soltar: Array<() => void> = [];

  afterEach(() => {
    for (const desligar of soltar.splice(0)) desligar();
  });

  function montar({ protecoes = 1 } = {}) {
    const pagar = vi.fn();
    const enviar = vi.fn((e: { preventDefault: () => void }) =>
      e.preventDefault(),
    );
    const naOpcao = vi.fn();
    act(() =>
      raiz.render(
        <>
          <div className="lista-da-loja">
            <select aria-label="Parcelas">
              <option value="1" onClick={naOpcao}>
                1x
              </option>
            </select>
          </div>
          <button type="button" id="pagar" onClick={pagar}>
            Pagar com PIX
          </button>
          <form onSubmit={enviar}>
            <button type="submit" id="enviar">
              Pagar
            </button>
          </form>
        </>,
      ),
    );
    const lista = encenarLista();
    for (let i = 0; i < protecoes; i++) soltar.push(protegerToqueFora());
    const achar = (seletor: string) => {
      const no = hospedeiro.querySelector(seletor);
      if (!no) throw new Error(`Sem ${seletor}`);
      return no;
    };
    const select = achar("select");
    return {
      pagar,
      enviar,
      naOpcao,
      lista,
      select,
      abrir: () => {
        lista.aberta = select;
      },
      botao: achar("#pagar") as HTMLButtonElement,
      botaoDeEnvio: achar("#enviar") as HTMLButtonElement,
      opcao: achar("option"),
    };
  }

  it("com a lista aberta, o toque fora não chega ao onClick nem envia formulário", () => {
    const tela = montar();
    tela.abrir();

    expect(tocar(tela.botao).defaultPrevented).toBe(true);
    expect(tocar(tela.botaoDeEnvio).defaultPrevented).toBe(true);
    expect(tela.pagar).not.toHaveBeenCalled();
    expect(tela.enviar).not.toHaveBeenCalled();
  });

  it("o toque na opção e no próprio select chega", () => {
    const tela = montar();
    tela.abrir();

    expect(tocar(tela.opcao).defaultPrevented).toBe(false);
    expect(tela.naOpcao).toHaveBeenCalledTimes(1);
    expect(tocar(tela.select).defaultPrevented).toBe(false);
  });

  it("sem lista aberta nada muda", () => {
    const tela = montar();

    tocar(tela.botao);
    tocar(tela.botaoDeEnvio);
    expect(tela.pagar).toHaveBeenCalledTimes(1);
    expect(tela.enviar).toHaveBeenCalledTimes(1);
  });

  it("só o clique daquele toque é engolido: o seguinte passa", () => {
    const tela = montar();
    tela.abrir();
    tocar(tela.botao);
    tela.lista.aberta = null;

    act(() => tela.botao.click());
    expect(tela.pagar).toHaveBeenCalledTimes(1);
  });

  it.each(["pointercancel", "keydown"])(
    "depois de um aperto fora sem clique, %s libera o clique de teclado",
    (evento) => {
      const tela = montar();
      tela.abrir();
      tela.botao.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      tela.botao.dispatchEvent(new Event(evento, { bubbles: true }));

      // Clique de teclado: vem sem pointerdown.
      act(() => tela.botao.click());
      expect(tela.pagar).toHaveBeenCalledTimes(1);
    },
  );

  // Escolher fecha a lista na hora: o segundo toque de um toque duplo cai no
  // que estava embaixo dela, que pode ser o "Pagar".
  it("toque duplo numa opção não aperta o que está embaixo; depois da janela, passa", () => {
    const relogio = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const tela = montar();
    tela.abrir();
    tocar(tela.opcao);
    tela.lista.aberta = null;

    relogio.mockReturnValue(1_150);
    expect(tocar(tela.botaoDeEnvio).defaultPrevented).toBe(true);
    expect(tela.enviar).not.toHaveBeenCalled();

    relogio.mockReturnValue(1_500);
    tocar(tela.botaoDeEnvio);
    expect(tela.enviar).toHaveBeenCalledTimes(1);
    relogio.mockRestore();
  });

  it("logo depois de escolher, o Enter do teclado no botão continua valendo", () => {
    const relogio = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const tela = montar();
    tela.abrir();
    tocar(tela.opcao);
    tela.lista.aberta = null;

    // Clique de teclado: vem sem pointerdown.
    act(() => tela.botao.click());
    expect(tela.pagar).toHaveBeenCalledTimes(1);
    relogio.mockRestore();
  });

  it("aperto com o botão direito fora não marca clique nenhum para engolir", () => {
    const tela = montar();
    tela.abrir();
    tela.botao.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 2 }),
    );
    tela.lista.aberta = null;

    act(() => tela.botao.click());
    expect(tela.pagar).toHaveBeenCalledTimes(1);
  });

  it("navegador que não conhece :open (a consulta lança): nada é engolido", () => {
    const tela = montar();
    vi.mocked(document.querySelector).mockImplementation(() => {
      throw new SyntaxError("':open' is not a valid selector");
    });

    expect(tocar(tela.botao).defaultPrevented).toBe(false);
    expect(tela.pagar).toHaveBeenCalledTimes(1);
  });

  it("as duas telas montadas ao mesmo tempo não deixam trava presa", () => {
    const tela = montar({ protecoes: 2 });
    tela.abrir();
    tocar(tela.botao);
    expect(tela.pagar).not.toHaveBeenCalled();
    tela.lista.aberta = null;

    act(() => tela.botao.click());
    expect(tela.pagar).toHaveBeenCalledTimes(1);
  });

  it("desligar remove os listeners", () => {
    const remover = vi.spyOn(document, "removeEventListener");
    const tela = montar();
    tela.abrir();
    for (const desligar of soltar.splice(0)) desligar();

    tocar(tela.botao);
    expect(tela.pagar).toHaveBeenCalledTimes(1);
    expect(
      remover.mock.calls.map(([tipo, , captura]) => [tipo, captura]),
    ).toEqual([
      ["pointerdown", true],
      ["click", true],
      ["pointercancel", true],
      ["keydown", true],
    ]);
  });

  describe("ligado nas duas telas, e desligado quando elas saem", () => {
    function botaoDeFora() {
      const botao = document.createElement("button");
      const clicado = vi.fn();
      botao.addEventListener("click", clicado);
      document.body.appendChild(botao);
      soltar.push(() => botao.remove());
      return { botao, clicado };
    }

    async function provar(tela: Parameters<Root["render"]>[0], onde: string) {
      await act(async () => {
        raiz.render(tela);
      });
      const conteiner = hospedeiro.querySelector(onde);
      if (!conteiner) throw new Error(`Sem ${onde}`);
      const select =
        conteiner.querySelector("select") ??
        conteiner.appendChild(document.createElement("select"));
      encenarLista().aberta = select;
      const fora = botaoDeFora();

      tocar(fora.botao);
      expect(fora.clicado).not.toHaveBeenCalled();

      await act(async () => {
        raiz.render(null);
      });
      tocar(fora.botao);
      expect(fora.clicado).toHaveBeenCalledTimes(1);
    }

    it("Favoritos", async () => {
      await provar(
        <FavoritesView
          favorites={[produto("a", "Caneca", 30)]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          isActive
        />,
        "label.lista-da-loja",
      );
    });

    it("Favoritos escondida em outra aba (isActive=false) não ouve nada", async () => {
      const registrar = vi.spyOn(document, "addEventListener");
      const tela = (ativa: boolean) => (
        <FavoritesView
          favorites={[produto("a", "Caneca", 30)]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          isActive={ativa}
        />
      );
      await act(async () => {
        raiz.render(tela(false));
      });
      expect(
        registrar.mock.calls.filter(([tipo]) => tipo === "pointerdown"),
      ).toEqual([]);

      // Voltando a ficar visível, a proteção volta junto.
      await act(async () => {
        raiz.render(tela(true));
      });
      const select = hospedeiro.querySelector("label.lista-da-loja select");
      encenarLista().aberta = select;
      const fora = botaoDeFora();
      tocar(fora.botao);
      expect(fora.clicado).not.toHaveBeenCalled();
    });

    it("Pagamento com cartão", async () => {
      vi.stubEnv(
        "VITE_MP_PUBLIC_KEY",
        "TEST-000000-0000-0000-0000-000000000000",
      );
      vi.stubGlobal(
        "MercadoPago",
        vi.fn(function MercadoPagoStub() {
          return {
            bricks: () => ({ create: async () => ({ unmount: vi.fn() }) }),
          };
        }),
      );
      await provar(
        <PagamentoComCartao
          orderId="ped-12345678"
          valor={150}
          config={{ credito: true, debito: false, parcelasMax: 6 }}
          emailDoPagador="cliente@exemplo.com"
          onErro={vi.fn()}
          onPagarComPix={vi.fn()}
        />,
        "div.lista-da-loja",
      );
    });
  });
});
