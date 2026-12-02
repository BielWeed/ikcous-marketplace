// @vitest-environment jsdom
//
// Lote 770 — Balcão: o recibo divergente NUNCA manda anular a venda que já
// entrou. A chave da venda só gira quando o cupom é limpo (de propósito: é o
// que segura a venda em dobro depois de uma queda de internet), e o cupom
// salvo é da lojista, não da aba. Então o "já existia" que o banco devolve
// pode ser a venda REAL da cliente 1, feita em outra aba: mandar anular tirava
// do caixa e do Financeiro uma venda que aconteceu e devolvia ao estoque peças
// que já saíram da loja.
//
// O caminho novo: "Ela continua valendo", e a saída principal é vender SÓ o
// que a tela tem a mais, num cupom novo (chave nova, sem desconto). Quando a
// venda gravada tem peças que a tela não tem, a tela PERGUNTA se elas saíram
// da loja antes de oferecer qualquer coisa; "Não saíram" é que leva ao anular.
import { act, useEffect, useReducer } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { ReciboDaVenda } from "@/components/admin/pdv/ReciboDaVenda";
import {
  type AcaoDaVenda,
  type EstadoDaVenda,
  type ItemDoCupom,
  type ReciboDaVendaRegistrada,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  itensQueFaltamNaVendaGravada,
  reducerDaVenda,
} from "@/hooks/useVendaPresencial";
import { falhaDaAnulacaoPodeTerAnulado } from "@/lib/anulacao-do-balcao";

function item(
  id: string,
  nome: string,
  quantidade = 1,
  preco = 50,
): ItemDoCupom {
  return {
    chave: chaveDoItemDoCupom(id, null),
    productId: id,
    variantId: null,
    nome,
    variacao: null,
    preco,
    quantidade,
    estoque: 99,
    imagem: "",
  };
}

const ORDER_ID = "11111111-1111-1111-1111-1111aaaa0001";
const BLUSA = item("p1", "Blusa", 1, 80);
const SAIA = item("p2", "Saia", 1, 45.5);

function reciboDoBanco(
  itens: readonly ItemDoCupom[],
  parcial: Partial<ReciboDaVendaRegistrada> = {},
): ReciboDaVendaRegistrada {
  const total = itens.reduce((s, i) => s + i.preco * i.quantidade, 0);
  return {
    orderId: ORDER_ID,
    numero: "AA0001",
    criadoEm: "2026-11-29T13:07:00.000Z",
    total,
    subtotal: total,
    desconto: 0,
    pagamento: "cash",
    cliente: { tipo: "sem_cliente" },
    itens,
    jaExistia: true,
    ...parcial,
  };
}

/** A caixa enviando, com a chave que já tinha ido ao banco. */
function telaCom(
  itens: readonly ItemDoCupom[],
  parcial: Partial<EstadoDaVenda> = {},
): EstadoDaVenda {
  return {
    ...estadoInicialDaVenda(() => "chave-antiga"),
    itens,
    pagamento: "cash",
    enviando: true,
    ...parcial,
  };
}

function registrada(
  tela: EstadoDaVenda,
  bancoItens: readonly ItemDoCupom[],
  parcial: Partial<ReciboDaVendaRegistrada> = {},
): EstadoDaVenda {
  return reducerDaVenda(tela, {
    tipo: "venda_registrada",
    recibo: reciboDoBanco(bancoItens, parcial),
  });
}

const vender = (novaChave = "chave-nova"): AcaoDaVenda => ({
  tipo: "diferenca_vendida_em_cupom_novo",
  novaChave,
});

// ----------------------------------------------------------------------------
// A conta pura: o que a tela tem a mais do que a venda gravada
// ----------------------------------------------------------------------------

