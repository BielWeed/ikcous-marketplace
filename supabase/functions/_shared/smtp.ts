// @ts-nocheck
/**
 * O unico lugar do projeto que fala SMTP.
 *
 * PORTA 465, E NAO 587
 *   Medido na propria edge function em 19/08/2026, com uma sonda descartavel:
 *   a 465 abre em 48 ms e `verify()` autentica com a senha de aplicativo do
 *   Gmail. A doc do Supabase declara que "outgoing connections to ports 25 and
 *   587 are not allowed" — e a 587 e' justamente a porta que o painel de Auth
 *   usa e que funciona LA, porque o GoTrue nao e' a edge function. Confundir os
 *   dois lados ja custou tempo antes.
 *
 *   (No mesmo teste o TCP da 587 tambem abriu, contra a doc. NAO tome isso como
 *   permissao: so' o TCP foi medido, nunca a autenticacao por ela. O que esta'
 *   provado ponta a ponta e' a 465.)
 *
 * NODEMAILER POR `npm:`
 *   A mesma sonda validou o import por `npm:` no runtime da edge function
 *   com a versao 9.0.5. Deno Deploy NAO e' o mesmo produto.
 *
 * A SENHA NUNCA SAI DAQUI
 *   Nem em log, nem em mensagem de erro, nem em resposta HTTP. O erro do
 *   transporte e' reembrulhado antes de subir, porque ele carrega a config
 *   inteira junto — e config inclui a senha. O reembrulho (`ErroDeEnvio`) leva
 *   so' tres coisas de lista fechada para quem precisa explicar a falha: o
 *   codigo do transporte, o codigo numerico da resposta SMTP e o codigo
 *   estendido (5.7.8...) quando ele esta numa lista curta. Nunca o texto.
 *
 * QUEM ENVIA VEM RESOLVIDO (14/10/2026)
 *   `enviarEmail` EXIGE o remetente que `resolverRemetente`
 *   (`_shared/email-da-loja.ts`) devolve — o Gmail que a lojista cadastrou no
 *   painel ou, na falta dele, os segredos SMTP_USER/SMTP_PASSWORD do ambiente.
 *   O antigo `remetenteConfigurado()` sincrono foi APAGADO: um chamador que
 *   esquecesse o `await` do resolvedor testaria `!Promise`.
 *
 * POR QUE LANCA EM VEZ DE DEVOLVER `false`
 *   Quem chama precisa da causa para decidir o que dizer na tela. Engolir a
 *   excecao aqui recriaria o defeito que esta inversao existe para matar: a
 *   promessa de entrega que ninguem sabe se aconteceu (#86).
 *
 * POR QUE O IMPORT E' TARDIO, E NAO NO TOPO
 *   `npm run test:edge` roda `deno test` sobre esta pasta numa maquina que tem
 *   node_modules do npm. Vendo node_modules, o Deno se recusa a resolver
 *   `npm:` sozinho e o import ESTATICO derruba a suite inteira com
 *   "Could not find a matching package" — no CI tambem, que roda `npm ci`
 *   antes. Medido em 19/08/2026.
 *
 *   Import dentro da funcao resolve isso sem trocar o especificador `npm:`,
 *   que e' o unico que foi PROVADO no runtime da edge function. De quebra, loja
 *   com SMTP nao configurado nunca paga o custo de carregar a biblioteca.
 *
 *   Os testes de prazo carregam a mesma versao via esm.sh em TCP local.
 *   Isso nao prova o import `npm:` no runtime da edge function hospedada.
 */

import { connect } from "node:net";
import { connect as conectarTls } from "node:tls";
import { classificarFalhaDeEnvio } from "./email-da-loja.ts";

const HOST = "smtp.gmail.com";
const PORTA = 465;

/** Os unicos codigos estendidos que sobem (lista FECHADA; ver o cabecalho). */
const CODIGOS_ESTENDIDOS = new Set(["5.7.8", "5.7.9", "5.7.14", "5.4.5"]);

// Esses códigos são de DNS ou abertura TCP, antes de qualquer login no Gmail.
const CODIGOS_DE_ABERTURA = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EDNS",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
]);

export function falhouAntesDoLogin(codigo: string | null): boolean {
  return codigo !== null && CODIGOS_DE_ABERTURA.has(codigo);
}

