// @vitest-environment jsdom
//
// Tarefa C3.2 (plano §5.3) — as seções `FechamentoDaVenda` e `ReciboDaVenda`,
// montadas em isolamento (sem a view inteira): estas duas seções não
// dependem de busca nenhuma, só de `estado`/`despachar` da máquina de C3.1
// (que aqui é a de verdade, via `useVendaPresencial`, com um componente
// hospedeiro fininho que só repassa as props).
//
// Sem `@testing-library/react`: `createRoot` + `act` do React puro, mesmo
// padrão da casa.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { isOfflineRef } = vi.hoisted(() => ({
  isOfflineRef: { atual: false },
}));

// ⚠️ ARMADILHA DE NOME medida na tarefa: `useOnlineStatus` devolve `true`
// quando está OFFLINE. O dublê segue a mesma convenção.
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => isOfflineRef.atual,
}));

import { OrderReceipt } from "@/components/admin/orders/OrderReceipt";
import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import { ReciboDaVenda } from "@/components/admin/pdv/ReciboDaVenda";
import type {
  FormaDePagamentoDoBalcao,
  ItemDoCupom,
  ReciboDaVendaRegistrada,
} from "@/hooks/useVendaPresencial";
import { useVendaPresencial } from "@/hooks/useVendaPresencial";
import type { Order } from "@/types";
import { useEffect, useRef } from "react";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 2,
  estoque: 10,
  imagem: "",
};

function localizarBotaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

// Armazenamento em memória, só para não sujar o `localStorage` real do
// jsdom entre testes — este arquivo não testa rascunho (C3.1 já cobre).
function criarArmazenamentoEmMemoria() {
  const dados = new Map<string, string>();
  return {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      dados.set(chave, valor);
    },
    removeItem: (chave: string) => {
      dados.delete(chave);
    },
  };
}

function digitarInput(id: string, valor: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function digitarTecla(id: string, tecla: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const valor = el.value + tecla;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.setSelectionRange(valor.length, valor.length);
  el.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: tecla,
    }),
  );
}

function reciboDeExemplo(
  parcial: Partial<ReciboDaVendaRegistrada> = {},
): ReciboDaVendaRegistrada {
  return {
    orderId: "11111111-1111-1111-1111-111111111111",
    numero: "111111".slice(-6).toUpperCase(),
    criadoEm: "2026-09-16T12:00:00.000Z",
    total: 79.8,
    subtotal: 79.8,
    desconto: 0,
    pagamento: "cash",
    cliente: { tipo: "sem_cliente" },
    itens: [ITEM],
    jaExistia: false,
    ...parcial,
  };
}

