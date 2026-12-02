// @ts-nocheck
/**
 * Testes da send-push (PUSH-010, #80).
 *
 * Nada aqui toca a internet: o "push service" é um servidor HTTP local que
 * responde o status que o teste mandar. O que se prova é o que dá para provar
 * sem produção — que a biblioteca é chamada pela API que ela tem, que a
 * requisição sai com os cabeçalhos do RFC 8291, que 410 apaga a inscrição e que
 * a contagem devolvida bate com o que aconteceu.
 *
 * O que NÃO se prova aqui, e continua sendo a PUSH-030: se as chaves VAPID
 * existem no ambiente da função em produção.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import * as webpush from "jsr:@negrel/webpush@0.3.0";
import { aceitarPushServiceLocalSoNosTestes } from "../_shared/endpoint-de-push.ts";
import { comTempoLimite } from "../_shared/webpush.ts";
import {
  base64UrlParaBytes,
  bytesParaBase64Url,
  carregarChavesVapid,
  classificarFalha,
  endpointResumido,
  enviarComOrcamentoDeTempo,
  enviarParaInscritos,
  handler,
  jwkDoParVapidCru,
  opcoesDeEnvioDoAviso,
  paginarTudo,
  resumir,
  TTL_DA_CAMPANHA_S,
  TTL_DO_STATUS_DO_PEDIDO_S,
} from "./index.ts";

// ---------------------------------------------------------------------------
// O bug que originou a PUSH-010
// ---------------------------------------------------------------------------

Deno.test("a biblioteca não tem sendNotification — era o que o código antigo chamava", () => {
  // Este teste é o registro do defeito. Até 05/08/2026 a função fazia
  // `await webpush.sendNotification(...)`, que estourava
  // `TypeError: webpush.sendNotification is not a function` em TODA inscrição.
  // Se um dia a biblioteca ganhar esse export, este teste falha e alguém
  // reavalia — mas o caminho certo continua sendo ApplicationServer.
  assertEquals(typeof (webpush as any).sendNotification, "undefined");
  assertEquals(typeof webpush.ApplicationServer, "function");
  assertEquals(typeof webpush.importVapidKeys, "function");
});

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------

Deno.test("base64url vai e volta sem perder byte", () => {
  const original = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assertEquals([...base64UrlParaBytes(bytesParaBase64Url(original))], [
    ...original,
  ]);
});

Deno.test("base64url não emite +, / nem =", () => {
  // 0xFB 0xFF 0xBF em base64 padrão é "+/+/" — o teste existe para pegar
  // exatamente a troca de alfabeto que quebraria a assinatura VAPID.
  const texto = bytesParaBase64Url(new Uint8Array([251, 255, 191, 251, 255]));
  assertEquals(/[+/=]/.test(texto), false);
});

// ---------------------------------------------------------------------------
// Chaves VAPID
// ---------------------------------------------------------------------------

/** Gera um par VAPID e devolve nos dois formatos que o ambiente pode ter. */
async function parVapidDeTeste() {
  const par = await webpush.generateVapidKeys({ extractable: true });
  const publicaCrua = new Uint8Array(
    await crypto.subtle.exportKey("raw", par.publicKey),
  );
  const jwkPrivada = await crypto.subtle.exportKey("jwk", par.privateKey);
  return {
    par,
    base64url: {
      publica: bytesParaBase64Url(publicaCrua),
      privada: jwkPrivada.d,
    },
    jwk: await webpush.exportVapidKeys(par),
  };
}

Deno.test("chave em base64url vira um par que assina e verifica", async () => {
  const { base64url } = await parVapidDeTeste();
  const importado = await carregarChavesVapid(
    base64url.publica,
    base64url.privada,
  );

  // A prova de que a conversão preservou o par: assina com a privada
  // reconstruída e verifica com a pública reconstruída. Se X, Y ou d tivessem
  // sido fatiados errado, a verificação daria falso em vez de estourar.
  const mensagem = new TextEncoder().encode("ikcous");
  const assinatura = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    importado.privateKey,
    mensagem,
  );
  const confere = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    importado.publicKey,
    assinatura,
    mensagem,
  );
  assert(confere, "a assinatura da chave convertida não verificou");
});

Deno.test("chave em base64url e chave em JWK produzem a MESMA pública", async () => {
  const { base64url, jwk } = await parVapidDeTeste();

  const porCru = await carregarChavesVapid(base64url.publica, base64url.privada);
  const porJson = await carregarChavesVapid(
    JSON.stringify(jwk.publicKey),
    JSON.stringify(jwk.privateKey),
  );

  const cru = new Uint8Array(await crypto.subtle.exportKey("raw", porCru.publicKey));
  const json = new Uint8Array(
    await crypto.subtle.exportKey("raw", porJson.publicKey),
  );
  assertEquals([...cru], [...json]);
});

Deno.test("chave ausente diz QUAL variável falta", async () => {
  const erro = await carregarChavesVapid(undefined, "qualquer").catch((e) => e);
  assertStringIncludes(erro.message, "VAPID_PUBLIC_KEY");

  const erroDois = await carregarChavesVapid("qualquer", "").catch((e) => e);
  assertStringIncludes(erroDois.message, "VAPID_PRIVATE_KEY");
});

Deno.test("formato misto é recusado antes de virar erro de curva", async () => {
  const { base64url, jwk } = await parVapidDeTeste();
  const erro = await carregarChavesVapid(
    JSON.stringify(jwk.publicKey),
    base64url.privada,
  ).catch((e) => e);
  assertStringIncludes(erro.message, "formatos diferentes");
});

