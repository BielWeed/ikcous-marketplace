// @vitest-environment jsdom
//
// Lote 756 (mutante N1 do trem-255): na lista de perguntas fora do painel
// (conta que não é admin), o nome de quem perguntou vem de
// `public_profiles.nome_publico`. O nome completo de outras contas
// (`full_name`) não viaja nem aparece. Se a lista voltar a ler `full_name`,
// que a consulta nem traz, toda pergunta sai como "Usuário Anônimo".
// Roda o hook de verdade com o Supabase dublado.
vi.hoisted(() => {
  if (typeof globalThis.BroadcastChannel === "undefined") {
    class BroadcastChannelFalso {
      postMessage(): void {}
      addEventListener(): void {}
      removeEventListener(): void {}
      close(): void {}
    }
    (globalThis as unknown as Record<string, unknown>).BroadcastChannel =
      BroadcastChannelFalso;
  }
});

const h = vi.hoisted(() => ({
  selecoes: [] as Array<[string, string]>,
}));

/** Query builder thenable: cada tabela devolve a sua resposta fixa. */
function consulta(tabela: string) {
  let campos = "";
  const resultado = () => {
    if (tabela === "public_profiles")
      return { data: [{ id: "conta-ana" }], error: null };
    if (tabela === "vw_produtos_public")
      return campos.includes("nome")
        ? {
            data: [{ id: "produto-1", nome: "Camiseta", imagem_url: null }],
            error: null,
          }
        : { data: [], error: null };
    if (tabela === "vw_questions_with_answers_count")
      return {
        data: [
          {
            id: "pergunta-1",
            user_id: "conta-ana",
            product_id: "produto-1",
            question: "Tem no tamanho M?",
            created_at: "2026-11-29T12:00:00Z",
            user: { nome_publico: "Ana", avatar_url: null },
            answers: [],
          },
        ],
        error: null,
        count: 1,
      };
    return { data: [], error: null };
  };
  const builder: any = {};
  builder.select = (selecionados: string) => {
    campos = selecionados;
    h.selecoes.push([tabela, selecionados]);
    return builder;
  };
  builder.ilike = () => builder;
  builder.limit = () => builder;
  builder.or = () => builder;
  builder.eq = () => builder;
  builder.order = () => builder;
  builder.range = () => builder;
  builder.in = () => builder;
  builder.abortSignal = () => builder;
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve(resultado()).then(resolve, reject);
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => consulta(tabela),
    rpc: () => {
      throw new Error("conta que não é admin não chama a RPC do painel");
    },
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "cliente-1" }, isAdmin: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useQuestions } from "@/hooks/useQuestions";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let atual: ReturnType<typeof useQuestions>;

function Componente() {
  const q = useQuestions();
  useEffect(() => {
    atual = q;
  });
  return null;
}

beforeEach(async () => {
  h.selecoes = [];
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
  await act(async () => {
    raiz.render(<Componente />);
  });
});

afterEach(() => {
  act(() => {
    raiz.unmount();
  });
  hospedeiro.remove();
  vi.restoreAllMocks();
});

describe("useQuestions — lista fora do painel mostra o nome público", () => {
  it("com busca, a pergunta sai com o nome_publico de quem perguntou", async () => {
    let lista: Awaited<ReturnType<typeof atual.getAllQuestions>> | undefined;
    await act(async () => {
      lista = await atual.getAllQuestions(0, 10, "all", "Ana");
    });
    expect(lista?.questions).toHaveLength(1);
    expect(lista?.questions[0]?.customerName).toBe("Ana");
    // A leitura pede o nome público, nunca o nome completo da conta.
    const daLista = h.selecoes.find(
      ([tabela]) => tabela === "vw_questions_with_answers_count",
    );
    expect(daLista?.[1]).toContain("public_profiles(nome_publico");
    expect(daLista?.[1]).not.toContain("full_name");
  });
});