// Hospedeiro fininho: liga `FechamentoDaVenda` a uma instância REAL do
// reducer de C3.1, para o teste poder mudar o estado clicando nos botões da
// própria seção — sem isto, cada asserção teria de reimplementar a máquina.
// `itensIniciais`/`pagamentoInicial` são SEMEADOS por `despachar` uma única
// vez, no efeito de montagem — nunca sobrepostos ao `estado` do hook depois
// disso, senão os despachos que os testes disparam clicando nos campos
// (desconto, motivo) nunca apareceriam no `estado` que a seção recebe.
function HospedeiroDoFechamento({
  itensIniciais,
  pagamentoInicial,
  aoRegistrarVenda,
}: {
  itensIniciais?: readonly ItemDoCupom[];
  pagamentoInicial?: FormaDePagamentoDoBalcao;
  aoRegistrarVenda: () => Promise<void>;
}) {
  const { estado, despachar, limparCupom } = useVendaPresencial({
    armazenamento: criarArmazenamentoEmMemoria(),
  });
  const semeadoRef = useRef(false);
  useEffect(() => {
    if (semeadoRef.current) return;
    semeadoRef.current = true;
    for (const item of itensIniciais ?? []) {
      despachar({ tipo: "item_adicionado_manualmente", item, em: Date.now() });
    }
    if (pagamentoInicial) {
      despachar({ tipo: "pagamento_escolhido", pagamento: pagamentoInicial });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- semeadura roda só na montagem.
  }, []);
  return (
    <FechamentoDaVenda
      estado={estado}
      despachar={despachar}
      aoRegistrarVenda={aoRegistrarVenda}
      limparCupom={limparCupom}
    />
  );
}

describe("FechamentoDaVenda (C3.2)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    isOfflineRef.atual = false;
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
    vi.restoreAllMocks();
  });

  it("caso 1 — sem forma de pagamento o botão está desabilitado", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento aoRegistrarVenda={aoRegistrarVenda} />,
      );
    });
    await avancar();

    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
  });

  it("caso 2 — desconto > 0 sem motivo mantém o botão desabilitado e mostra o campo de motivo", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();

    await act(async () => {
      digitarInput("desconto-da-venda", "500"); // vira R$ 5,00 (mask currency)
    });
    await avancar(300);

    const motivo = document.getElementById(
      "motivo-do-desconto",
    ) as HTMLInputElement;
    expect(motivo).toBeTruthy();
    expect(motivo.maxLength).toBe(2000);
    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    expect(hospedeiro.textContent).toContain("Informe o motivo do desconto.");
  });

  it('caso 2b — digitar "10,5" no desconto aplica R$ 10,50', async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();

    const campo = document.getElementById(
      "desconto-da-venda",
    ) as HTMLInputElement;
    await act(async () => {
      campo.focus();
    });
    for (const tecla of "10,5") {
      await act(async () => {
        digitarTecla("desconto-da-venda", tecla);
      });
    }
    await act(async () => {
      campo.blur();
    });
    await avancar(300);

    expect(campo.value).toBe("10,50");
    expect(hospedeiro.textContent).toContain("- R$ 10,50");
    expect(hospedeiro.textContent).toContain("R$ 69,30");
  });

  it('caso 2c — desconto ilegível ("10,555") não deixa registrar', async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();

    const campo = document.getElementById(
      "desconto-da-venda",
    ) as HTMLInputElement;
    await act(async () => {
      campo.focus();
    });
    for (const tecla of "10,555") {
      await act(async () => {
        digitarTecla("desconto-da-venda", tecla);
      });
    }
    await act(async () => {
      campo.blur();
    });
    await avancar(300);

    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(campo.value).toBe("10,555");
    expect(hospedeiro.textContent).toContain("Valor inválido. Ex.: 10,50");
    expect(botao.disabled).toBe(true);
    await act(async () => {
      botao.click();
    });
    expect(aoRegistrarVenda).not.toHaveBeenCalled();

    await act(async () => {
      digitarInput("desconto-da-venda", "");
    });
    await avancar(300);
    expect(hospedeiro.textContent).not.toContain("Valor inválido");
    expect(botao.disabled).toBe(false);
  });

  it("caso 3 — desconto maior que o subtotal é recusado com a frase em português", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();

    await act(async () => {
      digitarInput("desconto-da-venda", "100000"); // vira R$ 1.000,00
    });
    await avancar(300);
    await act(async () => {
      digitarInput("motivo-do-desconto", "teste");
    });
    await avancar(300);

    expect(hospedeiro.textContent).toContain(
      "O desconto não pode ser maior que o subtotal da venda.",
    );
    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
  });

  // Motivo "vazio de verdade": o `trim()` do JS não tira U+200B/U+2060, então
  // uma justificativa que a lojista não enxerga passava como motivo. Os
  // caracteres vão SEMPRE em escape (\uXXXX), nunca literais.
  async function montarComDescontoDeCincoReais(
    motivo: string | null,
    aoRegistrarVenda: () => Promise<void>,
  ): Promise<void> {
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();
    await act(async () => {
      digitarInput("desconto-da-venda", "500"); // vira R$ 5,00
    });
    await avancar(300);
    if (motivo !== null) {
      await act(async () => {
        digitarInput("motivo-do-desconto", motivo);
      });
      await avancar(300);
    }
  }

  it.each([
    ["só espaço de largura zero (U+200B)", "\u200b"],
    ["só espaços comuns", "   "],
    ["espaço de largura zero + espaço + word joiner", "\u200b \u2060"],
  ])(
    "caso 3b — desconto com motivo invisível (%s) bloqueia o registro e pede o motivo",
    async (_nome, motivo) => {
      const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
      await montarComDescontoDeCincoReais(motivo, aoRegistrarVenda);

      const botao = localizarBotaoPorTexto(
        hospedeiro,
        "Registrar venda",
      ) as HTMLButtonElement;
      expect(botao.disabled).toBe(true);
      expect(hospedeiro.textContent).toContain("Informe o motivo do desconto.");
      await act(async () => {
        botao.click();
      });
      expect(aoRegistrarVenda).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["motivo normal", "Fidelidade"],
    ["motivo com acento e emoji", "Mostruário \u{1F600}"],
    ["motivo de uma letra acentuada só", "é"],
    ["motivo de um emoji só", "\u{1F600}"],
  ])("caso 3c — desconto com %s registra a venda", async (_nome, motivo) => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await montarComDescontoDeCincoReais(motivo, aoRegistrarVenda);

    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(hospedeiro.textContent).not.toContain(
      "Informe o motivo do desconto.",
    );
    expect(botao.disabled).toBe(false);
    await act(async () => {
      botao.click();
    });
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("caso 3d — sem desconto o motivo não é exigido e a venda registra", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();

    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(hospedeiro.textContent).not.toContain(
      "Informe o motivo do desconto.",
    );
    expect(botao.disabled).toBe(false);
  });

  it("caso 4 — offline desabilita o botão, mostra a frase do D3 e o cupom continua na tela", async () => {
    isOfflineRef.atual = true; // `useOnlineStatus` devolve `true` quando está OFFLINE.
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      raiz.render(
        <HospedeiroDoFechamento
          itensIniciais={[ITEM]}
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("Sem internet agora");
    // O título não pode afirmar "Venda salva", e também não "ainda não foi
    // registrada": a rede pode cair DEPOIS de o banco gravar (defeito 3 da
    // caçada do balcão). O aviso pede para manter a tela aberta e diz que o
    // recibo pode ser recuperado se a venda entrou e não foi anulada.
    expect(hospedeiro.textContent).toContain("Mantenha esta tela aberta");
    expect(hospedeiro.textContent).not.toContain("Venda salva");
    expect(hospedeiro.textContent).not.toMatch(/n[ãa]o foi registrada/i);
    expect(hospedeiro.textContent).toContain(
      "Se a venda já foi registrada e não foi anulada, reenviar o mesmo cupom sem limpar a tela pode recuperar o recibo.",
    );
    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    // O cupom (o item) continua presente — D3: recusa, não apaga nada. A
    // seção de fechamento não lista item por item, só o subtotal — 2 ×
    // R$ 39,90 do `ITEM`.
    expect(hospedeiro.textContent).toContain("79,80");
  });

  it("caso 5 — com aoRegistrarVenda que resolve, a tela vai para o recibo e mostra 'Compra na loja' e o total", async () => {
    function HospedeiroCompleto() {
      const venda = useVendaPresencial({
        armazenamento: criarArmazenamentoEmMemoria(),
      });
      const semeadoRef = useRef(false);
      useEffect(() => {
        if (semeadoRef.current) return;
        semeadoRef.current = true;
        venda.despachar({
          tipo: "item_adicionado_manualmente",
          item: ITEM,
          em: Date.now(),
        });
        venda.despachar({ tipo: "pagamento_escolhido", pagamento: "cash" });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- semeadura roda só na montagem.
      }, []);

      async function aoRegistrarVenda(): Promise<void> {
        // Molde de C3.4: quem resolve o `Promise` dispara `venda_registrada`
        // por cima do MESMO `despachar` — `FechamentoDaVenda` só chama e
        // espera, não conhece o recibo.
        venda.despachar({
          tipo: "venda_registrada",
          recibo: reciboDeExemplo({
            total: venda.total,
            subtotal: venda.subtotal,
            itens: [...venda.estado.itens],
          }),
        });
      }
      if (venda.estado.etapa === "recibo" && venda.estado.recibo) {
        return (
          <ReciboDaVenda
            recibo={venda.estado.recibo}
            despachar={venda.despachar}
            limparCupom={venda.limparCupom}
            storeName="Loja Teste"
          />
        );
      }
      return (
        <FechamentoDaVenda
          estado={venda.estado}
          despachar={venda.despachar}
          aoRegistrarVenda={aoRegistrarVenda}
          limparCupom={venda.limparCupom}
        />
      );
    }

    await act(async () => {
      raiz.render(<HospedeiroCompleto />);
    });
    await avancar();

    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(hospedeiro.textContent).toContain("79,80");
  });

  it("caso 6 — recibo com jaExistia:true não mostra erro nenhum", async () => {
    const recibo = reciboDeExemplo({ jaExistia: true });
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={recibo}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
        />,
      );
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
  });

  it("caso 6b — recibo de venda que o banco já tinha, DIFERENTE da tela: alerta vermelho com o que entrou × o que a tela mostrava, e a venda gravada continua valendo (Lote 770: nunca manda anular)", async () => {
    const recibo = reciboDeExemplo({
      jaExistia: true,
      total: 100,
      subtotal: 100,
      pagamento: "cash",
      divergenciaComATela: {
        totalDaTela: 50,
        unidadesDaTela: 1,
        pagamentoDaTela: "pix",
      },
      itens: [{ ...ITEM, quantidade: 2 }],
    });
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={recibo}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
          aoAnular={vi.fn()}
        />,
      );
    });
    await avancar();

    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta).not.toBeNull();
    const texto = alerta!.textContent ?? "";
    expect(texto).toContain("Entrou uma venda diferente da que estava na tela");
    expect(texto).toContain("R$ 100,00");
    expect(texto).toContain("2 un.");
    expect(texto).toContain("Dinheiro");
    expect(texto).toContain("R$ 50,00");
    expect(texto).toContain("1 un.");
    expect(texto).toContain("PIX");
    expect(texto).toContain("Ela continua valendo.");
    expect(texto).not.toMatch(/anule esta venda/i);
    // Sem peça só na venda gravada, nada a perguntar: o anular do recibo segue
    // à mão (por exemplo, para refazer com a forma de pagamento da tela).
    expect(hospedeiro.textContent).toContain("Anular");
  });

  it("caso 7 — recibo sem WhatsApp mantém o envio indisponível e explica o motivo", async () => {
    const recibo = reciboDeExemplo({
      cliente: { tipo: "sem_cliente" },
    });
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={recibo}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
        />,
      );
    });
    await avancar();

    const enviar = localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp");
    expect(enviar).toBeDefined();
    expect(enviar?.disabled).toBe(true);
    expect(hospedeiro.textContent).toContain(
      "Indisponível: cliente sem WhatsApp.",
    );
    expect(localizarBotaoPorTexto(hospedeiro, "Imprimir")).toBeTruthy();
  });

  it("caso 8 — venda ANULADA não monta o papel do recibo (Ctrl+P não imprime comprovante de compra que não vale)", async () => {
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={reciboDeExemplo({ anulada: true })}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
        />,
      );
    });
    await avancar();

    // A tela segue dizendo que a venda foi anulada…
    expect(hospedeiro.textContent).toContain("Venda anulada");
    // …e o papel (o bloco `print:block` do OrderReceipt) nem existe na página.
    expect(document.querySelector("[data-tema-fixo]")).toBeNull();
    expect(document.body.textContent).not.toContain(
      "Obrigado pela preferência!",
    );
  });

  it("caso 8b — venda válida continua montando o papel do recibo", async () => {
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={reciboDeExemplo()}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
        />,
      );
    });
    await avancar();

    expect(document.querySelector("[data-tema-fixo]")).not.toBeNull();
    expect(document.body.textContent).toContain("Obrigado pela preferência!");
  });

  it("caso 9 — peça com variação aparece com o tamanho/cor na tela, no papel e nos avisos da diferença", async () => {
    const recibo = reciboDeExemplo({
      jaExistia: true,
      itens: [{ ...ITEM, variantId: "v-g", variacao: "Tamanho G" }],
      divergenciaComATela: {
        totalDaTela: 39.9,
        unidadesDaTela: 1,
        pagamentoDaTela: "cash",
        aMenosNaTela: [
          { nome: "Camiseta Lisa", variacao: "Tamanho G", quantidade: 1 },
        ],
      },
    });
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={recibo}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
          aoAnular={vi.fn()}
        />,
      );
    });
    await avancar();

    const linha = hospedeiro.querySelector(".pdv-receipt-lines li");
    expect(linha?.textContent).toContain("Tamanho G");
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "1 peça a mais do que a tela: Camiseta Lisa Tamanho G.",
    );
    // Com a divergência ainda por anular o papel não existe na página (não há
    // comprovante a imprimir); a variação no papel se confere na venda sem ela.
    expect(document.querySelector("[data-tema-fixo]")).toBeNull();
    await act(async () => {
      raiz.render(
        <ReciboDaVenda
          recibo={{ ...recibo, divergenciaComATela: undefined }}
          despachar={vi.fn()}
          limparCupom={vi.fn()}
          storeName="Loja Teste"
          aoAnular={vi.fn()}
        />,
      );
    });
    await avancar();
    expect(document.querySelector("[data-tema-fixo]")?.textContent).toContain(
      "Camiseta Lisa - Tamanho G",
    );
  });

  it("caso 10 — os 4 totais do recibo impresso (Subtotal, Frete, Desconto, TOTAL) mantêm gap-2 e valor sem quebra", async () => {
    const pedidoComFreteEDesconto: Order = {
      id: "11111111-1111-1111-1111-111111111111",
      customer: { name: "Cliente Teste", whatsapp: "11999999999" },
      items: [
        {
          productId: "produto-1",
          name: "Camiseta Lisa",
          price: 50,
          quantity: 2,
          image: "",
        },
      ],
      subtotal: 100,
      shipping: 12,
      discount: 10,
      total: 102,
      paymentMethod: "pix",
      status: "pending",
      createdAt: "2026-09-16T12:00:00.000Z",
      updatedAt: "2026-09-16T12:00:00.000Z",
      cancelledAfterShipping: false,
    };

    await act(async () => {
      raiz.render(
        <OrderReceipt order={pedidoComFreteEDesconto} storeName="Loja Teste" />,
      );
    });
    await avancar();

    const papel = document.querySelector<HTMLElement>("[data-tema-fixo]");
    expect(papel).not.toBeNull();
    for (const rotulo of ["Subtotal", "Frete", "Desconto", "TOTAL"]) {
      const spanRotulo = [...papel!.querySelectorAll("span")].find(
        (s) => s.textContent === rotulo,
      );
      expect(spanRotulo, `rótulo "${rotulo}"`).toBeDefined();
      const linha = spanRotulo!.parentElement!;
      expect(linha.classList.contains("gap-2"), rotulo).toBe(true);
      const valor = linha.lastElementChild!;
      expect(valor.classList.contains("shrink-0"), rotulo).toBe(true);
      expect(valor.classList.contains("whitespace-nowrap"), rotulo).toBe(true);
    }
  });
});