Deno.test("pública com tamanho errado é recusada com o tamanho medido", () => {
  let erro: Error | null = null;
  try {
    jwkDoParVapidCru(bytesParaBase64Url(new Uint8Array(64)), "x".repeat(43));
  } catch (e) {
    erro = e as Error;
  }
  assert(erro, "esperava recusa");
  assertStringIncludes(erro.message, "65 bytes");
  assertStringIncludes(erro.message, "veio 64");
});

Deno.test("privada com tamanho errado é recusada", async () => {
  const { base64url } = await parVapidDeTeste();
  let erro: Error | null = null;
  try {
    jwkDoParVapidCru(base64url.publica, bytesParaBase64Url(new Uint8Array(31)));
  } catch (e) {
    erro = e as Error;
  }
  assert(erro, "esperava recusa");
  assertStringIncludes(erro.message, "32 bytes");
});

// ---------------------------------------------------------------------------
// Classificação de falha
// ---------------------------------------------------------------------------

Deno.test("410 e 404 marcam a inscrição como morta; 401 e 429 não", () => {
  const paraStatus = (status: number) =>
    classificarFalha(new webpush.PushMessageError(new Response(null, { status })));

  assertEquals(paraStatus(410).inscricaoMorta, true);
  assertEquals(paraStatus(404).inscricaoMorta, true);
  assertEquals(paraStatus(401).inscricaoMorta, false);
  assertEquals(paraStatus(429).inscricaoMorta, false);
  assertEquals(paraStatus(410).status, 410);
});

Deno.test("erro que não é do push service vira motivo legível", () => {
  const classificado = classificarFalha(
    new TypeError("webpush.sendNotification is not a function"),
  );
  assertEquals(classificado.status, null);
  assertEquals(classificado.inscricaoMorta, false);
  assertEquals(classificado.motivo, "Falha ao enviar.");
});

Deno.test("erro só com response no formato certo também é reconhecido", () => {
  // Sem instanceof: cobre o caso de a biblioteca ser carregada duas vezes e o
  // PushMessageError das duas cópias não ser o mesmo construtor. Sem este
  // caminho, uma inscrição expirada deixaria de ser removida e ficaria falhando
  // para sempre.
  const classificado = classificarFalha({
    response: new Response(null, { status: 410 }),
  });
  assertEquals(classificado.inscricaoMorta, true);
});

// ---------------------------------------------------------------------------
// Endpoint e resumo
// ---------------------------------------------------------------------------

Deno.test("endpoint é encurtado e não publica o token inteiro", () => {
  const inteiro =
    "https://fcm.googleapis.com/fcm/send/cTOKENsecretoMUITOlongo123456789";
  const curto = endpointResumido(inteiro);
  assertEquals(curto, "https://fcm.googleapis.com/…23456789");
  assertEquals(curto.includes("cTOKENsecreto"), false);
});

Deno.test("endpoint inválido não estoura o resumo", () => {
  assertEquals(endpointResumido("nao-e-url"), "(endpoint inválido)");
});

Deno.test("resumir agrupa por motivo e conta certo", () => {
  const resumo = resumir([
    { endpoint: "https://a.example/p/aaaaaaaa1", ok: true },
    { endpoint: "https://a.example/p/aaaaaaaa2", ok: true },
    {
      endpoint: "https://a.example/p/aaaaaaaa3",
      ok: false,
      motivo: "push service respondeu 401",
      status: 401,
    },
    {
      endpoint: "https://a.example/p/aaaaaaaa4",
      ok: false,
      motivo: "push service respondeu 401",
      status: 401,
    },
    {
      endpoint: "https://a.example/p/aaaaaaaa5",
      ok: false,
      motivo: "push service respondeu 410",
      status: 410,
      removida: true,
    },
  ]);

  assertEquals(resumo.total, 5);
  assertEquals(resumo.enviados, 2);
  assertEquals(resumo.falharam, 3);
  assertEquals(resumo.removidas, 1);
  assertEquals(resumo.falhas.length, 2);
  // Ordenado por quantidade: o 401 (2) vem antes do 410 (1).
  assertEquals(resumo.falhas[0].status, 401);
  assertEquals(resumo.falhas[0].quantidade, 2);
  assertEquals(resumo.falhas[1].status, 410);
  assertEquals(resumo.falhas[1].quantidade, 1);
});

Deno.test("resumo de envio 100% falho não tem nenhum enviado", () => {
  const resumo = resumir([
    { endpoint: "https://a.example/p/x", ok: false, motivo: "boom", status: null },
  ]);
  assertEquals(resumo.enviados, 0);
  assertEquals(resumo.falharam, 1);
});

// ---------------------------------------------------------------------------
// Envio ponta a ponta contra um push service local
// ---------------------------------------------------------------------------

/** Gera uma inscrição de navegador válida (p256dh de verdade, auth de 16 bytes). */
async function inscricaoDeTeste(endpoint: string) {
  const par = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"],
  );
  const bruta = new Uint8Array(
    await crypto.subtle.exportKey("raw", par.publicKey),
  );
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    endpoint,
    p256dh: bytesParaBase64Url(bruta),
    auth: bytesParaBase64Url(auth),
  };
}

/**
 * Sobe um push service falso. `statusPorCaminho` decide o que responder para
 * cada endpoint, e `recebidas` guarda o que chegou para o teste inspecionar.
 */
