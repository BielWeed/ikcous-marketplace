// @vitest-environment jsdom
import { ProductQA } from "@/components/ui/custom/ProductQA";
import { PREFIXO_DE_PERGUNTAS } from "@/lib/copias-por-produto";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type PerguntaGravada = {
  id: string;
  product_id: string;
  user_id: string;
  question: string;
  created_at: string;
};

type EventoDePergunta = { eventType: "INSERT"; new: PerguntaGravada };

const supabaseFalso = vi.hoisted(() => ({
  eventoDePergunta: undefined as
    | ((evento: EventoDePergunta) => void)
    | undefined,
  leiturasIniciadas: [] as AbortSignal[],
  leituras: 0,
  gravadas: [] as PerguntaGravada[],
  leituraFalha: true,
  aguardarLeitura: undefined as Promise<void> | undefined,
}));
const dataDaPergunta = "2026-11-29T12:00:00Z";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "cliente-ficticio" }, isAdmin: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/lib/canal-de-abas", () => ({ criarCanalDeAbas: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel() {
      const canal = {
        on(
          _tipo: string,
          filtro: { table: string },
          callback: (evento: EventoDePergunta) => void,
        ) {
          if (filtro.table === "questions")
            supabaseFalso.eventoDePergunta = callback;
          return canal;
        },
        subscribe: () => canal,
      };
      return canal;
    },
    removeChannel: async () => {},
    from(tabela: string) {
      let inserida: PerguntaGravada | undefined;
      const responder = () => {
        if (tabela !== "questions") {
          return {
            data: tabela === "marketplace_orders" ? [] : null,
            error: null,
          };
        }
        if (inserida) {
          supabaseFalso.gravadas.push(inserida);
          return { data: inserida, error: null };
        }
        supabaseFalso.leituras += 1;
        return supabaseFalso.leituraFalha
          ? { data: null, error: { message: "Leitura indisponível" } }
          : { data: supabaseFalso.gravadas, error: null };
      };
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        order: () => consulta,
        limit: () => consulta,
        in: () => consulta,
        maybeSingle: () => consulta,
        abortSignal: (sinal: AbortSignal) => {
          if (tabela === "questions")
            supabaseFalso.leiturasIniciadas.push(sinal);
          return supabaseFalso.aguardarLeitura
            ? supabaseFalso.aguardarLeitura.then(responder)
            : Promise.resolve(responder());
        },
        insert(linha: Omit<PerguntaGravada, "created_at">) {
          inserida = { ...linha, created_at: dataDaPergunta };
          return consulta;
        },
        single: () => Promise.resolve(responder()),
      };
      return consulta;
    },
  },
}));

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let host: HTMLDivElement;
const aviso = () => host.querySelector('[role="alert"]');
const tentarDeNovo = () => aviso()?.querySelector("button");

beforeEach(() => {
  supabaseFalso.eventoDePergunta = undefined;
  supabaseFalso.leiturasIniciadas = [];
  supabaseFalso.leituras = 0;
  supabaseFalso.gravadas = [];
  supabaseFalso.leituraFalha = true;
  supabaseFalso.aguardarLeitura = undefined;
  vi.spyOn(console, "error").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
});

async function abrir(produto: string) {
  await act(async () => raiz.render(<ProductQA productId={produto} />));
}

const perguntaNova = "Tem opção azul?";
async function enviar() {
  const campo = host.querySelector<HTMLInputElement>("#qa-new-question")!;
  const definirValor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    definirValor?.call(campo, perguntaNova);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    host
      .querySelector<HTMLButtonElement>('[aria-label="Enviar pergunta"]')!
      .click();
  });
  expect(supabaseFalso.gravadas).toHaveLength(1);
  expect(host.textContent).toContain(perguntaNova);
}

