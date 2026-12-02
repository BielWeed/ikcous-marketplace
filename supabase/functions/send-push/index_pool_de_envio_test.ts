// @ts-nocheck
/**
 * send-push — o envio é um POOL de 20 vagas, não lotes fixos (defeito F1 da caça
 * de 02/12/2026).
 *
 * O defeito: o envio ia em fatias de 20 e a fatia só terminava quando o ÚLTIMO
 * aparelho dela respondia. Um aparelho mudo (cada envio tem teto de 10 s) segurava
 * os 19 vizinhos por 10 s. Medido com 1.000 inscrições (normal 0,3 s, mudo 10 s) e
 * relógio simulado, ANTES do conserto: 0 mudos = 1.000 enviados em 15 s; 5 mudos
 * (0,5%) = 415 enviados e 580 NÃO TENTADOS em 50 s.
 *
 * O que estes testes seguram (tudo com relógio simulado, sem rede e sem banco):
 *  - o aparelho mudo ocupa UMA vaga das 20, não a fatia inteira;
 *  - nunca mais de 20 envios ao mesmo tempo, e as 20 vagas chegam a ser usadas;
 *  - o orçamento de 50 s: ninguém começa depois dele, e os "não tentados" são
 *    EXATAMENTE os últimos da lista (o painel continua a campanha com
 *    `tokens.slice(-naoTentados)` e exige enviados + falharam + naoTentados = total);
 *  - o teto de 10 s por aparelho; a remoção de inscrição em 404/410; erro de rede
 *    conta como falha; uma exceção num envio não derruba os outros;
 *  - a ordem de INÍCIO é a da lista (a prioridade de `intercalarPorServico`).
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "https://deno.land/std@0.177.0/testing/time.ts";
import { resumir } from "../_shared/webpush.ts";
import { enviarComOrcamentoDeTempo } from "./index.ts";

const MUDO = "mudo";

const inscricoesFicticias = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ endpoint: `https://push.example/p/${i}`, p256dh: "x", auth: "y" }));

const indiceDe = (endpoint: string) => Number(endpoint.split("/").pop());

/** Deixa as promessas andarem até o fim (cada envio tem várias voltas de microtarefa). */
async function drenar() {
  for (let i = 0; i < 60; i++) await Promise.resolve();
}

/**
 * Comportamento de cada aparelho: número = responde OK depois desse tanto de ms;
 * MUDO = nunca responde; `{ rejeita, apos }` = recusa depois de `apos` ms.
 */
type Comportamento = number | typeof MUDO | { rejeita: unknown; apos?: number };

function servidorSimulado(comportamentoDe: (indice: number) => Comportamento) {
  const registro = {
    inicios: [] as { indice: number; t: number }[],
    emVoo: 0,
    pico: 0,
  };
  const servidor = {
    subscribe: ({ endpoint }: { endpoint: string }) => ({
      pushTextMessage: () => {
        const indice = indiceDe(endpoint);
        registro.inicios.push({ indice, t: Date.now() });
        registro.emVoo++;
        registro.pico = Math.max(registro.pico, registro.emVoo);
        const comportamento = comportamentoDe(indice);
        if (comportamento === MUDO) return new Promise<void>(() => {});
        return new Promise<void>((resolve, reject) => {
          const ms = typeof comportamento === "number" ? comportamento : (comportamento.apos ?? 0);
          setTimeout(() => {
            registro.emVoo--;
            if (typeof comportamento === "number") resolve();
            else reject(comportamento.rejeita);
          }, ms);
        });
      },
    }),
  };
  return { servidor, registro };
}

/** Avança o relógio simulado evento a evento até a chamada terminar. */
async function rodar(tempo: FakeTime, promessa: Promise<any>, limiteMs = 200_000) {
  const t0 = Date.now();
  let resultado: any = null;
  let duracaoMs = -1;
  promessa.then((r: unknown) => {
    resultado = r;
    duracaoMs = Date.now() - t0;
  });
  await drenar();
  while (resultado === null && Date.now() - t0 <= limiteMs) {
    if (!(await tempo.nextAsync())) break;
    await drenar();
  }
  assert(resultado !== null, `a chamada não terminou em ${limiteMs} ms simulados`);
  return { ...resultado, duracaoMs, t0 };
}

const emSilencio = async <T>(corpo: () => Promise<T>): Promise<T> => {
  const original = console.error;
  console.error = () => {};
  try {
    return await corpo();
  } finally {
    console.error = original;
  }
};

// ───────────────────────── o defeito medido (F1) ─────────────────────────