function pushServiceFalso(statusPorCaminho: Record<string, number>) {
  // Map, e não indexação de objeto: `obj[variavel]` dispara
  // security/detect-object-injection e sobe a catraca de lint.
  const status = new Map(Object.entries(statusPorCaminho));
  const recebidas: { caminho: string; headers: Headers; corpo: Uint8Array }[] =
    [];
  // O push service é `http://localhost:porta`, que a trava de endereço de
  // `enviarParaInscritos` recusa em produção; a brecha vale só até `encerrar`.
  const desfazerBrecha = aceitarPushServiceLocalSoNosTestes();
  const servidor = Deno.serve({ port: 0, onListen: () => {} }, async (req) => {
    const caminho = new URL(req.url).pathname;
    recebidas.push({
      caminho,
      headers: req.headers,
      corpo: new Uint8Array(await req.arrayBuffer()),
    });
    return new Response(null, { status: status.get(caminho) ?? 201 });
  });
  return {
    recebidas,
    base: `http://localhost:${servidor.addr.port}`,
    encerrar: () => {
      desfazerBrecha();
      return servidor.shutdown();
    },
  };
}

async function servidorDeAplicacao() {
  const { base64url } = await parVapidDeTeste();
  return await webpush.ApplicationServer.new({
    contactInformation: "mailto:teste@ikcous.local",
    vapidKeys: await carregarChavesVapid(base64url.publica, base64url.privada),
  });
}

Deno.test("envia de verdade: 201 conta como entregue e a requisição segue o RFC 8291", async () => {
  const service = pushServiceFalso({ "/p/ok": 201 });
  try {
    const servidor = await servidorDeAplicacao();
    const inscricao = await inscricaoDeTeste(`${service.base}/p/ok`);

    const itens = await enviarParaInscritos({
      servidor,
      inscricoes: [inscricao],
      mensagem: JSON.stringify({ title: "Oi", body: "tudo certo" }),
    });

    assertEquals(itens.length, 1);
    assertEquals(itens[0].ok, true);

    assertEquals(service.recebidas.length, 1);
    const req = service.recebidas[0];
    assertEquals(req.headers.get("content-encoding"), "aes128gcm");
    assertStringIncludes(req.headers.get("authorization") ?? "", "vapid t=");
    assertStringIncludes(req.headers.get("authorization") ?? "", ", k=");
    assert(req.corpo.length > 0, "o corpo cifrado não pode ir vazio");
    // O corpo TEM de estar cifrado: o título não pode aparecer em claro.
    assertEquals(new TextDecoder().decode(req.corpo).includes("tudo certo"), false);
  } finally {
    await service.encerrar();
  }
});

Deno.test("410 apaga a inscrição; 401 não apaga", async () => {
  const service = pushServiceFalso({
    "/p/morta": 410,
    "/p/semchave": 401,
    "/p/ok": 201,
  });
  const apagadas: string[] = [];
  try {
    const servidor = await servidorDeAplicacao();
    const inscricoes = [
      await inscricaoDeTeste(`${service.base}/p/morta`),
      await inscricaoDeTeste(`${service.base}/p/semchave`),
      await inscricaoDeTeste(`${service.base}/p/ok`),
    ];

    const itens = await enviarParaInscritos({
      servidor,
      inscricoes,
      mensagem: "{}",
      aoDetectarMorta: (endpoint: string) => {
        apagadas.push(endpoint);
        return Promise.resolve();
      },
    });

    assertEquals(itens.map((i: any) => i.ok), [false, false, true]);
    assertEquals(itens[0].status, 410);
    assertEquals(itens[0].removida, true);
    assertEquals(itens[1].status, 401);
    assertEquals(itens[1].removida, false);
    assertEquals(apagadas, [inscricoes[0].endpoint]);

    const resumo = resumir(itens);
    assertEquals(resumo.enviados, 1);
    assertEquals(resumo.falharam, 2);
    assertEquals(resumo.removidas, 1);
  } finally {
    await service.encerrar();
  }
});

for (const status of [401, 429, 500, 502, 503, null]) {
  Deno.test(`falha temporária ${status ?? "de rede"} não apaga a inscrição e conta como falha, não como morta`, async () => {
    const erro = status === null
      ? new TypeError("falha de rede de teste")
      : new webpush.PushMessageError(new Response(null, { status }));
    const apagadas: string[] = [];
    let tentativas = 0;
    const servidor = {
      subscribe: () => ({
        pushTextMessage: () => {
          tentativas++;
          return Promise.reject(erro);
        },
      }),
    };
    const inscricao = { endpoint: "https://push.example/p/temporaria", p256dh: "x", auth: "y" };
    const itens = await enviarParaInscritos({
      servidor,
      inscricoes: [inscricao],
      mensagem: "{}",
      aoDetectarMorta: (endpoint: string) => {
        apagadas.push(endpoint);
        return Promise.resolve();
      },
    });

    assertEquals(tentativas, 1);
    assertEquals(itens.length, 1);
    assertEquals(itens[0].ok, false);
    assertEquals(itens[0].status, status);
    assertEquals(itens[0].removida, false);
    assertEquals(
      itens[0].motivo,
      status === null
        ? "Falha ao enviar."
        : `O serviço de notificação recusou o envio (HTTP ${status}).`,
    );
    assertEquals(apagadas, []);
    const resumo = resumir(itens);
    assertEquals(resumo.total, 1);
    assertEquals(resumo.enviados, 0);
    assertEquals(resumo.falharam, 1);
    assertEquals(resumo.removidas, 0);
    assertEquals(resumo.falhas.length, 1);
    assertEquals(resumo.falhas[0].status, status);
    assertEquals(resumo.falhas[0].quantidade, 1);
  });
}

