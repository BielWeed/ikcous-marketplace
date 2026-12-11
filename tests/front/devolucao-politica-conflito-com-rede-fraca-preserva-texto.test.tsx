// @vitest-environment jsdom
//
// Achado 2 — Política de trocas e devoluções (conflito LST01 + rede fraca):
// antes, `carregar()` zerava `reaplicarNaLeituraRef.current = false` ANTES do
// `await` da consulta e `salvar()` sempre mostrava `AVISO_DA_POLITICA_MUDOU`,
// mesmo quando a releitura falhava. Ao tocar em "Tentar de novo", o texto
// legal, prazos, endereço e escolhas da lojista eram sobrescritos pelo banco.
import { AVISO_DA_POLITICA_MUDOU } from "@/lib/listas-mudaram-em-outro-aparelho";
import { PRAZO_DA_CONSULTA_DO_PAINEL_MS } from "@/lib/prazo-da-requisicao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, maybeSingle, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle }) }),
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" } }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [
      { id: "c-1", name: "Brinquedo" },
      { id: "c-2", name: "Calçados" },
      { id: "c-3", name: "Roupa" },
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

const LINHA_INICIAL = {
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
  categorias_sem_troca: ["Brinquedo"],
  texto_politica: null as string | null,
  endereco_devolucao: null as string | null,
  updated_at: "2026-11-27T10:00:00Z",
};

const RECUSA_LST01 = {
  data: null,
  error: {
    code: "LST01",
    details: "categorias_sem_troca",
    message: "A lista foi mudada em outro aparelho.",
  },
};

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  maybeSingle.mockResolvedValue({ data: LINHA_INICIAL, error: null });
  rpc.mockImplementation(
    (_nome: string, args: { p: Record<string, unknown> }) =>
      Promise.resolve({ data: { ...LINHA_INICIAL, ...args.p }, error: null }),
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

async function esvaziarFila() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
}

async function montar() {
  const { PoliticaDeDevolucaoSection } = await import(
    "@/components/admin/settings/PoliticaDeDevolucaoSection"
  );
  await act(async () => {
    raiz.render(<PoliticaDeDevolucaoSection />);
  });
  await esvaziarFila();
}

async function digitarInput(id: string, valor: string) {
  const campo = hospedeiro.querySelector<HTMLInputElement>(`#${id}`);
  expect(campo, id).toBeTruthy();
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

async function digitarTexto(id: string, valor: string) {
  const campo = hospedeiro.querySelector<HTMLTextAreaElement>(`#${id}`);
  expect(campo, id).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    campo?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    setter?.call(campo, valor);
    campo?.dispatchEvent(new Event("input", { bubbles: true }));
    campo?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

const botao = (texto: string) =>
  Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === texto,
  );

const marcada = (nome: string) =>
  botao(nome)?.getAttribute("aria-pressed") === "true";

async function tocar(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
  });
  await esvaziarFila();
}

