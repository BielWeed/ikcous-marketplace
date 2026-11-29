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

type EventoDePergunta =
  | { eventType: "INSERT"; new: PerguntaGravada }
  | { eventType: "DELETE"; old: Pick<PerguntaGravada, "id"> };

type OuvinteDePergunta = {
  filtro: { event: string; table: string; filter?: string };
  callback: (evento: EventoDePergunta) => void;
};

function publicarEvento(evento: EventoDePergunta) {
  for (const { filtro, callback } of supabaseFalso.ouvintes) {
    if (filtro.event !== "*" && filtro.event !== evento.eventType) continue;
    if (
      filtro.filter &&
      (evento.eventType === "DELETE" ||
        filtro.filter !== `product_id=eq.${evento.new.product_id}`)
    )
      continue;
    callback(evento);
  }
}

const supabaseFalso = vi.hoisted(() => ({
  ouvintes: [] as OuvinteDePergunta[],
  lider: true,
  ouvintesDasAbas: new Set<(evento: MessageEvent) => void>(),
  leiturasIniciadas: [] as AbortSignal[],
  leituras: 0,
  gravadas: [] as PerguntaGravada[],
  leituraFalha: true,
  aguardarLeitura: undefined as Promise<void> | undefined,
  aguardarGravacao: undefined as Promise<void> | undefined,
}));
const dataDaPergunta = "2026-11-29T12:00:00Z";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "cliente-ficticio" }, isAdmin: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: supabaseFalso.lider }),
}));
vi.mock("@/lib/canal-de-abas", () => ({
  criarCanalDeAbas: () => ({
    postMessage: vi.fn(),
    addEventListener: (_tipo: string, fn: (evento: MessageEvent) => void) =>
      supabaseFalso.ouvintesDasAbas.add(fn),
    removeEventListener: (_tipo: string, fn: (evento: MessageEvent) => void) =>
      supabaseFalso.ouvintesDasAbas.delete(fn),
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel() {
      const canal = {
        on(
          _tipo: string,
          filtro: OuvinteDePergunta["filtro"],
          callback: (evento: EventoDePergunta) => void,
        ) {
          if (filtro.table === "questions")
            supabaseFalso.ouvintes.push({ filtro, callback });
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
        single: () =>
          supabaseFalso.aguardarGravacao
            ? supabaseFalso.aguardarGravacao.then(responder)
            : Promise.resolve(responder()),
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
  supabaseFalso.ouvintes = [];
  supabaseFalso.lider = true;
  supabaseFalso.ouvintesDasAbas.clear();
  supabaseFalso.leiturasIniciadas = [];
  supabaseFalso.leituras = 0;
  supabaseFalso.gravadas = [];
  supabaseFalso.leituraFalha = true;
  supabaseFalso.aguardarLeitura = undefined;
  supabaseFalso.aguardarGravacao = undefined;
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
async function clicarParaEnviar(texto: string) {
  const campo = host.querySelector<HTMLInputElement>("#qa-new-question")!;
  const definirValor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    definirValor?.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    host
      .querySelector<HTMLButtonElement>('[aria-label="Enviar pergunta"]')!
      .click();
  });
}

async function enviar(texto = perguntaNova) {
  const totalAntes = supabaseFalso.gravadas.length;
  await clicarParaEnviar(texto);
  expect(supabaseFalso.gravadas).toHaveLength(totalAntes + 1);
  expect(host.textContent).toContain(texto);
}

it("a pergunta excluída some após o aviso de exclusão, mesmo com 25 perguntas restantes", async () => {
  await abrir("produto-exclusao-em-tempo-real");
  await enviar();
  const excluida = supabaseFalso.gravadas[0];
  supabaseFalso.leituraFalha = false;
  supabaseFalso.gravadas = Array.from({ length: 25 }, (_, i) => ({
    ...excluida,
    id: `outra-${i}`,
    question: `Outra pergunta ${i}`,
  }));

  // Uma página parcial, por si só, não prova que a pergunta foi apagada.
  await act(async () => {
    publicarEvento({
      eventType: "INSERT",
      new: supabaseFalso.gravadas[0],
    });
  });
  expect(host.textContent).toContain(perguntaNova);

  await act(async () => {
    publicarEvento({ eventType: "DELETE", old: { id: excluida.id } });
  });
  expect(host.textContent).not.toContain(perguntaNova);
  expect(host.textContent).toContain("Outra pergunta 0");
  expect(aviso()).toBeNull();
});

it("a aba que recebe o repasse remove só a pergunta excluída, mesmo sem releitura", async () => {
  supabaseFalso.lider = false;
  const produto = "produto-aba-seguidora";
  await abrir(produto);
  await enviar();
  await enviar("Tem opção verde?");
  const excluida = supabaseFalso.gravadas[0];

  await act(async () => {
    const evento = new MessageEvent("message", {
      data: { type: "questions_change", perguntaExcluidaId: excluida.id },
    });
    for (const receber of supabaseFalso.ouvintesDasAbas) receber(evento);
  });

  expect(host.textContent).not.toContain(perguntaNova);
  expect(host.textContent).toContain("Tem opção verde?");
});

it("uma leitura que começou antes de o envio confirmar não descarta a pergunta ausente", async () => {
  const produto = "produto-confirmacao-durante-leitura";
  await abrir(produto);
  let confirmar!: () => void;
  supabaseFalso.aguardarGravacao = new Promise((resolve) => {
    confirmar = resolve;
  });
  await clicarParaEnviar(perguntaNova);

  let concluirLeitura!: () => void;
  supabaseFalso.aguardarLeitura = new Promise((resolve) => {
    concluirLeitura = resolve;
  });
  const antiga = {
    id: "antiga-excluida",
    product_id: produto,
    user_id: "outra-cliente",
    question: "Outra pergunta",
    created_at: dataDaPergunta,
  };
  await act(async () => {
    publicarEvento({ eventType: "INSERT", new: antiga });
  });
  const leituraEmVoo = supabaseFalso.leiturasIniciadas.at(-1);
  supabaseFalso.aguardarGravacao = undefined;
  await act(async () => confirmar());
  expect(host.textContent).toContain(perguntaNova);

  // O servidor montou a resposta antes da gravação ser confirmada.
  supabaseFalso.gravadas = [];
  supabaseFalso.leituraFalha = false;
  supabaseFalso.aguardarLeitura = undefined;
  await act(async () => concluirLeitura());
  expect(supabaseFalso.leiturasIniciadas).toHaveLength(2);
  expect(leituraEmVoo?.aborted).toBe(false);
  expect(aviso()).toBeNull();
  expect(host.textContent).toContain(perguntaNova);
});

it("mantém duas perguntas confirmadas mesmo quando nenhuma leitura funcionou", async () => {
  await abrir("duas-perguntas");
  await enviar();
  await enviar("Tem opção verde?");
  expect(host.textContent).toContain(perguntaNova);
  expect(host.textContent).toContain("Tem opção verde?");

  supabaseFalso.leituraFalha = false;
  await act(async () => tentarDeNovo()?.click());
  expect(host.textContent?.split(perguntaNova)).toHaveLength(2);
  expect(host.textContent?.split("Tem opção verde?")).toHaveLength(2);
  expect(aviso()).toBeNull();
});

it("ao tentar de novo sem cópia, o aviso e o botão ficam na tela durante a espera e após a falha", async () => {
  await abrir("tentativa-manual-sem-copia");
  let liberar!: () => void;
  supabaseFalso.aguardarLeitura = new Promise((resolve) => {
    liberar = resolve;
  });
  await act(async () => tentarDeNovo()?.click());
  const avisoDurante = aviso()?.textContent;
  const botaoDurante = tentarDeNovo()?.textContent;
  const bloqueadoDurante = tentarDeNovo()?.disabled;
  const leiturasDurante = supabaseFalso.leiturasIniciadas.length;
  await act(async () => tentarDeNovo()?.click());
  supabaseFalso.aguardarLeitura = undefined;
  await act(async () => liberar());

  expect(avisoDurante).toContain("Não conseguimos carregar as perguntas");
  expect(botaoDurante).toContain("Tentando");
  expect(bloqueadoDurante).toBe(true);
  expect(supabaseFalso.leiturasIniciadas).toHaveLength(leiturasDurante);
  expect(tentarDeNovo()?.textContent).toContain("Tentar de novo");
  expect(tentarDeNovo()?.disabled).toBe(false);
});

it("não leva perguntas confirmadas nem o aviso para outro produto", async () => {
  await abrir("produto-de-origem");
  await enviar();
  expect(aviso()).not.toBeNull();

  let liberar!: () => void;
  supabaseFalso.aguardarLeitura = new Promise((resolve) => {
    liberar = resolve;
  });
  await abrir("produto-de-destino");
  const textoNoDestino = host.textContent;
  const avisoNoDestino = aviso();
  supabaseFalso.aguardarLeitura = undefined;
  await act(async () => liberar());

  expect(textoNoDestino).not.toContain(perguntaNova);
  expect(avisoNoDestino).toBeNull();
  expect(host.textContent).not.toContain(perguntaNova);
  expect(aviso()).not.toBeNull(); // agora é a falha do produto de destino
});

it.each([false, true])(
  "mantém o aviso após enviar (cópia vazia guardada: %s)",
  async (temCopia) => {
    const produto = temCopia ? "produto-com-copia" : "produto-sem-copia";
    if (temCopia)
      localStorage.setItem(
        `${PREFIXO_DE_PERGUNTAS}${produto}:auth:cliente-ficticio`,
        "[]",
      );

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
    publicarEvento({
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