Deno.test("falha ao apagar a inscrição não derruba o envio", async () => {
  const service = pushServiceFalso({ "/p/morta": 410 });
  // O caminho testado LOGA o erro de propósito; sem silenciar, a saída do CI
  // fica com um stack trace que parece teste quebrado e não é.
  const console_error = console.error;
  console.error = () => {};
  try {
    const servidor = await servidorDeAplicacao();
    const itens = await enviarParaInscritos({
      servidor,
      inscricoes: [await inscricaoDeTeste(`${service.base}/p/morta`)],
      mensagem: "{}",
      aoDetectarMorta: () => Promise.reject(new Error("banco fora do ar")),
    });
    assertEquals(itens[0].ok, false);
    assertEquals(itens[0].removida, false);
  } finally {
    console.error = console_error;
    await service.encerrar();
  }
});

Deno.test("lote não perde nem embaralha inscrição", async () => {
  const service = pushServiceFalso({ "/p/2": 410 });
  try {
    const servidor = await servidorDeAplicacao();
    const inscricoes = [
      await inscricaoDeTeste(`${service.base}/p/1`),
      await inscricaoDeTeste(`${service.base}/p/2`),
      await inscricaoDeTeste(`${service.base}/p/3`),
      await inscricaoDeTeste(`${service.base}/p/4`),
      await inscricaoDeTeste(`${service.base}/p/5`),
    ];

    const itens = await enviarParaInscritos({
      servidor,
      inscricoes,
      mensagem: "{}",
      tamanhoDoLote: 2,
    });

    assertEquals(itens.length, 5);
    assertEquals(
      itens.map((i: any) => i.endpoint),
      inscricoes.map((i) => i.endpoint),
    );
    assertEquals(itens.map((i: any) => i.ok), [true, false, true, true, true]);
  } finally {
    await service.encerrar();
  }
});

// ---------------------------------------------------------------------------
// Urgência e TTL no fio (RFC 8030) — aviso ao lojista × campanha para clientes
// ---------------------------------------------------------------------------

Deno.test("enviarParaInscritos sem opcoesDeEnvio (o padrão da FUNÇÃO): Urgency normal e TTL de 28 dias", async () => {
  // Prova só o PADRÃO de `enviarParaInscritos`: chamada direta, sem passar pelo
  // handler da `send-push`. Que a campanha de verdade o use sem opções é
  // provado pelo teste do handler, no fim deste arquivo.
  const service = pushServiceFalso({ "/p/ok": 201 });
  try {
    const servidor = await servidorDeAplicacao();
    const itens = await enviarParaInscritos({
      servidor,
      inscricoes: [await inscricaoDeTeste(`${service.base}/p/ok`)],
      mensagem: "{}",
    });

    assertEquals(itens[0].ok, true);
    assertEquals(service.recebidas[0].headers.get("urgency"), "normal");
    assertEquals(service.recebidas[0].headers.get("ttl"), "2419200");
  } finally {
    await service.encerrar();
  }
});

Deno.test("opcoesDeEnvio chega ao push service como cabeçalhos Urgency e TTL; 410 continua apagando", async () => {
  const service = pushServiceFalso({ "/p/ok": 201, "/p/morta": 410 });
  const apagadas: string[] = [];
  try {
    const servidor = await servidorDeAplicacao();
    const inscricoes = [
      await inscricaoDeTeste(`${service.base}/p/ok`),
      await inscricaoDeTeste(`${service.base}/p/morta`),
    ];
    const itens = await enviarParaInscritos({
      servidor,
      inscricoes,
      mensagem: "{}",
      opcoesDeEnvio: { urgency: webpush.Urgency.High, ttl: 3600 },
      aoDetectarMorta: (endpoint: string) => {
        apagadas.push(endpoint);
        return Promise.resolve();
      },
    });

    assertEquals(itens.map((i: any) => i.ok), [true, false]);
    assertEquals(itens[1].status, 410);
    assertEquals(apagadas, [inscricoes[1].endpoint]);
    for (const recebida of service.recebidas) {
      assertEquals(recebida.headers.get("urgency"), "high");
      assertEquals(recebida.headers.get("ttl"), "3600");
    }
    assertEquals(service.recebidas.length, 2);
  } finally {
    await service.encerrar();
  }
});

// ---------------------------------------------------------------------------
// Paginação e orçamento de tempo (index-133)
//
// Sem isto, o broadcast fazia um `select('*')` sem `.limit()` e mandava TODOS
// os lotes em série dentro do mesmo handler HTTP, sem teto: numa base grande
// a soma dos lotes estoura o tempo de execução da function e ela é cortada no
// meio, sem responder nada e sem dizer quantos dispositivos ficaram sem
// tentativa. Os dois testes abaixo provam separadamente a leitura paginada
// (`paginarTudo`) e o corte por orçamento de tempo (`enviarComOrcamentoDeTempo`),
// sem precisar de banco nem de push service de verdade.
// ---------------------------------------------------------------------------