it.each([false, true])(
  "mantém o aviso após enviar (cópia vazia guardada: %s)",
  async (temCopia) => {
    const produto = temCopia ? "produto-com-copia" : "produto-sem-copia";
    if (temCopia)
      localStorage.setItem(`${PREFIXO_DE_PERGUNTAS}${produto}:auth`, "[]");

    await abrir(produto);
    expect(aviso()?.textContent ?? "").toContain(
      "Não conseguimos carregar as perguntas",
    );
    expect(host.textContent).not.toContain("Seja o primeiro");

    let liberarLeitura!: () => void;
    supabaseFalso.aguardarLeitura = new Promise((resolve) => {
      liberarLeitura = resolve;
    });
    await enviar();
    const avisoDuranteReleitura = aviso()?.textContent ?? "";
    const botaoDuranteReleitura = tentarDeNovo()?.textContent ?? "";

    supabaseFalso.aguardarLeitura = undefined;
    await act(async () => liberarLeitura());
    expect(supabaseFalso.leituras).toBe(2);
    expect(avisoDuranteReleitura).toContain(
      "Não conseguimos carregar as outras perguntas",
    );
    expect(botaoDuranteReleitura).toContain("Tentar de novo");
    expect(aviso()).not.toBeNull();

    await act(async () => tentarDeNovo()?.click());
    expect(supabaseFalso.leituras).toBe(3);
    expect(host.textContent).toContain(perguntaNova);
    expect(aviso()).not.toBeNull();

    supabaseFalso.gravadas.push({
      id: "antiga",
      product_id: produto,
      user_id: "outra-cliente",
      question: "Tem pronta entrega?",
      created_at: dataDaPergunta,
    });
    supabaseFalso.leituraFalha = false;
    await act(async () => tentarDeNovo()?.click());
    expect(host.textContent).toContain("Tem pronta entrega?");
    expect(host.textContent).toContain(perguntaNova);
    expect(aviso()).toBeNull();
  },
);

it("o evento da própria gravação não esconde pergunta nem aviso enquanto relê ou se falhar", async () => {
  await abrir("produto-tempo-real");
  expect(aviso()).not.toBeNull();

  let liberarLeituras!: () => void;
  supabaseFalso.aguardarLeitura = new Promise((resolve) => {
    liberarLeituras = resolve;
  });
  await enviar();
  const releituraDoEnvio = supabaseFalso.leiturasIniciadas.at(-1);
  await act(async () => {
    supabaseFalso.eventoDePergunta!({
      eventType: "INSERT",
      new: supabaseFalso.gravadas[0],
    });
  });
  const textoDuranteEvento = host.textContent;
  const avisoDuranteEvento = aviso()?.textContent;
  const botaoDuranteEvento = tentarDeNovo()?.textContent;

  supabaseFalso.aguardarLeitura = undefined;
  await act(async () => liberarLeituras());

  expect(supabaseFalso.leiturasIniciadas).toHaveLength(3);
  expect(releituraDoEnvio?.aborted).toBe(true);
  expect(textoDuranteEvento).toContain(perguntaNova);
  expect(avisoDuranteEvento ?? "").toContain(
    "Não conseguimos carregar as outras perguntas",
  );
  expect(botaoDuranteEvento ?? "").toContain("Tentar de novo");
  expect(textoDuranteEvento).not.toContain("Sincronizando conversas");
  expect(host.textContent).toContain(perguntaNova);
  expect(aviso()).not.toBeNull();

  supabaseFalso.leituraFalha = false;
  await act(async () => tentarDeNovo()?.click());
  expect(host.textContent?.split(perguntaNova)).toHaveLength(2);
  expect(aviso()).toBeNull();
});

it("mostra o aviso quando só a releitura após enviar falha", async () => {
  supabaseFalso.leituraFalha = false;
  await abrir("produto-releitura");
  expect(host.textContent).toContain("Seja o primeiro");
  expect(aviso()).toBeNull();

  supabaseFalso.leituraFalha = true;
  await enviar();

  expect(supabaseFalso.leituras).toBe(2);
  expect(aviso()?.textContent ?? "").toContain(
    "Não conseguimos carregar as outras perguntas",
  );
  expect(tentarDeNovo()?.textContent ?? "").toContain("Tentar de novo");
});
