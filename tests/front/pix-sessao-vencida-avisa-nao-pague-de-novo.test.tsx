// @vitest-environment jsdom
//
// PIX com a sessão vencida (caça "promessas", 29/11/2026): sem sessão
// (`sessaoAtiva=false`) a tela já escondia "Já paguei — verificar" (a
// releitura do pedido exige a conta), mas ficava SÓ o QR, sem dizer nada. A
// cliente não sabia se o pagamento tinha entrado e podia pagar de novo.
//
// Agora, com o QR na tela e sem sessão:
//  - um aviso, com o foco nele (o leitor de tela lê na hora), diz que a sessão
//    venceu e que não é para pagar de novo — o mesmo jeito da tela do cartão
//    (`PagamentoComCartao`, "Sua sessão expirou…");
//  - "Entrar de novo" leva ao MESMO caminho de login que o cartão usa
//    (`onEntrarDeNovo`, que o CheckoutView liga a `onNavigate("auth")`);
//  - o QR e o código continuam (é a MESMA cobrança; nenhuma nova nasce aqui),
//    mas a tela não convida a pagar: o anúncio "Copie o código para pagar"
//    não é feito e o aviso de horário não manda "faça um pedido novo".
import { PagamentoOnline } from "@/components/checkout/PagamentoOnline";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } },
}));

const { criarPagamento } = vi.hoisted(() => ({ criarPagamento: vi.fn() }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ criarPagamento }),
}));

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AVISO =
  "Sua sessão venceu. Entre de novo para conferir este pagamento — não pague de novo.";
const ANUNCIO_DE_PAGAR = "Copie o código para pagar";
const esperar = () => new Promise<void>((r) => setTimeout(r, 0));

function respostaDoPix(expiraEm: string) {
  return {
    paymentId: "pay-1",
    statusPagamento: "aguardando",
    expiraEm,
    qrCode: "000201-codigo-copia-e-cola",
    qrCodeBase64: "abc123",
  };
}

const NO_FUTURO = new Date(2999, 0, 1, 12, 0).toISOString();

function botao(texto: string) {
  return [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === texto,
  ) as HTMLButtonElement | undefined;
}

