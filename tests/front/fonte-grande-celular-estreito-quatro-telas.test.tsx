// @vitest-environment jsdom
//
// Celular estreito (320-360 px) e fonte ampliada (130%-200%):
// 1. Barra fixa do cadastro de produto (formulario-produto.css)
// 2. AlertDialog acima da barra fixa e botões que quebram linha
// 3. Topo do cartão de "Meus pedidos" (src/index.css + OrderList.tsx)
// 4. Barra fixa de ações da ficha do pedido (pedidos-desktop.css)
import { readFileSync } from "node:fs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import postcss, { type AtRule } from "postcss";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function coletarDeclaracoes(
  blocos: AtRule[],
  seletorAlvo: string,
): Map<string, string> {
  const decls = new Map<string, string>();
  for (const bloco of blocos) {
    bloco.walkRules((regra) => {
      if (regra.selectors.some((s) => s.trim() === seletorAlvo)) {
        regra.walkDecls((decl) => {
          decls.set(decl.prop, decl.value);
        });
      }
    });
  }
  return decls;
}

function mediasDoArquivo(
  css: string,
  arquivo: string,
  params: string,
): AtRule[] {
  const raiz = postcss.parse(css, { from: arquivo });
  const achados: AtRule[] = [];
  raiz.walkAtRules("media", (regra) => {
    if (regra.params.trim() === params) achados.push(regra);
  });
  expect(
    achados.length,
    `${arquivo} precisa de @media ${params}`,
  ).toBeGreaterThan(0);
  return achados;
}

describe("1. Cadastro de produto: barra fixa inferior quebra texto e empilha sem sobrepor", () => {
  const css = readFileSync(
    "src/components/admin/products/formulario-produto.css",
    "utf8",
  );
  const tsx = readFileSync("src/views/admin/AdminProductFormView.tsx", "utf8");

  it("restringe as regras de quebra e empilhamento ao celular (< 1024px)", () => {
    const medias = mediasDoArquivo(
      css,
      "src/components/admin/products/formulario-produto.css",
      "(width < 1024px)",
    );

    const acoes = coletarDeclaracoes(medias, ".produto-acoes");
    expect(acoes.get("container")).toBe("produto-acoes / inline-size");

    for (const seletor of [
      ".produto-acoes .produto-salvar",
      ".produto-acoes .produto-prever",
    ]) {
      const decls = coletarDeclaracoes(medias, seletor);
      expect(decls.get("height"), seletor).toBe("auto");
      expect(decls.get("max-width"), seletor).toBe("100%");
      expect(decls.get("white-space"), seletor).toBe("normal");
      expect(decls.get("overflow-wrap"), seletor).toBe("anywhere");
    }

    const icone = coletarDeclaracoes(
      medias,
      ".produto-acoes .produto-salvar > svg",
    );
    expect(icone.get("flex-shrink")).toBe("0");

    const containers: AtRule[] = [];
    for (const media of medias) {
      media.walkAtRules("container", (regra) => {
        if (regra.params.trim() === "produto-acoes (width < 17.5rem)") {
          containers.push(regra);
        }
      });
    }
    expect(containers).toHaveLength(1);
    const grade = coletarDeclaracoes(
      containers,
      ".produto-acoes [data-produto-acoes-botoes]",
    );
    expect(grade.get("grid-template-columns")).toBe("minmax(0, 1fr)");
  });

  it("os seletores casam com os marcadores reais da barra de ações no JSX", () => {
    expect(tsx).toContain("produto-acoes ");
    expect(tsx).toContain('data-produto-acoes-botoes=""');
    expect(tsx).toContain("produto-salvar ");
    expect(tsx).toContain("produto-prever ");
  });
});

