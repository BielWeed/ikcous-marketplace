// TDD Wave 2B (T22-03 + T22-07) para `auth-send-email`:
// - T22-03: leitura streaming pré-assinatura com corte em 20 KiB sem ler chunks
//   extras, preservando HTTP 500 + log `assinatura_invalida` e UTF-8 bruto.
// - T22-07: `email_change` com 2 e-mails reutiliza 1 único transporte SMTP
//   (pool de 1 conexão, sequencial, sem Promise.all) e fecha no `finally`.
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { Webhook } from "https://esm.sh/standardwebhooks@1.1.1?target=deno";
import {
  AMBIENTE_HOOK,
  payload,
  requisicaoAssinada,
} from "../_shared/auth-email_fixtures.ts";
import {
  AMBIENTE_COMPLETO,
  bancoFalso,
  capturandoLogs,
  env,
} from "../_shared/email-da-loja_fixtures.ts";
import { handler } from "./index.ts";

const FALHA = {
  error: {
    http_code: 500,
    message:
      "Não foi possível enviar o e-mail agora. Tente de novo em instantes.",
  },
};

function cenario(opcoes: {
  enviar?: (mensagem: any, indice: number) => Promise<unknown>;
  aoEnviar?: (mensagem: any, indice: number) => void;
} = {}) {
  const banco = bancoFalso();
  const metricas = {
    clientes: 0,
    carregamentos: 0,
    transportes: 0,
    fechou: 0,
    configs: [] as any[],
    enviados: [] as any[],
    emVoo: 0,
    maxEmVoo: 0,
  };
  const cliente = {
    from(tabela: string) {
      if (tabela !== "store_config") return banco.from(tabela);
      return {
        select: () => ({
          limit: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: { store_name: "Loja Wave 2B" },
                error: null,
              }),
          }),
        }),
      };
    },
  };
  const deps = {
    env: env({ ...AMBIENTE_HOOK, ...AMBIENTE_COMPLETO }),
    criarCliente: () => {
      metricas.clientes++;
      return cliente;
    },
    smtp: {
      carregarNodemailer: () => {
        metricas.carregamentos++;
        return Promise.resolve({
          default: {
            createTransport(config: unknown) {
              metricas.transportes++;
              metricas.configs.push(config);
              return {
                async sendMail(mensagem: any) {
                  const indice = metricas.enviados.length;
                  metricas.enviados.push(mensagem);
                  metricas.emVoo++;
                  if (metricas.emVoo > metricas.maxEmVoo) {
                    metricas.maxEmVoo = metricas.emVoo;
                  }
                  try {
                    opcoes.aoEnviar?.(mensagem, indice);
                    if (opcoes.enviar) {
                      return await opcoes.enviar(mensagem, indice);
                    }
                    return { accepted: [mensagem.to], rejected: [] };
                  } finally {
                    metricas.emVoo--;
                  }
                },
                close() {
                  metricas.fechou++;
                },
              };
            },
          },
        });
      },
    },
  };
  return { deps, banco, metricas };
}

function streamEmChunks(partes: Uint8Array[]) {
  const fila = [...partes];
  let lidos = 0;
  let cancelado = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controle) {
      const parte = fila.shift();
      if (!parte) {
        controle.close();
        return;
      }
      lidos++;
      controle.enqueue(parte);
    },
    cancel() {
      cancelado = true;
    },
  });
  return {
    stream,
    lidos: () => lidos,
    cancelado: () => cancelado,
  };
}

// ── T22-03: streaming pré-assinatura 20 KiB ──────────────────────────────────

