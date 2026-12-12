// @vitest-environment jsdom
//
// O resumo fica à vista. O guia reúne os campos, avisos e teste de
// conexão em passos que preservam as chaves ainda não salvas.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirConfiguracaoMp,
  avancarPassoMp,
  botaoVisivelMp,
  cabecalhoDaConfiguracaoMp,
  voltarPassoMp,
} from "./mercado-pago-fluxo";

const writeText = vi.fn(async () => undefined);
const PUBLICA_FALSA = "APP_USR-publica-falsa-de-teste";
const URL_FICTICIA = "https://exemplo.supabase.co";

const { invokeFalso, cenario } = vi.hoisted(() => ({
  invokeFalso: vi.fn(),
  cenario: { salvo: {} as Record<string, unknown> },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => URL_FICTICIA,
}));

invokeFalso.mockImplementation(async (_nome: string, { body }: any) => {
  if (body?.acao === "ler") return { data: cenario.salvo, error: null };
  return { data: null, error: null };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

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
import {
  montarPromptParaAgenteMp,
  urlDeNotificacoesDoWebhook,
} from "@/components/admin/settings/mercado-pago-conteudo";
import { lerSupabaseUrl } from "@/lib/env-valores";

// Peça 28: a tela copia o prompt MONTADO com o endereço desta loja.
const PROMPT_NA_TELA = montarPromptParaAgenteMp({
  urlDeNotificacoes: urlDeNotificacoesDoWebhook(lerSupabaseUrl()),
});

describe("MercadoPagoSection — configuração em uma única seção", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    cenario.salvo = {};
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  });

  afterEach(async () => {
    await act(async () => {
      raiz?.unmount();
    });
    hospedeiro.remove();
    Reflect.deleteProperty(navigator as any, "clipboard");
  });

  async function montar(): Promise<void> {
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<MercadoPagoSection />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }

  it("C1 — para a loja que já recebe, o guia nasce fechado e o resumo fica à vista", async () => {
    cenario.salvo = {
      configurado: true,
      public_key: PUBLICA_FALSA,
      mascara_token: "••••7777",
      mascara_webhook: "••••6666",
      ultimo_teste: { conectado: true, quando: new Date().toISOString() },
      pix_ligado: true,
      public_key_na_loja: true,
      faltando: [],
      atualizado_em: new Date().toISOString(),
    };
    await montar();

    expect(cabecalhoDaConfiguracaoMp().getAttribute("aria-expanded")).toBe(
      "false",
    );
    const chavePublica = hospedeiro.querySelector("#mp-public-key")!;
    expect(chavePublica.closest("[hidden]")).not.toBeNull();
    const resumo = hospedeiro.querySelector("[data-resumo-do-teste]")!;
    expect(resumo.closest("[hidden]")).toBeNull();
    expect(resumo.textContent).toContain("Último teste");
    expect(hospedeiro.textContent).toContain("Chave secreta ••••7777");
  });

  it("C2 — recolher esconde os campos e reabrir conserva o mesmo passo", async () => {
    await montar();
    const cabecalho = await abrirConfiguracaoMp();
    await avancarPassoMp();
    const senha = hospedeiro.querySelector("#mp-webhook-secret")!;
    expect(senha.closest("[hidden]")).toBeNull();

    await act(async () => cabecalho.click());
    expect(cabecalho.getAttribute("aria-expanded")).toBe("false");
    expect(senha.closest("[hidden]")).not.toBeNull();

    await act(async () => cabecalho.click());
    expect(cabecalho.getAttribute("aria-expanded")).toBe("true");
    expect(senha.closest("[hidden]")).toBeNull();
  });

  it("C3 — mostra um passo por vez e preserva o rascunho ao voltar", async () => {
    await montar();
    await abrirConfiguracaoMp();
    const chavePublica =
      hospedeiro.querySelector<HTMLInputElement>("#mp-public-key")!;
    const token = hospedeiro.querySelector("#mp-access-token")!;
    const senha = hospedeiro.querySelector("#mp-webhook-secret")!;
    expect(chavePublica.closest("[hidden]")).toBeNull();
    expect(token.closest("[hidden]")).toBeNull();
    expect(senha.closest("[hidden]")).not.toBeNull();
    expect(() => botaoVisivelMp("Copiar endereço")).toThrow();
    expect(() => botaoVisivelMp("Salvar chaves")).toThrow();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(chavePublica, PUBLICA_FALSA);
      chavePublica.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await avancarPassoMp();
    expect(chavePublica.closest("[hidden]")).not.toBeNull();
    expect(senha.closest("[hidden]")).toBeNull();
    const copiarEndereco = botaoVisivelMp("Copiar endereço");
    await act(async () => copiarEndereco.click());
    expect(writeText).toHaveBeenCalledWith(
      `${URL_FICTICIA}/functions/v1/webhook-mercadopago`,
    );
    expect(senha.closest("[data-etapa-guia]")?.textContent).toContain(
      "Endereço copiado.",
    );
    expect(() => botaoVisivelMp("Salvar chaves")).toThrow();

    await avancarPassoMp();
    expect(senha.closest("[hidden]")).not.toBeNull();
    expect(() => botaoVisivelMp("Copiar endereço")).toThrow();
    const salvar = botaoVisivelMp("Salvar chaves");
    expect(salvar.closest("[data-etapa-guia]")?.textContent).toContain(
      "Salve para testar",
    );
    expect(botaoVisivelMp("Testar conexão")).toBeTruthy();

    await voltarPassoMp();
    await voltarPassoMp();
    expect(chavePublica.closest("[hidden]")).toBeNull();
    expect(chavePublica.value).toBe(PUBLICA_FALSA);
  });

  it("C4 — a ajuda do primeiro passo contém o prompt que a loja pode copiar", async () => {
    await montar();
    await abrirConfiguracaoMp();
    const ajuda = [...hospedeiro.querySelectorAll("summary")].find((resumo) =>
      resumo.textContent?.includes("Ajuda para achar as chaves"),
    )!;
    // loja sem chave nenhuma: a ajuda ja nasce aberta
    expect(ajuda.closest("details")?.open).toBe(true);
    const detalhes = ajuda.closest("details")!;
    expect(detalhes.open).toBe(true);
    await act(async () => botaoVisivelMp("Copiar prompt", detalhes).click());

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(PROMPT_NA_TELA);
  });
});
