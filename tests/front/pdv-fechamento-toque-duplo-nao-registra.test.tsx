// @vitest-environment jsdom
//
// "Registrar venda" nasce no mesmo lugar do "Fechar venda". Com Dinheiro já
// escolhido (a lojista voltou à venda e fechou de novo), o segundo toque de um
// toque duplo registrava a venda sem ninguém conferir a tela. Toques logo
// depois de a tela abrir são ignorados.
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import {
  type ItemDoCupom,
  useVendaPresencial,
} from "@/hooks/useVendaPresencial";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 50,
  quantidade: 1,
  estoque: 5,
  imagem: "",
};

const armazenamento = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

let irPara: (etapa: "cupom" | "fechamento") => void;

/** Como o `AdminPdvView`: o fechamento só existe na etapa dele, e cada volta
 * o monta do zero, com o pagamento já escolhido ainda no estado. */
function Hospedeiro({
  aoRegistrarVenda,
}: {
  readonly aoRegistrarVenda: () => Promise<void>;
}) {
  const { estado, despachar, limparCupom } = useVendaPresencial({
    armazenamento,
  });
  useEffect(() => {
    irPara = (etapa) => despachar({ tipo: "etapa_pedida", etapa });
  }, [despachar]);
  const semeadoRef = useRef(false);
  useEffect(() => {
    if (semeadoRef.current) return;
    semeadoRef.current = true;
    despachar({ tipo: "item_adicionado_manualmente", item: ITEM, em: 1000 });
    despachar({ tipo: "pagamento_escolhido", pagamento: "cash" });
  }, [despachar]);
  if (estado.etapa !== "fechamento") return null;
  return (
    <FechamentoDaVenda
      estado={estado}
      despachar={despachar}
      limparCupom={limparCupom}
      aoRegistrarVenda={aoRegistrarVenda}
    />
  );
}

describe("toque logo depois de abrir o fechamento não registra a venda", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let agora = 0;
  const aoRegistrarVenda = vi.fn(async () => {});

  beforeEach(async () => {
    agora = 50_000;
    vi.spyOn(performance, "now").mockImplementation(() => agora);
    aoRegistrarVenda.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<Hospedeiro aoRegistrarVenda={aoRegistrarVenda} />);
    });
    await abrirOFechamento();
  });

  /** O toque em "Fechar venda". */
  async function abrirOFechamento() {
    await act(async () => {
      irPara("fechamento");
    });
  }

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  function botao(): HTMLButtonElement {
    const achado = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Registrar venda",
    );
    if (!achado) throw new Error("Sem o botão Registrar venda");
    return achado;
  }

  /** Toque ou clique de ponteiro: o navegador manda `detail` de 1 para cima. */
  async function tocar(detail: number) {
    await act(async () => {
      botao().dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
    });
  }

  it.each([1, 2])(
    "o segundo toque do toque duplo (detail %i) é ignorado",
    async (detail) => {
      expect(botao().disabled).toBe(false);
      agora += 250;
      await tocar(detail);
      expect(aoRegistrarVenda).not.toHaveBeenCalled();
    },
  );

  it("o toque ignorado não trava o botão: tocar depois registra uma vez", async () => {
    agora += 250;
    await tocar(1);
    agora += 500;
    await tocar(1);
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("voltar à venda e fechar de novo volta a ignorar o toque imediato", async () => {
    agora += 5000;
    await act(async () => {
      irPara("cupom");
    });
    await abrirOFechamento();
    agora += 250;
    await tocar(1);
    expect(aoRegistrarVenda).not.toHaveBeenCalled();
  });

  it("quem toca só depois dos primeiros instantes registra de primeira", async () => {
    agora += 700;
    await tocar(1);
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("teclado (Enter/Espaço, detail 0) não é toque e não espera", async () => {
    await tocar(0);
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });
});