Deno.test("paginarTudo percorre todas as páginas até a base acabar", async () => {
  // Três páginas de 3, a última cheia — por isso a função só sabe que
  // acabou quando uma chamada seguinte devolve vazio. Se `paginarTudo`
  // parasse na primeira página "cheia" que via, este teste perderia a
  // terceira leva (ids 6, 7, 8).
  const paginas = [
    [{ id: 0 }, { id: 1 }, { id: 2 }],
    [{ id: 3 }, { id: 4 }, { id: 5 }],
    [{ id: 6 }, { id: 7 }, { id: 8 }],
    [],
  ];
  const offsetsPedidos: number[] = [];
  const buscarPagina = async (offset: number, tamanho: number) => {
    offsetsPedidos.push(offset);
    assertEquals(tamanho, 3);
    return paginas.shift() ?? [];
  };

  const tudo = await paginarTudo(buscarPagina, 3);

  assertEquals(tudo.map((l: any) => l.id), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assertEquals(offsetsPedidos, [0, 3, 6, 9]);
});

Deno.test("paginarTudo para na primeira página vazia sem pedir mais nenhuma", async () => {
  let chamadas = 0;
  const tudo = await paginarTudo(async () => {
    chamadas += 1;
    return [];
  }, 200);

  assertEquals(tudo, []);
  assertEquals(chamadas, 1);
});

Deno.test("paginarTudo para assim que uma página vem menor que o tamanho pedido", async () => {
  const paginas = [
    [{ id: "a" }, { id: "b" }],
    [{ id: "c" }], // menor que o tamanho da página: é a última, não pede outra
  ];
  let chamadas = 0;
  const tudo = await paginarTudo(async () => {
    chamadas += 1;
    return paginas.shift() ?? [];
  }, 2);

  assertEquals(tudo.map((l: any) => l.id), ["a", "b", "c"]);
  assertEquals(chamadas, 2);
});

/** Servidor de aplicação falso: "envia" na hora, sem cripto nem rede — só o
 * suficiente para `enviarParaInscritos` ter o que chamar. */
function servidorDeAplicacaoFalso() {
  return {
    subscribe: (_sub: any) => ({
      pushTextMessage: async () => {},
    }),
  };
}

Deno.test("enviarComOrcamentoDeTempo manda tudo quando o orçamento sobra", async () => {
  const inscricoes = Array.from({ length: 4 }, (_, i) => ({
    endpoint: `https://a.example/p/${i}`,
    p256dh: "x",
    auth: "y",
  }));

  const { itens, naoTentados } = await enviarComOrcamentoDeTempo({
    servidor: servidorDeAplicacaoFalso(),
    inscricoes,
    mensagem: "{}",
    tamanhoDoLote: 2,
    orcamentoMs: 30_000,
    agora: () => 0, // relógio parado: nunca estoura
  });

  assertEquals(itens.length, 4);
  assertEquals(itens.every((i: any) => i.ok), true);
  assertEquals(naoTentados, 0);
});

Deno.test("enviarComOrcamentoDeTempo corta quando o tempo estoura e reporta os não tentados", async () => {
  // 5 inscrições, 2 vagas: os envios 0 e 1 começam dentro do orçamento; quando
  // uma vaga vai pegar o 3º, o relógio já está estourado e o pool para ali — os
  // envios 2, 3 e 4 nunca são tentados. O relógio é medido pelo NÚMERO DE
  // ENVIOS JÁ INICIADOS (não pela contagem de consultas ao relógio, que no
  // tempo das fatias fixas coincidia com "uma consulta por fatia").
  const inscricoes = Array.from({ length: 5 }, (_, i) => ({
    endpoint: `https://a.example/p/${i}`,
    p256dh: "x",
    auth: "y",
  }));

  let iniciados = 0;
  const servidor = {
    subscribe: (_sub: any) => ({
      pushTextMessage: async () => {
        iniciados += 1;
      },
    }),
  };
  const agora = () => (iniciados < 2 ? 0 : 40_000);

  const { itens, naoTentados } = await enviarComOrcamentoDeTempo({
    servidor,
    inscricoes,
    mensagem: "{}",
    tamanhoDoLote: 2,
    orcamentoMs: 30_000,
    agora,
  });

  assertEquals(itens.length, 2);
  assertEquals(itens.every((i: any) => i.ok), true);
  assertEquals(itens.map((i: any) => i.endpoint), inscricoes.slice(0, 2).map((s) => s.endpoint));
  assertEquals(naoTentados, 3);
});

Deno.test("enviarComOrcamentoDeTempo limita envios pendurados ao orçamento e conta os não tentados", async () => {
  // 2 vagas, as duas presas em aparelhos pendurados: o orçamento (20 ms) corta
  // a espera dos dois e os outros dois nem chegam a começar. (Com um vizinho
  // rápido a vaga livre seguiria adiante: ver `index_pool_de_envio_test.ts`.)
  const tentadas: string[] = [];
  const inscricoes = ["pendurada-1", "pendurada-2", "sem-tentativa-1", "sem-tentativa-2"].map((id) => ({
    endpoint: `https://push.example/${id}`,
    p256dh: "x",
    auth: "y",
  }));
  const resultado = await comTempoLimite(enviarComOrcamentoDeTempo({
    servidor: {
      subscribe: ({ endpoint }: { endpoint: string }) => ({
        pushTextMessage: () => {
          tentadas.push(endpoint);
          return new Promise<void>(() => {});
        },
      }),
    },
    inscricoes,
    mensagem: "{}",
    tamanhoDoLote: 2,
    tempoLimitePorEnvioMs: 10_000,
    orcamentoMs: 20,
  }), 1_000);

  assert(resultado, "o orçamento limita a espera mesmo com envio pendurado");
  assertEquals(tentadas, inscricoes.slice(0, 2).map((sub) => sub.endpoint));
  assertEquals(resultado.itens.map((item: { ok: boolean }) => item.ok), [false, false]);
  assertEquals(resultado.naoTentados, 2);
});

Deno.test("enviarComOrcamentoDeTempo: aparelho pendurado ocupa UMA vaga e o vizinho rápido segue (antes segurava a fatia inteira)", async () => {
  const tentadas: string[] = [];
  const inscricoes = ["pendurada", "rapida-1", "rapida-2", "rapida-3"].map((id) => ({
    endpoint: `https://push.example/${id}`,
    p256dh: "x",
    auth: "y",
  }));
  const resultado = await comTempoLimite(enviarComOrcamentoDeTempo({
    servidor: {
      subscribe: ({ endpoint }: { endpoint: string }) => ({
        pushTextMessage: () => {
          tentadas.push(endpoint);
          return endpoint.endsWith("/pendurada")
            ? new Promise<void>(() => {})
            : Promise.resolve();
        },
      }),
    },
    inscricoes,
    mensagem: "{}",
    tamanhoDoLote: 2,
    tempoLimitePorEnvioMs: 10_000,
    orcamentoMs: 50,
  }), 1_000);

  assert(resultado);
  assertEquals(tentadas, inscricoes.map((sub) => sub.endpoint));
  assertEquals(resultado.itens.map((item: { ok: boolean }) => item.ok), [false, true, true, true]);
  assertEquals(resultado.naoTentados, 0);
});

Deno.test("enviarComOrcamentoDeTempo limita DELETE pendurado e preserva contagens", async () => {
  const consoleError = console.error;
  console.error = () => {};
  try {
    // 2 vagas presas em DELETEs que nunca respondem (duas inscrições mortas): o
    // orçamento (20 ms) corta a espera e o terceiro aparelho nem começa.
    const resultado = await comTempoLimite(enviarComOrcamentoDeTempo({
      servidor: {
        subscribe: ({ endpoint }: { endpoint: string }) => ({
          pushTextMessage: () => endpoint.includes("/morta")
            ? Promise.reject({ response: new Response(null, { status: 410 }) })
            : Promise.resolve(),
        }),
      },
      inscricoes: ["morta-1", "morta-2", "sem-tentativa"].map((id) => ({
        endpoint: `https://push.example/${id}`,
        p256dh: "x",
        auth: "y",
      })),
      mensagem: "{}",
      tamanhoDoLote: 2,
      orcamentoMs: 20,
      aoDetectarMorta: () => new Promise<void>(() => {}),
    }), 1_000);

    assert(resultado, "a limpeza de inscrições também respeita o orçamento");
    assertEquals(resumir(resultado.itens).enviados, 0);
    assertEquals(resumir(resultado.itens).falharam, 2);
    assertEquals(resumir(resultado.itens).removidas, 0);
    assertEquals(resultado.naoTentados, 1);
  } finally {
    console.error = consoleError;
  }
});

Deno.test("enviarComOrcamentoDeTempo com orçamento já estourado não tenta nenhuma", async () => {
  const inscricoes = [
    { endpoint: "https://a.example/p/0", p256dh: "x", auth: "y" },
  ];

  const { itens, naoTentados } = await enviarComOrcamentoDeTempo({
    servidor: servidorDeAplicacaoFalso(),
    inscricoes,
    mensagem: "{}",
    orcamentoMs: 0,
    agora: () => 0,
  });

  assertEquals(itens.length, 0);
  assertEquals(naoTentados, 1);
});

// ---------------------------------------------------------------------------
// Porta de admin: o admin de AGORA nas duas fontes (auditoria L3, 12/10/2026)
//
// A mesma regra de `estornar-pagamento` e do `cancelar` da `criar-pagamento`
// (`_shared/admin-atual.ts`): papel 'admin' em `profiles.role` E em
// `app_metadata.role` do usuário que o Auth carrega do banco. Papéis
// contraditórios (rebaixado em uma fonte só) recebem a MESMA recusa de quem
// não é admin — 400 `{ ok: false, error }`, o contrato que o painel já lê —
// sem ler inscrição nenhuma e sem disparar push.
// ---------------------------------------------------------------------------

const URL_SUPA_TESTE = "https://supa-fake.local";
const ID_USUARIO = "admin-1111-2222";

function fetchDePapeis(papelNoAuth: string, papelNoPerfil: string) {
  const urls: string[] = [];
  const fn = (input: any) => {
    const url = String(input instanceof Request ? input.url : input);
    urls.push(url);
    if (url.includes("/auth/v1/user")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: ID_USUARIO,
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: papelNoAuth },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.includes("/rest/v1/profiles")) {
      return Promise.resolve(
        new Response(JSON.stringify({ id: ID_USUARIO, role: papelNoPerfil }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ message: "fora do roteiro" }), { status: 404 }),
    );
  };
  return { fn, urls };
}

