// @ts-nocheck
/**
 * reconciliar-pagamentos — loja SEM chave do Mercado Pago que NÃO vende online (02/12/2026, PRIMSEM-4).
 *
 * O defeito: loja nova (ou que nunca vai usar o Mercado Pago) não tem chave; a rodada de 10 em 10 min
 * marcava as etapas "pagamentos", "estornos" e "contestacoes" como falha SEMPRE, e o vigia do dono lê
 * 3 rodadas seguidas assim como "Pix parado" — um alarme falso eterno que esconde os verdadeiros.
 *
 * A regra nova é ESTREITA: a falta de chave só deixa de contar como falha quando TODAS valem:
 *   (1) nenhuma chave cadastrada e nenhuma da plataforma (origem "ambiente", sem token);
 *   (2) a ficha da loja LÊ `pagamento_online = false` (ilegível, ausente ou true = alarme de sempre);
 *   (3) a fila de pagamentos e a de estornos vieram VAZIAS (pedido esperando pagamento sem chave = falha);
 * Chave cadastrada que não decifra continua falha (é conserto de cofre, não "loja sem MP").
 *
 * O que cada teste prova, e o que o derrubaria:
 *   - o caso saudável: tirar (1)..(3) da regra ou nunca aplicá-la deixa o teste A vermelho;
 *   - os casos B..F: afrouxar qualquer condição os deixa vermelhos (um por condição).
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";
import { bancoDaChecagem } from "../_shared/checagem-da-chave-mp_fixtures.ts";
import {
  CHAVE_CIFRA_TESTE,
  CHAVE_SERVICE_ROLE_FALSA,
  registroMpDeTeste,
} from "../_shared/credenciais-mp_fixtures.ts";

globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const SEGREDO = "segredo-ficticio-da-loja-sem-chave";
Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
Deno.env.delete("MP_ACCESS_TOKEN");

const PORTA = "saude_da_reconciliacao_registrar";
const TEXTO_SEM_CHAVE = "Credencial do Mercado Pago indisponível.";
const UUID_PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

type Ficha = { data: unknown; error: unknown };

function banco(opcoes: {
  ficha?: Ficha;
  candidatos?: unknown[];
  refundsPendentes?: unknown[];
  registroMp?: unknown | null;
} = {}) {
  const b = bancoDaChecagem({
    registroMp: opcoes.registroMp ?? null,
    chaveDoClient: CHAVE_SERVICE_ROLE_FALSA,
  });
  const fromOriginal = b.supabase.from;
  const rpcOriginal = b.supabase.rpc;
  const leituras: string[] = [];
  b.supabase.from = (tabela: string) => {
    const q = fromOriginal(tabela);
    if (tabela === "store_config" && opcoes.ficha) {
      leituras.push("store_config");
      q.maybeSingle = () => Promise.resolve(opcoes.ficha);
    }
    if (tabela === "order_refunds" && opcoes.refundsPendentes) {
      q.then = (ok: (v: unknown) => unknown, nok?: (e: unknown) => unknown) =>
        Promise.resolve({ data: opcoes.refundsPendentes, error: null }).then(ok, nok);
    }
    return q;
  };
  b.supabase.rpc = (nome: string, args: unknown) => {
    if (nome === "pagamentos_a_reconciliar" && opcoes.candidatos) {
      b.rpcs.push({ nome, args });
      return Promise.resolve({ data: opcoes.candidatos, error: null });
    }
    return rpcOriginal(nome, args);
  };
  return { ...b, leituras };
}

async function rodar(b: ReturnType<typeof banco>) {
  const reais = { log: console.log, warn: console.warn, error: console.error };
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  const chamadasAoMp: string[] = [];
  try {
    const resposta = await handler(
      new Request("http://localhost/reconciliar-pagamentos", {
        method: "POST",
        headers: { "x-reconciliacao-secret": SEGREDO },
      }),
      {
        supabase: b.supabase,
        fetchImpl: (url: string) => {
          chamadasAoMp.push(String(url));
          throw new Error("MP não deve ser chamado sem chave");
        },
        enviarPush: () => Promise.resolve(),
        enviarComprovante: () => Promise.resolve(),
        enviarAvisoAtrasado: () => Promise.resolve(),
        enviarPushContado: () => Promise.resolve(1),
        vendedorId: "123456",
        checagemDaChave: { desligada: true },
      },
    );
    return { status: resposta.status, corpo: await resposta.json(), chamadasAoMp };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

const gravacoes = (b: ReturnType<typeof banco>) => b.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args);

Deno.test("A: sem chave + pagamento_online=false + filas vazias: NÃO é falha (o vigia não vê 'Pix parado'), batimento saudável, zero chamada ao MP", async () => {
  const b = banco({ ficha: { data: { pagamento_online: false }, error: null } });
  const r = await rodar(b);
  assertEquals(r.status, 200);
  assertEquals(r.corpo.degradado, false);
  assertEquals(r.corpo.fila_vazia, true);
  assertEquals(r.corpo.etapas.pagamentos, { ok: true, processados: 0, falhas: 0 });
  assertEquals(r.corpo.etapas.estornos, { ok: true, processados: 0, falhas: 0 });
  assertEquals(r.corpo.etapas.contestacoes, { ok: true, processados: 0, falhas: 0 });
  assertEquals(gravacoes(b), [{ p_degradado: false, p_etapas_com_falha: [] }]);
  assertEquals(r.chamadasAoMp, []);
  assertEquals(b.leituras, ["store_config"], "leu a ficha da loja");
});

Deno.test("B: sem chave + pagamento_online=TRUE (a loja vende online e não tem como cobrar): o alarme de sempre", async () => {
  const b = banco({ ficha: { data: { pagamento_online: true }, error: null } });
  const r = await rodar(b);
  assertEquals(r.corpo.degradado, true);
  assertEquals(r.corpo.etapas.pagamentos.ok, false);
  assertEquals(r.corpo.etapas.pagamentos.erro, TEXTO_SEM_CHAVE);
  assertEquals(gravacoes(b), [{ p_degradado: true, p_etapas_com_falha: ["pagamentos", "estornos", "contestacoes"] }]);
});

for (
  const caso of [
    { nome: "ficha ilegível (erro de banco)", ficha: { data: null, error: { message: "fora do ar (dublê)" } } },
    { nome: "ficha ausente (sem linha)", ficha: { data: null, error: null } },
    { nome: "campo que não é booleano", ficha: { data: { pagamento_online: "false" }, error: null } },
    { nome: "campo ausente", ficha: { data: {}, error: null } },
  ]
) {
  Deno.test(`C: sem chave + ${caso.nome}: FALHA FECHADA — o alarme de sempre`, async () => {
    const b = banco({ ficha: caso.ficha });
    const r = await rodar(b);
    assertEquals(r.corpo.degradado, true);
    assertEquals(r.corpo.etapas.pagamentos.erro, TEXTO_SEM_CHAVE);
  });
}

Deno.test("C2: sem chave + leitura da ficha que LANÇA: FALHA FECHADA, a rodada responde normalmente", async () => {
  const b = banco({ ficha: { data: null, error: null } });
  const fromAntes = b.supabase.from;
  b.supabase.from = (tabela: string) => {
    if (tabela === "store_config") throw new Error("lançou (dublê)");
    return fromAntes(tabela);
  };
  const r = await rodar(b);
  assertEquals(r.status, 200);
  assertEquals(r.corpo.degradado, true);
  assertEquals(r.corpo.etapas.pagamentos.erro, TEXTO_SEM_CHAVE);
});

Deno.test("D: sem chave + pagamento_online=false MAS há pedido esperando pagamento na fila: continua FALHA (ninguém consegue verificar esse pagamento)", async () => {
  const b = banco({
    ficha: { data: { pagamento_online: false }, error: null },
    candidatos: [{ order_id: UUID_PEDIDO, gateway_payment_id: "ORDBANCO1KZZ4D94WC79335A68CZ5NZ7X" }],
  });
  const r = await rodar(b);
  assertEquals(r.corpo.degradado, true);
  assertEquals(r.corpo.etapas.pagamentos.ok, false);
  assertEquals(r.corpo.etapas.pagamentos.processados, 1);
  // Idêntico ao de antes da regra: as TRÊS etapas seguem com o texto de "sem chave" (não só a que contou a falha).
  for (const etapa of ["pagamentos", "estornos", "contestacoes"]) {
    assertEquals(r.corpo.etapas[etapa].erro, TEXTO_SEM_CHAVE, etapa);
  }
});

Deno.test("E: sem chave + pagamento_online=false MAS há estorno pendente no ledger: continua FALHA (dinheiro a devolver que ninguém consegue mandar)", async () => {
  const b = banco({
    ficha: { data: { pagamento_online: false }, error: null },
    refundsPendentes: [{ id: "r1", order_id: UUID_PEDIDO, amount: 20, status: "solicitado", tentativas: 0 }],
  });
  const r = await rodar(b);
  assertEquals(r.corpo.degradado, true);
  assertEquals(r.corpo.etapas.estornos.ok, false);
  for (const etapa of ["pagamentos", "estornos", "contestacoes"]) {
    assertEquals(r.corpo.etapas[etapa].erro, TEXTO_SEM_CHAVE, etapa);
  }
});

Deno.test("F: chave CADASTRADA que não decifra (cofre ausente) + pagamento_online=false: continua falha — é conserto de cofre, não 'loja sem Mercado Pago'", async () => {
  const registro = await registroMpDeTeste();
  Deno.env.delete("MP_CHAVES_ENCRYPTION_KEY");
  try {
    const b = banco({ registroMp: registro, ficha: { data: { pagamento_online: false }, error: null } });
    const r = await rodar(b);
    assertEquals(r.corpo.degradado, true);
    assertEquals(r.corpo.etapas.pagamentos.erro, TEXTO_SEM_CHAVE);
    assertEquals(b.leituras, [], "nem lê a ficha: a regra nem se aplica");
  } finally {
    Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
  }
});

Deno.test("G: loja COM chave (a regra nova não a toca): nenhuma leitura da ficha pela regra e a rodada saudável segue igual", async () => {
  const registro = await registroMpDeTeste();
  const b = banco({ registroMp: registro, ficha: { data: { pagamento_online: false }, error: null } });
  const r = await rodar(b);
  assertEquals(r.corpo.degradado, false);
  assertEquals(b.leituras, [], "com chave a regra não pergunta nada à ficha");
});