describe("itensQueFaltamNaVendaGravada", () => {
  it("devolve só a sobra da tela, por item do cupom, com a quantidade da diferença", () => {
    const faltam = itensQueFaltamNaVendaGravada(
      [item("p1", "Blusa", 3, 80), SAIA],
      [item("p1", "Blusa", 1, 80)],
    );
    expect(faltam).toEqual([{ ...item("p1", "Blusa", 2, 80) }, SAIA]);
  });

  it("peça que a venda gravada tem a mais NÃO vira quantidade negativa nem some da conta das outras", () => {
    expect(
      itensQueFaltamNaVendaGravada([SAIA], [BLUSA, { ...SAIA, quantidade: 2 }]),
    ).toEqual([]);
  });

  it("a mesma peça em duas linhas da tela soma antes de comparar", () => {
    expect(
      itensQueFaltamNaVendaGravada(
        [item("p1", "Blusa", 1, 80), item("p1", "Blusa", 2, 80)],
        [item("p1", "Blusa", 1, 80)],
      ),
    ).toEqual([item("p1", "Blusa", 2, 80)]);
  });

  it("venda gravada sem itens (não dá para comparar): devolve vazio, nunca a tela inteira", () => {
    expect(itensQueFaltamNaVendaGravada([BLUSA, SAIA], [])).toEqual([]);
  });

  it("tela vazia: vazio", () => {
    expect(itensQueFaltamNaVendaGravada([], [BLUSA])).toEqual([]);
  });
});

// ----------------------------------------------------------------------------
// (1) e (2) a ação nova no reducer
// ----------------------------------------------------------------------------

