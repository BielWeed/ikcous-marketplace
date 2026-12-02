// @vitest-environment jsdom
//
// Central de Fornecedores: "Novo fornecedor", digita o nome e toca no X (ou
// fora, ou Esc). A pergunta "Descartar o que você escreveu?" abria ATRÁS da
// folha: a folha mora em z-[100] (FolhaDoPainel) e a pergunta vinha no z-50
// padrão do AlertDialog. O foco ficava preso na pergunta invisível e nada
// respondia ao toque; no celular (sem Esc) só recarregando, perdendo o texto.
//
// O mesmo com o Voltar do aparelho: a folha não tinha entrada no histórico e a
// guarda do App ("Alterações Não Salvas", também z-50) abria por trás dela.
// Agora a folha usa `useVoltarFechaAFolha` com `antesDaGuarda` (o App entrega o
// Voltar à folha antes da guarda) e as duas perguntas sobem para o z-[130].
//
// jsdom não empilha camadas: aqui se prova o COMPORTAMENTO (quem pergunta, quem
// fecha, o histórico) e a classe de camada. Quem recebe o toque se mede em
// navegador real (`document.elementFromPoint`).
//
// "App" simulado como o de verdade (App.tsx, handlePopState): registrado ANTES
// da folha, primeiro pergunta às folhas `antesDaGuarda`; com a tela suja abre o
// aviso dele; senão segue a URL. Fixtures inventadas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import type { DadosDoFornecedor, Fornecedor } from "@/lib/fornecedores";

const criar = vi.fn();

vi.mock("@/hooks/useFornecedores", () => {
  class ErroDosFornecedores extends Error {}
  return {
    ErroDosFornecedores,
    mensagemDeErroDosFornecedores: () =>
      "Não deu certo agora. Tente de novo em instantes.",
    useFornecedores: () => ({
      fornecedores: [] as Fornecedor[],
      carregando: false,
      erro: null,
      recarregar: vi.fn(),
      criar,
      editar: vi.fn(),
      favoritar: vi.fn(),
      excluir: vi.fn(),
    }),
  };
});
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/uuid-v4", () => ({
  gerarUuidV4: () => "00000000-0000-4000-8000-000000000001",
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