/**
 * A falha do transporte, sem o texto original. A mensagem e' FIXA (a mesma de
 * sempre: `SMTP: envio recusado (<codigo>)`); o resto sao campos tipados que
 * `classificarFalhaDeEnvio` transforma numa causa que a lojista entende.
 */
export class ErroDeEnvio extends Error {
  codigo: string | null;
  respostaSmtp: number | null;
  codigoEstendido: string | null;

  constructor(e) {
    super(`SMTP: envio recusado (${e?.code ?? "sem codigo"})`);
    this.codigo = typeof e?.code === "string" ? e.code : null;
    this.respostaSmtp =
      Number.isInteger(e?.responseCode) && e.responseCode >= 400 &&
        e.responseCode < 600
        ? e.responseCode
        : null;
    const achado = /\b([245]\.\d{1,3}\.\d{1,3})\b/.exec(
      typeof e?.response === "string" ? e.response : "",
    );
    this.codigoEstendido = achado && CODIGOS_ESTENDIDOS.has(achado[1])
      ? achado[1]
      : null;
  }
}

/**
 * O resto do orcamento ate `prazoFinalMs`, em ms INTEIROS (`performance.now`);
 * 0 = acabou (inclui prazo invalido). E' a conta que decide se o SMTP ainda
 * abre conexao — e quem chama o SMTP com prazo usa ESTA mesma, nunca outra: com
 * 0,6 ms o hook seguia (`ms <= 0`) e o SMTP recusava (ETIMEDOUT), e a falha de
 * envio que nao aconteceu ia parar no painel (26/11/2026).
 */
