// @vitest-environment jsdom
//
// Política de trocas e devoluções no painel (PoliticaDeDevolucaoSection):
// lê a linha id=1 de `politica_devolucao`, não deixa salvar abaixo dos
// mínimos da lei (arrependimento 7, vício 30 — com a explicação) e grava
// pela RPC `salvar_politica_de_devolucao({p})`, com as categorias sem troca
// escolhidas entre as categorias que a loja tem.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, maybeSingle, selecionar, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  selecionar: vi.fn(),
  maybeSingle: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: () => ({
      select: (colunas: string) => {
        selecionar(colunas);
        return { eq: () => ({ maybeSingle }) };
      },
    }),
  },
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [
      { id: "c-1", name: "Moda íntima" },
      { id: "c-2", name: "Calçados" },
    ],
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeAddress: "Rua das Flores, 100 — Centro" },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LINHA = {
  id: 1,
  prazo_arrependimento_dias: 7,
  prazo_troca_dias: 30,
  prazo_vicio_dias: 90,
  aceita_troca: true,
  aceita_vale: true,
  exige_fotos_vicio: true,
  metodos_locais: ["entrega_na_loja", "coleta"],
  metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
  reembolso_momento: "ao_receber",
  frete_troca_pago_por: "cliente",
  categorias_sem_troca: [],
  texto_politica: null,
  endereco_devolucao: null,
  updated_at: "2026-09-26T10:00:00Z",
  updated_by: null,
};

