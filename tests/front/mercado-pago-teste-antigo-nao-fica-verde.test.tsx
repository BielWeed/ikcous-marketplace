// @vitest-environment jsdom
//
// "Conectado" em VERDE para sempre (CREDENCIAL-3, 02/12/2026). O resumo do topo
// do Mercado Pago mostrava o resultado do ÚLTIMO teste manual em verde, mesmo
// que ele tivesse meses: a lojista lia "tudo certo" de uma conferência velha, e
// ninguém refaz o teste sozinho. Só o que se EXIBE muda (nada é enviado ao
// servidor, nenhuma chave é tocada): teste com mais de 7 dias deixa de ser verde
// e diz "Testado em DD/MM; toque em Testar conexão".
//
//   V1  teste conectado há mais de 7 dias: quadro neutro (nem verde, nem
//       vermelho), com o dia do teste e o convite a testar de novo;
//   V2  teste conectado há 3 dias: segue VERDE, com a mensagem de sempre;
//   V3  a borda: 7 dias exatos seguem verdes; 7 dias e 1 minuto viram neutro;
//   V4  teste que FALHOU, mesmo velho, segue VERMELHO com a mensagem do erro;
//   V5  conta de TESTE, mesmo velha, segue âmbar (aviso mais forte);
//   V6  data do teste ilegível: não dá para saber a idade, segue como antes.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PUBLICA_FALSA = "APP_USR-publica-falsa-de-teste";

const { invokeFalso, cenario } = vi.hoisted(() => ({
  invokeFalso: vi.fn(),
  cenario: { salvo: {} as Record<string, unknown> },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));

invokeFalso.mockImplementation(async (_nome: string, { body }: any) => {
  if (body?.acao === "ler") return { data: cenario.salvo, error: null };
  return { data: {}, error: null };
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

const AGORA = new Date("2026-12-02T15:00:00.000Z");
const DIA_MS = 24 * 60 * 60 * 1000;

function haMs(ms: number): string {
  return new Date(AGORA.getTime() - ms).toISOString();
}

async function assentar() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
}

async function montarSecao(): Promise<Root> {
  const hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  const raiz = createRoot(hospedeiro);
  await act(async () => {
    raiz.render(<MercadoPagoSection />);
  });
  await assentar();
  return raiz;
}

function resumoDoTeste(): HTMLElement {
  const alvo = document.body.querySelector("[data-resumo-do-teste]");
  if (!alvo) throw new Error("O resumo do teste não está na tela.");
  return alvo as HTMLElement;
}

function ultimoTeste(quando: string, extra: Record<string, unknown> = {}) {
  return {
    quando,
    conectado: true,
    mensagem: 'Conectado! Conta "Loja Real".',
    ambiente: "producao",
    conta: "Loja Real",
    ...extra,
  };
}

const BASE = {
  configurado: true,
  public_key: PUBLICA_FALSA,
  mascara_token: "••••9999",
  mascara_webhook: "••••7777",
  ultimo_teste: null as unknown,
  atualizado_em: AGORA.toISOString(),
  pix_ligado: true,
  public_key_na_loja: true,
  faltando: [] as string[],
  pausado: false,
};

describe("MercadoPagoSection — teste antigo não fica verde", () => {
  let raiz: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    // Só o relógio de `Date` é falso: os timers reais seguem (a tela espera
    // a resposta da edge dublê com `setTimeout`).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AGORA);
    cenario.salvo = { ...BASE };
  });

  afterEach(async () => {
    await act(async () => {
      raiz?.unmount();
    });
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("V1 — conectado há 30 dias: quadro neutro com o dia e o convite a testar de novo", async () => {
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste("2026-11-02T15:00:00.000Z"),
    };
    raiz = await montarSecao();

    const resumo = resumoDoTeste();
    expect(resumo.className).not.toContain("emerald");
    expect(resumo.className).not.toContain("red");
    expect(resumo.className).not.toContain("orange");
    expect(resumo.textContent).toContain(
      "Testado em 02/11; toque em Testar conexão",
    );
    // Não repete o "Conectado!" de uma conferência velha.
    expect(resumo.textContent).not.toContain("Conectado!");
    // O ícone de "certo" só acompanha o verde.
    expect(resumo.querySelector("svg.lucide-circle-check")).toBeNull();
  });

  it("V1b — perto da meia-noite: o dia e a hora saem no fuso de Brasília nas DUAS linhas", async () => {
    // 02:30Z de 03/11 = 23:30 de 02/11 em Brasília (UTC-3). Com o relógio do
    // aparelho (UTC, p. ex.) o dia sairia 03/11 numa linha e 02/11 na outra.
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste("2026-11-03T02:30:00.000Z"),
    };
    raiz = await montarSecao();

    const texto = resumoDoTeste().textContent ?? "";
    expect(texto).toContain("Testado em 02/11;");
    expect(texto).toContain("Último teste: 02/11/2026, 23:30");
  });

  it("V2 — conectado há 3 dias: segue verde, com a mensagem de sempre", async () => {
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste(haMs(3 * DIA_MS)),
    };
    raiz = await montarSecao();

    const resumo = resumoDoTeste();
    expect(resumo.className).toContain("emerald");
    expect(resumo.textContent).toContain('Conectado! Conta "Loja Real".');
    expect(resumo.textContent).not.toContain("Testado em");
  });

  it("V3 — a borda: 7 dias exatos seguem verdes; 7 dias e 1 minuto viram neutro", async () => {
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste(haMs(7 * DIA_MS)),
    };
    raiz = await montarSecao();
    expect(resumoDoTeste().className).toContain("emerald");
    await act(async () => {
      raiz.unmount();
    });
    document.body.innerHTML = "";

    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste(haMs(7 * DIA_MS + 60_000)),
    };
    raiz = await montarSecao();
    expect(resumoDoTeste().className).not.toContain("emerald");
    expect(resumoDoTeste().textContent).toContain("toque em Testar conexão");
  });

  it("V4 — teste que falhou, mesmo velho, segue vermelho com a mensagem do erro", async () => {
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste("2026-09-01T15:00:00.000Z", {
        conectado: false,
        mensagem: "O Mercado Pago recusou a chave.",
      }),
    };
    raiz = await montarSecao();

    const resumo = resumoDoTeste();
    expect(resumo.className).toContain("red");
    expect(resumo.textContent).toContain("O Mercado Pago recusou a chave.");
    expect(resumo.textContent).not.toContain("Testado em");
  });

  it("V5 — conta de TESTE, mesmo velha, segue âmbar", async () => {
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste("2026-09-01T15:00:00.000Z", {
        ambiente: "teste",
        mensagem: 'Conectado! Conta "TESTUSER1" no ambiente de teste.',
      }),
    };
    raiz = await montarSecao();

    expect(resumoDoTeste().className).toContain("orange");
    expect(resumoDoTeste().textContent).toContain("TESTUSER1");
  });

  it("V6 — data do teste ilegível: não dá para saber a idade, segue como antes", async () => {
    cenario.salvo = {
      ...BASE,
      ultimo_teste: ultimoTeste("não é uma data"),
    };
    raiz = await montarSecao();

    const resumo = resumoDoTeste();
    expect(resumo.className).toContain("emerald");
    expect(resumo.textContent).toContain('Conectado! Conta "Loja Real".');
  });
});