Deno.test("T22-03: stream chunked > 20 KiB sem Content-Length retorna 500 assinatura_invalida sem ler 3º chunk", async () => {
  const bloco11k = new Uint8Array(11 * 1024).fill(97); // "a"
  const origem = streamEmChunks([bloco11k, bloco11k, bloco11k]);
  const req = new Request("https://projeto.exemplo.com/functions/v1/auth-send-email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "ev-chunked",
      "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
      "webhook-signature": "v1,assinatura-qualquer",
    },
    body: origem.stream,
  });

  const s = cenario();
  const verificarOriginal = Webhook.prototype.verify;
  let verificacoes = 0;
  Webhook.prototype.verify = function (...args) {
    verificacoes++;
    return verificarOriginal.apply(this, args);
  };
  let r!: Response;
  let logs: string;
  try {
    logs = await capturandoLogs(async () => {
      r = await handler(req, s.deps);
    });
  } finally {
    Webhook.prototype.verify = verificarOriginal;
  }

  assertEquals(r.status, 500);
  assertEquals(await r.json(), FALHA);
  assertStringIncludes(logs, "assinatura_invalida");
  assertEquals(origem.lidos(), 2, "não pode ler o 3º chunk depois de estourar 20 KiB no 2º");
  assertEquals(origem.cancelado(), true, "stream excedente precisa ser cancelado");
  assertEquals(verificacoes, 0);
  assertEquals(s.metricas.clientes, 0);
  assertEquals(s.metricas.transportes, 0);
});

Deno.test("T22-03: Content-Length > 20 KiB recusa antes de ler qualquer chunk (0 chunks lidos)", async () => {
  const bloco = new Uint8Array(1024).fill(98);
  const origem = streamEmChunks([bloco, bloco]);
  const req = new Request("https://projeto.exemplo.com/functions/v1/auth-send-email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(20 * 1024 + 1),
    },
    body: origem.stream,
  });

  const s = cenario();
  let r!: Response;
  const logs = await capturandoLogs(async () => {
    r = await handler(req, s.deps);
  });

  assertEquals(r.status, 500);
  assertEquals(await r.json(), FALHA);
  assertStringIncludes(logs, "assinatura_invalida");
  assertEquals(origem.lidos(), 0, "Content-Length > 20 KiB não deve ler nenhum chunk");
  assertEquals(s.metricas.clientes, 0);
});

Deno.test("T22-03: Content-Length mentindo para menos não engana o corte streaming em 20 KiB", async () => {
  const bloco11k = new Uint8Array(11 * 1024).fill(99);
  const origem = streamEmChunks([bloco11k, bloco11k, bloco11k]);
  const req = new Request("https://projeto.exemplo.com/functions/v1/auth-send-email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": "128",
    },
    body: origem.stream,
  });

  const s = cenario();
  let r!: Response;
  const logs = await capturandoLogs(async () => {
    r = await handler(req, s.deps);
  });

  assertEquals(r.status, 500);
  assertEquals(await r.json(), FALHA);
  assertStringIncludes(logs, "assinatura_invalida");
  assertEquals(origem.lidos(), 2);
  assertEquals(s.metricas.clientes, 0);
});

Deno.test("T22-03: stream UTF-8 multi-byte partido no meio de um caractere preserva assinatura byte a byte", async () => {
  const corpo = { ...payload(), observacao: "Ação coração 🚀 fim" };
  const texto = JSON.stringify(corpo, null, 2) + "\n";
  const bytes = new TextEncoder().encode(texto);
  // Corta exatamente no meio dos 4 bytes do emoji 🚀 (0xF0 0x9F 0x9A 0x80).
  const posEmoji = bytes.indexOf(0xf0);
  assert(posEmoji > 0, "fixture precisa conter emoji UTF-8 de 4 bytes");
  const parte1 = bytes.slice(0, posEmoji + 2);
  const parte2 = bytes.slice(posEmoji + 2);

  const assinada = requisicaoAssinada(corpo, { texto });
  const headers = new Headers(assinada.headers);
  headers.delete("content-length");
  const origem = streamEmChunks([parte1, parte2]);
  const req = new Request(assinada.url, {
    method: "POST",
    headers,
    body: origem.stream,
  });

  const s = cenario();
  const r = await handler(req, s.deps);
  assertEquals(r.status, 200);
  assertEquals(s.metricas.enviados.length, 1);
  assertEquals(origem.lidos(), 2);
});

// ── T22-07: reuso de transporte SMTP em email_change (2 e-mails sequenciais) ─