Deno.test("F1: 1.000 inscrições, 5 aparelhos mudos (0,5%) — os 995 normais saem, ninguém fica sem tentativa (antes: 415 enviados / 580 não tentados)", async () => {
  const tempo = new FakeTime();
  try {
    const mudos = new Set([0, 100, 200, 300, 400]);
    const { servidor } = servidorSimulado((i) => (mudos.has(i) ? MUDO : 300));
    const r = await emSilencio(() =>
      rodar(tempo, enviarComOrcamentoDeTempo({ servidor, inscricoes: inscricoesFicticias(1000), mensagem: "{}" }))
    );
    const resumo = resumir(r.itens);
    assertEquals(resumo.enviados, 995, `enviados ${resumo.enviados} / não tentados ${r.naoTentados}`);
    assertEquals(resumo.falharam, 5);
    assertEquals(r.naoTentados, 0);
    // 995 envios de 0,3 s em 20 vagas + 5 vagas presas por 10 s cada: ~17,4 s.
    assert(r.duracaoMs <= 20_000, `levou ${r.duracaoMs} ms simulados`);
  } finally {
    tempo.restore();
  }
});

Deno.test("F1: o aparelho mudo não segura os vizinhos — nenhum aparelho normal espera os 10 s do mudo", async () => {
  const tempo = new FakeTime();
  try {
    const saidas: number[] = [];
    const { servidor } = servidorSimulado((i) => (i === 0 ? MUDO : 300));
    const envolvido = {
      subscribe: (sub: { endpoint: string }) => {
        const envio = servidor.subscribe(sub);
        return {
          pushTextMessage: () => {
            const p = envio.pushTextMessage();
            if (indiceDe(sub.endpoint) !== 0) p.then(() => saidas.push(Date.now() - t0));
            return p;
          },
        };
      },
    };
    const t0 = Date.now();
    const r = await emSilencio(() =>
      rodar(tempo, enviarComOrcamentoDeTempo({ servidor: envolvido, inscricoes: inscricoesFicticias(40), mensagem: "{}" }))
    );
    assertEquals(saidas.length, 39);
    assert(Math.max(...saidas) < 10_000, `o último normal saiu em ${Math.max(...saidas)} ms: esperou o mudo`);
    assertEquals(resumir(r.itens).enviados, 39);
    assertEquals(r.naoTentados, 0);
  } finally {
    tempo.restore();
  }
});

// ───────────────────────── casos de borda do pool ─────────────────────────

Deno.test("nenhum aparelho mudo: 1.000 inscrições saem em 15 s (50 voltas de 20 envios de 0,3 s)", async () => {
  const tempo = new FakeTime();
  try {
    const { servidor } = servidorSimulado(() => 300);
    const r = await rodar(tempo, enviarComOrcamentoDeTempo({ servidor, inscricoes: inscricoesFicticias(1000), mensagem: "{}" }));
    assertEquals(resumir(r.itens).enviados, 1000);
    assertEquals(r.naoTentados, 0);
    assert(r.duracaoMs <= 15_100, `levou ${r.duracaoMs} ms simulados`);
  } finally {
    tempo.restore();
  }
});

Deno.test("todos mudos: 20 vagas × 10 s = 100 tentados em 50 s; os outros 900 voltam como não tentados, na ordem", async () => {
  const tempo = new FakeTime();
  try {
    const { servidor, registro } = servidorSimulado(() => MUDO);
    const inscricoes = inscricoesFicticias(1000);
    const r = await emSilencio(() => rodar(tempo, enviarComOrcamentoDeTempo({ servidor, inscricoes, mensagem: "{}" })));
    assertEquals(r.itens.length, 100);
    assert(r.itens.every((i: { ok: boolean }) => !i.ok));
    assertEquals(r.naoTentados, 900);
    assertEquals(registro.inicios.length, 100);
    assert(registro.inicios.every((i) => i.t - r.t0 < 50_000), "alguém começou depois do orçamento");
    assertEquals(r.itens.map((i: { endpoint: string }) => i.endpoint), inscricoes.slice(0, 100).map((s) => s.endpoint));
    assert(r.duracaoMs <= 50_000, `passou do orçamento: ${r.duracaoMs} ms`);
  } finally {
    tempo.restore();
  }
});

