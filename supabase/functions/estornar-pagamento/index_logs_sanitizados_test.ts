// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import type { ExecutorEstorno } from "./index.ts";

const URL_SUPA = "https://supa-fake-logs.local";
const ADMIN = "admin-aaaa-bbbb";
const REFUND = "55555555-5555-4555-8555-555555555555";
const DEVOLUCAO = "66666666-6666-4666-8666-666666666666";
const PEDIDO = "pedido-log-1";
const TOKEN_FICTICIO = "APP_USR-999988887777-120300-abcdef1234567890abcdef1234567890-987654321";

const ERRO_COM_TOKEN = {
  code: "XX000",
  message: `Authorization: Bearer ${TOKEN_FICTICIO}`,
  details: `access_token=${TOKEN_FICTICIO}`,
  hint: TOKEN_FICTICIO,
};

type TipoDeChamada =
  | "le_linha"
  | "le_pedido"
  | "le_ids"
  | "marca"
  | "diag"
  | "adio"
  | "desfazer"
  | "terminal"
  | "releitura"
  | "concluir";

function criarBanco(opcoes: {
  erros?: Partial<Record<TipoDeChamada, unknown>>;
  semPedido?: boolean;
  terminalVazio?: boolean;
  lancarEm?: string;
} = {}) {
  const linhaBase: Record<string, unknown> = {
    id: REFUND,
    order_id: PEDIDO,
    amount: 40,
    status: "solicitado",
    mp_refund_id: null,
    tentativas: 1,
    solicitado_por: ADMIN,
    post_autorizado_em: null,
    criada_sob_autorizacao: true,
  };
  const pedidoBase: Record<string, unknown> = {
    id: PEDIDO,
    gateway_payment_id: "pagamento-log-1",
    total: 90,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: "2026-11-01T12:00:00Z",
    status: "processing",
  };
  let leiturasLinha = 0;

  const supabase = {
    from(tabela: string) {
      if (opcoes.lancarEm === tabela) {
        throw new Error(`queda com token ${TOKEN_FICTICIO}`);
      }
      let valores: Record<string, unknown> | null = null;
      let temNot = false;
      let unica = false;
      const api: any = {
        select: () => api,
        update: (v: Record<string, unknown>) => {
          valores = v;
          return api;
        },
        eq: () => api,
        neq: () => api,
        in: () => api,
        is: () => api,
        not: () => {
          temNot = true;
          return api;
        },
        maybeSingle: () => {
          unica = true;
          return api;
        },
        then: (resolve: (r: unknown) => unknown) => {
          if (tabela === "app_settings") {
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          if (tabela === "marketplace_orders") {
            if (opcoes.erros?.le_pedido) {
              return Promise.resolve({ data: null, error: opcoes.erros.le_pedido }).then(resolve);
            }
            return Promise.resolve({ data: opcoes.semPedido ? null : { ...pedidoBase }, error: null }).then(resolve);
          }
          if (tabela === "order_refunds") {
            if (valores) {
              if (valores.status === "em_processamento") {
                if (opcoes.erros?.marca) return Promise.resolve({ data: null, error: opcoes.erros.marca }).then(resolve);
                return Promise.resolve({ data: [{ ...linhaBase, ...valores }], error: null }).then(resolve);
              }
              if ("mp_status" in valores) {
                return Promise.resolve({ data: null, error: opcoes.erros?.diag ?? null }).then(resolve);
              }
              if ("ultimo_erro" in valores && !("status" in valores)) {
                return Promise.resolve({ data: null, error: opcoes.erros?.adio ?? null }).then(resolve);
              }
              if ("tentativas" in valores && !("status" in valores)) {
                return Promise.resolve({ data: null, error: opcoes.erros?.desfazer ?? null }).then(resolve);
              }
              if (valores.status === "falhou" || valores.status === "recusado") {
                if (opcoes.erros?.terminal) return Promise.resolve({ data: null, error: opcoes.erros.terminal }).then(resolve);
                if (opcoes.terminalVazio) return Promise.resolve({ data: [], error: null }).then(resolve);
                return Promise.resolve({ data: [{ ...linhaBase, ...valores }], error: null }).then(resolve);
              }
            }
            if (temNot) {
              if (opcoes.erros?.le_ids) return Promise.resolve({ data: null, error: opcoes.erros.le_ids }).then(resolve);
              return Promise.resolve({ data: [], error: null }).then(resolve);
            }
            leiturasLinha++;
            if (leiturasLinha === 1) {
              if (opcoes.erros?.le_linha) return Promise.resolve({ data: null, error: opcoes.erros.le_linha }).then(resolve);
              return Promise.resolve({ data: unica ? { ...linhaBase } : [{ ...linhaBase }], error: null }).then(resolve);
            }
            if (opcoes.erros?.releitura) return Promise.resolve({ data: null, error: opcoes.erros.releitura }).then(resolve);
            return Promise.resolve({ data: { status: "concluido" }, error: null }).then(resolve);
          }
          return Promise.resolve({ data: null, error: null }).then(resolve);
        },
      };
      return api;
    },
    rpc(nome: string) {
      if (nome === "concluir_estorno") {
        return Promise.resolve({
          data: null,
          error: opcoes.erros?.concluir ?? null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  return supabase;
}

const ambiente = new Map([
  ["SUPABASE_URL", URL_SUPA],
  ["SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-de-teste" })],
  ["SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-role-de-teste" })],
  ["MP_ACCESS_TOKEN", TOKEN_FICTICIO],
]);

function buscarDoAuth(): typeof fetch {
  return (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const corpo = url.pathname === "/auth/v1/user"
      ? {
        id: ADMIN,
        email: "admin@teste.local",
        aud: "authenticated",
        role: "authenticated",
        app_metadata: { provider: "email", role: "admin" },
      }
      : { id: ADMIN, role: "admin" };
    return Promise.resolve(
      new Response(JSON.stringify(corpo), { headers: { "Content-Type": "application/json" } }),
    );
  };
}

function serializarArgs(args: unknown[]): string {
  return args.map((a) => {
    if (a instanceof Error) return `${a.name}: ${a.message} ${a.stack ?? ""}`;
    if (typeof a === "object" && a !== null) return JSON.stringify(a);
    return String(a);
  }).join(" ");
}

async function executarCapturandoErro(
  corpo: unknown,
  supabase: unknown,
  executarEstorno?: ExecutorEstorno,
) {
  const buscar = buscarDoAuth();
  const anteriores = new Map([...ambiente.keys()].map((c) => [c, Deno.env.get(c)]));
  const fetchAnterior = globalThis.fetch;
  const chaveStorage = "sb-supa-fake-logs-auth-token";
  const storageAnterior = localStorage.getItem(chaveStorage);
  const erros: unknown[][] = [];
  const consoleErrorOriginal = console.error;
  console.error = (...args: unknown[]) => {
    erros.push(args);
  };
  try {
    for (const [c, v] of ambiente) Deno.env.set(c, v);
    localStorage.setItem(
      chaveStorage,
      JSON.stringify({
        access_token: "jwt-de-teste",
        refresh_token: "refresh-de-teste",
        token_type: "bearer",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: ADMIN, aud: "authenticated", role: "authenticated" },
      }),
    );
    globalThis.fetch = buscar;
    const { handler } = await import("./index.ts");
    const resposta = await handler(
      new Request("https://edge.test/estornar-pagamento", {
        method: "POST",
        headers: { Authorization: "Bearer jwt-de-teste", "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      }),
      { supabase, buscar, executarEstorno },
    );
    return { resposta, erros };
  } finally {
    console.error = consoleErrorOriginal;
    globalThis.fetch = fetchAnterior;
    for (const [c, v] of anteriores) {
      if (v === undefined) Deno.env.delete(c);
      else Deno.env.set(c, v);
    }
    if (storageAnterior === null) localStorage.removeItem(chaveStorage);
    else localStorage.setItem(chaveStorage, storageAnterior);
  }
}

function exigirLogSemToken(
  erros: unknown[][],
  rotulo: string,
  trechoEsperado: string,
) {
  assert(erros.length > 0, `${rotulo}: deveria ter registrado console.error`);
  const textoCompleto = erros.map(serializarArgs).join("\n");
  assertEquals(
    textoCompleto.includes(TOKEN_FICTICIO),
    false,
    `${rotulo}: VAZOU TOKEN DO MP no console.error! Log: ${textoCompleto}`,
  );
  assertEquals(
    textoCompleto.includes("Authorization:"),
    false,
    `${rotulo}: vazou message bruto no console.error! Log: ${textoCompleto}`,
  );
  assertEquals(
    textoCompleto.includes("access_token="),
    false,
    `${rotulo}: vazou details bruto no console.error! Log: ${textoCompleto}`,
  );
  for (const chamada of erros) {
    for (const arg of chamada) {
      assertEquals(typeof arg, "string", `${rotulo}: não pode passar objeto/Error bruto ao console.error`);
    }
  }
  assert(
    textoCompleto.includes(trechoEsperado),
    `${rotulo}: esperava '${trechoEsperado}' no log: ${textoCompleto}`,
  );
}

Deno.test("estornar-pagamento: todos os 13 pontos de console.error sanitizam erros/resultado e NUNCA vazam token do MP", async () => {
  // 1. L251 — erro ao ler a linha
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { le_linha: ERRO_COM_TOKEN } }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L251 erroLinha", "XX000");
  }

  // 2. L296 — erro ao ler o pedido (e também pedido ausente)
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { le_pedido: ERRO_COM_TOKEN } }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L296 erroPedido", "XX000");
  }
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ semPedido: true }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L296 semPedido", "nao_encontrado");
  }

  // 3. L315 — erro ao ler ids já reivindicados
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { le_ids: ERRO_COM_TOKEN } }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L315 erroIdsReivindicados", "XX000");
  }

  // 4. L382 — erro ao marcar a linha
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { marca: ERRO_COM_TOKEN } }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L382 erroMarca", "XX000");
  }

  // 5. L500 — erro ao concluir_estorno
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { concluir: ERRO_COM_TOKEN } }),
      () =>
        Promise.resolve({
          tipo: "concluido",
          mp_refund_id: "ref-1",
          mp_status: "processed",
          mp_status_detail: null,
          valor: 40,
        }),
    );
    assertEquals(resposta.status, 202);
    exigirLogSemToken(erros, "L500 erroConcluir", "XX000");
  }

  // 6. L531 — erro ao gravar diagnóstico (em_processamento)
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { diag: ERRO_COM_TOKEN } }),
      () =>
        Promise.resolve({
          tipo: "em_processamento",
          mp_refund_id: "ref-1",
          mp_status: "in_process",
        }),
    );
    assertEquals(resposta.status, 202);
    exigirLogSemToken(erros, "L531 erroDiag", "XX000");
  }

  // 7. L549 e 8. L563 — erro ao gravar adiamento e erro ao desfazer tentativa sem envio
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { adio: ERRO_COM_TOKEN, desfazer: ERRO_COM_TOKEN } }),
      () =>
        Promise.resolve({
          tipo: "tentar_depois",
          motivo: "prevoo",
          semEnvioPorPrevoo: true,
        }),
    );
    assertEquals(resposta.status, 202);
    assertEquals(erros.length, 2, "deve registrar L549 (adiamento) e L563 (desfazer)");
    exigirLogSemToken([erros[0]], "L549 erroAdio", "XX000");
    exigirLogSemToken([erros[1]], "L563 erroDesfazer", "XX000");
  }

  // 9. L589 — erro ao gravar desfecho terminal
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ erros: { terminal: ERRO_COM_TOKEN } }),
      () => Promise.resolve({ tipo: "falhou", motivo: "recusado", codigo: "x" }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L589 erroFim", "XX000");
  }

  // 10. L606 — erro ao reler linha para o 409
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco({ terminalVazio: true, erros: { releitura: ERRO_COM_TOKEN } }),
      () => Promise.resolve({ tipo: "falhou", motivo: "recusado", codigo: "x" }),
    );
    assertEquals(resposta.status, 409);
    exigirLogSemToken(erros, "L606 erroReleitura", "XX000");
  }

  // 11. L622 — resultado desconhecido do executor contendo token
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco(),
      () =>
        Promise.resolve({
          tipo: "novo_estado",
          token: TOKEN_FICTICIO,
          authorization: `Bearer ${TOKEN_FICTICIO}`,
        }) as never,
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L622 resultado desconhecido", "novo_estado");
  }
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco(),
      () => Promise.resolve({ tipo: TOKEN_FICTICIO }) as never,
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L622 resultado com tipo contaminado", "desconhecido");
  }

  // 12. L625 — erro de topo em handler
  {
    const { resposta, erros } = await executarCapturandoErro(
      { refund_id: REFUND },
      criarBanco(),
      () => {
        throw new TypeError(`Bearer ${TOKEN_FICTICIO}`);
      },
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L625 erro de topo", "TypeError");
  }

  // 13. L690 — erro de topo ao reemitir
  {
    const { resposta, erros } = await executarCapturandoErro(
      { acao: "reemitir", devolucao_id: DEVOLUCAO, refund_esperado: REFUND },
      criarBanco({ lancarEm: "devolucoes" }),
    );
    assertEquals(resposta.status, 500);
    exigirLogSemToken(erros, "L690 erro de topo reemitir", "Error");
  }
});
