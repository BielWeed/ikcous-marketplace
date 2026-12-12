// @vitest-environment jsdom
//
// CONSULTA DE PEDIDO SEM CONTA SEGURA A ATUALIZAÇÃO.
//
// Em OrderSearch os campos (e-mail, WhatsApp, código do pedido, código de 6
// dígitos) e a etapa `verify` vivem só em estado local. Sem marcar operação
// sensível, quando há atualização pendente e a cliente troca para o app de
// e-mail para copiar o código, o app vai para segundo plano, recarrega sozinho
// e apaga tudo o que foi preenchido.
//
// Mesmo molde de rascunhos-digitados.test.tsx: prova o EFEITO perguntando ao
// mesmo `decidirMomentoSeguro` que o instalador consulta, com o app indo para
// segundo plano fora das telas de compra. Sem o conserto, `reloadaria()` é
// `true` o tempo todo e os testes falham.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { decidirMomentoSeguro } from "@/lib/atualizacao/momento-seguro";
import {
  haOperacaoSensivel,
  motivosDeOperacaoSensivel,
} from "@/lib/atualizacao/operacao-sensivel";

const h = vi.hoisted(() => ({
  generateOrderOtp: vi.fn(),
  fetchOrdersByOtp: vi.fn(),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    generateOrderOtp: h.generateOrderOtp,
    fetchOrdersByOtp: h.fetchOrdersByOtp,
    idDaConta: null,
  }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: () => {}, medium: () => {}, heavy: () => {} },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MOTIVO = "consulta-de-pedido-sem-conta";
const CAMPO_EMAIL = "SEU E-MAIL";
const CAMPO_WHATSAPP = "SEU WHATSAPP";
const CAMPO_FRAGMENTO = "6 FINAIS DO ID DO PEDIDO";
const CAMPO_CODIGO = "DIGITE O CÓDIGO DE 6 DÍGITOS";

/** O app foi para segundo plano numa tela segura (fora de TELAS_DE_COMPRA): o
 * ponto de parada em que a atualização recarrega sozinha ao trocar de app. */
function reloadaria(): boolean {
  return decidirMomentoSeguro({
    view: "orders",
    adminDirty: false,
    pedidoPendenteDoCheckout: false,
    documentoOculto: true,
    trocouDeTela: false,
  }).instalarAgora;
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  h.generateOrderOtp.mockReset();
  h.fetchOrdersByOtp.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  // Nada pode vazar de um caso para o outro.
  expect(haOperacaoSensivel()).toBe(false);
});

function campoPorPlaceholder(placeholder: string): HTMLInputElement {
  const campo = hospedeiro.querySelector<HTMLInputElement>(
    `[placeholder="${placeholder}"]`,
  );
  if (!campo) throw new Error(`Campo não encontrado: ${placeholder}`);
  return campo;
}

async function digitar(placeholder: string, valor: string) {
  const campo = campoPorPlaceholder(placeholder);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function botaoPorTexto(texto: string): HTMLButtonElement {
  const encontrado = Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );
  if (!encontrado) throw new Error(`Botão não encontrado: ${texto}`);
  return encontrado;
}

async function abrirConsulta() {
  const { OrderSearch } = await import("@/components/ui/custom/OrderSearch");
  await act(async () => {
    raiz.render(<OrderSearch onNavigate={vi.fn()} abrirNoRastreio />);
  });
}

describe("consulta de pedido sem conta (OrderSearch)", () => {
  it("cada campo digitado segura a atualização; esvaziar libera", async () => {
    await abrirConsulta();

    // Controle: formulário vazio na etapa inicial permite recarregar.
    expect(haOperacaoSensivel()).toBe(false);
    expect(reloadaria()).toBe(true);

    await digitar(CAMPO_EMAIL, "cliente@exemplo.test");
    expect(motivosDeOperacaoSensivel()).toEqual([MOTIVO]);
    expect(reloadaria()).toBe(false);
    await digitar(CAMPO_EMAIL, "   ");
    expect(haOperacaoSensivel()).toBe(false);
    expect(reloadaria()).toBe(true);

    await digitar(CAMPO_WHATSAPP, "11999999999");
    expect(motivosDeOperacaoSensivel()).toEqual([MOTIVO]);
    expect(reloadaria()).toBe(false);
    await digitar(CAMPO_WHATSAPP, "");
    expect(haOperacaoSensivel()).toBe(false);
    expect(reloadaria()).toBe(true);

    await digitar(CAMPO_FRAGMENTO, "abcdef");
    expect(motivosDeOperacaoSensivel()).toEqual([MOTIVO]);
    expect(reloadaria()).toBe(false);
    await digitar(CAMPO_FRAGMENTO, "   ");
    expect(haOperacaoSensivel()).toBe(false);
    expect(reloadaria()).toBe(true);
  });

  it("na etapa de verificar o código (trocar para o app de e-mail) segura a atualização", async () => {
    h.generateOrderOtp.mockResolvedValueOnce(true);
    await abrirConsulta();

    await digitar(CAMPO_EMAIL, "cliente@exemplo.test");
    await digitar(CAMPO_WHATSAPP, "11999999999");
    await digitar(CAMPO_FRAGMENTO, "abcdef");
    await act(async () => {
      hospedeiro.querySelector<HTMLFormElement>("form")?.requestSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Chegou na etapa `verify`: ir ao app de e-mail não pode recarregar.
    expect(campoPorPlaceholder(CAMPO_CODIGO)).toBeTruthy();
    expect(motivosDeOperacaoSensivel()).toEqual([MOTIVO]);
    expect(reloadaria()).toBe(false);

    await digitar(CAMPO_CODIGO, "123456");
    expect(motivosDeOperacaoSensivel()).toEqual([MOTIVO]);
    expect(reloadaria()).toBe(false);

    // Voltar limpa o código, mas os três campos seguem preenchidos.
    await act(async () => {
      botaoPorTexto("Voltar").click();
    });
    expect(reloadaria()).toBe(false);

    // Esvaziar os três campos devolve o momento seguro.
    await digitar(CAMPO_EMAIL, "");
    await digitar(CAMPO_WHATSAPP, "");
    await digitar(CAMPO_FRAGMENTO, "");
    expect(haOperacaoSensivel()).toBe(false);
    expect(reloadaria()).toBe(true);
  });

  it("sair da tela na etapa do código solta a marca", async () => {
    await abrirConsulta();

    await digitar(CAMPO_EMAIL, "cliente@exemplo.test");
    await digitar(CAMPO_WHATSAPP, "11999999999");
    await digitar(CAMPO_FRAGMENTO, "abcdef");
    await act(async () => {
      botaoPorTexto("Já tenho o código").click();
    });
    await digitar(CAMPO_CODIGO, "654321");
    expect(reloadaria()).toBe(false);

    await act(async () => {
      raiz.render(<div />);
    });
    expect(haOperacaoSensivel()).toBe(false);
    expect(reloadaria()).toBe(true);
  });
});