async function chamarComPapeis(
  papelNoAuth: string,
  papelNoPerfil: string,
  corpo: Record<string, unknown>,
  authorization: string | null = "Bearer jwt-de-teste",
) {
  const anteriores = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_SECRET_KEYS"]
    .map((chave) => [chave, Deno.env.get(chave)] as const);
  Deno.env.set("SUPABASE_URL", URL_SUPA_TESTE);
  Deno.env.set("SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-de-teste" }));
  Deno.env.set("SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-role-de-teste" }));
  const rede = fetchDePapeis(papelNoAuth, papelNoPerfil);
  const fetchAnterior = globalThis.fetch;
  globalThis.fetch = rede.fn as any;
  try {
    const resposta = await handler(
      new Request("http://local/send-push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authorization ? { Authorization: authorization } : {}),
        },
        body: JSON.stringify(corpo),
      }),
    );
    return { resposta, urls: rede.urls };
  } finally {
    globalThis.fetch = fetchAnterior;
    for (const [chave, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(chave);
      else Deno.env.set(chave, valor);
    }
  }
}

for (
  const [rotulo, papelNoAuth, papelNoPerfil] of [
    ["só o Auth rebaixado (profiles ainda admin)", "customer", "admin"],
    ["só o profiles rebaixado (Auth ainda admin)", "admin", "customer"],
  ] as const
) {
  Deno.test(`porta de admin: papéis contraditórios, ${rotulo} -> recusa sem ler inscrição`, async () => {
    const { resposta, urls } = await chamarComPapeis(papelNoAuth, papelNoPerfil, {
      title: "Oi",
      body: "texto",
    });
    assertEquals(resposta.status, 400);
    assertEquals(await resposta.json(), {
      ok: false,
      error: "Unauthorized: Admin access required",
    });
    assertEquals(urls.some((u) => u.includes("push_subscriptions")), false);
  });
}