let raiz: Root;
let hospedeiro: HTMLDivElement;
const onDirtyMudou = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  maybeSingle.mockResolvedValue({ data: LINHA, error: null });
  rpc.mockImplementation(
    (_nome: string, args: { p: Record<string, unknown> }) =>
      Promise.resolve({ data: { ...LINHA, ...args.p }, error: null }),
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

async function montar() {
  const { PoliticaDeDevolucaoSection } = await import(
    "@/components/admin/settings/PoliticaDeDevolucaoSection"
  );
  await act(async () => {
    raiz.render(<PoliticaDeDevolucaoSection onDirtyMudou={onDirtyMudou} />);
  });
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

async function digitar(id: string, valor: string) {
  const campo = hospedeiro.querySelector<HTMLInputElement>(`#${id}`);
  expect(campo).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    campo?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    setter?.call(campo, valor);
    campo?.dispatchEvent(new Event("input", { bubbles: true }));
    campo?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

function botao(texto: string) {
  return Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
}

describe("leitura da política (achado L)", () => {
  it("pede colunas explícitas, nunca * nem updated_by", async () => {
    await montar();
    expect(selecionar).toHaveBeenCalledTimes(1);
    const colunas = String(selecionar.mock.calls[0][0]);
    expect(colunas).not.toContain("*");
    expect(colunas.split(",")).not.toContain("updated_by");
    // Todas as colunas que lerPolitica usa continuam sendo pedidas.
    for (const c of Object.keys(LINHA)) {
      if (c === "id" || c === "updated_by") continue;
      expect(colunas.split(",")).toContain(c);
    }
  });
});

describe("mínimos legais da política (funções puras)", () => {
  it("arrependimento ≥ 7, vício ≥ 30, troca 0..365 — com explicação", async () => {
    const { erroDaTroca, erroDoArrependimento, erroDoVicio } = await import(
      "@/components/admin/settings/PoliticaDeDevolucaoSection"
    );
    expect(erroDoArrependimento("6")).toContain("direito de arrependimento");
    expect(erroDoArrependimento("7")).toBeNull();
    expect(erroDoArrependimento("91")).toBe("No máximo 90 dias.");
    expect(erroDoVicio("29")).toContain("reclamar de defeito");
    expect(erroDoVicio("90")).toBeNull();
    expect(erroDaTroca("0")).toBeNull();
    expect(erroDaTroca("")).toBe("Informe o número de dias.");
  });
});

describe("PoliticaDeDevolucaoSection", () => {
  it.each([
    [
      "7",
      "Pedidos já feitos continuam com a regra antiga. A nova vale para compras a partir de agora.",
    ],
    ["60", "A regra nova também vale para pedidos já feitos."],
  ])("explica o efeito de salvar %s dias de troca", async (dias, aviso) => {
    await montar();
    await digitar("politica-troca", dias);
    await act(async () => {
      botao("Salvar política")?.click();
    });
    expect(rpc).toHaveBeenCalledWith("salvar_politica_de_devolucao", {
      p: { prazo_troca_dias: Number(dias) },
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Política de trocas e devoluções salva.",
      expect.objectContaining({ description: aviso }),
    );
  });

  it("diz que cada regra mais vantajosa vale para pedidos já feitos ao salvar uma mudança mista", async () => {
    await montar();
    await digitar("politica-troca", "7");
    await digitar("politica-arrependimento", "14");
    await act(async () => {
      botao("Salvar política")?.click();
    });
    expect(rpc).toHaveBeenCalledWith("salvar_politica_de_devolucao", {
      p: { prazo_troca_dias: 7, prazo_arrependimento_dias: 14 },
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Política de trocas e devoluções salva.",
      expect.objectContaining({
        description:
          "Para pedidos já feitos, vale em cada ponto a regra mais favorável à cliente. Para novas compras, vale a nova política.",
      }),
    );
  });

  it("não envia política feita só de espaços e quebras de linha", async () => {
    await montar();
    const campo = hospedeiro.querySelector(
      "#politica-texto",
    ) as HTMLTextAreaElement;
    expect(campo).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      setter?.call(campo, " \n\t\n ");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await act(async () => {
      botao("Salvar política")?.click();
    });
    expect(rpc).toHaveBeenCalledWith(
      "salvar_politica_de_devolucao",
      expect.objectContaining({
        p: expect.objectContaining({ texto_politica: "" }),
      }),
    );
  });

  it("tempo esgotado no servidor mantém o rascunho e orienta a tentar salvar de novo", async () => {
    await montar();
    await digitar("politica-arrependimento", "10");
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "57014",
        message: "canceling statement due to statement timeout",
      },
    });

    await act(async () => {
      botao("Salvar política")?.click();
    });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "O servidor demorou para salvar a política de trocas e devoluções. O que você digitou continua na tela. Toque em Salvar política para tentar de novo.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(
      hospedeiro.querySelector<HTMLInputElement>("#politica-arrependimento")
        ?.value,
    ).toBe("10");
    expect(botao("Salvar política")?.disabled).toBe(false);
  });

  it("abaixo do mínimo legal explica e não deixa salvar", async () => {
    await montar();
    expect(botao("Política salva")?.disabled).toBe(true);

    await digitar("politica-arrependimento", "5");
    expect(hospedeiro.textContent).toContain("direito de arrependimento");
    expect(botao("Salvar política")?.disabled).toBe(true);

    await digitar("politica-vicio", "20");
    expect(hospedeiro.textContent).toContain("reclamar de defeito");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("salva pela RPC com os prazos e as categorias sem troca escolhidas", async () => {
    const recontar = vi.fn();
    window.addEventListener("admin:recontar-avisos", recontar);
    await montar();

    await digitar("politica-arrependimento", "10");
    await act(async () => {
      botao("Moda íntima")?.click();
    });
    expect(onDirtyMudou).toHaveBeenLastCalledWith(true);
    // Nada de recontar o sino antes de salvar.
    expect(recontar).not.toHaveBeenCalled();

    await act(async () => {
      botao("Salvar política")?.click();
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    expect(rpc).toHaveBeenCalledWith(
      "salvar_politica_de_devolucao",
      expect.objectContaining({
        // Só o que a lojista mexeu: o resto o banco já tem.
        p: {
          prazo_arrependimento_dias: 10,
          categorias_sem_troca: ["Moda íntima"],
          // a lista vai com a versão que a tela VIU: o banco recusa se outro aparelho a mudou
          vistos: { categorias_sem_troca: [] },
        },
      }),
    );
    expect(toast.success).toHaveBeenCalled();
    // Salvou: o sino do painel recalcula a janela dos recebimentos por marcar.
    expect(recontar).toHaveBeenCalledTimes(1);
    window.removeEventListener("admin:recontar-avisos", recontar);
    expect(botao("Política salva")).toBeTruthy();
    expect(onDirtyMudou).toHaveBeenLastCalledWith(false);
  });

  it("não oferece 'Quando reembolsar' (nunca mudou o dinheiro) e explica como o reembolso sai", async () => {
    await montar();
    const texto = hospedeiro.textContent ?? "";
    expect(texto).not.toContain("Quando reembolsar");
    expect(texto).not.toContain("Ao receber o produto");
    expect(botao("Depois de conferir")).toBeUndefined();
    expect(texto).toContain("Dinheiro e frete");
    expect(texto).toContain(
      "O reembolso é feito após conferir o produto e concluir a devolução, conforme o meio de pagamento. Passado o prazo do meio de pagamento, a loja combina outra forma com o cliente.",
    );
  });

  // O app só registra a escolha "vale" e não cobra frete de troca nem soma o
  // frete do envio próprio ao reembolso: a tela não promete o contrário.
  it("avisa que o vale e o frete da troca são combinados fora do app e que o frete de volta próprio não entra no reembolso", async () => {
    await montar();
    const texto = hospedeiro.textContent ?? "";
    expect(texto).toContain(
      "O app só registra a escolha. O vale você cria (um cupom, por exemplo) e passa ao cliente.",
    );
    expect(texto).not.toContain("Crédito para o cliente usar em outra compra.");
    expect(texto).toContain(
      "É o que a política avisa ao cliente. O app não cobra esse frete. Se você gerar o código de postagem dos Correios, ele sai do seu saldo no Melhor Envio. O envio do produto novo você combina com o cliente.",
    );
    expect(texto).toContain(
      "No arrependimento e no defeito o frete de volta é sempre da loja (é lei). Se o cliente mesmo enviar, ele paga a postagem e você devolve esse valor por fora, em mãos ou por PIX. O app não soma esse frete no reembolso.",
    );
  });

  it("salvar não troca o valor antigo do reembolso que a loja já tinha gravado", async () => {
    maybeSingle.mockResolvedValue({
      data: { ...LINHA, reembolso_momento: "apos_inspecao" },
      error: null,
    });
    await montar();
    await digitar("politica-arrependimento", "10");
    await act(async () => {
      botao("Salvar política")?.click();
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    // O reembolso não foi mexido: a chave nem vai, o banco guarda o valor que tem.
    expect(rpc).toHaveBeenCalledWith(
      "salvar_politica_de_devolucao",
      expect.objectContaining({ p: { prazo_arrependimento_dias: 10 } }),
    );
  });

  it("endereço vazio: a caixa 'Mesmo endereço da loja' no lugar do campo", async () => {
    await montar();
    const caixa = Array.from(
      hospedeiro.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ).find((c) => c.labels?.[0]?.textContent?.includes("Mesmo endereço"));
    expect(caixa?.checked).toBe(true);
    expect(hospedeiro.querySelector("#politica-endereco")).toBeNull();
    expect(hospedeiro.textContent).toContain("Rua das Flores, 100 — Centro");
  });

  it("recusa do servidor aparece como veio", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: "Acesso negado." },
    });
    await montar();
    await digitar("politica-troca", "15");
    await act(async () => {
      botao("Salvar política")?.click();
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(toast.error).toHaveBeenCalledWith("Acesso negado.");
  });
});
