// Prova TCP real com Nodemailer 10.1.4 para reuso de sessão SMTP em `email_change`.
// Sem rede externa: servidor SMTP descartável em 127.0.0.1.
import {
  assert,
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import nodemailer from "https://esm.sh/nodemailer@10.1.4?target=denonext";
import { handler } from "../auth-send-email/index.ts";
import { abrirSessaoSmtp, ErroDeEnvio } from "./smtp.ts";
import {
  AMBIENTE_HOOK,
  payload,
  requisicaoAssinada,
} from "./auth-email_fixtures.ts";
import {
  AMBIENTE_COMPLETO,
  bancoFalso,
  env,
} from "./email-da-loja_fixtures.ts";

function smtpLocalReal(opcoes: { travarNaSegundaMensagem?: boolean } = {}) {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const porta = (listener.addr as Deno.NetAddr).port;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let accepts = 0;
  let mensagens = 0;
  const destinatarios: string[] = [];
  const conexoesAtivas = new Set<Deno.Conn>();
  let encerrado = false;
  let ultimaConexaoFechouEm: number | undefined;

  const atender = async (conn: Deno.Conn) => {
    conexoesAtivas.add(conn);
    try {
      await conn.write(enc.encode("220 servidor-local ESMTP\r\n"));
      let buf = "";
      let emData = false;
      const chunk = new Uint8Array(4096);
      while (true) {
        const n = await conn.read(chunk);
        if (n === null) break;
        buf += dec.decode(chunk.subarray(0, n));
        while (true) {
          if (emData) {
            const fim = buf.indexOf("\r\n.\r\n");
            if (fim === -1) break;
            buf = buf.slice(fim + 5);
            emData = false;
            mensagens++;
            if (opcoes.travarNaSegundaMensagem && mensagens === 2) {
              // Fica mudo até o cliente encerrar o socket pelo prazo absoluto.
              continue;
            }
            await conn.write(enc.encode("250 OK enfileirado\r\n"));
            continue;
          }
          const nl = buf.indexOf("\r\n");
          if (nl === -1) break;
          const linha = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          const upper = linha.toUpperCase();
          if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
            await conn.write(enc.encode("250-servidor-local\r\n250 SIZE 1024000\r\n"));
          } else if (upper.startsWith("RCPT TO:")) {
            destinatarios.push(linha.slice(8).trim());
            await conn.write(enc.encode("250 OK\r\n"));
          } else if (upper.startsWith("MAIL FROM:") || upper.startsWith("RSET")) {
            await conn.write(enc.encode("250 OK\r\n"));
          } else if (upper === "DATA") {
            emData = true;
            await conn.write(enc.encode("354 Envie os dados\r\n"));
          } else if (upper === "QUIT") {
            await conn.write(enc.encode("221 Tchau\r\n"));
            conn.close();
            return;
          } else {
            await conn.write(enc.encode("250 OK\r\n"));
          }
        }
      }
    } catch {
      // socket derrubado pelo cliente ou encerramento do teste
    } finally {
      if (!encerrado) ultimaConexaoFechouEm = performance.now();
      conexoesAtivas.delete(conn);
      try {
        conn.close();
      } catch { /* já fechada */ }
    }
  };

  const tarefas: Promise<void>[] = [];
  const loop = (async () => {
    try {
      for await (const conn of listener) {
        accepts++;
        tarefas.push(atender(conn));
      }
    } catch {
      // listener fechado
    }
    await Promise.allSettled(tarefas);
  })();

  return {
    accepts: () => accepts,
    mensagens: () => mensagens,
    destinatarios: () => destinatarios,
    ultimaConexaoFechouEm: () => ultimaConexaoFechouEm,
    carregarNodemailer: () =>
      Promise.resolve({
        default: {
          createTransport(config: any) {
            return nodemailer.createTransport({
              ...config,
              host: "127.0.0.1",
              port: porta,
              secure: false,
              ignoreTLS: true,
              auth: undefined,
            });
          },
        },
      }),
    async fechar() {
      if (encerrado) return loop;
      encerrado = true;
      for (const c of conexoesAtivas) {
        try {
          c.close();
        } catch { /* já fechada */ }
      }
      try {
        listener.close();
      } catch { /* já fechado */ }
      await loop;
    },
  };
}

function clienteLoja() {
  const banco = bancoFalso();
  return {
    from(tabela: string) {
      if (tabela !== "store_config") return banco.from(tabela);
      return {
        select: () => ({
          limit: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: { store_name: "Loja TCP" },
                error: null,
              }),
          }),
        }),
      };
    },
  };
}

Deno.test("SMTP sessão TCP real: email_change entrega 2 e-mails em 1 única conexão TCP e fecha a sessão", async () => {
  const servidor = smtpLocalReal();
  try {
    const corpo = payload("email_change");
    corpo.email_data.token_new = "654321";
    corpo.email_data.token_hash_new = "hash-do-atual";

    const r = await handler(requisicaoAssinada(corpo), {
      env: env({ ...AMBIENTE_HOOK, ...AMBIENTE_COMPLETO }),
      criarCliente: () => clienteLoja(),
      smtp: { carregarNodemailer: servidor.carregarNodemailer },
    });

    assertEquals(r.status, 200);
    assertEquals(servidor.mensagens(), 2);
    assertEquals(
      servidor.accepts(),
      1,
      `esperava 1 única conexão TCP para os 2 e-mails, mas abriu ${servidor.accepts()}`,
    );
    assertEquals(servidor.destinatarios(), [
      "<cliente@example.com>",
      "<novo@example.com>",
    ]);
    // Aguarda um instante para observar o fechamento do socket no servidor.
    for (let i = 0; i < 20 && servidor.ultimaConexaoFechouEm() === undefined; i++) {
      await new Promise((res) => setTimeout(res, 15));
    }
    assert(
      servidor.ultimaConexaoFechouEm() !== undefined,
      "sessão SMTP não fechou a conexão TCP ao terminar",
    );
  } finally {
    await servidor.fechar();
  }
});

