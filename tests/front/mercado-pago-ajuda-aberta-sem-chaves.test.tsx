// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeFalso } = vi.hoisted(() => ({
  invokeFalso: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePodeTrocarCredenciais", () => ({
  AVISO_SO_O_DONO_TROCA_AS_CHAVES: "Só o dono da loja troca estas chaves.",
  usePodeTrocarCredenciais: () => ({ travado: false, aviso: null }),
}));
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
}));
vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { MercadoPagoSection } from "@/components/admin/settings/MercadoPagoSection";

const SEM_CHAVES = {
  configurado: false,
  public_key: null,
  mascara_token: null,
  mascara_webhook: null,
  ultimo_teste: null,
  atualizado_em: null,
  pix_ligado: false,
  public_key_na_loja: false,
  faltando: ["public_key", "access_token", "chave_notificacoes", "teste"],
  pausado: false,
};

const COM_CHAVES = {
  configurado: true,
  public_key: "APP_USR-12345678-1234-1234-1234-1234567890ab",
  mascara_token: "••••9876",
  mascara_webhook: "••••4321",
  ultimo_teste: {
    conectado: true,
    mensagem: "Conexão confirmada",
    quando: "2026-12-10T10:00:00.000Z",
    ambiente: "producao",
  },
  atualizado_em: "2026-12-10T10:00:00.000Z",
  pix_ligado: true,
  public_key_na_loja: true,
  faltando: [],
  pausado: false,
};

describe("MercadoPagoSection — ajuda de criar a aplicação", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function montar(resposta: Record<string, unknown>, abrir = 0) {
    invokeFalso.mockResolvedValue({ data: resposta, error: null });
    await act(async () => {
      raiz.render(<MercadoPagoSection abrirChavesGatilho={abrir} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }

  it("sem nenhuma chave: a ajuda vem aberta e antes dos campos das chaves", async () => {
    await montar(SEM_CHAVES);

    const ajuda = hospedeiro.querySelector<HTMLDetailsElement>("details");
    const campoPublicKey =
      hospedeiro.querySelector<HTMLInputElement>("#mp-public-key");
    expect(ajuda).not.toBeNull();
    expect(campoPublicKey).not.toBeNull();
    expect(ajuda?.open).toBe(true);
    expect(ajuda?.textContent).toContain("criar a aplicação");
    expect(
      Boolean(
        ajuda!.compareDocumentPosition(campoPublicKey!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });

  it("controle — loja com chaves já salvas: a ajuda vem fechada e depois dos campos", async () => {
    await montar(COM_CHAVES, 1);

    const ajuda = hospedeiro.querySelector<HTMLDetailsElement>("details");
    const campoPublicKey =
      hospedeiro.querySelector<HTMLInputElement>("#mp-public-key");
    expect(ajuda).not.toBeNull();
    expect(campoPublicKey).not.toBeNull();
    expect(ajuda?.open).toBe(false);
    expect(
      Boolean(
        campoPublicKey!.compareDocumentPosition(ajuda!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });
});