/** O degrau de camada declarado na classe (`z-50`, `z-[130]`). */
function camada(el: Element | null): number {
  const classe = el?.getAttribute("class") ?? "";
  const achado = /(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/.exec(classe);
  if (!achado) throw new Error(`sem z-index na classe: ${classe}`);
  return Number(achado[1] ?? achado[2]);
}

describe("Fornecedores — a pergunta de descarte fica NA FRENTE da folha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let sujo: boolean;
  let avisosDoApp: number;
  let navegacoesDoApp: string[];
  let ouvinteDoApp: ((e: PopStateEvent) => void) | null;

  const tela = () =>
    `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

  beforeEach(() => {
    vi.clearAllMocks();
    criar.mockImplementation(async (id: string, d: DadosDoFornecedor) => ({
      id,
      ...d,
    }));
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    globalThis.history.replaceState({ view: "home" }, "", "/");
    globalThis.history.pushState(
      { view: "admin-fornecedores" },
      "",
      "/admin-fornecedores",
    );
    sujo = false;
    avisosDoApp = 0;
    navegacoesDoApp = [];
    let mostrada = tela();
    ouvinteDoApp = (e: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(e)) return;
      if (sujo) {
        avisosDoApp += 1;
        return;
      }
      const alvo = tela();
      if (alvo === mostrada) return;
      mostrada = alvo;
      navegacoesDoApp.push(alvo);
    };
    // Captura e ANTES da folha: no jsdom é o que põe o App primeiro, como no
    // navegador de verdade.
    globalThis.addEventListener("popstate", ouvinteDoApp, true);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    if (ouvinteDoApp) {
      globalThis.removeEventListener("popstate", ouvinteDoApp, true);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const botao = (rotulo: string) =>
    [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) =>
        (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === rotulo,
    );
  const clicar = async (el: Element | undefined, ms = 0) => {
    expect(el).toBeDefined();
    await act(async () => {
      (el as HTMLElement).click();
      await esperar(ms);
    });
  };
  const folha = () => document.body.querySelector('[role="dialog"]');
  const pergunta = () => document.body.querySelector('[role="alertdialog"]');
  const campoNome = () => {
    const label = [...document.body.querySelectorAll("label")].find((l) =>
      /Nome do fornecedor/.test(l.textContent ?? ""),
    );
    const id = label?.getAttribute("for");
    return (id ? document.getElementById(id) : null) as HTMLInputElement | null;
  };

  async function abrirFolha(texto = "") {
    const { AdminFornecedoresView } = await import(
      "@/views/admin/AdminFornecedoresView"
    );
    await act(async () => {
      raiz.render(
        <AdminFornecedoresView
          onNavigate={vi.fn()}
          active
          onSetDirty={(valor: boolean) => {
            sujo = valor;
          }}
        />,
      );
      await esperar();
    });
    await clicar(botao("Novo fornecedor"));
    if (texto) {
      await act(async () => {
        const el = campoNome() as HTMLInputElement;
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set?.call(el, texto);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await esperar();
      });
    }
  }
  async function apertarVoltar() {
    await act(async () => {
      globalThis.history.back();
      await esperar(60);
    });
  }

  it("tocar no X com texto: a pergunta e o véu dela ficam numa camada ACIMA da folha", async () => {
    await abrirFolha("Atacado Fixture");
    await clicar(botao("Fechar"));

    expect(pergunta()?.textContent).toContain("Descartar o que você escreveu?");
    const veu = document.body.querySelector(
      '[data-slot="alert-dialog-overlay"]',
    );
    expect(camada(pergunta())).toBeGreaterThan(camada(folha()));
    expect(camada(veu)).toBeGreaterThan(camada(folha()));
  });

  it("aberta, a folha ganha UMA entrada no histórico, na mesma tela", async () => {
    const antes = globalThis.history.length;
    await abrirFolha();

    expect(folha()).not.toBeNull();
    expect(globalThis.history.length).toBe(antes + 1);
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
    expect(globalThis.location.pathname).toBe("/admin-fornecedores");
  });

  it("sem texto, o Voltar fecha SÓ a folha: a tela de Fornecedores fica", async () => {
    await abrirFolha();
    await apertarVoltar();

    expect(folha()).toBeNull();
    expect(pergunta()).toBeNull();
    expect(navegacoesDoApp).toEqual([]);
    expect(avisosDoApp).toBe(0);
    expect(globalThis.location.pathname).toBe("/admin-fornecedores");
    expect(globalThis.history.state?.view).toBe("admin-fornecedores");
  });

  it("com texto, o Voltar faz a pergunta da folha (uma só) e não o aviso do App; o texto fica", async () => {
    await abrirFolha("Atacado Fixture");
    expect(sujo).toBe(true);
    await apertarVoltar();

    expect(avisosDoApp).toBe(0);
    expect(navegacoesDoApp).toEqual([]);
    expect(document.body.querySelectorAll('[role="alertdialog"]')).toHaveLength(
      1,
    );
    expect(pergunta()?.textContent).toContain("Descartar o que você escreveu?");
    expect(campoNome()?.value).toBe("Atacado Fixture");
    // A entrada voltou: o próximo Voltar também encontra a folha.
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
  });

  it("com a pergunta na tela, o Voltar vale 'continuar editando'; Descartar fecha e devolve a entrada", async () => {
    await abrirFolha("Atacado Fixture");
    await apertarVoltar();
    expect(pergunta()).not.toBeNull();

    await apertarVoltar();
    expect(pergunta()).toBeNull();
    expect(campoNome()?.value).toBe("Atacado Fixture");
    expect(avisosDoApp).toBe(0);
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();
    await clicar(botao("Descartar"), 200);
    expect(folha()).toBeNull();
    expect(sujo).toBe(false);
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
    expect(navegacoesDoApp).toEqual([]);
    expect(avisosDoApp).toBe(0);

    // O Voltar seguinte já é do roteador: sai da tela de Fornecedores.
    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["home|/"]);
  });

  it("o aviso global 'Alterações Não Salvas' do App fica acima de qualquer folha do painel", () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho fixo do App, montado só com process.cwd() e literal.
    const app = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");
    // O título do aviso (a última menção: as de cima são comentários).
    const titulo = app.lastIndexOf('"Alterações Não Salvas"');
    const inicio = app.lastIndexOf("<AlertDialogContent", titulo);
    expect(inicio).toBeGreaterThan(-1);
    expect(titulo - inicio).toBeLessThan(800);
    const abertura = app.slice(inicio, app.indexOf(">", inicio) + 1);
    expect(abertura).toContain('overlayClassName="z-[130]"');
    expect(abertura).toMatch(/className="[^"]*\bz-\[130\]/);
  });
});
