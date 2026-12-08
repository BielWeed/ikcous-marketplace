// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BarraSuperiorCliente } from "@/components/ui/custom/BarraSuperiorCliente";
import { definirEstadoDaAtualizacao } from "@/lib/atualizacao/estado-da-atualizacao";
import { dispensarToastDoHeader } from "@/utils/headerToast";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let largura = 375;
const ouvintes = new Set<() => void>();

function definirLargura(pixels: number) {
  largura = pixels;
  for (const notificar of ouvintes) notificar();
}

function dispararToast(id = "aviso-teste") {
  globalThis.dispatchEvent(
    new CustomEvent("header-toast-event", {
      detail: {
        id,
        message: "Mensagem de teste",
        type: "warning",
        duration: 5000,
      },
    }),
  );
}

describe("BarraSuperiorCliente — camadas e ausencia de containing block", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    largura = 375;
    ouvintes.clear();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal(
      "matchMedia",
      vi.fn((consulta: string) => ({
        media: consulta,
        matches: consulta === "(min-width: 1024px)" && largura >= 1024,
        addEventListener: (_: string, ouvinte: () => void) =>
          ouvintes.add(ouvinte),
        removeEventListener: (_: string, ouvinte: () => void) =>
          ouvintes.delete(ouvinte),
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      })),
    );
    definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });
    dispensarToastDoHeader();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      dispensarToastDoHeader();
      definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });
    });
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  function renderizarBarra() {
    act(() => {
      raiz.render(
        <BarraSuperiorCliente>
          <div>conteudo</div>
        </BarraSuperiorCliente>,
      );
    });
    return hospedeiro.firstElementChild as HTMLElement;
  }

  it("nunca aplica gpu-accelerated (nao cria transform/containing block para fixed)", () => {
    const barra = renderizarBarra();
    expect(barra.className.split(/\s+/)).not.toContain("gpu-accelerated");

    act(() => dispararToast("t1"));
    expect(barra.className.split(/\s+/)).not.toContain("gpu-accelerated");

    act(() => definirLargura(1280));
    act(() => definirEstadoDaAtualizacao({ fase: "instalando" }));
    expect(barra.className.split(/\s+/)).not.toContain("gpu-accelerated");
  });

  it("no celular sobe para z-[140] quando ha toast ou atualizacao ativa", () => {
    largura = 375;
    const barra = renderizarBarra();
    expect(barra.className.split(/\s+/)).toContain("z-[100]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[140]");

    act(() => dispararToast("t-mobile"));
    expect(barra.className.split(/\s+/)).toContain("z-[140]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[100]");

    act(() => dispensarToastDoHeader());
    expect(barra.className.split(/\s+/)).toContain("z-[100]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[140]");

    act(() => definirEstadoDaAtualizacao({ fase: "concluida" }));
    expect(barra.className.split(/\s+/)).toContain("z-[140]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[100]");
  });

  it("acima de 640px o toast comum nao sobe a barra; a atualizacao sobe em qualquer largura", () => {
    largura = 1280;
    const barra = renderizarBarra();
    expect(barra.className.split(/\s+/)).toContain("z-[100]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[140]");
    expect(barra.className.split(/\s+/)).not.toContain("lg:z-[100]");

    // jsdom nao aplica media query: quem desce a barra a partir de 641px e a
    // mesma consulta CSS que esconde o cartao do aviso no Header.
    act(() => dispararToast("t-desktop"));
    expect(barra.className.split(/\s+/)).toContain("min-[641px]:z-[100]");

    act(() => definirEstadoDaAtualizacao({ fase: "instalando" }));
    expect(barra.className.split(/\s+/)).toContain("z-[140]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[100]");
    expect(barra.className.split(/\s+/)).not.toContain("min-[641px]:z-[100]");

    act(() => {
      dispensarToastDoHeader();
      definirEstadoDaAtualizacao({ fase: "concluida" });
    });
    expect(barra.className.split(/\s+/)).toContain("z-[140]");
    expect(barra.className.split(/\s+/)).not.toContain("z-[100]");
    expect(barra.className.split(/\s+/)).not.toContain("lg:z-[100]");
  });
});
