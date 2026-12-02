// @vitest-environment jsdom
//
// Conta do Mercado Pago sem chave Pix (02/12/2026) — o que a LOJISTA lê.
//
// Antes: o Início dizia "Pagamento PIX configurado" só porque as chaves foram
// salvas (o teste de conexão só chama `GET /users/me`: não prova chave Pix), e
// o guia dizia que sem chave Pix "o dinheiro não tem onde cair" — a doc oficial
// do Mercado Pago diz outra coisa: o Pix NEM É GERADO.
//
// O que ESTE arquivo prova:
//   T1  o Início só afirma o que se sabe ("Chaves do Mercado Pago salvas"), e o
//       texto do outro ramo (pagamento na entrega) não mudou;
//   T2  o guia e o prompt do agente dizem a verdade sobre a chave Pix, e o
//       texto velho sumiu;
//   T3  perto do "Testar conexão" há o passo a passo, na língua da loja, que
//       diz que o teste NÃO confere a chave Pix; o botão e o teste seguem como
//       eram (nenhuma chamada nova à edge).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeFalso, leitura } = vi.hoisted(() => ({
  invokeFalso: vi.fn(),
  leitura: { valor: {} as Record<string, unknown> },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: invokeFalso } },
}));

invokeFalso.mockImplementation(async (_nome: string, { body }: any) => {
  if (body?.acao === "ler") return { data: leitura.valor, error: null };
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
  CONFERIR_CHAVE_PIX,
  PASSOS_DO_GUIA,
  PROMPT_PARA_AGENTE_MP,
} from "@/components/admin/settings/mercado-pago-conteudo";
import { padroesProibidosDoPainel } from "@/lib/glossario-do-painel";
import { seisPassosDaLojaPronta } from "@/lib/loja-pronta";

function jargaoEm(texto: string): string[] {
  return padroesProibidosDoPainel().flatMap((padrao) => {
    // eslint-disable-next-line security/detect-non-literal-regexp -- padrão constante do glossário, não entrada de usuário
    const achado = texto.match(new RegExp(padrao.source, `${padrao.flags}g`));
    return achado ?? [];
  });
}

const TEXTO_DE_CHAVE_PIX_DO_GUIA = (tudo: string) =>
  tudo.replace(/\s+/g, " ").toLowerCase();

describe("T1 — o Início só afirma o que se sabe sobre o Pix", () => {
  const fatos = {
    estados: {
      marca: "feito",
      endereco: "feito",
      whatsapp: "feito",
      recebe: "feito",
      entrega: "feito",
      produto: "feito",
    },
    entregaPrefixo: null,
  } as any;

  function recebe(pixOk: boolean) {
    const passos = seisPassosDaLojaPronta({ ...fatos, pixOk });
    return passos.find((p) => p.chave === "recebe")!;
  }

  it("com as chaves salvas e o pagamento ligado: 'Chaves do Mercado Pago salvas' — sem 'Pix configurado' nem 'funcionando'", () => {
    const { rotuloFeito } = recebe(true);
    expect(rotuloFeito).toBe("Chaves do Mercado Pago salvas");
    expect(rotuloFeito).not.toMatch(/configurado|funcionando|pronto|ativo/i);
    expect(rotuloFeito).not.toMatch(/\bpix\b/i);
  });

  it("controle: sem Pix (só pagamento na entrega) o texto de antes continua igual", () => {
    expect(recebe(false).rotuloFeito).toBe(
      "Pagamento na entrega ativo — revise as opções",
    );
  });

  it("os outros textos do passo não mudaram", () => {
    const passo = recebe(true);
    expect(passo.rotulo).toBe("Como você recebe");
    expect(passo.rotuloPendente).toBe("Configurar como você recebe");
  });
});

describe("T2 — o guia e o prompt dizem a verdade sobre a chave Pix", () => {
  it("o passo 5 do guia: o teste não confere a chave Pix, e sem ela o Pix nem é gerado", () => {
    const texto = TEXTO_DE_CHAVE_PIX_DO_GUIA(PASSOS_DO_GUIA[4].descricao);
    expect(texto).toContain("chave pix");
    expect(texto).toMatch(/n[ãa]o gera o pix|nem (é|chega a ser) gerado/);
    expect(texto).not.toContain("para o dinheiro cair");
    expect(texto).not.toContain("não tem onde cair");
  });

  it("o prompt do agente: a mesma verdade, e a frase velha sumiu", () => {
    const texto = TEXTO_DE_CHAVE_PIX_DO_GUIA(PROMPT_PARA_AGENTE_MP);
    expect(texto).toContain("chave pix cadastrada");
    expect(texto).not.toContain("não tem onde cair");
    expect(texto).toMatch(/n[ãa]o (consegue )?gera(r)? o pix/);
  });

  it("o passo 5 continua com tudo o que tinha (as três chaves, o teste automático, a pausa)", () => {
    const d = PASSOS_DO_GUIA[4].descricao;
    expect(d).toContain("chave pública (Public Key)");
    expect(d).toContain('"Senha dos avisos (Chave de notificações)"');
    expect(d).toContain("não existe botão de ligar");
    expect(d).toContain('use "Pausar" nesta tela');
  });
});

describe("T3 — o passo a passo da chave Pix, perto do 'Testar conexão'", () => {
  let raiz: Root | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    invokeFalso.mockImplementation(async (_nome: string, { body }: any) => {
      if (body?.acao === "ler") return { data: leitura.valor, error: null };
      return { data: null, error: null };
    });
    leitura.valor = {
      configurado: true,
      public_key: "APP_USR-11111111-1111-4111-8111-111111111111",
      mascara_token: "••••9999",
      mascara_webhook: "••••7777",
      ultimo_teste: null,
      atualizado_em: new Date().toISOString(),
      pix_ligado: true,
      public_key_na_loja: true,
      faltando: [] as string[],
      pausado: false,
    };
  });

  afterEach(async () => {
    if (raiz) {
      const montada = raiz;
      await act(async () => {
        montada.unmount();
      });
      raiz = null;
    }
    document.body.innerHTML = "";
  });

  async function assentar() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }

  async function montarComChavesAbertas() {
    const hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const montada = raiz;
    await act(async () => {
      montada.render(<MercadoPagoSection />);
    });
    await assentar();
    const cabecalho = [
      ...document.body.querySelectorAll("button[aria-expanded]"),
    ].find((b) => b.textContent?.includes("Suas chaves"));
    if (!cabecalho) throw new Error('Expansor "Suas chaves" não está na tela.');
    if (cabecalho.getAttribute("aria-expanded") !== "true") {
      await act(async () => {
        (cabecalho as HTMLButtonElement).click();
      });
      await assentar();
    }
  }

  const bloco = () =>
    document.body.querySelector(
      "[data-conferir-chave-pix]",
    ) as HTMLElement | null;
  const botaoTestar = () =>
    [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Testar conexão"),
    ) as HTMLButtonElement;

  it("o bloco aparece com as chaves abertas, DEPOIS do botão 'Testar conexão'", async () => {
    await montarComChavesAbertas();
    const b = bloco();
    expect(b).not.toBeNull();
    const posicao = botaoTestar().compareDocumentPosition(b as Node);
    expect(posicao & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("diz que o teste não confere a chave Pix, que sem ela o Pix não é gerado, e dá os passos do app e do site, na ordem", async () => {
    await montarComChavesAbertas();
    const texto = (bloco()?.textContent ?? "").replace(/\s+/g, " ");
    expect(texto).toContain(CONFERIR_CHAVE_PIX.titulo);
    expect(texto).toMatch(/teste .*n[ãa]o (confere|sabe)/i);
    expect(texto).toMatch(/n[ãa]o gera o Pix/);
    const passos = [...(bloco()?.querySelectorAll("ol > li") ?? [])].map(
      (li) => li.textContent ?? "",
    );
    expect(passos).toHaveLength(CONFERIR_CHAVE_PIX.passos.length);
    expect(passos.length).toBeGreaterThanOrEqual(3);
    const dosPassos = passos.join(" | ");
    // Os caminhos da doc oficial do Mercado Pago (página 36543).
    expect(dosPassos).toContain('"Pix"');
    expect(dosPassos).toContain('"Chave Pix"');
    expect(dosPassos).toContain('"Cadastrar chave Pix"');
    expect(dosPassos.indexOf('"Pix"')).toBeLessThan(
      dosPassos.indexOf('"Chave Pix"'),
    );
    expect(dosPassos.indexOf('"Chave Pix"')).toBeLessThan(
      dosPassos.indexOf('"Cadastrar chave Pix"'),
    );
    // Para quem já tem a chave, não é tarefa.
    expect(texto).toMatch(/j[áa] tem uma chave Pix/);
  });

  it("fala a língua da loja: nenhum termo do glossário fora dos parênteses", async () => {
    await montarComChavesAbertas();
    const texto = (bloco()?.textContent ?? "").replace(/\([^()]*\)/g, "");
    expect(jargaoEm(texto)).toEqual([]);
    expect(texto).not.toMatch(/MP_|Supabase|\bflag\b|\bfrota\b|13253|API/i);
  });

  it("nenhum texto do bloco fica menor que 11px (mesma régua do painel)", async () => {
    await montarComChavesAbertas();
    for (const tamanho of [6, 7, 8, 9, 10]) {
      expect(bloco()?.innerHTML).not.toContain(`text-[${tamanho}`);
    }
  });

  it("o teste de conexão segue igual: o bloco é só texto (nenhuma chamada nova à edge) e o botão 'Testar conexão' continua lá", async () => {
    await montarComChavesAbertas();
    const chamadasDepoisDeMontar = invokeFalso.mock.calls.length;
    expect(botaoTestar()).toBeTruthy();
    expect(bloco()?.querySelectorAll("button, a, input").length).toBe(0);
    await assentar();
    expect(invokeFalso.mock.calls.length).toBe(chamadasDepoisDeMontar);
    // As únicas chamadas feitas até aqui são a leitura da ficha.
    for (const [, { body }] of invokeFalso.mock.calls as any[]) {
      expect(body?.acao).toBe("ler");
    }
  });
});
