// @vitest-environment jsdom
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { rpc, copiar, abrirWhatsapp, config } = vi.hoisted(() => ({
  rpc: vi.fn(),
  copiar: vi.fn(async () => true),
  abrirWhatsapp: vi.fn(),
  config: { storeSupportEmail: "", whatsappNumber: "" },
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/lib/copiar-para-clipboard", () => ({ copiarParaClipboard: copiar }));
vi.mock("@/lib/abrir-whatsapp", () => ({ abrirWhatsapp }));
vi.mock("@/contexts/StoreContext", () => ({ useStore: () => ({ config }) }));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ generateOrderOtp: vi.fn(), fetchOrdersByOtp: vi.fn() }),
}));

import { OrderSearch } from "@/components/ui/custom/OrderSearch";
import { AboutStoreView } from "@/views/customer/AboutStoreView";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let raiz: Root;
const render = (elemento: ReactNode) => act(async () => raiz.render(elemento));
const clicar = (elemento: HTMLElement) => act(async () => elemento.click());
const botao = (base: ParentNode, texto: string) => {
  const achado = [...base.querySelectorAll("button")].find((el) =>
    el.textContent?.includes(texto),
  );
  if (!achado) throw new Error(`Botão ausente: ${texto}`);
  return achado;
};
const campo = (base: ParentNode, texto: string) => {
  const rotulo = [...base.querySelectorAll("label")].find(
    (el) => el.textContent?.trim() === texto,
  );
  if (!(rotulo?.control instanceof HTMLInputElement))
    throw new Error(`Campo ausente: ${texto}`);
  return rotulo.control;
};
const digitar = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const abrir = (elemento: HTMLElement) =>
  act(async () => {
    elemento.click();
    await import("@/components/devolucao/DesistirDaCompraSheet");
  });
async function folhaAberta() {
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')).not.toBeNull(),
  );
  return document.querySelector('[role="dialog"]')!;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  raiz = createRoot(host);
  rpc.mockReset();
  config.storeSupportEmail = "";
  config.whatsappNumber = "";
});
afterEach(async () => {
  await act(async () => raiz.unmount());
  host.remove();
});

const rotuloContato = "WhatsApp ou e-mail usado na compra";

async function abrirNaBusca() {
  await render(<OrderSearch abrirNoRastreio onNavigate={() => {}} />);
  expect(host.textContent).toContain("Comprou sem criar conta?");
  await abrir(botao(host, "Quero desistir da compra"));
  return folhaAberta();
}

it("registra sem número ou motivo e mostra apenas o protocolo e a data", async () => {
  rpc.mockResolvedValue({
    data: {
      ok: true,
      protocolo: "DES-ABC234",
      recebida_em: "2026-11-28T21:20:00Z",
    },
  });
  const folha = await abrirNaBusca();
  await digitar(campo(folha, rotuloContato), " Visitante@Example.Com ");
  await clicar(botao(folha, "Enviar pedido de desistência"));
  expect(rpc).toHaveBeenCalledWith("registrar_desistencia_por_contato", {
    p_numero: "",
    p_contato_tipo: "email",
    p_contato: "visitante@example.com",
    p_motivo: "",
  });
  expect(folha.textContent).toContain("DES-ABC234");
  expect(folha.textContent).toMatch(/28\/11\/2026.*18:20/);
  await clicar(botao(folha, "Copiar protocolo"));
  expect(copiar).toHaveBeenCalledWith("DES-ABC234");
});

it("abre da página Sobre a loja mesmo sem política e oferece o e-mail no teto da loja", async () => {
  config.storeSupportEmail = "loja@example.com";
  rpc.mockResolvedValue({ data: { limite: true, tipo: "loja" } });
  await render(<AboutStoreView />);
  const entrada = botao(host, "Desistir de uma compra");
  expect(entrada.previousElementSibling?.textContent?.trim()).toBe(
    "Trocas e devoluções",
  );
  await abrir(entrada);
  const folha = await folhaAberta();
  const numero = campo(folha, "Número do pedido (se tiver)");
  const enviar = botao(folha, "Enviar pedido de desistência");
  await digitar(campo(folha, rotuloContato), "+55 (11) 90000-0000");
  await digitar(numero, "#não existe");
  await clicar(enviar);
  expect(rpc).not.toHaveBeenCalled();
  await digitar(numero, " #a1 b2c3 ");
  await clicar(enviar);
  expect(rpc).toHaveBeenCalledWith("registrar_desistencia_por_contato", {
    p_numero: "A1B2C3",
    p_contato_tipo: "whatsapp",
    p_contato: "11900000000",
    p_motivo: "",
  });
  expect(folha.textContent).toContain(
    "Não conseguimos receber o seu pedido agora. Tente de novo mais tarde.",
  );
  const link = folha.querySelector('a[href^="mailto:"]');
  expect(link?.textContent).toBe("Escrever para a loja por e-mail");
  expect(decodeURIComponent(link?.getAttribute("href") ?? "")).toBe(
    "mailto:loja@example.com?subject=Desistência da compra #A1B2C3",
  );
});

it("oferece só o WhatsApp quando os dois contatos da loja existem", async () => {
  config.whatsappNumber = "11900000000";
  config.storeSupportEmail = "loja@example.com";
  rpc.mockResolvedValue({ data: { limite: true, tipo: "cliente" } });
  const folha = await abrirNaBusca();
  await digitar(campo(folha, rotuloContato), "visitante@example.com");
  await clicar(botao(folha, "Enviar pedido de desistência"));
  expect(folha.textContent).toContain(
    "Os pedidos de desistência que você já enviou hoje estão com a loja. Ela vai falar com você.",
  );
  expect(botao(folha, "Falar com a loja no WhatsApp")).toBeDefined();
  expect(folha.querySelector('a[href^="mailto:"]')).toBeNull();
});
