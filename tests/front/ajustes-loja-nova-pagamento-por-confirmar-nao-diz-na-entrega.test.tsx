// @vitest-environment jsdom
//
// Loja nova, caça de 02/12/2026: com `pagamentoConfirmado === false` o servidor
// recusa pagar na entrega (migration 20261655000000), mas Ajustes > Pagamentos
// dizia "Na entrega: PIX, cartão e dinheiro" no termômetro e "3 na entrega" no
// cabeçalho de "Formas de pagamento". Só o valor exatamente `false` muda o texto.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  pagamentoConfirmado: undefined as boolean | undefined,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      formasPagamentoEntrega: ["pix", "card", "cash"],
      pagamentoConfirmado: estado.pagamentoConfirmado,
    },
    isLoaded: true,
    updateConfig: vi.fn<() => Promise<boolean>>(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/flags", () => ({ pagamentoOnlineLigado: () => true }));
vi.mock("@/config/configuracaoDaLoja", () => ({
  chavePublicaMercadoPago: () => "APP_USR-exemplo",
}));
vi.mock("@/lib/config-do-cartao", () => ({
  PARCELAS_MAX_TETO: 12,
  buscarConfigDoCartao: vi.fn<() => Promise<unknown>>().mockResolvedValue({
    ok: true,
    config: { credito: true, debito: true, parcelasMax: 12 },
  }),
  salvarConfigDoCartao: vi.fn<() => Promise<unknown>>(),
}));
vi.mock("@/components/admin/AdminPageHeader", () => ({
  AdminPageHeader: ({
    titulo,
    children,
  }: { titulo: string; children: React.ReactNode }) => (
    <>
      <h1>{titulo}</h1>
      {children}
    </>
  ),
}));
vi.mock("@/components/admin/AdminHelpModal", () => ({
  AdminHelpModal: () => null,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: async () => ({ data: null, error: null }) },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AdminSettingsView } from "@/views/admin/AdminSettingsView";

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  estado.pagamentoConfirmado = undefined;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function abrirPagamentos(): Promise<string> {
  await act(async () =>
    root.render(<AdminSettingsView onNavigate={vi.fn()} />),
  );
  const botao = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Pagamentos"]',
  );
  expect(botao).not.toBeNull();
  await act(async () => botao!.click());
  return host.textContent ?? "";
}

it("loja nova (false): termômetro e cabeçalho não dizem que a entrega aceita nada", async () => {
  estado.pagamentoConfirmado = false;
  const texto = await abrirPagamentos();
  expect(texto).toContain("Ainda não aparece para as clientes");
  expect(texto).not.toContain("PIX, cartão e dinheiro");
  expect(texto).not.toContain("3 na entrega");
});

it.each([
  ["confirmado", true],
  ["banco sem a coluna (ausente)", undefined],
])("controle, %s: o texto de hoje continua", async (_nome, confirmado) => {
  estado.pagamentoConfirmado = confirmado;
  const texto = await abrirPagamentos();
  expect(texto).toContain("PIX, cartão e dinheiro");
  expect(texto).toContain("3 na entrega");
  expect(texto).not.toContain("Ainda não aparece para as clientes");
});