Deno.test("porta de admin, CONTROLE: admin nas duas fontes passa (lista vazia de destinos responde ok com total 0)", async () => {
  const { resposta } = await chamarComPapeis("admin", "admin", {
    title: "Oi",
    body: "texto",
    tokens: [],
  });
  assertEquals(resposta.status, 200);
  const corpo = await resposta.json();
  assertEquals(corpo.ok, true);
  assertEquals(corpo.total, 0);
});

Deno.test("porta de admin: sem Authorization -> a mesma recusa de sempre, sem chamada de rede", async () => {
  const { resposta, urls } = await chamarComPapeis("admin", "admin", { title: "Oi" }, null);
  assertEquals(resposta.status, 400);
  assertEquals(await resposta.json(), { ok: false, error: "Missing Authorization header" });
  assertEquals(urls.length, 0);
});

// ---------------------------------------------------------------------------
// Campanha de verdade: o HANDLER, de ponta a ponta até o fio
// ---------------------------------------------------------------------------

// Validade do aviso (TTL, RFC 8030 §5.2) por TIPO, lote 204 (26/10/2026): o push service guarda o aviso
// enquanto o aparelho esta desligado e entrega quando ele volta. Com o padrao da biblioteca (28 dias), a cliente
// que ligava o celular uma semana depois recebia "Saiu para entrega" de um pedido ja entregue, e a campanha de
// um sabado chegava no outro mes. Status de pedido vale 24 h; campanha (e qualquer aviso sem o tipo do
// pedido, como o teste do aparelho) vale 3 dias. A urgencia NAO muda (normal): o aviso ao lojista (urgencia
// alta, 28 dias) mora em outras functions e nao passa por aqui.