describe("Política de trocas: conflito LST01 com falha de rede preserva a edição", () => {
  it("LST01 + releitura com erro: não mente no toast e 'Tentar de novo' (mesmo após nova falha) reaplica texto, prazos, endereço e lista", async () => {
    await montar();

    const textoLongo =
      "Aceitamos trocas em até 45 dias com etiqueta intacta, embalagem original e nota fiscal.";
    await digitarTexto("politica-texto", textoLongo);
    await digitarInput("politica-troca", "45");
    await tocar(botao("Roupa"));

    // Desmarca "Mesmo endereço da loja" e informa endereço próprio.
    const caixaEndereco = hospedeiro.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    await tocar(caixaEndereco);
    await digitarInput("politica-endereco", "Rua Nova, 500 — Centro");

    // Outro aparelho alterou categorias_sem_troca e prazo_vicio_dias no banco.
    // Ao salvar, a RPC recusa com LST01 e a releitura falha por rede fraca.
    const linhaDoOutroAparelho = {
      ...LINHA_INICIAL,
      prazo_vicio_dias: 120,
      categorias_sem_troca: ["Brinquedo", "Calçados"],
      updated_at: "2026-11-27T10:05:00Z",
    };
    rpc.mockResolvedValueOnce(RECUSA_LST01);
    maybeSingle
      .mockResolvedValueOnce({ data: null, error: { message: "rede fraca" } })
      .mockResolvedValueOnce({
        data: null,
        error: { message: "ainda sem rede" },
      })
      .mockResolvedValueOnce({ data: linhaDoOutroAparelho, error: null });

    await tocar(botao("Salvar política"));

    // Não pode afirmar que já conferiu e manteve enquanto mostra tela de erro.
    expect(toast.error).not.toHaveBeenCalledWith(AVISO_DA_POLITICA_MUDOU);
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Tentar de novo"),
    );
    expect(hospedeiro.textContent).toContain(
      "Não consegui carregar a política de devolução.",
    );
    expect(hospedeiro.textContent).toContain(
      "O que você mudou continua guardado",
    );

    // 1º "Tentar de novo" ainda cai na rede fraca — intenção continua preservada.
    await tocar(botao("Tentar de novo"));
    expect(hospedeiro.textContent).toContain(
      "Não consegui carregar a política de devolução.",
    );
    expect(toast.error).not.toHaveBeenCalledWith(AVISO_DA_POLITICA_MUDOU);

    // 2º "Tentar de novo" traz a versão nova do banco e reaplica toda a edição dela.
    await tocar(botao("Tentar de novo"));

    expect(toast.error).toHaveBeenCalledWith(AVISO_DA_POLITICA_MUDOU);
    expect(
      hospedeiro.querySelector<HTMLTextAreaElement>("#politica-texto")?.value,
    ).toBe(textoLongo);
    expect(
      hospedeiro.querySelector<HTMLInputElement>("#politica-troca")?.value,
    ).toBe("45");
    // Campo não mexido por ela adota a mudança do outro aparelho.
    expect(
      hospedeiro.querySelector<HTMLInputElement>("#politica-vicio")?.value,
    ).toBe("120");
    expect(
      hospedeiro.querySelector<HTMLInputElement>("#politica-endereco")?.value,
    ).toBe("Rua Nova, 500 — Centro");
    expect(marcada("Brinquedo")).toBe(true);
    expect(marcada("Calçados")).toBe(true);
    expect(marcada("Roupa")).toBe(true);

    // Salvar novamente envia tudo preservado com o `vistos` atualizado.
    await tocar(botao("Salvar política"));
    const ultimoPedido = rpc.mock.calls.at(-1)?.[1]?.p as Record<
      string,
      unknown
    >;
    expect(ultimoPedido).toMatchObject({
      texto_politica: textoLongo,
      prazo_troca_dias: 45,
      endereco_devolucao: "Rua Nova, 500 — Centro",
      categorias_sem_troca: ["Brinquedo", "Calçados", "Roupa"],
      vistos: { categorias_sem_troca: ["Brinquedo", "Calçados"] },
    });
  });

  it("LST01 + releitura estoura o prazo: 'Tentar de novo' reaplica o texto digitado sobre o banco novo", async () => {
    vi.useFakeTimers();
    await montar();

    const textoDigitado = "Política completa digitada no celular.";
    await digitarTexto("politica-texto", textoDigitado);
    await tocar(botao("Roupa"));

    rpc.mockResolvedValueOnce(RECUSA_LST01);
    // Releitura trava sem responder até estourar o prazo.
    maybeSingle.mockReturnValueOnce(new Promise(() => {}));

    await act(async () => {
      botao("Salvar política")?.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS + 100);
    });
    await esvaziarFila();

    expect(toast.error).not.toHaveBeenCalledWith(AVISO_DA_POLITICA_MUDOU);
    expect(hospedeiro.textContent).toContain(
      "Não consegui carregar a política de devolução.",
    );

    maybeSingle.mockResolvedValueOnce({
      data: {
        ...LINHA_INICIAL,
        categorias_sem_troca: ["Brinquedo", "Calçados"],
        updated_at: "2026-11-27T10:10:00Z",
      },
      error: null,
    });
    await tocar(botao("Tentar de novo"));

    expect(toast.error).toHaveBeenCalledWith(AVISO_DA_POLITICA_MUDOU);
    expect(
      hospedeiro.querySelector<HTMLTextAreaElement>("#politica-texto")?.value,
    ).toBe(textoDigitado);
    expect(marcada("Calçados")).toBe(true);
    expect(marcada("Roupa")).toBe(true);
  });
});