Deno.test("SMTP sessão TCP real: prazo absoluto derruba o socket reutilizado no 2º e-mail sem reconectar (maxRequeues=0)", async () => {
  const servidor = smtpLocalReal({ travarNaSegundaMensagem: true });
  const SENHA = "senha-ultra-secreta-sessao";
  const remetente = {
    origem: "ambiente",
    usuario: "loja@example.com",
    senha: SENHA,
    motivo: null,
    reserva: null,
  };
  const inicio = performance.now();
  const guarda = setTimeout(() => void servidor.fechar(), 2500);
  const sessao = await abrirSessaoSmtp(remetente, {
    carregarNodemailer: servidor.carregarNodemailer,
    prazoFinalMs: inicio + 500,
  });
  try {
    await sessao.enviar({
      para: "um@example.com",
      assunto: "1",
      html: "<p>1</p>",
      texto: "1",
    });
    const erro = await assertRejects(
      () =>
        sessao.enviar({
          para: "dois@example.com",
          assunto: "2",
          html: "<p>2</p>",
          texto: "2",
        }),
      ErroDeEnvio,
    );
    const ms = performance.now() - inicio;
    assert(ms < 1500, `2º e-mail pendurado levou ${ms} ms`);
    assertEquals(String(erro.message).includes(SENHA), false);
    assertEquals(
      servidor.accepts(),
      1,
      `não pode reconectar após queda pelo prazo (abriu ${servidor.accepts()} conexões)`,
    );
  } finally {
    sessao.fechar();
    clearTimeout(guarda);
    for (let i = 0; i < 20 && servidor.ultimaConexaoFechouEm() === undefined; i++) {
      await new Promise((res) => setTimeout(res, 15));
    }
    assert(
      servidor.ultimaConexaoFechouEm() !== undefined,
      "socket reutilizado não foi encerrado no servidor",
    );
    await servidor.fechar();
  }
});

Deno.test("abrirSessaoSmtp: bordas de remetente, destinatário vazio, sessão fechada, prazo vencido e sigilo da senha", async () => {
  const SENHA = "senha-secreta-bordas";
  const remetente = {
    origem: "painel",
    usuario: "loja@gmail.com",
    senha: SENHA,
    motivo: null,
    reserva: null,
  };

  let carregou = 0;
  await assertRejects(
    () =>
      abrirSessaoSmtp(
        { origem: "nenhum", usuario: null, senha: null, reserva: null },
        {
          carregarNodemailer: () => {
            carregou++;
            return Promise.resolve({ default: { createTransport: () => ({}) } });
          },
        },
      ),
    Error,
    "SMTP nao configurado",
  );
  assertEquals(carregou, 0);

  let envios = 0;
  let fechou = 0;
  const sessao = await abrirSessaoSmtp(remetente, {
    carregarNodemailer: () =>
      Promise.resolve({
        default: {
          createTransport: () => ({
            sendMail() {
              envios++;
              return Promise.reject(
                Object.assign(new Error(`535 senha ${SENHA} inválida`), {
                  code: "EAUTH",
                  responseCode: 535,
                }),
              );
            },
            close() {
              fechou++;
            },
          }),
        },
      }),
  });

  await assertRejects(
    () => sessao.enviar({ para: "", assunto: "x", html: "<p>x</p>" }),
    Error,
    "destinatario vazio",
  );
  assertEquals(envios, 0);

  const erroEnvio = await assertRejects(
    () => sessao.enviar({ para: "a@example.com", assunto: "x", html: "<p>x</p>" }),
    ErroDeEnvio,
  );
  assertEquals(erroEnvio.codigo, "EAUTH");
  assertEquals(erroEnvio.respostaSmtp, 535);
  assertEquals(JSON.stringify(erroEnvio).includes(SENHA), false);
  assertEquals(String(erroEnvio.message).includes(SENHA), false);

  sessao.fechar();
  sessao.fechar(); // idempotente
  assertEquals(fechou, 1);

  const erroFechada = await assertRejects(
    () => sessao.enviar({ para: "a@example.com", assunto: "x", html: "<p>x</p>" }),
    ErroDeEnvio,
  );
  assertEquals(erroFechada.codigo, "ECONNECTION");

  // Prazo vencido ANTES de enviar o próximo e-mail não chama sendMail
  let enviosPrazo = 0;
  const sessaoPrazo = await abrirSessaoSmtp(remetente, {
    prazoFinalMs: performance.now() + 50,
    carregarNodemailer: () =>
      Promise.resolve({
        default: {
          createTransport: () => ({
            sendMail() {
              enviosPrazo++;
              return Promise.resolve({});
            },
            close() {},
          }),
        },
      }),
  });
  await new Promise((r) => setTimeout(r, 70));
  const erroPrazo = await assertRejects(
    () => sessaoPrazo.enviar({ para: "a@example.com", assunto: "x", html: "<p>x</p>" }),
    ErroDeEnvio,
  );
  assertEquals(erroPrazo.codigo, "ETIMEDOUT");
  assertEquals(enviosPrazo, 0);
  sessaoPrazo.fechar();
});