describe("2. AlertDialog: fica acima da barra fixa e botões quebram linha sem estourar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  it("véu e conteúdo usam z-[130] e botões quebram texto com altura automática", async () => {
    await act(async () => {
      raiz.render(
        <AlertDialog open onOpenChange={() => {}}>
          <AlertDialogContent className="max-w-md rounded-3xl border border-admin-border bg-zinc-950">
            <AlertDialogHeader>
              <AlertDialogTitle>
                Recebeu os R$ 100,00 deste pedido?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Confirme antes de finalizar.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="mt-4 gap-2 sm:flex-wrap">
              <AlertDialogCancel className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400">
                Voltar
              </AlertDialogCancel>
              <AlertDialogAction className="min-h-11 rounded-xl border border-solid border-admin-border bg-white/5 px-4 py-2 text-xs font-bold text-zinc-400">
                Finalizar sem registrar recebimento
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>,
      );
    });

    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-overlay"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-content"]',
    );
    expect(overlay).not.toBeNull();
    expect(content).not.toBeNull();

    const classesOverlay = (overlay?.className ?? "").split(/\s+/);
    const classesContent = (content?.className ?? "").split(/\s+/);
    expect(classesOverlay).toContain("z-[130]");
    expect(classesContent).toContain("z-[130]");
    expect(classesOverlay).not.toContain("z-50");
    expect(classesContent).not.toContain("z-50");

    const botoes = [...(content?.querySelectorAll("button") ?? [])];
    expect(botoes).toHaveLength(2);
    for (const botao of botoes) {
      const classes = botao.className.split(/\s+/);
      expect(classes, botao.textContent ?? "").toContain("h-auto");
      expect(classes, botao.textContent ?? "").toContain("min-h-11");
      expect(classes, botao.textContent ?? "").toContain("min-w-0");
      expect(classes, botao.textContent ?? "").toContain("max-w-full");
      expect(classes, botao.textContent ?? "").toContain("whitespace-normal");
      expect(classes, botao.textContent ?? "").toContain(
        "[overflow-wrap:anywhere]",
      );
      expect(classes, botao.textContent ?? "").not.toContain(
        "whitespace-nowrap",
      );
      expect(classes, botao.textContent ?? "").not.toContain("h-9");
    }
  });

  it("permite sobrescrever a camada quando o chamador pede degrau maior", async () => {
    await act(async () => {
      raiz.render(
        <AlertDialog open onOpenChange={() => {}}>
          <AlertDialogContent overlayClassName="z-[150]" className="z-[150]">
            <AlertDialogTitle>Aviso</AlertDialogTitle>
            <AlertDialogDescription>Camada customizada.</AlertDialogDescription>
          </AlertDialogContent>
        </AlertDialog>,
      );
    });

    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-overlay"]',
    );
    const content = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-content"]',
    );
    expect((overlay?.className ?? "").split(/\s+/)).toContain("z-[150]");
    expect((content?.className ?? "").split(/\s+/)).toContain("z-[150]");
    expect((overlay?.className ?? "").split(/\s+/)).not.toContain("z-[130]");
    expect((content?.className ?? "").split(/\s+/)).not.toContain("z-[130]");
  });
});

describe("3. Meus pedidos: topo do cartão quebra em duas linhas no celular sem cortar o total", () => {
  const css = readFileSync("src/index.css", "utf8");
  const tsx = readFileSync("src/components/ui/custom/OrderList.tsx", "utf8");

  it("aplica flex-wrap e reserva largura mínima do bloco foto+título só abaixo de 1024px", () => {
    const medias = mediasDoArquivo(css, "src/index.css", "(width < 1024px)");

    const compra = coletarDeclaracoes(medias, "[data-pedidos-cartao-compra]");
    expect(compra.get("flex-wrap")).toBe("wrap");

    const titulo = coletarDeclaracoes(
      medias,
      "[data-pedidos-cartao-compra] > .contents",
    );
    expect(titulo.get("display")).toBe("flex");
    expect(titulo.get("min-width")).toBe("min(100%, 9.5rem)");
    expect(titulo.get("flex")).toBe("1 1 0%");
    expect(titulo.get("align-items")).toBe("flex-start");
    expect(titulo.get("gap")).toBe("0.75rem");

    const total = coletarDeclaracoes(
      medias,
      "[data-pedidos-cartao-compra] > :last-child",
    );
    expect(total.get("min-width")).toBe("0");
    expect(total.get("max-width")).toBe("100%");
    expect(total.get("margin-left")).toBe("auto");
    expect(total.get("overflow-wrap")).toBe("anywhere");
  });

  it("casa com o atributo e o wrapper contents reais de OrderList", () => {
    expect(tsx).toContain('data-pedidos-cartao-compra=""');
    expect(tsx).toContain(': "contents"');
  });
});

describe("4. Ficha do pedido: barra fixa empilha e cresce em altura no celular", () => {
  const css = readFileSync("src/views/admin/pedidos-desktop.css", "utf8");
  const tsx = readFileSync(
    "src/components/admin/orders/OrderDetail.tsx",
    "utf8",
  );

  it("libera quebra de linha e altura automática nos botões abaixo de 1024px", () => {
    const medias = mediasDoArquivo(
      css,
      "src/views/admin/pedidos-desktop.css",
      "(width < 1024px)",
    );

    const linha = coletarDeclaracoes(
      medias,
      "[data-pedidos-acoes-ficha] > div",
    );
    expect(linha.get("flex-wrap")).toBe("wrap");

    const botoes = coletarDeclaracoes(
      medias,
      "[data-pedidos-acoes-ficha] button",
    );
    expect(botoes.get("height")).toBe("auto");
    expect(botoes.get("min-height")).toBe("2.75rem");
    expect(botoes.get("max-width")).toBe("100%");
    expect(botoes.get("padding-block")).toBe("0.5rem");
    expect(botoes.get("white-space")).toBe("normal");
    expect(botoes.get("overflow-wrap")).toBe("anywhere");

    const principal = coletarDeclaracoes(
      medias,
      "[data-pedidos-acoes-ficha] button.flex-1",
    );
    expect(principal.get("min-width")).toBe("min(100%, 10.5rem)");
  });

  it("casa com a barra e o botão principal flex-1 reais de OrderDetail", () => {
    expect(tsx).toContain('data-pedidos-acoes-ficha=""');
    expect(tsx).toContain(
      "flex h-11 min-w-0 flex-1 items-center justify-center",
    );
  });
});
