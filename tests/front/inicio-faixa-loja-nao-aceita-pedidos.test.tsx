// @vitest-environment jsdom
//
// A LOJA NOVA SÓ VENDE O QUE CONFIRMOU (28/11/2026, migration 20261655000000):
// no topo do Início, a loja que ainda não tem como receber pedido NENHUM pelo
// site (sem pagamento pelo app e com o pagamento na entrega pendente, ou sem
// como entregar) vê a faixa "Sua loja ainda não aceita pedidos...". Config
// carregando não afirma nada; loja que recebe não vê nada.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const duble = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  isLoaded: true,
  pagamentoPeloApp: false,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: duble.config, isLoaded: duble.isLoaded }),
}));
vi.mock("@/lib/pagamento-pelo-app-no-painel", () => ({
  usePagamentoPeloApp: () => duble.pagamentoPeloApp,
}));

import {
  FaixaLojaNaoAceitaPedidos,
  textoDaFaixaLojaNaoAceitaPedidos,
} from "@/components/admin/inicio/FaixaLojaNaoAceitaPedidos";
import {
  entradaDosSeisPassos,
  estadoDaEntrega,
  seisPassosDaLojaPronta,
} from "@/lib/loja-pronta";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Lote 746: a faixa dizia "Confirme a entrega e o pagamento abaixo", mas abaixo
// (boas-vindas) só aparece o 1º passo pendente, e a entrega só se confirma com
// o CEP da loja. Agora ela diz o que falta e ONDE: o endereço em Minha loja; as
// confirmações em "Ver os seis passos", no cartão Sua loja do próprio Início.
const ABERTURA = "Sua loja ainda não aceita pedidos.";
const CADASTRE_O_ENDERECO = "Cadastre o endereço da loja em Minha loja.";
const CONFIRME_O_PAGAMENTO =
  "Em Sua loja, aqui no Início, toque em “Ver os seis passos” e confirme “Como você recebe”.";
const CONFIRME_A_ENTREGA =
  "Em Sua loja, aqui no Início, toque em “Ver os seis passos” e confirme “Como você entrega”.";
const CONFIRME_OS_DOIS =
  "Em Sua loja, aqui no Início, toque em “Ver os seis passos” e confirme “Como você recebe” e “Como você entrega”.";

let hospedeiro: HTMLDivElement;
let raiz: Root;

async function montar(transportadoraLigada?: boolean | null) {
  await act(async () => {
    raiz.render(
      <FaixaLojaNaoAceitaPedidos transportadoraLigada={transportadoraLigada} />,
    );
  });
}

