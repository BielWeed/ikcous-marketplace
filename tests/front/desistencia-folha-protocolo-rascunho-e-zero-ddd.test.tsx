// @vitest-environment jsdom
//
// DesistirDaCompraSheet (visitante):
//  (a) com o protocolo na tela, toque fora (mouse e touch), Esc e Voltar do
//      celular NÃO podem fechar nem apagar o protocolo antes de a pessoa
//      fechar pelo botão "Fechar";
//  (b) fechar sem enviar NÃO apaga o que foi digitado enquanto a tela por
//      baixo continua a mesma;
//  (c) aceita WhatsApp com 0 antes do DDD (ex.: "011 99999-9999"), tirando o
//      zero antes de validar e enviar à RPC.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, copiar, config } = vi.hoisted(() => ({
  rpc: vi.fn(),
  copiar: vi.fn(async () => true),
  config: { storeSupportEmail: "", whatsappNumber: "" },
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/lib/copiar-para-clipboard", () => ({ copiarParaClipboard: copiar }));
vi.mock("@/contexts/StoreContext", () => ({ useStore: () => ({ config }) }));

import { EntradaDaDesistencia } from "@/components/devolucao/EntradaDaDesistencia";
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 20) => new Promise<void>((r) => setTimeout(r, ms));

let hospedeiro: HTMLDivElement;
let raiz: Root;
let navegacoesDoApp: string[];
const ouvintes: Array<(e: PopStateEvent) => void> = [];

beforeEach(() => {
  rpc.mockReset();
  copiar.mockClear();
  config.storeSupportEmail = "";
  config.whatsappNumber = "";
  navegacoesDoApp = [];

  globalThis.history.replaceState({ view: "home" }, "", "/");
  globalThis.history.pushState({ view: "orders" }, "", "/orders");

  let rotaAtual = `${globalThis.location.pathname}${globalThis.location.search}`;
  const ouvinteDoApp = (evento: PopStateEvent) => {
    if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
    const proxima = `${globalThis.location.pathname}${globalThis.location.search}`;
    if (proxima === rotaAtual) return;
    rotaAtual = proxima;
    navegacoesDoApp.push(proxima);
  };
  ouvintes.push(ouvinteDoApp);
  globalThis.addEventListener("popstate", ouvinteDoApp, true);

  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  for (const o of ouvintes.splice(0)) {
    globalThis.removeEventListener("popstate", o, true);
  }
});

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ").trim();

const botao = (onde: ParentNode, texto: string) => {
  const achado = Array.from(onde.querySelectorAll("button")).find(
    (b) =>
      normalizar(b.textContent).includes(texto) ||
      b.getAttribute("aria-label") === texto,
  );
  if (!achado) throw new Error(`Botão ausente: ${texto}`);
  return achado;
};

const campoTexto = (onde: ParentNode, rotulo: string) => {
  const label = Array.from(onde.querySelectorAll("label")).find((l) =>
    normalizar(l.textContent).startsWith(rotulo),
  );
  const controle = label?.control;
  if (
    !(controle instanceof HTMLInputElement) &&
    !(controle instanceof HTMLTextAreaElement)
  ) {
    throw new Error(`Campo ausente: ${rotulo}`);
  }
  return controle;
};

async function digitar(
  controle: HTMLInputElement | HTMLTextAreaElement,
  valor: string,
) {
  const prototipo =
    controle instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototipo, "value")?.set?.call(
      controle,
      valor,
    );
    controle.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const folha = () => document.querySelector<HTMLElement>('[role="dialog"]');
const veu = () =>
  document.querySelector<HTMLElement>('[data-slot="sheet-overlay"]');

async function abrirFolha() {
  await act(async () => {
    botao(hospedeiro, "Quero desistir da compra").click();
    await import("@/components/devolucao/DesistirDaCompraSheet");
  });
  await vi.waitFor(() => expect(folha()).not.toBeNull());
  // O Radix instala o listener de pointerdown fora em um setTimeout(0).
  await act(async () => {
    await esperar(20);
  });
  return folha()!;
}

async function montarEAbrir() {
  await act(async () => {
    raiz.render(<EntradaDaDesistencia origem="rastreio" />);
  });
  return abrirFolha();
}

async function apertarVoltar() {
  await act(async () => {
    globalThis.history.back();
    await esperar(60);
  });
  await act(async () => {
    await esperar(80);
  });
}