Deno.test("orçamento esgotado no meio: ninguém começa depois dele e `naoTentados` são EXATAMENTE os últimos da lista", async () => {
  const tempo = new FakeTime();
  try {
    // 20 vagas, envios de 500 ms, orçamento de 1.000 ms: voltas começam em 0 e 500;
    // a de 1.000 ms (restante = 0) NÃO pode começar.
    const { servidor, registro } = servidorSimulado(() => 500);
    const inscricoes = inscricoesFicticias(100);
    const r = await rodar(
      tempo,
      enviarComOrcamentoDeTempo({ servidor, inscricoes, mensagem: "{}", orcamentoMs: 1_000 }),
    );
    assertEquals(registro.inicios.length, 40);
    assert(registro.inicios.every((i) => i.t - r.t0 < 1_000), "alguém começou no instante do orçamento ou depois");
    assertEquals(r.itens.length, 40);
    assertEquals(r.naoTentados, 60);
    assertEquals(r.itens.length + r.naoTentados, 100);
    // O painel faz `tokens.slice(-naoTentados)`: os tentados são o PREFIXO da lista.
    assertEquals(r.itens.map((i: { endpoint: string }) => i.endpoint), inscricoes.slice(0, 40).map((s) => s.endpoint));
    assertEquals(registro.inicios.map((i) => i.indice), Array.from({ length: 40 }, (_, i) => i));
  } finally {
    tempo.restore();
  }
});

Deno.test("orçamento zerado: nada começa e os 25 voltam como não tentados", async () => {
  const { servidor, registro } = servidorSimulado(() => 1);
  const r = await enviarComOrcamentoDeTempo({
    servidor,
    inscricoes: inscricoesFicticias(25),
    mensagem: "{}",
    orcamentoMs: 0,
    agora: () => 0,
  });
  assertEquals(r.itens, []);
  assertEquals(r.naoTentados, 25);
  assertEquals(registro.inicios.length, 0);
});

Deno.test("lista vazia: sem envio, sem não tentados", async () => {
  const { servidor } = servidorSimulado(() => 1);
  const r = await enviarComOrcamentoDeTempo({ servidor, inscricoes: [], mensagem: "{}" });
  assertEquals(r, { itens: [], naoTentados: 0 });
});

Deno.test("pico de concorrência: nunca passa de 20 (nem de 5 quando se pede 5) e as vagas chegam a ser usadas", async () => {
  const tempo = new FakeTime();
  try {
    // Durações variadas (inclusive aparelhos lentos de 9,999 s, ainda abaixo do teto) para o pool se desencontrar.
    const duracao = (i: number) => (i % 37 === 0 ? 9_999 : 100 + (i % 5) * 100);
    const cheio = servidorSimulado(duracao);
    await rodar(tempo, enviarComOrcamentoDeTempo({ servidor: cheio.servidor, inscricoes: inscricoesFicticias(200), mensagem: "{}" }));
    assertEquals(cheio.registro.pico, 20);
    assertEquals(cheio.registro.emVoo, 0);

    const curto = servidorSimulado(duracao);
    await rodar(
      tempo,
      enviarComOrcamentoDeTempo({ servidor: curto.servidor, inscricoes: inscricoesFicticias(40), mensagem: "{}", tamanhoDoLote: 5 }),
    );
    assertEquals(curto.registro.pico, 5);
  } finally {
    tempo.restore();
  }
});

Deno.test("menos inscrições que vagas: 3 inscrições = 3 envios simultâneos, sem inventar trabalho", async () => {
  const tempo = new FakeTime();
  try {
    const { servidor, registro } = servidorSimulado(() => 100);
    const r = await rodar(tempo, enviarComOrcamentoDeTempo({ servidor, inscricoes: inscricoesFicticias(3), mensagem: "{}" }));
    assertEquals(registro.pico, 3);
    assertEquals(registro.inicios.length, 3);
    assertEquals(r.itens.length, 3);
  } finally {
    tempo.restore();
  }
});

Deno.test("limite por aparelho: 10 s EXATOS por envio, sem derrubar quem veio junto", async () => {
  const tempo = new FakeTime();
  try {
    const { servidor } = servidorSimulado((i) => (i === 1 ? MUDO : 100));
    let resultado: any = null;
    emSilencio(() => enviarComOrcamentoDeTempo({ servidor, inscricoes: inscricoesFicticias(3), mensagem: "{}" })).then((r) => {
      resultado = r;
    });
    await tempo.tickAsync(9_999);
    await drenar();
    assertEquals(resultado, null, "aos 9,999 s o mudo ainda tem tempo");
    await tempo.tickAsync(1);
    await drenar();
    assert(resultado, "aos 10 s o mudo deve virar falha");
    assertEquals(resultado.itens.map((i: { ok: boolean }) => i.ok), [true, false, true]);
    assertEquals(resultado.itens[1].motivo.startsWith("Sem resposta do serviço de push dentro do prazo"), true);
  } finally {
    tempo.restore();
  }
});