describe("diferenca_vendida_em_cupom_novo", () => {
  it("(1) cliente 2 noutra aba: gravada {Blusa×1, dinheiro}, tela {Saia×2, PIX} → cupom {Saia×2}, chave nova, sem desconto, PIX mantido", () => {
    const saia2 = { ...SAIA, quantidade: 2 };
    const antes = registrada(
      telaCom([saia2], {
        pagamento: "pix",
        desconto: 5,
        motivoDoDesconto: "cliente fiel",
        cliente: { tipo: "avulso", nome: "Ana", whatsapp: "11999990000" },
      }),
      [BLUSA],
    );
    expect(antes.recibo?.divergenciaComATela).toBeDefined();

    const depois = reducerDaVenda(antes, vender("chave-da-cliente-2"));

    expect(depois.etapa).toBe("cupom");
    expect(depois.itens).toEqual([saia2]);
    expect(depois.chaveDeIdempotencia).toBe("chave-da-cliente-2");
    expect(depois.chaveDeIdempotencia).not.toBe(antes.chaveDeIdempotencia);
    expect(depois.desconto).toBe(0);
    expect(depois.motivoDoDesconto).toBe("");
    expect(depois.pagamento).toBe("pix");
    expect(depois.cliente).toEqual({
      tipo: "avulso",
      nome: "Ana",
      whatsapp: "11999990000",
    });
    expect(depois.recibo).toBeNull();
    expect(depois.erro).toBeNull();
    expect(depois.aviso).toBeNull();
    expect(depois.ultimaEntrada).toBeNull();
    expect(depois.escolhaDeVariacao).toBeNull();
    expect(depois.talvezGravada).toBe(false);
    expect(depois.enviando).toBe(false);
  });

  it("(2) mesma cliente acrescentou uma peça: gravada {Blusa}, tela {Blusa, Saia} → cupom só {Saia}", () => {
    const antes = registrada(telaCom([BLUSA, SAIA]), [BLUSA]);
    const depois = reducerDaVenda(antes, vender());
    expect(depois.itens).toEqual([SAIA]);
    expect(depois.chaveDeIdempotencia).toBe("chave-nova");
  });

  it("o aviso do recibo e a ação usam a MESMA conta (o texto e o botão nunca discordam)", () => {
    const antes = registrada(telaCom([item("p1", "Blusa", 3, 80), SAIA]), [
      item("p1", "Blusa", 1, 80),
    ]);
    const divergencia = antes.recibo?.divergenciaComATela;
    expect(divergencia?.aMaisNaTela).toEqual([
      { nome: "Blusa", variacao: null, quantidade: 2 },
      { nome: "Saia", variacao: null, quantidade: 1 },
    ]);
    expect(divergencia?.valorAMaisNaTela).toBe(205.5);
    const depois = reducerDaVenda(antes, vender());
    expect(depois.itens.map((i) => [i.nome, i.quantidade])).toEqual([
      ["Blusa", 2],
      ["Saia", 1],
    ]);
  });

  describe("(3) guardas — fora delas a ação não faz nada", () => {
    it("recibo SEM divergência", () => {
      const antes = registrada(telaCom([BLUSA]), [BLUSA]);
      expect(antes.recibo?.divergenciaComATela).toBeUndefined();
      expect(reducerDaVenda(antes, vender())).toBe(antes);
    });

    it("venda já ANULADA (o caminho dela é 'Registrar de novo com os itens da tela')", () => {
      const antes = reducerDaVenda(
        registrada(telaCom([BLUSA, SAIA]), [BLUSA]),
        { tipo: "recibo_anulado", orderId: ORDER_ID },
      );
      expect(antes.recibo?.anulada).toBe(true);
      expect(reducerDaVenda(antes, vender())).toBe(antes);
    });

    it("diferença vazia (a tela não tem nada a mais, só a venda gravada tem)", () => {
      const antes = registrada(telaCom([SAIA]), [BLUSA, SAIA]);
      expect(antes.recibo?.divergenciaComATela).toBeDefined();
      expect(reducerDaVenda(antes, vender())).toBe(antes);
    });

    it("diferença vazia porque a venda gravada não trouxe itens: não revende a tela inteira", () => {
      const antes = registrada(telaCom([BLUSA, SAIA]), []);
      expect(antes.recibo?.divergenciaComATela).toBeDefined();
      expect(reducerDaVenda(antes, vender())).toBe(antes);
    });

    it("recibo de venda NOVA (jaExistia falso), mesmo com divergência forjada", () => {
      const antes: EstadoDaVenda = {
        ...telaCom([BLUSA, SAIA], { enviando: false }),
        etapa: "recibo",
        recibo: reciboDoBanco([BLUSA], {
          jaExistia: false,
          divergenciaComATela: {
            totalDaTela: 125.5,
            unidadesDaTela: 2,
            pagamentoDaTela: "cash",
          },
        }),
      };
      expect(reducerDaVenda(antes, vender())).toBe(antes);
    });

    it("fora da etapa recibo", () => {
      const base = registrada(telaCom([BLUSA, SAIA]), [BLUSA]);
      const antes: EstadoDaVenda = { ...base, etapa: "cupom" };
      expect(reducerDaVenda(antes, vender())).toBe(antes);
    });

    it("segundo toque: cai no cupom novo, não gira a chave de novo nem mexe nos itens", () => {
      const antes = registrada(telaCom([BLUSA, SAIA]), [BLUSA]);
      const uma = reducerDaVenda(antes, vender("primeira"));
      const duas = reducerDaVenda(uma, vender("segunda"));
      expect(duas).toBe(uma);
      expect(duas.chaveDeIdempotencia).toBe("primeira");
      expect(duas.itens).toEqual([SAIA]);
    });
  });

  it("controle do bem maior: depois da dúvida de rede, mexer num item NÃO gira a chave", () => {
    let estado = telaCom([BLUSA, SAIA], { enviando: false });
    estado = reducerDaVenda(estado, {
      tipo: "envio_falhou",
      mensagem: "Não sabemos se a venda foi registrada",
      efeito: "abre",
    });
    estado = reducerDaVenda(estado, {
      tipo: "quantidade_alterada",
      chave: BLUSA.chave,
      delta: 1,
    });
    estado = reducerDaVenda(estado, {
      tipo: "item_removido",
      chave: SAIA.chave,
    });
    expect(estado.chaveDeIdempotencia).toBe("chave-antiga");
    expect(estado.talvezGravada).toBe(true);
  });
});