beforeEach(() => {
  duble.config = {};
  duble.isLoaded = true;
  duble.pagamentoPeloApp = false;
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

describe("Início — faixa da loja que ainda não aceita pedidos", () => {
  it("loja nova sem nada confirmado, sem CEP e sem pagamento pelo app: a faixa pede o endereço em Minha loja e a confirmação do pagamento, como status", async () => {
    duble.config = {
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montar();
    const faixa = hospedeiro.querySelector('[role="status"]');
    expect(faixa?.textContent).toBe(
      `${ABERTURA} ${CADASTRE_O_ENDERECO} ${CONFIRME_O_PAGAMENTO}`,
    );
    // Nunca o "abaixo" que mandava procurar o que não está na tela.
    expect(faixa?.textContent).not.toContain("abaixo");
  });

  it("nada confirmado, COM o CEP da loja: pede as duas confirmações no mesmo lugar", async () => {
    duble.config = {
      originCep: "38500-000",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CONFIRME_OS_DOIS}`);
  });

  it("só o pagamento na entrega pendente, sem pagamento pelo app: não tem como pagar, a faixa pede só a confirmação do pagamento", async () => {
    duble.config = {
      entregaLocalLiberada: true,
      pagamentoNaEntregaLiberado: false,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CONFIRME_O_PAGAMENTO}`);
  });

  it("só a entrega pendente (sem retirada, só na cidade), com CEP: pede só a confirmação da entrega", async () => {
    duble.config = {
      originCep: "38500-000",
      shippingCoverage: "local",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CONFIRME_A_ENTREGA}`);
  });

  it("só a entrega pendente, SEM CEP: pede o endereço em Minha loja (a entrega só se confirma com o CEP)", async () => {
    duble.config = {
      shippingCoverage: "local",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CADASTRE_O_ENDERECO}`);
  });

  it("só a entrega pendente, com retirada na loja ligada: recebe pedido, sem faixa", async () => {
    duble.config = {
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
      enabledShippingMethods: ["store-pickup"],
      storeAddress: "Rua A, 10 - Centro",
    };
    await montar();
    expect(hospedeiro.textContent).toBe("");
  });

  it("pagamento na entrega pendente mas pagamento pelo app ligado (e transportadora possível): sem faixa", async () => {
    duble.pagamentoPeloApp = true;
    duble.config = {
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
      shippingCoverage: "national",
    };
    await montar();
    expect(hospedeiro.textContent).toBe("");
  });

  it("loja confirmada (ou banco sem a migration: campos ausentes): sem faixa", async () => {
    await montar();
    expect(hospedeiro.textContent).toBe("");
  });

  it("config ainda carregando: não afirma nada", async () => {
    duble.isLoaded = false;
    duble.config = {
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montar();
    expect(hospedeiro.textContent).toBe("");
  });

  it("pagamento pelo app ligado mas provado sem transportadora (sem entrega local, retirada nem promoção): a faixa avisa", async () => {
    duble.pagamentoPeloApp = true;
    duble.config = {
      originCep: "38500-000",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
      shippingCoverage: "national",
      nationalShippingStrategy: "desligado",
    };
    await montar(false);
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CONFIRME_A_ENTREGA}`);
  });

  it("CEP de rua com alcance vazio (sem botão 'Está certo' em Ver os seis passos): manda confirmar em Entrega e frete com a mesma frase de loja-pronta", async () => {
    const config = {
      originCep: "30130-010",
      localCepRange: "",
      shippingCoverage: "local",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
      entregaConfirmada: false,
    };
    const passoEntrega = seisPassosDaLojaPronta(
      entradaDosSeisPassos(config, {
        pixOk: false,
        formasNaEntrega: ["pix"],
        produtos: [],
        configCarregando: false,
        produtosCarregando: false,
        entrega: estadoDaEntrega(config, false),
      }),
    ).find((p) => p.chave === "entrega");

    expect(passoEntrega?.aConfirmar).toBeUndefined();
    expect(passoEntrega?.explicacaoPendente).toBe(
      "A entrega na cidade ainda está desligada e alcançaria só CEPs que começam com 30130. Confirme em Entrega e frete.",
    );

    duble.config = config;
    await montar();
    expect(hospedeiro.textContent).toBe(
      `${ABERTURA} ${passoEntrega?.explicacaoPendente}`,
    );
    expect(hospedeiro.textContent).not.toContain("Ver os seis passos");
    expect(hospedeiro.textContent).not.toContain("“Como você entrega”");
    expect(textoDaFaixaLojaNaoAceitaPedidos(config, false)).toBe(
      `${ABERTURA} ${passoEntrega?.explicacaoPendente}`,
    );
  });

  it("CEP de rua com alcance vazio e pagamento também pendente: manda entrega em Entrega e frete e só o pagamento em Ver os seis passos", async () => {
    duble.config = {
      originCep: "30130-010",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(
      `${ABERTURA} A entrega na cidade ainda está desligada e alcançaria só CEPs que começam com 30130. Confirme em Entrega e frete. ${CONFIRME_O_PAGAMENTO}`,
    );
    expect(hospedeiro.textContent).not.toContain("“Como você entrega”");
  });

  it("CONTROLE: CEP de rua COM alcance preenchido (passo tem botão 'Está certo'): mantém o texto atual de Ver os seis passos", async () => {
    duble.config = {
      originCep: "30130-010",
      localCepRange: "30000-000, 31999-999",
      shippingCoverage: "local",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CONFIRME_A_ENTREGA}`);
    expect(hospedeiro.textContent).not.toContain("Confirme em Entrega e frete");

    duble.config = {
      originCep: "30130-010",
      localCepRange: "30000-000, 31999-999",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montar();
    expect(hospedeiro.textContent).toBe(`${ABERTURA} ${CONFIRME_OS_DOIS}`);
  });

  it("CONTROLE: pagamento pelo app ligado com transportadora ligada, ou com frete grátis nacional por produto: sem faixa", async () => {
    duble.pagamentoPeloApp = true;
    duble.config = {
      originCep: "38500-000",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
      shippingCoverage: "national",
      nationalShippingStrategy: "desligado",
    };
    await montar(true);
    expect(hospedeiro.textContent).toBe("");

    duble.config = {
      originCep: "38500-000",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
      shippingCoverage: "national",
      nationalShippingStrategy: "por_produto",
    };
    await montar(false);
    expect(hospedeiro.textContent).toBe("");
  });
});

describe("Início — o botão da faixa leva ao bloqueio real", () => {
  const onNavigate = vi.fn();
  const onVerPassos = vi.fn();

  async function montarComAcoes() {
    await act(async () => {
      raiz.render(
        <FaixaLojaNaoAceitaPedidos
          onNavigate={onNavigate}
          onVerPassos={onVerPassos}
        />,
      );
    });
  }

  function botoes(): HTMLButtonElement[] {
    return [...hospedeiro.querySelectorAll("button")];
  }

  async function tocarNoUnico(rotulo: string) {
    expect(botoes().map((b) => b.textContent?.trim())).toEqual([rotulo]);
    await act(async () => botoes()[0].click());
  }

  beforeEach(() => {
    onNavigate.mockClear();
    onVerPassos.mockClear();
  });

  it("sem CEP (mesmo com o pagamento pendente): leva ao endereço, em Minha loja", async () => {
    duble.config = {
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montarComAcoes();
    await tocarNoUnico("Cadastrar o endereço");
    expect(onNavigate.mock.calls).toEqual([["admin-about-store"]]);
    expect(onVerPassos).not.toHaveBeenCalled();
  });

  it("CEP de rua com alcance vazio: leva a Entrega e frete", async () => {
    duble.config = {
      originCep: "30130-010",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montarComAcoes();
    await tocarNoUnico("Abrir Entrega e frete");
    expect(onNavigate.mock.calls).toEqual([["admin-shipping"]]);
    expect(onVerPassos).not.toHaveBeenCalled();
  });

  it("só falta confirmar: abre os seis passos, onde mora o 'Está certo'", async () => {
    duble.config = {
      originCep: "38500-000",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    await montarComAcoes();
    await tocarNoUnico("Confirmar agora");
    expect(onVerPassos).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("loja que recebe pedido: nem faixa nem botão", async () => {
    await montarComAcoes();
    expect(botoes()).toHaveLength(0);
  });
});
