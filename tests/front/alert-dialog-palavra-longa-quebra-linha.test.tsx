// @vitest-environment jsdom
//
// Medição de layout feita no Chromium a 360 px: com palavra única de 40+ letras
// sem espaço no título ou na descrição, a coluna do grid alargava e empurrava
// texto e botões para fora (scrollWidth 378 vs 326); com estas classes coube.
// O jsdom não mede layout real, então travamos aqui as classes aplicadas no
// componente base (`src/components/ui/alert-dialog.tsx`).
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
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AlertDialog — palavra longa sem espaço não estoura a largura", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
  });

  it("aplica classes de quebra e encolhimento com título e descrição de 60 letras", async () => {
    const tituloLongo = "A".repeat(60);
    const descricaoLonga = "B".repeat(60);

    await act(async () => {
      raiz.render(
        <AlertDialog open>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{tituloLongo}</AlertDialogTitle>
              <AlertDialogDescription>{descricaoLonga}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction>Confirmar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>,
      );
    });

    const conteudo = document.querySelector(
      '[data-slot="alert-dialog-content"]',
    );
    const cabecalho = document.querySelector(
      '[data-slot="alert-dialog-header"]',
    );
    const titulo = document.querySelector('[data-slot="alert-dialog-title"]');
    const descricao = document.querySelector(
      '[data-slot="alert-dialog-description"]',
    );

    expect(conteudo?.classList.contains("grid-cols-[minmax(0,1fr)]")).toBe(
      true,
    );
    expect(cabecalho?.classList.contains("min-w-0")).toBe(true);
    expect(titulo?.textContent).toBe(tituloLongo);
    expect(titulo?.classList.contains("[overflow-wrap:anywhere]")).toBe(true);
    expect(descricao?.textContent).toBe(descricaoLonga);
    expect(descricao?.classList.contains("[overflow-wrap:anywhere]")).toBe(
      true,
    );
  });

  it("não duplica classes quando o chamador também passa min-w-0 ou quebra", async () => {
    await act(async () => {
      raiz.render(
        <AlertDialog open>
          <AlertDialogContent>
            <AlertDialogHeader className="min-w-0">
              <AlertDialogTitle className="[overflow-wrap:anywhere]">
                {"C".repeat(60)}
              </AlertDialogTitle>
              <AlertDialogDescription className="[overflow-wrap:anywhere]">
                {"D".repeat(60)}
              </AlertDialogDescription>
            </AlertDialogHeader>
          </AlertDialogContent>
        </AlertDialog>,
      );
    });

    const cabecalho = document.querySelector(
      '[data-slot="alert-dialog-header"]',
    );
    const titulo = document.querySelector('[data-slot="alert-dialog-title"]');
    const descricao = document.querySelector(
      '[data-slot="alert-dialog-description"]',
    );

    const contar = (el: Element | null, classe: string) => {
      const classes = (el?.getAttribute("class") ?? "").split(/\s+/);
      return classes.filter((item) => item === classe).length;
    };

    expect(contar(cabecalho, "min-w-0")).toBe(1);
    expect(contar(titulo, "[overflow-wrap:anywhere]")).toBe(1);
    expect(contar(descricao, "[overflow-wrap:anywhere]")).toBe(1);
  });
});