function payloadTrocaSegura() {
  const corpo = payload("email_change");
  corpo.email_data.token_new = "654321";
  corpo.email_data.token_hash_new = "hash-do-atual";
  return corpo;
}

Deno.test("T22-07: email_change com 2 e-mails reutiliza 1 único transporte SMTP de forma sequencial e fecha no finally", async () => {
  const eventos: string[] = [];
  const s = cenario({
    enviar: async (mensagem, indice) => {
      eventos.push(`inicio:${indice}:${mensagem.to}`);
      await new Promise((r) => setTimeout(r, 10));
      eventos.push(`fim:${indice}:${mensagem.to}`);
      return { accepted: [mensagem.to], rejected: [] };
    },
  });

  const r = await handler(requisicaoAssinada(payloadTrocaSegura()), s.deps);
  assertEquals(r.status, 200);
  assertEquals(await r.json(), {});
  assertEquals(s.metricas.enviados.length, 2);
  assertEquals(s.metricas.carregamentos, 1, "deve carregar nodemailer 1 vez só");
  assertEquals(s.metricas.transportes, 1, "deve abrir 1 único transporte SMTP para os 2 e-mails");
  assertEquals(s.metricas.fechou, 1, "deve fechar o transporte uma vez no finally");
  assertEquals(s.metricas.maxEmVoo, 1, "envio tem de ser estritamente sequencial (sem Promise.all)");
  assertEquals(eventos, [
    "inicio:0:cliente@example.com",
    "fim:0:cliente@example.com",
    "inicio:1:novo@example.com",
    "fim:1:novo@example.com",
  ]);
  assertEquals(s.metricas.configs[0].pool, true);
  assertEquals(s.metricas.configs[0].maxConnections, 1);
  assertEquals(s.metricas.configs[0].maxRequeues, 0);
});

Deno.test("T22-07: email_change fecha o transporte no finally quando o prazo acaba depois do 1º e-mail (sem mandar o 2º)", async () => {
  const originalNow = performance.now;
  const baseNow = originalNow.bind(performance);
  let salto = 0;
  performance.now = () => baseNow() + salto;
  try {
    const s = cenario({
      aoEnviar: () => {
        salto += 4000;
      },
    });
    let r!: Response;
    const logs = await capturandoLogs(async () => {
      r = await handler(requisicaoAssinada(payloadTrocaSegura()), s.deps);
    });
    assertEquals(r.status, 500);
    assertStringIncludes(logs, "tempo_esgotado");
    assertEquals(s.metricas.enviados.length, 1);
    assertEquals(s.metricas.transportes, 1);
    assertEquals(s.metricas.fechou, 1, "transporte precisa ser fechado mesmo quando o prazo estoura entre os 2 e-mails");
  } finally {
    performance.now = originalNow;
  }
});

Deno.test("T22-07: email_change fecha o transporte no finally quando o 2º envio falha no SMTP (sem repetir o 1º)", async () => {
  const s = cenario({
    enviar: (_mensagem, indice) =>
      indice === 1
        ? Promise.reject(Object.assign(new Error("falha no segundo"), { code: "ECONNECTION" }))
        : Promise.resolve({}),
  });
  let r!: Response;
  const logs = await capturandoLogs(async () => {
    r = await handler(requisicaoAssinada(payloadTrocaSegura()), s.deps);
  });
  assertEquals(r.status, 500);
  assertStringIncludes(logs, "envio_falhou");
  assertEquals(s.metricas.enviados.length, 2);
  assertEquals(s.metricas.transportes, 1);
  assertEquals(s.metricas.fechou, 1);
});

Deno.test("T22-07: evento com 1 único e-mail continua sem pool (contrato preservado)", async () => {
  const s = cenario();
  const r = await handler(requisicaoAssinada(payload("signup")), s.deps);
  assertEquals(r.status, 200);
  assertEquals(s.metricas.enviados.length, 1);
  assertEquals(s.metricas.transportes, 1);
  assertEquals(s.metricas.configs[0].pool, undefined);
  assertEquals(s.metricas.fechou, 1);
});