describe("DesistirDaCompraSheet — protocolo protegido, rascunho preservado e WhatsApp com 0 antes do DDD", () => {
  it("(a) com o protocolo na tela, toque fora (mouse e touch), Esc e Voltar não fecham nem apagam o protocolo; só o botão Fechar encerra", async () => {
    rpc.mockResolvedValue({
      data: {
        ok: true,
        protocolo: "DES-XYZ789",
        recebida_em: "2026-12-01T15:00:00Z",
      },
      error: null,
    });
    const dialogo = await montarEAbrir();
    await digitar(
      campoTexto(dialogo, "WhatsApp ou e-mail usado na compra"),
      "visitante@example.com",
    );
    await act(async () => {
      botao(dialogo, "Enviar pedido de desistência").click();
    });
    await act(async () => {
      await esperar(20);
    });

    expect(folha()?.textContent).toContain("DES-XYZ789");
    expect(folha()?.querySelector('[aria-label="Fechar"]')).toBeNull();

    // 1. Clique fora com mouse no véu: não fecha nem apaga o protocolo.
    await act(async () => {
      veu()?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      veu()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await esperar(20);
    });
    expect(folha()?.textContent).toContain("DES-XYZ789");

    // 2. Toque fora (touch no celular — guardião de sheet.tsx): não fecha nem apaga.
    await act(async () => {
      const toque = new MouseEvent("pointerdown", { bubbles: true });
      Object.defineProperty(toque, "pointerType", { value: "touch" });
      veu()?.dispatchEvent(toque);
      veu()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await esperar(20);
    });
    expect(folha()?.textContent).toContain("DES-XYZ789");

    // 3. Tecla Escape: não fecha nem apaga.
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await esperar(20);
    });
    expect(folha()?.textContent).toContain("DES-XYZ789");

    // 4. Voltar do celular (duas vezes seguidas): não fecha, não apaga e não navega.
    await apertarVoltar();
    expect(folha()?.textContent).toContain("DES-XYZ789");
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();
    expect(folha()?.textContent).toContain("DES-XYZ789");
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    // 5. Botão "Fechar" fecha a folha, devolve a entrada e limpa o protocolo.
    await act(async () => {
      botao(folha()!, "Fechar").click();
      await esperar(120);
    });
    expect(folha()).toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);

    // Ao reabrir na mesma tela depois de concluir, nasce limpa (sem protocolo antigo).
    const reaberta = await abrirFolha();
    expect(reaberta.textContent).not.toContain("DES-XYZ789");
    expect(
      campoTexto(reaberta, "WhatsApp ou e-mail usado na compra").value,
    ).toBe("");
  });

  it("(b) fechar sem enviar (pelo X ou pelo Voltar) preserva o que foi digitado enquanto a tela de baixo continua montada", async () => {
    const dialogo = await montarEAbrir();
    await digitar(campoTexto(dialogo, "Número do pedido"), "#A1B2C3");
    await digitar(
      campoTexto(dialogo, "WhatsApp ou e-mail usado na compra"),
      "011 99999-9999",
    );
    await digitar(campoTexto(dialogo, "Motivo"), "Comprei o tamanho errado");

    // Fecha sem enviar pelo botão X.
    await act(async () => {
      botao(dialogo, "Fechar").click();
      await esperar(120);
    });
    expect(folha()).toBeNull();

    // Reabre na mesma tela: tudo o que foi digitado continua preenchido.
    const reaberta = await abrirFolha();
    expect(campoTexto(reaberta, "Número do pedido").value).toBe("#A1B2C3");
    expect(
      campoTexto(reaberta, "WhatsApp ou e-mail usado na compra").value,
    ).toBe("011 99999-9999");
    expect(campoTexto(reaberta, "Motivo").value).toBe(
      "Comprei o tamanho errado",
    );

    // Fecha sem enviar pelo Voltar do celular: continua preservando ao reabrir.
    await apertarVoltar();
    expect(folha()).toBeNull();
    expect(navegacoesDoApp).toEqual([]);

    const reabertaDeNovo = await abrirFolha();
    expect(campoTexto(reabertaDeNovo, "Número do pedido").value).toBe(
      "#A1B2C3",
    );
    expect(
      campoTexto(reabertaDeNovo, "WhatsApp ou e-mail usado na compra").value,
    ).toBe("011 99999-9999");
    expect(campoTexto(reabertaDeNovo, "Motivo").value).toBe(
      "Comprei o tamanho errado",
    );
  });

  it.each([
    ["011 99999-9999", "11999999999"],
    ["(011) 99999-9999", "11999999999"],
    ["011 3333-4444", "1133334444"],
    ["+55 011 99999-9999", "11999999999"],
    ["055 99999-9999", "55999999999"],
  ] as const)(
    "(c) aceita WhatsApp '%s' tirando o zero antes do DDD e envia '%s'",
    async (digitado, esperado) => {
      rpc.mockResolvedValue({
        data: {
          ok: true,
          protocolo: "DES-ZRO123",
          recebida_em: "2026-12-01T15:00:00Z",
        },
        error: null,
      });
      const dialogo = await montarEAbrir();
      await digitar(
        campoTexto(dialogo, "WhatsApp ou e-mail usado na compra"),
        digitado,
      );
      await act(async () => {
        botao(dialogo, "Enviar pedido de desistência").click();
      });
      await act(async () => {
        await esperar(20);
      });

      expect(rpc).toHaveBeenCalledWith("registrar_desistencia_por_contato", {
        p_numero: "",
        p_contato_tipo: "whatsapp",
        p_contato: esperado,
        p_motivo: "",
      });
    },
  );

  it.each(["0011 99999-9999", "00 99999-9999", "011 9999-999"])(
    "(c) recusa número inválido '%s' depois de tirar o zero inicial",
    async (invalido) => {
      const dialogo = await montarEAbrir();
      await digitar(
        campoTexto(dialogo, "WhatsApp ou e-mail usado na compra"),
        invalido,
      );
      await act(async () => {
        botao(dialogo, "Enviar pedido de desistência").click();
      });

      expect(rpc).not.toHaveBeenCalled();
      expect(dialogo.textContent).toContain(
        "Informe um WhatsApp com DDD ou o e-mail usado na compra.",
      );
    },
  );
});