// ----------------------------------------------------------------------------
// (4) a tela do recibo
// ----------------------------------------------------------------------------

function botao(raiz: ParentNode, texto: string): HTMLButtonElement | undefined {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("(4) recibo divergente — a venda gravada continua valendo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let estadoAtual: EstadoDaVenda;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  function Hospedeiro({
    inicial,
    espiao,
    limparCupom,
    aoAnular,
  }: {
    inicial: EstadoDaVenda;
    espiao: (a: AcaoDaVenda) => void;
    limparCupom: () => void;
    aoAnular: () => Promise<{ orderId: string; jaAnulada: boolean }>;
  }) {
    const [estado, despachar] = useReducer(reducerDaVenda, inicial);
    useEffect(() => {
      estadoAtual = estado;
    });
    if (!estado.recibo) {
      return (
        <p>
          cupom com{" "}
          {estado.itens.map((i) => `${i.quantidade}×${i.nome}`).join(", ")}
        </p>
      );
    }
    return (
      <ReciboDaVenda
        recibo={estado.recibo}
        despachar={(a) => {
          espiao(a);
          despachar(a);
        }}
        limparCupom={limparCupom}
        storeName="Loja Teste"
        aoAnular={aoAnular}
      />
    );
  }

  async function montar(
    inicial: EstadoDaVenda,
    extras: {
      espiao?: (a: AcaoDaVenda) => void;
      limparCupom?: () => void;
      aoAnular?: () => Promise<{ orderId: string; jaAnulada: boolean }>;
    } = {},
  ): Promise<void> {
    await act(async () => {
      raiz.render(
        <Hospedeiro
          inicial={inicial}
          espiao={extras.espiao ?? (() => undefined)}
          limparCupom={extras.limparCupom ?? vi.fn()}
          aoAnular={
            extras.aoAnular ??
            (async () => ({ orderId: ORDER_ID, jaAnulada: false }))
          }
        />,
      );
    });
  }

  async function clicar(texto: string): Promise<void> {
    const alvo = botao(hospedeiro, texto);
    expect(alvo, `botão "${texto}" ausente`).toBeTruthy();
    await act(async () => {
      alvo!.click();
    });
  }

  // Mesma cliente: a tela tem a Saia a mais, a venda gravada não tem nada a mais.
  const SO_A_TELA_TEM_A_MAIS = () =>
    registrada(telaCom([BLUSA, SAIA]), [BLUSA]);
  // Cliente 2: a venda gravada tem a Blusa, a tela só a Saia.
  const A_GRAVADA_TEM_A_MAIS = () => registrada(telaCom([SAIA]), [BLUSA]);
  const CLIENTE_2_COM_SAIA_A_MAIS = () =>
    registrada(telaCom([{ ...SAIA, quantidade: 2 }]), [BLUSA]);

  it("nunca manda anular: diz que a venda #N continua valendo, com a hora da loja", async () => {
    for (const estado of [
      SO_A_TELA_TEM_A_MAIS(),
      A_GRAVADA_TEM_A_MAIS(),
      registrada(telaCom([BLUSA, SAIA]), []),
      registrada(telaCom([BLUSA], { pagamento: "pix" }), [BLUSA]),
    ]) {
      await montar(estado);
      const texto = hospedeiro.textContent ?? "";
      expect(texto).not.toMatch(/anule esta venda/i);
      expect(texto).toContain(
        "Este cupom já tinha virado a venda #AA0001, registrada às 10:07. Ela continua valendo.",
      );
      expect(texto).toContain(
        "Escolha abaixo o que fazer antes de enviar ou imprimir.",
      );
      expect(botao(hospedeiro, "Enviar por WhatsApp")?.disabled).toBe(true);
      expect(botao(hospedeiro, "Imprimir")?.disabled).toBe(true);
      await act(async () => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);
    }
  });

  it("'Nova venda' com divergência também não manda anular", async () => {
    await montar(SO_A_TELA_TEM_A_MAIS());
    await clicar("Nova venda");
    expect(hospedeiro.textContent).toContain("será perdido");
    expect(hospedeiro.textContent).not.toMatch(/anule esta venda/i);
  });

  it("só a tela tem peça a mais: o botão principal vende só o que falta, e volta ao cupom só com ela", async () => {
    const espiao = vi.fn();
    await montar(SO_A_TELA_TEM_A_MAIS(), { espiao });
    const principal = botao(hospedeiro, "Manter a venda #AA0001");
    expect(principal?.textContent).toBe(
      "Manter a venda #AA0001 e vender só o que falta (1 peça, R$ 45,50 sem desconto)",
    );
    expect(principal?.className).toContain("pdv-primary");
    // Nada a perguntar: as peças da venda gravada estão todas na tela.
    expect(botao(hospedeiro, "Saíram")).toBeUndefined();

    await clicar("Manter a venda #AA0001");
    const acao = espiao.mock.calls.at(-1)?.[0] as {
      tipo: string;
      novaChave: string;
    };
    expect(acao.tipo).toBe("diferenca_vendida_em_cupom_novo");
    expect(acao.novaChave).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(hospedeiro.textContent).toContain("cupom com 1×Saia");
    expect(estadoAtual.chaveDeIdempotencia).toBe(acao.novaChave);
  });

  it("a venda gravada tem peça a mais: PRIMEIRO pergunta se ela saiu; vender o que falta só aparece depois de 'Saíram'", async () => {
    await montar(CLIENTE_2_COM_SAIA_A_MAIS());
    const pergunta = hospedeiro.querySelector(
      '[aria-label="As peças saíram da loja?"]',
    );
    expect(pergunta?.textContent).toContain(
      "As peças da venda #AA0001 que não estão na tela (Blusa) saíram da loja?",
    );
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    // Antes de responder, nem o anular está à mão.
    expect(botao(hospedeiro, "Anular venda")).toBeUndefined();

    await clicar("Saíram");
    expect(botao(hospedeiro, "Manter a venda #AA0001")?.textContent).toBe(
      "Manter a venda #AA0001 e vender só o que falta (2 peças, R$ 91,00 sem desconto)",
    );
    expect(botao(hospedeiro, "Anular venda")).toBeUndefined();
    await clicar("Manter a venda #AA0001");
    expect(hospedeiro.textContent).toContain("cupom com 2×Saia");
  });

  it("'Saíram' sem nada a mais na tela: oferece começar outra venda, que limpa o cupom", async () => {
    const limparCupom = vi.fn();
    await montar(A_GRAVADA_TEM_A_MAIS(), { limparCupom });
    // A tela tem a Saia, a venda gravada não: ainda há o que vender. Para o
    // caso sem sobra, a tela precisa ser um pedaço da venda gravada.
    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await montar(registrada(telaCom([SAIA]), [BLUSA, SAIA]), { limparCupom });
    await clicar("Saíram");
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    await clicar("Começar outra venda");
    expect(limparCupom).toHaveBeenCalledTimes(1);
  });

  it("'Não saíram, estão aqui' abre o anular (motivo em foco) e, anulada, volta o 'Registrar de novo com os itens da tela'", async () => {
    const espiao = vi.fn();
    await montar(A_GRAVADA_TEM_A_MAIS(), { espiao });
    await clicar("Não saíram, estão aqui");
    const campo = hospedeiro.querySelector("textarea");
    expect(campo).not.toBeNull();
    expect(document.activeElement).toBe(campo);
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();

    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, "peças estão no balcão");
      campo!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clicar("Confirmar anulação");
    expect(espiao).toHaveBeenCalledWith({
      tipo: "recibo_anulado",
      orderId: ORDER_ID,
    });
    await clicar("Registrar de novo com os itens da tela");
    expect(hospedeiro.textContent).toContain("cupom com 1×Saia");
    expect(estadoAtual.chaveDeIdempotencia).not.toBe("chave-antiga");
  });

  it("'Voltar à pergunta' desfaz a resposta; o foco segue a ação seguinte (leitor de tela)", async () => {
    await montar(A_GRAVADA_TEM_A_MAIS());
    await clicar("Saíram");
    expect(document.activeElement).toBe(
      botao(hospedeiro, "Manter a venda #AA0001"),
    );
    await clicar("Voltar à pergunta");
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    expect(botao(hospedeiro, "Saíram")).toBeDefined();
    expect(document.activeElement).toBe(botao(hospedeiro, "Saíram"));
  });

  it("anulação em andamento: o botão de vender o que falta some (as duas juntas perderiam a venda e as peças)", async () => {
    let responder!: (r: { orderId: string; jaAnulada: boolean }) => void;
    const pendente = new Promise<{ orderId: string; jaAnulada: boolean }>(
      (res) => {
        responder = res;
      },
    );
    await montar(SO_A_TELA_TEM_A_MAIS(), { aoAnular: () => pendente });
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeDefined();
    await clicar("Anular venda");
    const campo = hospedeiro.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, "motivo");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clicar("Confirmar anulação");
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    await act(async () => {
      responder({ orderId: ORDER_ID, jaAnulada: false });
    });
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    expect(
      botao(hospedeiro, "Registrar de novo com os itens da tela"),
    ).toBeDefined();
  });

  // --------------------------------------------------------------------------
  // Lote 770b — anulação INCERTA (a resposta se perdeu): ela pode ter passado.
  // Vender a sobra por cima disso registra só parte das peças que saíram: tela
  // {Caneca×3}, gravada {Caneca×2}; a anulação grava no banco e a resposta se
  // perde; "Manter… (1 peça)" anularia a venda de 2 e registraria 1. Depois
  // de uma falha que não prova recusa, o único caminho é anular de novo (a RPC
  // responde "já estava anulada" se passou).
  // --------------------------------------------------------------------------

  async function tentarAnular(): Promise<void> {
    const aberta = botao(hospedeiro, "Anular venda");
    if (aberta && !hospedeiro.querySelector("textarea")) {
      await clicar("Anular venda");
    }
    const campo = hospedeiro.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, "peça a mais");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clicar("Confirmar anulação");
  }

  const SEM_REDE = () => new TypeError("Failed to fetch");
  it.each([
    ["sem código (rede caiu)", SEM_REDE],
    ["code vazio do postgrest", () => ({ code: "", message: "Failed" })],
    ["57014 (estouro de tempo)", () => ({ code: "57014", message: "x" })],
    ["08006 (conexão caiu)", () => ({ code: "08006", message: "x" })],
    ["57P01 (servidor caindo)", () => ({ code: "57P01", message: "x" })],
  ])(
    "anulação incerta (%s): 'Manter… vender só o que falta' NÃO volta; anular de novo, sim",
    async (_nome, erro) => {
      await montar(
        registrada(telaCom([item("p1", "Caneca", 3)]), [
          item("p1", "Caneca", 2),
        ]),
        {
          aoAnular: async () => {
            throw erro();
          },
        },
      );
      expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeDefined();
      await tentarAnular();

      expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
      expect(hospedeiro.textContent).toContain(
        "A anulação desta venda pode ter passado.",
      );
      // O caminho que sobra: anular de novo (o formulário segue aberto).
      expect(botao(hospedeiro, "Confirmar anulação")).toBeDefined();
      // E continua travado depois de fechar o formulário.
      await clicar("Voltar");
      expect(botao(hospedeiro, "Anular venda")).toBeDefined();
      expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    },
  );

  it("anulação incerta pelo caminho 'Não saíram': 'Voltar à pergunta' some (não dá para virar 'Saíram' e vender)", async () => {
    await montar(A_GRAVADA_TEM_A_MAIS(), {
      aoAnular: async () => {
        throw SEM_REDE();
      },
    });
    await clicar("Não saíram, estão aqui");
    expect(botao(hospedeiro, "Voltar à pergunta")).toBeDefined();
    await tentarAnular();
    expect(botao(hospedeiro, "Voltar à pergunta")).toBeUndefined();
    expect(botao(hospedeiro, "Saíram")).toBeUndefined();
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
    expect(botao(hospedeiro, "Confirmar anulação")).toBeDefined();
  });

  it("a trava é pegajosa: uma recusa clara DEPOIS da incerta não a solta (a 1ª pode ter passado)", async () => {
    let tentativa = 0;
    await montar(SO_A_TELA_TEM_A_MAIS(), {
      aoAnular: async () => {
        tentativa += 1;
        throw tentativa === 1
          ? SEM_REDE()
          : { code: "42501", message: "Acesso negado." };
      },
    });
    await tentarAnular();
    await tentarAnular();
    expect(tentativa).toBe(2);
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
  });

  it.each([
    ["42501 (sem permissão)", { code: "42501", message: "Acesso negado." }],
    ["22023 (recusa do banco)", { code: "22023", message: "Não pode." }],
  ])(
    "controle: recusa que PROVA que nada foi anulado (%s) devolve o 'Manter… vender só o que falta'",
    async (_nome, erro) => {
      await montar(SO_A_TELA_TEM_A_MAIS(), {
        aoAnular: async () => {
          throw erro;
        },
      });
      await tentarAnular();
      expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeDefined();
      expect(hospedeiro.textContent).not.toContain(
        "A anulação desta venda pode ter passado.",
      );
    },
  );

  it("anulação incerta e depois CONFIRMADA ('já estava anulada'): segue o caminho da venda anulada", async () => {
    let tentativa = 0;
    await montar(SO_A_TELA_TEM_A_MAIS(), {
      aoAnular: async () => {
        tentativa += 1;
        if (tentativa === 1) throw SEM_REDE();
        return { orderId: ORDER_ID, jaAnulada: true };
      },
    });
    await tentarAnular();
    await tentarAnular();
    expect(estadoAtual.recibo?.anulada).toBe(true);
    expect(
      botao(hospedeiro, "Registrar de novo com os itens da tela"),
    ).toBeDefined();
    expect(botao(hospedeiro, "Manter a venda #AA0001")).toBeUndefined();
  });

  it("controle: recibo igual à tela não tem pergunta nem botão de vender o que falta", async () => {
    await montar(registrada(telaCom([BLUSA]), [BLUSA]));
    expect(botao(hospedeiro, "Manter a venda")).toBeUndefined();
    expect(botao(hospedeiro, "Saíram")).toBeUndefined();
    expect(hospedeiro.textContent).not.toContain("continua valendo");
    expect(botao(hospedeiro, "Imprimir")?.disabled).toBe(false);
  });
});

describe("falhaDaAnulacaoPodeTerAnulado — a MESMA régua da frase 'Não consegui confirmar'", () => {
  it.each([
    [new TypeError("Failed to fetch"), true],
    [{ code: "", message: "Failed to fetch" }, true],
    [{ code: "57014", message: "statement timeout" }, true],
    [{ code: "08006", message: "connection failure" }, true],
    [{ code: "57P01", message: "admin shutdown" }, true],
    [{ code: "42501", message: "Acesso negado." }, false],
    [{ code: "22023", message: "Não pode." }, false],
    [{ code: "PGRST301", message: "JWT expired" }, false],
    [{ code: "PGRST202", message: "Could not find the function" }, false],
    [{ message: "Could not find the function public.anular" }, false],
  ])("%o → %s", (erro, esperado) => {
    expect(falhaDaAnulacaoPodeTerAnulado(erro)).toBe(esperado);
  });
});
