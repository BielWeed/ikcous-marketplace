// @vitest-environment jsdom
//
// A folha real de cada transportadora preserva o rascunho e o foco ao fechar.
// Inclui o caminho pelas três etapas com os controles de frete do formulário.
// Tokens e e-mails abaixo são FICTÍCIOS.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, descartarCache } = vi.hoisted(() => ({
  invoke: vi.fn(),
  descartarCache: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => Promise.resolve({ data: [], error: null }),
    }),
    functions: {
      invoke: (...args: unknown[]) => invoke(...(args as [any, any])),
    },
  },
}));

vi.mock("@/lib/revisao-do-frete", () => ({
  descartarCacheDeFreteDoNavegador: () => descartarCache(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// Configuração fictícia; nenhum segredo é devolvido.
const RESPOSTA_MISTA = {
  success: true,
  modo: "multi",
  ligados: ["melhor_envio"],
  provedores: {
    melhor_envio: {
      tem_chave: true,
      sandbox: false,
      servicos: null,
      contato_email: "tecnico@loja-ficticia.com.br",
    },
    superfrete: {
      tem_chave: true,
      sandbox: false,
      servicos: null,
      contato_email: "",
    },
    frenet: { tem_chave: false, sandbox: false, servicos: null },
  },
};

describe("Transportadoras — lista e folha por cima, sem duplicar o formulário", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    invoke.mockImplementation(async (_: string, opcoes: any) => ({
      data:
        opcoes.body.action === "ler_configuracao_frete"
          ? RESPOSTA_MISTA
          : { success: true },
    }));
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });
  async function abrir() {
    const { TransportadorasSection } = await import(
      "@/components/admin/settings/TransportadorasCard"
    );
    await act(async () => raiz.render(<TransportadorasSection />));
  }
  function nome(provedor: string) {
    return hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="${provedor}"]`,
    )!;
  }
  function folha() {
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
  }
  async function clicar(b: HTMLElement) {
    expect(b).toBeTruthy();
    await act(async () => b.click());
  }
  async function fechar() {
    await clicar(
      folha().querySelector<HTMLButtonElement>('[aria-label="Fechar"]')!,
    );
    await act(async () => {
      await esperarMicrotarefas();
    });
  }
  async function digitar(valor: string) {
    const input = folha().querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, valor);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  it("configurada nasce como linha, sem campo de segredo fora da folha", async () => {
    await abrir();
    expect(nome("Melhor Envio").getAttribute("aria-expanded")).toBe("false");
    expect(nome("Melhor Envio").textContent).toContain("Ligada");
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });
  it("sem chave a linha informa como conectar, mas não abre uma folha sozinha", async () => {
    await abrir();
    expect(nome("Frenet").textContent).toContain(
      "Sem chave — toque para conectar",
    );
    expect(folha()).toBeNull();
  });
  it("e-mail incompleto aparece na linha e impede ligar a SuperFrete", async () => {
    await abrir();
    expect(nome("SuperFrete").textContent).toContain(
      "Falta o e-mail de contato",
    );
    expect(
      hospedeiro.querySelector<HTMLButtonElement>(
        '[aria-label="Ligar SuperFrete"]',
      )?.disabled,
    ).toBe(true);
  });
  it("ao mudar para teste, pede a chave desse ambiente antes de testar ou salvar", async () => {
    await abrir();
    await clicar(nome("SuperFrete"));
    const modo = folha().querySelector<HTMLButtonElement>(
      '[aria-label="Modo de teste — SuperFrete"]',
    )!;
    await clicar(modo);
    expect(folha().querySelector("a")?.getAttribute("href")).toBe(
      "https://sandbox.superfrete.com/#/integrations",
    );
    const botoes = [...folha().querySelectorAll<HTMLButtonElement>("button")];
    const testar = botoes.find(
      (botao) => botao.textContent?.trim() === "Testar",
    )!;
    const salvar = botoes.find(
      (botao) => botao.textContent?.trim() === "Salvar transportadora",
    )!;
    expect(folha().textContent).toContain("A chave salva é de produção.");
    await clicar(botaoVisivel("Continuar para o teste"));
    expect(
      folha().querySelector("[data-etapa-guia]:not([hidden])")?.textContent,
    ).toContain("Preencha um e-mail de contato válido");
    expect(testar.disabled).toBe(true);
    await clicar(testar);
    await clicar(botaoVisivel("Continuar para os serviços"));
    expect(salvar.disabled).toBe(true);
    await clicar(salvar);
    await clicar(botaoVisivel("Voltar"));
    await clicar(botaoVisivel("Voltar"));
    expect(
      invoke.mock.calls.every(
        ([, opcoes]) => opcoes.body.action === "ler_configuracao_frete",
      ),
    ).toBe(true);
    await digitar("chave-teste-ficticia");
    expect(testar.disabled).toBe(false);
    expect(salvar.disabled).toBe(false);
    const servicos = botoes.find((botao) =>
      botao.textContent?.includes("Ver serviços da conta"),
    )!;
    expect(servicos.disabled).toBe(true);

    await clicar(modo);
    expect(
      folha().querySelector<HTMLInputElement>('input[type="password"]')?.value,
    ).toBe("chave-teste-ficticia");
    expect(folha().textContent).toContain("A chave digitada é de teste.");
    await digitar("chave-teste-ficticia ");
    expect(folha().textContent).toContain("A chave digitada é de teste.");
    expect(testar.disabled).toBe(true);
    expect(salvar.disabled).toBe(true);
    expect(servicos.disabled).toBe(true);
    await clicar(testar);
    await clicar(salvar);
    await clicar(servicos);
    expect(
      invoke.mock.calls.every(
        ([, opcoes]) => opcoes.body.action === "ler_configuracao_frete",
      ),
    ).toBe(true);
    await clicar(modo);
    expect(testar.disabled).toBe(false);
    expect(salvar.disabled).toBe(false);
  });

  it("recarrega o modo salvo e preserva a chave digitada quando outra aba muda o ambiente", async () => {
    await abrir();
    await clicar(nome("SuperFrete"));
    await digitar("chave-producao-ficticia");
    const consultar = () =>
      [...folha().querySelectorAll<HTMLButtonElement>("button")].find((botao) =>
        /Ver serviços da conta|Atualizar lista/.test(botao.textContent ?? ""),
      )!;
    invoke.mockResolvedValueOnce({
      data: {
        success: true,
        servicos: [{ codigo: "1", transportadora: "Correios", servico: "PAC" }],
      },
    });
    await clicar(consultar());
    await clicar(
      folha().querySelector<HTMLInputElement>('input[type="checkbox"]')!,
    );
    const alterada = {
      ...RESPOSTA_MISTA,
      provedores: {
        ...RESPOSTA_MISTA.provedores,
        superfrete: { ...RESPOSTA_MISTA.provedores.superfrete, sandbox: true },
      },
    };
    invoke.mockImplementation(async (_: string, opcoes: any) => ({
      data:
        opcoes.body.action === "list_services"
          ? {
              success: false,
              motivo: "ambiente_alterado",
              error: "O ambiente mudou em outra aba.",
            }
          : alterada,
    }));

    const listar = consultar();
    await clicar(listar);
    expect(invoke.mock.calls.at(-2)?.[1].body).toMatchObject({
      action: "list_services",
      provider: "superfrete",
      sandboxEsperado: false,
    });
    expect(invoke.mock.calls.at(-1)?.[1].body.action).toBe(
      "ler_configuracao_frete",
    );
    expect(
      folha()
        .querySelector('[aria-label="Modo de teste — SuperFrete"]')
        ?.getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      folha().querySelector<HTMLInputElement>('input[type="password"]')?.value,
    ).toBe("chave-producao-ficticia");
    expect(folha().textContent).toContain("A chave digitada é de produção.");
    expect(listar.disabled).toBe(true);
    expect(folha().querySelector('input[type="checkbox"]')).toBeNull();
    await digitar("chave-teste-ficticia");
    const email = folha().querySelector<HTMLInputElement>(
      'input[type="email"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(email, "contato@exemplo.com");
      email.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const salvar = [
      ...folha().querySelectorAll<HTMLButtonElement>("button"),
    ].find((botao) => botao.textContent?.trim() === "Salvar transportadora")!;
    await clicar(salvar);
    const pedido = invoke.mock.calls.find(
      ([, o]) => o.body.action === "save_credentials",
    )?.[1].body;
    expect(pedido).toMatchObject({ provider: "superfrete", sandbox: true });
    expect(pedido).not.toHaveProperty("servicos");
  });

  it("nome abre a folha nomeada; fechar desmonta o formulário e devolve foco", async () => {
    await abrir();
    nome("Melhor Envio").focus();
    await clicar(nome("Melhor Envio"));
    expect(folha().textContent).toContain("Melhor Envio");
    expect(nome("Melhor Envio").getAttribute("aria-expanded")).toBe("true");
    await fechar();
    expect(folha()).toBeNull();
    expect(nome("Melhor Envio").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(nome("Melhor Envio"));
  });
  it("alvo do nome é botão de 44px com indicação de foco", async () => {
    await abrir();
    expect(nome("Melhor Envio").tagName).toBe("BUTTON");
    expect(nome("Melhor Envio").className).toContain("min-h-11");
    expect(nome("Melhor Envio").className).toContain("focus-visible:ring");
    await clicar(nome("Melhor Envio"));
    expect(folha()).toBeTruthy();
  });
  it("rascunho sobrevive ao fechar e trocar de transportadora sem nova leitura", async () => {
    await abrir();
    await clicar(nome("Melhor Envio"));
    await digitar("chave-ficticia-pendente");
    await fechar();
    await clicar(nome("Frenet"));
    expect(
      folha().querySelector<HTMLInputElement>('input[type="password"]')?.value,
    ).toBe("");
    await fechar();
    await clicar(nome("Melhor Envio"));
    expect(
      folha().querySelector<HTMLInputElement>('input[type="password"]')?.value,
    ).toBe("chave-ficticia-pendente");
    expect(
      invoke.mock.calls.filter(
        (c) => c[1].body.action === "ler_configuracao_frete",
      ),
    ).toHaveLength(1);
  });
  function botaoVisivel(texto: string) {
    return [...folha().querySelectorAll<HTMLButtonElement>("button")].find(
      (botao) =>
        !botao.closest("[hidden]") && botao.textContent?.trim() === texto,
    )!;
  }

  it.each(["Melhor Envio", "SuperFrete", "Frenet"])(
    "abre a folha de %s diretamente com a chave no primeiro passo",
    async (provedor) => {
      await abrir();
      await clicar(nome(provedor));

      const passo = folha().querySelector("[data-etapa-guia]:not([hidden])");
      expect(passo?.querySelector('input[type="password"]')).toBeTruthy();
      expect(passo?.querySelector("ol li")).toBeTruthy();
      expect(passo?.querySelector('input[type="email"]') !== null).toBe(
        provedor !== "Frenet",
      );
      const link = passo?.querySelector<HTMLAnchorElement>("a");
      expect(link?.target).toBe("_blank");
      expect(link?.rel).toBe("noopener noreferrer");
      expect(link?.href).toMatch(/^https:/);
      expect(botaoVisivel("Como pegar a chave")).toBeUndefined();
      expect(botaoVisivel("Testar")).toBeUndefined();
      expect(botaoVisivel("Salvar transportadora")).toBeUndefined();
    },
  );

  it("testa a cotação, verifica os serviços selecionados e salva pela própria folha", async () => {
    invoke.mockImplementation(async (_: string, { body }: any) => {
      if (body.action === "ler_configuracao_frete")
        return { data: RESPOSTA_MISTA };
      if (body.action === "list_services") {
        return {
          data: {
            success: true,
            servicos: [
              { codigo: "PAC", transportadora: "Correios", servico: "PAC" },
            ],
          },
        };
      }
      if (body.action === "test_credentials" && body.servicos) {
        return {
          data: {
            success: true,
            servicosTestados: [{ codigo: "JTE_INT", ok: true }],
          },
        };
      }
      return { data: { success: true } };
    });
    await abrir();
    await clicar(nome("Frenet"));
    await digitar("chave-frenet-ficticia");
    await clicar(botaoVisivel("Continuar para o teste"));

    const cotacao = folha().querySelector("[data-etapa-guia]:not([hidden])");
    expect(cotacao?.querySelector('input[type="password"]')).toBeNull();
    await clicar(botaoVisivel("Testar"));
    expect(cotacao?.textContent).toContain("Credenciais válidas e conectadas!");
    expect(invoke.mock.calls.at(-1)?.[1].body).toMatchObject({
      action: "test_credentials",
      provider: "frenet",
      credentials: { token: "chave-frenet-ficticia" },
    });

    await clicar(botaoVisivel("Voltar"));
    expect(
      folha().querySelector<HTMLInputElement>(
        '[data-etapa-guia]:not([hidden]) input[type="password"]',
      )?.value,
    ).toBe("chave-frenet-ficticia");
    await clicar(botaoVisivel("Continuar para o teste"));
    await clicar(botaoVisivel("Continuar para os serviços"));
    await clicar(botaoVisivel("Ver serviços da conta"));
    const servicos = folha().querySelector("[data-etapa-guia]:not([hidden])");
    const jt = [...servicos!.querySelectorAll("label")].find((lista) =>
      lista.textContent?.includes("J&T Express"),
    );
    await clicar(
      jt!.querySelector<HTMLInputElement>('input[type="checkbox"]')!,
    );
    await clicar(botaoVisivel("Testar serviços"));
    expect(servicos?.textContent).toContain("cotou certo");
    expect(invoke.mock.calls.at(-1)?.[1].body).toMatchObject({
      action: "test_credentials",
      servicos: ["JTE_INT"],
    });

    await clicar(botaoVisivel("Salvar transportadora"));
    const pedido = invoke.mock.calls.find(
      ([, opcoes]) => opcoes.body.action === "save_credentials",
    )?.[1].body;
    expect(pedido).toMatchObject({
      provider: "frenet",
      token: "chave-frenet-ficticia",
      servicos: ["JTE_INT"],
    });
  });

  it("reinicia o guia ao reabrir e mantém a chave digitada", async () => {
    await abrir();
    await clicar(nome("Melhor Envio"));
    await digitar("chave-ficticia-pendente");
    await clicar(botaoVisivel("Continuar para o teste"));
    await clicar(botaoVisivel("Continuar para os serviços"));
    await fechar();
    await clicar(nome("SuperFrete"));
    expect(botaoVisivel("Continuar para o teste")).toBeTruthy();
    await fechar();
    await clicar(nome("Melhor Envio"));
    expect(botaoVisivel("Continuar para o teste")).toBeTruthy();
    expect(
      folha().querySelector<HTMLInputElement>(
        '[data-etapa-guia]:not([hidden]) input[type="password"]',
      )?.value,
    ).toBe("chave-ficticia-pendente");
  });
  it("nenhuma das três folhas revela a chave salva", async () => {
    await abrir();
    for (const provedor of ["Melhor Envio", "SuperFrete", "Frenet"]) {
      await clicar(nome(provedor));
      expect(
        folha().querySelector<HTMLInputElement>('input[type="password"]')
          ?.value,
      ).toBe("");
      if (provedor !== "Frenet")
        expect(folha().textContent).toContain(
          "Chave salva. Por segurança ela não aparece aqui",
        );
      await fechar();
    }
  });
});
