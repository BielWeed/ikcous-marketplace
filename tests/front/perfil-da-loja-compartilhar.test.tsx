// @vitest-environment jsdom
//
// Pedido do Gabriel (Início, 27/09/2026): o cartão da loja tinha "Ver loja"
// (abre a vitrine) bem ao lado do botão Voltar do Perfil, que já leva para o
// mesmo lugar — dois botões, mesmo destino. Troca decidida: "Compartilhar",
// que manda o link da loja pelo Web Share API (celular) ou copia para a área
// de transferência (desktop, sem `navigator.share`). Mesmo casco de
// admin-page-header.test.tsx: createRoot + act, sem mockar hooks porque o
// componente é puro.
import { PerfilDaLoja } from "@/components/admin/inicio/PerfilDaLoja";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "sonner";

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos outros testes de componente deste projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function montar(ui: ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return container;
}

const props = {
  nome: "Loja do Gabriel",
  logoUrl: null,
  cidade: "Manaus",
  uf: "AM",
  responsavel: "Gabriel Dono",
};

describe("PerfilDaLoja — Compartilhar no lugar de Ver loja", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Reflect.deleteProperty(window.navigator, "share");
    Reflect.deleteProperty(window.navigator, "clipboard");
  });

  it("não existe mais link para a vitrine ('Ver loja' / href=\"/\")", () => {
    const tela = montar(<PerfilDaLoja {...props} />);
    expect(tela.querySelector('a[href="/"]')).toBeNull();
    expect(tela.textContent).not.toContain("Ver loja");

    const botao = tela.querySelector("button")!;
    expect(botao).not.toBeNull();
    expect(botao.getAttribute("aria-label")).toBe(
      "Compartilhar o link da loja",
    );
    const rotulo = botao.querySelector("span");
    expect(rotulo?.textContent?.trim()).toBe("Compartilhar");
    expect(rotulo?.classList.contains("sr-only")).toBe(false);
  });

  // jsdom não mede geometria: trava as classes que deixam a linha quebrar em
  // tela de 320px ou com a fonte ampliada (a medida foi feita no navegador).
  it("a linha quebra em tela estreita e o botão pode encolher até a largura do cartão", () => {
    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    const linha = botao.parentElement!;
    expect(linha.classList.contains("flex-wrap")).toBe(true);
    expect(botao.classList.contains("shrink-0")).toBe(false);
    expect(botao.classList.contains("max-w-full")).toBe(true);
    const nome = tela.querySelector("h3")!;
    // Logo e nome andam juntos: quem desce de linha é o botão.
    const grupo = nome.parentElement!.parentElement!;
    expect(grupo.parentElement).toBe(linha);
    expect(grupo.classList.contains("basis-40")).toBe(true);
  });

  it("com navigator.share, compartilha o nome e a URL de origem da loja", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "share", {
      value: share,
      configurable: true,
    });

    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    await act(async () => {
      botao.click();
      await Promise.resolve();
    });

    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Loja do Gabriel",
        url: `${window.location.origin}/`,
      }),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("sem navigator.share, copia o link e mostra o toast de sucesso", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    await act(async () => {
      botao.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/`);
    expect(toast.success).toHaveBeenCalledWith("Link da loja copiado");
    expect(tela.querySelector('[role="status"]')?.textContent).toContain(
      "Endereço da loja copiado",
    );
    expect(tela.textContent).toContain(
      "O menu de compartilhar não abriu, então copiamos o endereço. Cole no WhatsApp ou na bio do Instagram.",
    );
    expect(tela.querySelector("[data-endereco-da-loja]")?.textContent).toBe(
      `${window.location.origin}/`,
    );
    expect(tela.textContent).not.toContain("indisponível");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("cancelamento do share (AbortError) não mostra toast de erro", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("cancelado", "AbortError"));
    Object.defineProperty(window.navigator, "share", {
      value: share,
      configurable: true,
    });

    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    await act(async () => {
      botao.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  // O menu do aparelho pode falhar por outro motivo (sem permissão, sem app
  // para compartilhar). Aí a lojista não fica sem saída: cai na cópia do
  // link, o mesmo caminho de quem não tem menu (como na vitrine, em
  // ProductView).
  it("erro de share que NÃO é AbortError cai na cópia do link, sem toast de erro", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("sem permissão", "NotAllowedError"));
    Object.defineProperty(window.navigator, "share", {
      value: share,
      configurable: true,
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    await act(async () => {
      botao.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/`);
    expect(toast.success).toHaveBeenCalledWith("Link da loja copiado");
    expect(tela.querySelector('[role="status"]')?.textContent).toContain(
      "Endereço da loja copiado",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  // Controle do caso acima: se a cópia TAMBÉM falha, o aviso de erro aparece
  // (só comemora quando DEU CERTO).
  it("share falha e a cópia também falha: mostra o toast de erro e o endereço para copiar à mão", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("sem permissão", "NotAllowedError"));
    Object.defineProperty(window.navigator, "share", {
      value: share,
      configurable: true,
    });
    const writeText = vi.fn().mockRejectedValue(new Error("bloqueado"));
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    await act(async () => {
      botao.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(toast.error).toHaveBeenCalledWith(
      "Não foi possível compartilhar agora",
    );
    expect(toast.success).not.toHaveBeenCalled();
    const aviso = tela.querySelector('[role="status"]');
    expect(aviso?.textContent).toContain("Não deu para copiar sozinho");
    expect(aviso?.textContent).toContain(
      "Toque e segure o endereço abaixo para copiar.",
    );
    expect(aviso?.textContent).not.toContain("Endereço da loja copiado");
    expect(tela.querySelector("[data-endereco-da-loja]")?.textContent).toBe(
      `${window.location.origin}/`,
    );
  });

  it("cancelamento do share (AbortError) não tenta copiar", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("cancelado", "AbortError"));
    Object.defineProperty(window.navigator, "share", {
      value: share,
      configurable: true,
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const tela = montar(<PerfilDaLoja {...props} />);
    const botao = tela.querySelector("button")!;
    await act(async () => {
      botao.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(writeText).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