Deno.test("o orçamento também corta o envio em voo: mudo com teto de 10 s e orçamento de 3 s desiste aos 3 s", async () => {
  const tempo = new FakeTime();
  try {
    const { servidor } = servidorSimulado(() => MUDO);
    let resultado: any = null;
    emSilencio(() =>
      enviarComOrcamentoDeTempo({ servidor, inscricoes: inscricoesFicticias(1), mensagem: "{}", orcamentoMs: 3_000 })
    ).then((r) => {
      resultado = r;
    });
    await tempo.tickAsync(2_999);
    await drenar();
    assertEquals(resultado, null);
    await tempo.tickAsync(1);
    await drenar();
    assert(resultado, "o envio em voo passou do orçamento");
    assertEquals(resultado.itens.map((i: { ok: boolean }) => i.ok), [false]);
  } finally {
    tempo.restore();
  }
});

Deno.test("404 e 410 apagam a inscrição (e só eles): cada morta é apagada UMA vez, 500 e erro de rede não apagam", async () => {
  const tempo = new FakeTime();
  try {
    const resposta = (status: number) => ({ rejeita: { response: new Response(null, { status }) }, apos: 50 });
    const roteiro = new Map<number, Comportamento>([
      [3, resposta(410)],
      [9, resposta(404)],
      [12, resposta(500)],
      [15, { rejeita: new Error("ECONNRESET"), apos: 20 }],
      [17, resposta(410)],
    ]);
    const { servidor } = servidorSimulado((i) => roteiro.get(i) ?? 80);
    const inscricoes = inscricoesFicticias(30);
    const apagadas: string[] = [];
    const r = await emSilencio(() =>
      rodar(
        tempo,
        enviarComOrcamentoDeTempo({
          servidor,
          inscricoes,
          mensagem: "{}",
          aoDetectarMorta: (endpoint: string) => {
            apagadas.push(endpoint);
            return Promise.resolve();
          },
        }),
      )
    );
    const mortas = [3, 9, 17].map((i) => inscricoes.at(i).endpoint);
    assertEquals([...apagadas].sort(), [...mortas].sort());
    const porIndice = (i: number) => r.itens.at(i);
    for (const i of [3, 9, 17]) {
      assertEquals(porIndice(i).ok, false);
      assertEquals(porIndice(i).removida, true);
    }
    assertEquals(porIndice(12).status, 500);
    assertEquals(porIndice(12).removida, false);
    assertEquals(porIndice(15).ok, false); // erro de rede conta como falha...
    assertEquals(porIndice(15).status, null);
    assertEquals(porIndice(15).motivo, "Falha ao enviar.");
    assertEquals(porIndice(15).removida, false); // ...e não apaga a inscrição
    const resumo = resumir(r.itens);
    assertEquals(resumo.enviados, 25);
    assertEquals(resumo.falharam, 5);
    assertEquals(resumo.removidas, 3);
    assertEquals(r.naoTentados, 0);
  } finally {
    tempo.restore();
  }
});

Deno.test("itens voltam na ordem da lista (não na ordem em que terminaram) e cada inscrição aparece uma vez", async () => {
  const tempo = new FakeTime();
  try {
    // O 0 é o mais lento e o último é o mais rápido: terminam ao contrário.
    const { servidor, registro } = servidorSimulado((i) => 1_000 - i * 10);
    const inscricoes = inscricoesFicticias(60);
    const r = await rodar(tempo, enviarComOrcamentoDeTempo({ servidor, inscricoes, mensagem: "{}" }));
    assertEquals(r.itens.map((i: { endpoint: string }) => i.endpoint), inscricoes.map((s) => s.endpoint));
    assertEquals(registro.inicios.map((i) => i.indice).slice(0, 20), Array.from({ length: 20 }, (_, i) => i));
    // Ordem de INÍCIO: quem é da frente da lista começa antes de quem é de trás.
    const inicios = registro.inicios.map((i) => i.indice);
    assertEquals(inicios, [...inicios].sort((a, b) => a - b));
  } finally {
    tempo.restore();
  }
});

Deno.test("uma exceção inesperada num envio não derruba o pool: os outros saem e a conta fecha", async () => {
  const tempo = new FakeTime();
  try {
    const { servidor } = servidorSimulado(() => 100);
    const inscricoes = inscricoesFicticias(50);
    // `null` faz `enviarParaInscritos` lançar FORA do try do envio (sub.endpoint).
    inscricoes[7] = null;
    inscricoes[30] = null;
    const r = await emSilencio(() => rodar(tempo, enviarComOrcamentoDeTempo({ servidor, inscricoes, mensagem: "{}" })));
    assertEquals(r.itens.length, 50);
    assertEquals(r.naoTentados, 0);
    assertEquals(r.itens[7].ok, false);
    assertEquals(r.itens[7].removida, false);
    assertEquals(r.itens[30].ok, false);
    const resumo = resumir(r.itens);
    assertEquals(resumo.enviados, 48);
    assertEquals(resumo.falharam, 2);
    assertEquals(resumo.enviados + resumo.falharam + r.naoTentados, 50);
  } finally {
    tempo.restore();
  }
});