describe("PIX — sessão vencida avisa para não pagar de novo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    criarPagamento.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  async function mostrar(
    extra: {
      sessaoAtiva?: boolean;
      onEntrarDeNovo?: () => void;
      onVerMeusPedidos?: () => void;
    },
    expiraEm = NO_FUTURO,
  ) {
    criarPagamento.mockResolvedValue(respostaDoPix(expiraEm));
    await act(async () => {
      raiz.render(
        <PagamentoOnline
          orderId="ped-1"
          valor={100}
          onErro={() => {}}
          onRelerPagamentoPix={vi.fn()}
          {...extra}
        />,
      );
    });
    await act(async () => {
      await esperar();
    });
  }

  it("com sessão (controle): sem aviso de sessão, sem 'Entrar de novo', e o anúncio do Pix pronto é feito", async () => {
    await mostrar({ sessaoAtiva: true, onEntrarDeNovo: vi.fn() });
    const texto = hospedeiro.textContent ?? "";
    expect(texto).not.toContain(AVISO);
    expect(botao("Entrar de novo")).toBeUndefined();
    expect(texto).toContain(ANUNCIO_DE_PAGAR);
  });

  it("sem sessão: o aviso aparece com o foco nele, e 'Entrar de novo' leva ao login", async () => {
    const onEntrarDeNovo = vi.fn();
    await mostrar({ sessaoAtiva: false, onEntrarDeNovo });

    expect(hospedeiro.textContent).toContain(AVISO);
    // O foco vai ao título do aviso: o leitor de tela lê na hora, e quem usa
    // teclado não fica procurando o que aconteceu.
    expect(document.activeElement?.textContent).toBe(AVISO);

    const entrar = botao("Entrar de novo");
    expect(entrar).toBeDefined();
    await act(async () => {
      entrar!.click();
    });
    expect(onEntrarDeNovo).toHaveBeenCalledTimes(1);
    // Só o caminho de entrar: nenhuma cobrança nova sai deste clique.
    expect(criarPagamento).toHaveBeenCalledTimes(1);
  });

  it("sem sessão: o aviso vem ANTES do código e o QR continua (a mesma cobrança), sem o anúncio de 'copie para pagar'", async () => {
    await mostrar({ sessaoAtiva: false, onEntrarDeNovo: vi.fn() });
    const texto = hospedeiro.textContent ?? "";
    expect(texto.indexOf(AVISO)).toBeGreaterThan(-1);
    expect(texto.indexOf(AVISO)).toBeLessThan(
      texto.indexOf("Copiar código Pix"),
    );
    expect(
      hospedeiro.querySelector("img[alt='QR code do Pix']"),
    ).not.toBeNull();
    expect(texto).not.toContain(ANUNCIO_DE_PAGAR);
  });

  it("sem sessão e com 'Ver meus pedidos' disponível: o botão aparece, como no cartão", async () => {
    const onVerMeusPedidos = vi.fn();
    await mostrar({
      sessaoAtiva: false,
      onEntrarDeNovo: vi.fn(),
      onVerMeusPedidos,
    });
    const ver = botao("Ver meus pedidos");
    expect(ver).toBeDefined();
    await act(async () => {
      ver!.click();
    });
    expect(onVerMeusPedidos).toHaveBeenCalledTimes(1);
  });

  it("sem sessão e sem caminho de login: o aviso aparece, mas nunca um botão mudo", async () => {
    await mostrar({ sessaoAtiva: false });
    expect(hospedeiro.textContent).toContain(AVISO);
    expect(botao("Entrar de novo")).toBeUndefined();
  });

  it("sem sessão e com o horário previsto já passado: não manda 'faça um pedido novo'", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 9, 15));
    await mostrar(
      { sessaoAtiva: false, onEntrarDeNovo: vi.fn() },
      new Date(2026, 10, 30, 9, 5).toISOString(),
    );
    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("O horário previsto para pagar já passou.");
    expect(texto).toContain(AVISO);
    expect(texto).not.toContain("faça um pedido novo");
    // Sem sessão a confirmação não chega aqui: a tela não promete isso.
    expect(texto).not.toContain("continue nesta tela");
  });

  it("sem sessão, o passo 3 não promete 'A confirmação aparece nesta tela'", async () => {
    await mostrar({ sessaoAtiva: false, onEntrarDeNovo: vi.fn() });
    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain("Confira o valor e confirme.");
    expect(texto).not.toContain("A confirmação aparece nesta tela");
  });

  it("com sessão (controle), o passo 3 continua prometendo a confirmação nesta tela", async () => {
    await mostrar({ sessaoAtiva: true });
    expect(hospedeiro.textContent).toContain(
      "Confira o valor e confirme. A confirmação aparece nesta tela.",
    );
  });

  it("com sessão e com o horário previsto já passado (controle): a frase do pedido novo continua", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 9, 15));
    await mostrar(
      { sessaoAtiva: true },
      new Date(2026, 10, 30, 9, 5).toISOString(),
    );
    expect(hospedeiro.textContent).toContain(
      "Se você já pagou, continue nesta tela: a confirmação aparece aqui. Se ainda não pagou",
    );
    expect(hospedeiro.textContent).toContain("faça um pedido novo");
  });

  it("sem sessão, enquanto o QR ainda não chegou: não fala de 'este pagamento' que ainda não existe", async () => {
    criarPagamento.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      raiz.render(
        <PagamentoOnline
          orderId="ped-1"
          valor={100}
          onErro={() => {}}
          sessaoAtiva={false}
          onEntrarDeNovo={vi.fn()}
        />,
      );
    });
    expect(hospedeiro.textContent).toContain("Gerando o QR code do Pix");
    expect(hospedeiro.textContent).not.toContain(AVISO);
  });
});