/** Chama o HANDLER de ponta a ponta ate o push service local; `noBanco` responde a leitura de push_subscriptions. */
async function enviarPeloHandler(
  corpoDe: (inscricao: any) => Record<string, unknown>,
  { noBanco = false, semPublica = false, semPrivada = false } = {},
) {
  const service = pushServiceFalso({ "/p/ok": 201 });
  const { base64url } = await parVapidDeTeste();
  const anteriores = [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEYS",
    "SUPABASE_SECRET_KEYS",
    "VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY",
  ].map((chave) => [chave, Deno.env.get(chave)] as const);
  Deno.env.set("SUPABASE_URL", URL_SUPA_TESTE);
  Deno.env.set("SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-de-teste" }));
  Deno.env.set("SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-role-de-teste" }));
  if (semPublica) Deno.env.delete("VAPID_PUBLIC_KEY");
  else Deno.env.set("VAPID_PUBLIC_KEY", base64url.publica);
  if (semPrivada) Deno.env.delete("VAPID_PRIVATE_KEY");
  else Deno.env.set("VAPID_PRIVATE_KEY", base64url.privada);
  const inscricao = await inscricaoDeTeste(`${service.base}/p/ok`);
  // O Auth/profiles sao falsos; so o que vai para o push service local passa
  // para o `fetch` de verdade. A tabela de inscricoes devolve UMA linha.
  const rede = fetchDePapeis("admin", "admin");
  const lidas: string[] = [];
  const fetchReal = globalThis.fetch;
  globalThis.fetch = ((entrada: any, opcoes?: any) => {
    const url = String(entrada instanceof Request ? entrada.url : entrada);
    if (url.startsWith(service.base)) return fetchReal(entrada, opcoes);
    if (noBanco && url.includes("/rest/v1/push_subscriptions")) {
      lidas.push(url);
      return Promise.resolve(
        new Response(JSON.stringify([{ id: "s1", user_id: "cliente-1", ...inscricao }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return rede.fn(entrada);
  }) as any;
  try {
    const resposta = await handler(
      new Request("http://local/send-push", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-de-teste" },
        body: JSON.stringify(corpoDe(inscricao)),
      }),
    );
    return { resposta, corpo: await resposta.json(), recebidas: service.recebidas, lidas };
  } finally {
    globalThis.fetch = fetchReal;
    for (const [chave, valor] of anteriores) {
      if (valor === undefined) Deno.env.delete(chave);
      else Deno.env.set(chave, valor);
    }
    await service.encerrar();
  }
}

const tokenDe = (inscricao: any) => ({
  endpoint: inscricao.endpoint,
  keys: { p256dh: inscricao.p256dh, auth: inscricao.auth },
});

for (const [rotulo, semPublica, semPrivada, variavel] of [
  ["sem pública", true, false, "VAPID_PUBLIC_KEY"],
  ["sem privada", false, true, "VAPID_PRIVATE_KEY"],
  ["sem ambas", true, true, "VAPID_PUBLIC_KEY"],
] as const) {
  Deno.test(`handler sem VAPID: ${rotulo} responde 400 sem expor configuração nem enviar`, async () => {
    const console_error = console.error;
    const logs: string[] = [];
    console.error = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    try {
      const { resposta, corpo, recebidas } = await enviarPeloHandler(
        (inscricao) => ({
          title: "Teste",
          body: "texto",
          tokens: [tokenDe(inscricao)],
        }),
        { semPublica, semPrivada },
      );
      assertEquals(resposta.status, 400);
      assertEquals(corpo, {
        ok: false,
        error: "Não foi possível enviar a notificação.",
      });
      assertStringIncludes(logs.join("\n"), variavel);
      assertEquals(recebidas.length, 0);
    } finally {
      console.error = console_error;
    }
  });
}

Deno.test("handler da send-push: a campanha para clientes sai com Urgency normal e validade de 3 dias (nao 28)", async () => {
  const { resposta, corpo, recebidas } = await enviarPeloHandler((inscricao) => ({
    title: "Promoção",
    body: "texto",
    tokens: [tokenDe(inscricao)],
  }));
  assertEquals(resposta.status, 200);
  assertEquals(corpo.enviados, 1);
  assertEquals(recebidas.length, 1);
  assertEquals(recebidas[0].headers.get("urgency"), "normal");
  assertEquals(recebidas[0].headers.get("ttl"), String(3 * 24 * 60 * 60));
});

Deno.test("handler da send-push: o aviso de status do pedido (data.type order_status, o que o painel manda) vale 24 h, Urgency normal", async () => {
  const { resposta, corpo, recebidas, lidas } = await enviarPeloHandler(
    () => ({
      title: "Pedido #ABC123",
      body: "Saiu para entrega",
      targetUserId: "cliente-1",
      url: "/order-details?id=abc",
      data: { orderId: "abc", type: "order_status" },
    }),
    { noBanco: true },
  );
  assertEquals(resposta.status, 200);
  assertEquals(corpo.enviados, 1);
  assert(lidas.some((u) => u.includes("user_id=eq.cliente-1")), "le as inscricoes da cliente");
  assertEquals(recebidas.length, 1);
  assertEquals(recebidas[0].headers.get("urgency"), "normal");
  assertEquals(recebidas[0].headers.get("ttl"), String(24 * 60 * 60));
});

Deno.test("handler da send-push: o teste do aparelho (tokens + url, sem data) segue a validade da campanha", async () => {
  const { corpo, recebidas } = await enviarPeloHandler((inscricao) => ({
    title: "Teste",
    body: "Os avisos chegam neste aparelho",
    url: "/admin-orders",
    tokens: [tokenDe(inscricao)],
  }));
  assertEquals(corpo.enviados, 1);
  assertEquals(recebidas[0].headers.get("ttl"), String(3 * 24 * 60 * 60));
});

Deno.test("opcoesDeEnvioDoAviso: SO data.type === 'order_status' vale 24 h; o resto (sem data, outro tipo, tipo parecido, data nao-objeto) vale 3 dias; nunca muda a urgencia", () => {
  assertEquals(opcoesDeEnvioDoAviso({ orderId: "a", type: "order_status" }), { ttl: 86400 });
  assertEquals(opcoesDeEnvioDoAviso({ type: "order_status" }), { ttl: 86400 });
  for (const data of [
    undefined,
    null,
    {},
    { orderId: "a" },
    { type: "campanha" },
    { type: "ORDER_STATUS" },
    { type: " order_status" },
    "order_status",
    ["order_status"],
    42,
  ]) {
    assertEquals(opcoesDeEnvioDoAviso(data), { ttl: 259200 }, JSON.stringify(data));
  }
  assertEquals(TTL_DO_STATUS_DO_PEDIDO_S, 24 * 60 * 60);
  assertEquals(TTL_DA_CAMPANHA_S, 3 * 24 * 60 * 60);
});

Deno.test("enviarComOrcamentoDeTempo repassa opcoesDeEnvio a cada envio; sem elas, passa {} (o padrao de sempre da biblioteca)", async () => {
  const vistas: unknown[] = [];
  const servidor = {
    subscribe: (_sub: any) => ({
      pushTextMessage: (_m: string, opcoes: unknown) => {
        vistas.push(opcoes);
        return Promise.resolve();
      },
    }),
  };
  const inscricoes = [0, 1, 2].map((i) => ({ endpoint: `https://a.example/p/${i}`, p256dh: "x", auth: "y" }));
  await enviarComOrcamentoDeTempo({
    servidor,
    inscricoes,
    mensagem: "{}",
    tamanhoDoLote: 2,
    agora: () => 0,
    opcoesDeEnvio: { ttl: 86400 },
  });
  assertEquals(vistas, [{ ttl: 86400 }, { ttl: 86400 }, { ttl: 86400 }]);
  vistas.length = 0;
  await enviarComOrcamentoDeTempo({ servidor, inscricoes: inscricoes.slice(0, 1), mensagem: "{}", agora: () => 0 });
  assertEquals(vistas, [{}]);
});
