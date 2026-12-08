// @vitest-environment jsdom
import { GuiaDaChaveDoProvedor } from "@/components/admin/settings/GuiaDaChaveDoProvedor";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it.each([
  {
    provider: "melhor_envio",
    nome: "Melhor Envio",
    producao: "https://app.melhorenvio.com.br/integracoes/permissoes-de-acesso",
    teste: "https://sandbox.melhorenvio.com.br/",
  },
  {
    provider: "superfrete",
    nome: "SuperFrete",
    producao: "https://web.superfrete.com/#/integrations",
    teste: "https://sandbox.superfrete.com/#/integrations",
  },
] as const)(
  "abre o painel de $nome no ambiente selecionado",
  ({ provider, nome, producao, teste }) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    function renderizar(modoTeste: boolean) {
      act(() =>
        root.render(
          <GuiaDaChaveDoProvedor
            provider={provider}
            modoTeste={modoTeste}
            credenciais={null}
            cotacao={null}
            servicos={null}
          />,
        ),
      );
    }
    try {
      renderizar(false);
      expect(host.querySelector("a")?.getAttribute("href")).toBe(producao);
      expect(host.querySelector("a")?.textContent).toBe(`Abrir ${nome}`);
      renderizar(true);
      expect(host.querySelector("a")?.getAttribute("href")).toBe(teste);
      expect(host.querySelector("a")?.textContent).toBe(
        `Abrir ${nome} de teste`,
      );
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  },
);
