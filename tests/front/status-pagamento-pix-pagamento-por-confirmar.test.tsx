// @vitest-environment jsdom
//
// Loja nova com pagamento na entrega ainda não confirmado (`pagamentoConfirmado === false`):
// com o PIX pelo app desligado, o diagnóstico do termômetro `StatusPagamentoPix`
// dizia "O cliente paga na entrega." — falso enquanto o servidor recusa pagar na
// entrega (migration 20261655000000).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/flags", () => ({ pagamentoOnlineLigado: () => false }));
vi.mock("@/config/configuracaoDaLoja", () => ({
  chavePublicaMercadoPago: () => "",
}));
vi.mock("@/lib/config-do-cartao", () => ({
  PARCELAS_MAX_TETO: 12,
  buscarConfigDoCartao: vi.fn<() => Promise<unknown>>().mockResolvedValue({
    ok: true,
    config: { credito: false, debito: false, parcelasMax: 12 },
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
import { StatusPagamentoPix } from "@/views/admin/StatusPagamentoPix";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("StatusPagamentoPix — não diz 'paga na entrega' antes da confirmação", () => {
  let host: HTMLDivElement;
  let root: Root;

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

  async function abrirTermometroPix(): Promise<string> {
    const botao = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Pagamento online (PIX): Desligado"]',
    );
    expect(botao).not.toBeNull();
    await act(async () => botao!.click());
    return host.textContent ?? "";
  }

  it("StatusPagamentoPix com pagamentoConfirmado=false: não promete 'O cliente paga na entrega.'", async () => {
    await act(async () => {
      root.render(
        <StatusPagamentoPix
          ligado={false}
          chaveOk={false}
          pagamentoConfirmado={false}
        />,
      );
    });
    const texto = await abrirTermometroPix();
    expect(texto).not.toContain("O cliente paga na entrega.");
    expect(texto).toContain("O pagamento na entrega ainda não foi confirmado.");
  });

  it.each([
    ["confirmado", true],
    ["ausente (banco antigo)", undefined],
  ] as const)(
    "CONTROLE (%s): mantém 'O cliente paga na entrega.'",
    async (_caso, confirmado) => {
      await act(async () => {
        root.render(
          <StatusPagamentoPix
            ligado={false}
            chaveOk={false}
            pagamentoConfirmado={confirmado}
          />,
        );
      });
      const texto = await abrirTermometroPix();
      expect(texto).toContain("O cliente paga na entrega.");
    },
  );

  it("AdminSettingsView passa pagamentoConfirmado ao StatusPagamentoPix", async () => {
    estado.pagamentoConfirmado = false;
    await act(async () => {
      root.render(<AdminSettingsView onNavigate={vi.fn()} />);
    });
    const abrirPagamentos = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Pagamentos"]',
    );
    expect(abrirPagamentos).not.toBeNull();
    await act(async () => abrirPagamentos!.click());

    const texto = await abrirTermometroPix();
    expect(texto).not.toContain("O cliente paga na entrega.");
    expect(texto).toContain("O pagamento na entrega ainda não foi confirmado.");
  });
});