export function msAtePrazo(prazoFinalMs: number): number {
  const ms = Math.floor(prazoFinalMs - performance.now());
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** Quem envia tem de vir de `resolverRemetente` — e ter usuario e senha. */
function conferirRemetente(remetente) {
  // `then` presente = Promise: o chamador esqueceu o `await` do resolvedor.
  if (!remetente || typeof remetente !== "object" || typeof remetente.then === "function") {
    throw new Error("SMTP: remetente nao informado (use resolverRemetente)");
  }
  const origemValida = remetente.origem === "painel" ||
    remetente.origem === "ambiente";
  if (!origemValida || !remetente.usuario || !remetente.senha) {
    throw new Error("SMTP nao configurado: falta SMTP_USER ou SMTP_PASSWORD");
  }
}

async function abrirTransporte({ usuario, senha }, deps, opcoesDoPrazo?) {
  // Ver o cabecalho: tardio de proposito, para a suite de testes nao morrer na
  // resolucao do especificador `npm:`.
  const { default: nodemailer } = await (deps?.carregarNodemailer
    ? deps.carregarNodemailer()
    : import("npm:nodemailer@10.1.4"));
  return nodemailer.createTransport({
    host: HOST,
    port: PORTA,
    secure: true,
    auth: { user: usuario, pass: senha },
    ...opcoesDoPrazo?.(),
  });
}

function abrirSocketSmtp(opcoes, deps, callback) {
  const destino = { host: opcoes.host, port: opcoes.port };
  const seguro = opcoes.secure === true;
  // No runtime da Supabase, adicionar TLS a um TCP já aberto trava no handshake.
  // A porta 465 precisa de TLS desde o início, com validação do nome do Gmail.
  const socket = seguro
    ? (deps?.conectarTls ?? conectarTls)({
      ...destino,
      servername: destino.host,
      rejectUnauthorized: true,
    })
    : connect(destino);
  const evento = seguro ? "secureConnect" : "connect";
  function falhou(erro) {
    socket.removeListener(evento, pronto);
    const codigo = typeof erro?.code === "string" ? erro.code : null;
    // Não converte uma recusa de certificado ou outro erro do handshake em
    // falha de DNS, nem envia o detalhe original ao chamador.
    if (seguro && codigo !== "ETIMEDOUT" && !falhouAntesDoLogin(codigo)) {
      callback(Object.assign(new Error("SMTP: falha na conexão TLS"), { code: "ESOCKET" }));
    } else {
      callback(erro);
    }
  }
  function pronto() {
    socket.removeListener("error", falhou);
    callback(null, { connection: socket, secured: seguro });
  }
  socket.once(evento, pronto);
  socket.once("error", falhou);
  return socket;
}

async function executarNoTransporte(credencial, deps, acao) {
  let socket;
  let relogio;
  let transporter;
  const prazo = deps?.prazoFinalMs;
  const erroDePrazo = () => Object.assign(new Error("SMTP: prazo esgotado"), { code: "ETIMEDOUT" });
  const restante = () => {
    const ms = msAtePrazo(prazo);
    if (ms === 0) throw erroDePrazo();
    return ms;
  };
  // Opt-in de prazo: sem `prazoFinalMs`, `createTransport` recebe só as chaves
  // base (host, port, secure, auth), preservando os testes existentes.
  const opcoesDoPrazo = prazo === undefined ? undefined : () => ({
    connectionTimeout: restante(),
    greetingTimeout: restante(),
    socketTimeout: restante(),
    dnsTimeout: restante(),
    // close() do transporte sem pool NÃO encerra envios ativos. O socket é
    // nosso para poder destruí-lo no prazo TOTAL, mesmo com bytes pingando.
    getSocket(opcoes, callback) {
      try {
        const ms = restante();
        socket = abrirSocketSmtp(opcoes, deps, callback);
        relogio = setTimeout(() => socket.destroy(erroDePrazo()), ms);
      } catch (erro) {
        callback(erro);
      }
    },
  });
  try {
    // Reconfere o prazo DEPOIS do import tardio: nunca inicia operação atrasada.
    transporter = await abrirTransporte(credencial, deps, opcoesDoPrazo);
    await acao(transporter);
  } catch (e) {
    // Reembrulha: o erro do nodemailer carrega o objeto de configuracao, e com
    // ele a senha, para o log de quem chamar.
    throw new ErroDeEnvio(e);
  } finally {
    clearTimeout(relogio);
    socket?.destroy();
    transporter?.close?.();
  }
}

async function enviarPor(credencial, { para, assunto, html, texto }, deps) {
  await executarNoTransporte(credencial, deps, (transporter) =>
    transporter.sendMail({
      from: credencial.usuario,
      to: para,
      subject: assunto,
      html,
      ...(texto === undefined ? {} : { text: texto }),
    })
  );
}

/** Saude do envio: melhor esforco, nunca lanca e nunca atrasa o envio por erro dela. */
async function registrar(remetente, resultado) {
  try {
    await remetente.registrarSaude?.(resultado);
  } catch {
    // nada: a saude e' um aviso, nao pode virar outra falha
  }
}

/**
 * Envia UM e-mail. `remetente` e' o que `resolverRemetente` devolveu.
 *
 * Remetente do PAINEL recusado no login (EAUTH: a lojista trocou a senha da
 * conta e o Google revogou a senha de app, por exemplo) tenta UMA vez o do
 * ambiente, se ele existir: o que funcionava antes do painel nao para por
 * causa dele. A recusa do painel fica na saude do envio mesmo assim.
 *
 * Devolve `{ origem }` — quem de fato enviou.
 */
export async function enviarEmail(
  mensagem: { para: string; assunto: string; html: string; texto?: string },
  remetente,
  deps?,
): Promise<{ origem: string }> {
  conferirRemetente(remetente);
  if (!mensagem?.para) {
    throw new Error("SMTP: destinatario vazio");
  }
  try {
    await enviarPor(remetente, mensagem, deps);
    await registrar(remetente, { ok: true, origem: remetente.origem });
    return { origem: remetente.origem };
  } catch (erro) {
    await registrar(remetente, {
      ok: false,
      origem: remetente.origem,
      motivo: classificarFalhaDeEnvio(erro),
    });
    const reserva = remetente.origem === "painel" ? remetente.reserva : null;
    if (!(erro instanceof ErroDeEnvio) || erro.codigo !== "EAUTH" || !reserva) {
      throw erro;
    }
    try {
      await enviarPor(reserva, mensagem, deps);
    } catch (erroDaReserva) {
      await registrar(remetente, {
        ok: false,
        origem: "ambiente",
        motivo: classificarFalhaDeEnvio(erroDaReserva),
      });
      throw erroDaReserva;
    }
    await registrar(remetente, { ok: true, origem: "ambiente" });
    return { origem: "ambiente" };
  }
}

/**
 * Confere o login SEM mandar mensagem (`transporter.verify()`: conecta e
 * autentica). E' o que o `salvar` do painel faz antes de gravar a senha nova.
 * Lanca `ErroDeEnvio` na falha — nunca com o texto original.
 */
export async function verificarRemetente(remetente, deps?): Promise<void> {
  conferirRemetente(remetente);
  await executarNoTransporte(remetente, deps, (transporter) =>
    transporter.verify()
  );
}

/**
 * Abre UMA sessao SMTP reutilizavel (`pool: true`, 1 conexao, sem requeue)
 * para enviar mais de uma mensagem em sequencia (ex.: `email_change` com
 * confirmacao dupla no `auth-send-email`), pagando TCP+TLS+AUTH uma unica vez.
 *
 * Quem chama E' responsavel por chamar `fechar()` em `finally` — o transporte
 * pooled mantem o socket aberto ate `close()`. `maxRequeues: 0` impede que o
 * pool reenvie sozinho quando o prazo absoluto derruba o socket.
 */
export async function abrirSessaoSmtp(
  remetente,
  deps?,
): Promise<{
  enviar: (
    mensagem: { para: string; assunto: string; html: string; texto?: string },
  ) => Promise<{ origem: string }>;
  fechar: () => void;
}> {
  conferirRemetente(remetente);
  const sockets = new Set();
  let relogio;
  let transporter;
  let encerrada = false;
  const prazo = deps?.prazoFinalMs;
  const erroDePrazo = () =>
    Object.assign(new Error("SMTP: prazo esgotado"), { code: "ETIMEDOUT" });
  const restante = () => {
    const ms = msAtePrazo(prazo);
    if (ms === 0) throw erroDePrazo();
    return ms;
  };
  const fechar = () => {
    if (encerrada) return;
    encerrada = true;
    clearTimeout(relogio);
    relogio = undefined;
    for (const s of sockets) {
      try {
        s.destroy();
      } catch {
        // ja fechado
      }
    }
    sockets.clear();
    try {
      transporter?.close?.();
    } catch {
      // ja fechado
    }
  };
  const destruirSocketsPorPrazo = () => {
    relogio = undefined;
    for (const s of sockets) {
      try {
        s.destroy(erroDePrazo());
      } catch {
        // ja fechado
      }
    }
  };
  const opcoesDaSessao = () => ({
    pool: true,
    maxConnections: 1,
    maxMessages: 10,
    maxRequeues: 0,
    ...(prazo === undefined ? {} : {
      connectionTimeout: restante(),
      greetingTimeout: restante(),
      socketTimeout: restante(),
      dnsTimeout: restante(),
      getSocket(opcoes, callback) {
        try {
          if (encerrada) throw erroDePrazo();
          const ms = restante();
          const socket = abrirSocketSmtp(opcoes, deps, callback);
          sockets.add(socket);
          socket.once("close", () => sockets.delete(socket));
          if (relogio === undefined) {
            relogio = setTimeout(destruirSocketsPorPrazo, ms);
          }
        } catch (erro) {
          callback(erro);
        }
      },
    }),
  });
  try {
    // Reconfere o prazo DEPOIS do import tardio: nunca inicia operacao atrasada.
    transporter = await abrirTransporte(remetente, deps, opcoesDaSessao);
  } catch (e) {
    fechar();
    throw new ErroDeEnvio(e);
  }
  return {
    async enviar(mensagem) {
      if (!mensagem?.para) {
        throw new Error("SMTP: destinatario vazio");
      }
      if (encerrada) {
        throw new ErroDeEnvio(
          Object.assign(new Error("SMTP: sessao encerrada"), {
            code: "ECONNECTION",
          }),
        );
      }
      if (prazo !== undefined && msAtePrazo(prazo) === 0) {
        throw new ErroDeEnvio(erroDePrazo());
      }
      try {
        await transporter.sendMail({
          from: remetente.usuario,
          to: mensagem.para,
          subject: mensagem.assunto,
          html: mensagem.html,
          ...(mensagem.texto === undefined ? {} : { text: mensagem.texto }),
        });
        return { origem: remetente.origem };
      } catch (e) {
        throw new ErroDeEnvio(e);
      }
    },
    fechar,
  };
}
