// @vitest-environment jsdom
//
// Regressões do cartão AvisoWhatsappGoogle após login com Google na 1ª visita:
// 1. No carrinho no celular, ficava em `bottom-20 z-50` atrás da barra
//    "Finalizar compra" (`CartFooterSummary`, `z-[110]` sobre `.bottom-docked-navigation`),
//    tampando os botões "Salvar" e "Agora não".
// 2. Como mora em AuthProvider (acima do roteador AppContent), não reagia a
//    mudanças de rota após montado e continuava aberto ao entrar em /checkout.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import postcss from "postcss";
import seletorCss from "postcss-selector-parser";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import tailwindcss from "tailwindcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React usada pela suíte.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AvisoWhatsappGoogle — posicionamento no carrinho e saída no checkout", () => {
  let root: Root;
  let host: HTMLDivElement;
  const salvar = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    salvar.mockReset();
    history.replaceState(null, "", "/");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  async function montar(opcoes: Record<string, any> = {}) {
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );
    await act(async () =>
      root.render(
        <AvisoWhatsappGoogle
          key={opcoes.user?.id ?? "conta-google"}
          user={{ id: "conta-google", identities: [{ provider: "google" }] }}
          profile={{ id: "conta-google", role: "customer", whatsapp: null }}
          habilitado
          updateProfile={salvar}
          {...opcoes}
        />,
      ),
    );
  }

  const botao = (texto: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === texto);

  it("sobe acima das barras inferiores do carrinho (reserva --customer-pb e z-index acima de CartFooterSummary e BottomNav)", async () => {
    await montar();

    const cartao = host.querySelector("section");
    expect(cartao).not.toBeNull();
    const classes = cartao?.className.split(/\s+/) ?? [];
    expect(classes).toContain("bottom-[var(--customer-pb,80px)]");
    expect(classes).toContain("z-[125]");
    expect(classes).not.toContain("bottom-20");
    expect(classes).not.toContain("z-50");

    // Garante que o CSS compilado realmente posiciona o cartão acima das duas
    // barras inferiores e abaixo dos sheets modais (z-[130]).
    const carregarConfig = createRequire(import.meta.url)(
      "tailwindcss/loadConfig",
    ) as (caminho: string) => Record<string, unknown>;
    const config = carregarConfig(resolve("tailwind.config.js"));
    const resultado = await postcss([
      tailwindcss({
        ...config,
        content: [
          "./src/views/shared/AvisoWhatsappGoogle.tsx",
          "./src/components/ui/custom/CartFooterSummary.tsx",
          "./src/components/ui/custom/BottomNav.tsx",
        ],
      }),
    ]).process("@tailwind utilities;", { from: undefined });

    const zPorClasse = new Map<string, number>();
    const bottomPorClasse = new Map<string, string>();
    resultado.root.walkDecls((declaracao) => {
      const regra = declaracao.parent;
      if (regra?.type !== "rule") return;
      if (declaracao.prop === "z-index") {
        const valor = Number(declaracao.value);
        if (!Number.isFinite(valor)) return;
        seletorCss((seletores) => {
          seletores.walkClasses((classe) => {
            zPorClasse.set(classe.value, valor);
          });
        }).processSync(regra.selector);
      }
      if (declaracao.prop === "bottom") {
        seletorCss((seletores) => {
          seletores.walkClasses((classe) => {
            bottomPorClasse.set(classe.value, declaracao.value);
          });
        }).processSync(regra.selector);
      }
    });

    expect(
      bottomPorClasse
        .get("bottom-[var(--customer-pb,80px)]")
        ?.replace(/\s+/g, ""),
    ).toBe("var(--customer-pb,80px)");
    const zCartao = zPorClasse.get("z-[125]") ?? 0;
    const zResumoCarrinho = zPorClasse.get("z-[110]") ?? 0;
    const zNavegacaoInferior = zPorClasse.get("z-[120]") ?? 0;
    expect(zCartao).toBeGreaterThan(zResumoCarrinho);
    expect(zCartao).toBeGreaterThan(zNavegacaoInferior);
    expect(zCartao).toBeLessThan(130);

    // Confirma que --customer-pb segue somando a altura da barra medida no rodapé.
    const css = readFileSync("src/index.css", "utf8");
    expect(css).toContain("var(--customer-footer-height, 0px)");
  });

  it("desaparece ao avançar da home para /checkout ou /cart por pushState e reaparece ao voltar", async () => {
    await montar();
    expect(host.textContent).toContain(
      "Seu WhatsApp, para a loja avisar do pedido",
    );

    await act(async () => {
      history.pushState({ view: "cart" }, "", "/cart");
    });
    expect(host.textContent).toBe("");

    await act(async () => {
      history.pushState({ view: "checkout" }, "", "/checkout");
    });
    expect(host.textContent).toBe("");

    await act(async () => {
      history.pushState({ view: "home" }, "", "/");
    });
    expect(host.textContent).toContain(
      "Seu WhatsApp, para a loja avisar do pedido",
    );
  });

  it("também desaparece em replaceState (inclusive /checkout/) e em navegação popstate", async () => {
    await montar();
    expect(host.querySelector("section")).not.toBeNull();

    await act(async () => {
      history.replaceState(null, "", "/checkout/");
    });
    expect(host.textContent).toBe("");

    await act(async () => {
      history.replaceState(null, "", "/");
    });
    expect(host.querySelector("section")).not.toBeNull();

    await act(async () => {
      History.prototype.replaceState.call(history, null, "", "/checkout");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(host.textContent).toBe("");

    await act(async () => {
      History.prototype.replaceState.call(history, null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(host.querySelector("section")).not.toBeNull();
  });

  it("não deixa observador pendurado em window.history quando inelegível, dispensado ou desmontado", async () => {
    const temPropriedade = (nome: string) =>
      Object.prototype.hasOwnProperty.call(history, nome);

    await montar({ habilitado: false });
    expect(temPropriedade("pushState")).toBe(false);
    expect(temPropriedade("replaceState")).toBe(false);

    await montar({ habilitado: true });
    expect(host.querySelector("section")).not.toBeNull();

    await act(async () => {
      botao("Agora não")?.click();
    });
    expect(host.textContent).toBe("");
    expect(temPropriedade("pushState")).toBe(false);
    expect(temPropriedade("replaceState")).toBe(false);
  });
});
