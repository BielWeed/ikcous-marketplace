// @ts-nocheck
/**
 * reconciliar-pagamentos — o AVISO quando o Gmail da loja quebra (02/12/2026).
 *
 * O defeito: a "saúde do envio" (`app_settings.email_da_loja_saude`) só era lida pela tela de Ajustes e
 * pelo cartão do Início; se a senha de app do Gmail da lojista era revogada, ninguém era avisado e a cliente
 * ficava sem comprovante. A rodada passa a ler a saúde e a mandar UM push por dia e por motivo.
 *
 * O que este arquivo fixa:
 *   (1) falha RECENTE de um dos 4 motivos que a lojista resolve (`senha_errada`, `precisa_senha_de_app`,
 *       `acesso_bloqueado`, `limite_diario`) = UM push, com reserva `email_da_loja:<motivo>:<dia>`;
 *   (2) a mesma falha na rodada seguinte do mesmo dia = nenhum aviso novo; no dia seguinte, outro;
 *   (3) saúde ok / sem falha / falha velha / motivo que não é dela / ilegível / erro de leitura = NADA;
 *   (4) o aviso NUNCA muda a resposta da rodada: push que falha, lança ou trava, leitura que lança,
 *       reserva fora do ar — a resposta é idêntica à de sem o aviso, e o batimento segue sendo o último passo;
 *   (5) o texto manda a lojista ao caminho real da tela e não carrega e-mail, senha nem dado de cliente.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";
import { bancoDaChecagem, mpRoteirizado } from "../_shared/checagem-da-chave-mp_fixtures.ts";
import {
  CHAVE_CIFRA_TESTE,
  CHAVE_SERVICE_ROLE_FALSA,
  registroMpDeTeste,
} from "../_shared/credenciais-mp_fixtures.ts";

// Nenhum teste deste arquivo pode falar com a rede de verdade.
globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const SEGREDO = "segredo-ficticio-do-aviso-do-email";
Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
Deno.env.delete("MP_ACCESS_TOKEN");

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
// 12:00 em Brasília (15:00 UTC) do dia 2026-12-02.
const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);
const CHAVE_DA_SAUDE = "email_da_loja_saude";
const PORTA = "saude_da_reconciliacao_registrar";
const MOTIVOS_QUE_AVISAM = ["senha_errada", "precisa_senha_de_app", "acesso_bloqueado", "limite_diario"];

function saudeComFalha(motivo: string, emMs: number, extra: Record<string, unknown> = {}) {
  return {
    ultimo_envio_ok_em: null,
    ultimo_envio_ok_origem: null,
    ultima_falha_em: new Date(emMs).toISOString(),
    ultima_falha_origem: "painel",
    codigo_falha: motivo,
    tentativas_em: [],
    ...extra,
  };
}

async function bancoComSaude(saude: unknown, opcoes: Record<string, unknown> = {}) {
  const banco = bancoDaChecagem({
    registroMp: await registroMpDeTeste(),
    chaveDoClient: CHAVE_SERVICE_ROLE_FALSA,
    ...opcoes,
  });
  if (saude !== undefined) {
    banco.configuracoes.set(CHAVE_DA_SAUDE, typeof saude === "string" ? saude : JSON.stringify(saude));
  }
  return banco;
}

type Rodada = {
  quando?: number;
  pushes?: unknown[];
  push?: () => Promise<number>;
  aviso?: Record<string, unknown>;
};

function requisicao() {
  return new Request("http://localhost/reconciliar-pagamentos", {
    method: "POST",
    headers: { "x-reconciliacao-secret": SEGREDO },
  });
}

async function rodar(banco: ReturnType<typeof bancoDaChecagem>, r: Rodada = {}) {
  const mp = mpRoteirizado([{ status: 200 }]);
  const reais = { log: console.log, warn: console.warn, error: console.error };
  const logs: string[] = [];
  const guardar = (...a: unknown[]) => {
    logs.push(a.map((x) => (typeof x === "string" ? x : x instanceof Error ? `${x.name}: ${x.message}` : JSON.stringify(x) ?? String(x))).join(" "));
  };
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  try {
    const resposta = await handler(requisicao(), {
      supabase: banco.supabase,
      fetchImpl: mp.fetchImpl,
      enviarPush: () => Promise.resolve(),
      enviarComprovante: () => Promise.resolve(),
      enviarAvisoAtrasado: () => Promise.resolve(),
      enviarPushContado: (a: { aviso: unknown }) => {
        r.pushes?.push(a.aviso);
        return r.push ? r.push() : Promise.resolve(1);
      },
      vendedorId: "123456",
      checagemDaChave: { pausaEntreAsDuasMs: 0, tempoLimiteDaChamadaMs: 50, agora: () => r.quando ?? T0 },
      avisoDoEmailDaLoja: { agora: () => r.quando ?? T0, ...(r.aviso ?? {}) },
    });
    return { status: resposta.status, corpo: await resposta.json(), logs };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

/** A mesma rodada com o aviso DESLIGADO: a régua de "a resposta não mudou". */
async function semAviso(saude: unknown, opcoes: Record<string, unknown> = {}) {
  return rodar(await bancoComSaude(saude, opcoes), { aviso: { desligado: true } });
}

const chavesReservadas = (banco: ReturnType<typeof bancoDaChecagem>) =>
  banco.rpcs.filter((c) => c.nome === "reservar_aviso_ao_lojista").map((c) => c.args.p_chave);

// ── (1) falha recente = UM push ─────────────────────────────────────────

const FRASE_DO_MOTIVO = new Map<string, string>([
  ["senha_errada", "recusou a senha"],
  ["precisa_senha_de_app", "senha normal do Gmail"],
  ["acesso_bloqueado", "«Fui eu»"],
  ["limite_diario", "limite de envios de hoje"],
]);

for (const motivo of MOTIVOS_QUE_AVISAM) {
  Deno.test(`falha recente '${motivo}': UM push à lojista, com a reserva email_da_loja:${motivo}:<dia de Brasília>`, async () => {
    const saude = saudeComFalha(motivo, T0 - 10 * MINUTO);
    const base = await semAviso(saude);
    const banco = await bancoComSaude(saude);
    const pushes: any[] = [];
    const r = await rodar(banco, { pushes });

    assertEquals(pushes.length, 1);
    assertEquals(chavesReservadas(banco), [`email_da_loja:${motivo}:2026-12-02`]);
    assertEquals(pushes[0].url, "/admin-settings?id=email");
    assert(pushes[0].title.length > 0);
    assert(
      pushes[0].body.includes("Ajustes > Minha loja > E-mail da loja"),
      `o texto tem de citar o caminho real da tela: ${pushes[0].body}`,
    );
    const fraseEsperada = FRASE_DO_MOTIVO.get(motivo) ?? "";
    assert(
      fraseEsperada.length > 0 && pushes[0].body.includes(fraseEsperada),
      `o texto de '${motivo}' tem de incluir "${fraseEsperada}": ${pushes[0].body}`,
    );
    // O aviso não muda NADA na resposta da rodada.
    assertEquals(r.status, base.status);
    assertEquals(r.corpo, base.corpo);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`, "o batimento segue sendo a última coisa da rodada");
  });
}

Deno.test("o texto do aviso não carrega e-mail, senha nem número de pedido (só texto fixo)", async () => {
  const saude = saudeComFalha("senha_errada", T0 - MINUTO);
  const banco = await bancoComSaude(saude, {});
  banco.configuracoes.set(
    "email_da_loja",
    JSON.stringify({ usuario: "loja.secreta@gmail.com", senha_cifrada: "cifrado-xyz", iv: "iv-xyz" }),
  );
  const pushes: any[] = [];
  await rodar(banco, { pushes });
  assertEquals(pushes.length, 1);
  const texto = JSON.stringify(pushes[0]);
  assert(!texto.includes("@"), texto);
  assert(!texto.includes("cifrado-xyz") && !texto.includes("secreta"), texto);
});

Deno.test("loja SEM chave do Mercado Pago também é avisada do e-mail quebrado (o aviso não depende do MP)", async () => {
  const banco = await bancoComSaude(saudeComFalha("senha_errada", T0 - MINUTO), { registroMp: null });
  const pushes: any[] = [];
  await rodar(banco, { pushes });
  assertEquals(pushes.length, 1);
});

// ── (2) uma vez por dia, por motivo ─────────────────────────────────────

Deno.test("a MESMA falha na 2ª, 3ª... rodada do mesmo dia: nenhum aviso novo (a reserva segura); no dia seguinte, outro", async () => {
  const banco = await bancoComSaude(saudeComFalha("senha_errada", T0 - 10 * MINUTO));
  const pushes: unknown[] = [];
  await rodar(banco, { pushes, quando: T0 });
  assertEquals(pushes.length, 1);
  await rodar(banco, { pushes, quando: T0 + 10 * MINUTO });
  await rodar(banco, { pushes, quando: T0 + 20 * MINUTO });
  assertEquals(pushes.length, 1, "mesma falha, mesmo dia: não repete");

  // Passa da meia-noite de Brasília (03:00 UTC = T0 + 12 h) com a falha ainda dentro das 24 h.
  await rodar(banco, { pushes, quando: T0 + 13 * HORA });
  assertEquals(pushes.length, 2, "no dia seguinte a falha ainda sem conserto avisa de novo");
  assertEquals(chavesReservadas(banco).at(-1), "email_da_loja:senha_errada:2026-12-03");
});

Deno.test("dois motivos diferentes no mesmo dia são dois avisos (a reserva é por motivo)", async () => {
  const banco = await bancoComSaude(saudeComFalha("senha_errada", T0 - 10 * MINUTO));
  const pushes: unknown[] = [];
  await rodar(banco, { pushes });
  banco.configuracoes.set(CHAVE_DA_SAUDE, JSON.stringify(saudeComFalha("limite_diario", T0 + MINUTO)));
  await rodar(banco, { pushes, quando: T0 + 10 * MINUTO });
  assertEquals(pushes.length, 2);
});

Deno.test("push que NÃO chega a ninguém (0 entregas) libera a reserva: a próxima rodada tenta de novo", async () => {
  const banco = await bancoComSaude(saudeComFalha("senha_errada", T0 - 10 * MINUTO));
  const pushes: unknown[] = [];
  await rodar(banco, { pushes, push: () => Promise.resolve(0), quando: T0 });
  assertEquals(pushes.length, 1);
  assert(banco.rpcs.some((c) => c.nome === "liberar_aviso_ao_lojista"));
  await rodar(banco, { pushes, quando: T0 + 10 * MINUTO });
  assertEquals(pushes.length, 2, "sem entrega a reserva não fica presa: tenta de novo");
});

// ── (3) quando NÃO avisa ────────────────────────────────────────────────

Deno.test("saúde ok (sem falha), saúde ausente: nada, nem reserva", async () => {
  for (
    const saude of [
      undefined,
      {
        ultimo_envio_ok_em: new Date(T0 - MINUTO).toISOString(),
        ultimo_envio_ok_origem: "painel",
        ultima_falha_em: null,
        ultima_falha_origem: null,
        codigo_falha: null,
        tentativas_em: [],
      },
    ]
  ) {
    const banco = await bancoComSaude(saude);
    const pushes: unknown[] = [];
    await rodar(banco, { pushes });
    assertEquals(pushes, []);
    assertEquals(chavesReservadas(banco), []);
  }
});

Deno.test("falha VELHA (mais de 24 h) não avisa", async () => {
  const banco = await bancoComSaude(saudeComFalha("senha_errada", T0 - 24 * HORA - MINUTO));
  const pushes: unknown[] = [];
  await rodar(banco, { pushes });
  assertEquals(pushes, []);
  assertEquals(chavesReservadas(banco), []);
});

Deno.test("falha com data inválida ou no FUTURO distante (relógio torto) não avisa", async () => {
  for (const em of ["ontem de manhã", new Date(T0 + 3 * HORA).toISOString()]) {
    const banco = await bancoComSaude({ ...saudeComFalha("senha_errada", T0), ultima_falha_em: em });
    const pushes: unknown[] = [];
    await rodar(banco, { pushes });
    assertEquals(pushes, [], String(em));
  }
});

Deno.test("motivo que não é da lojista (sem_conexao, recusado) ou DESCONHECIDO: nada", async () => {
  for (const motivo of ["sem_conexao", "recusado", "motivo_inventado", "toString", "constructor", "", null]) {
    const banco = await bancoComSaude(saudeComFalha(motivo as string, T0 - MINUTO));
    const pushes: unknown[] = [];
    const r = await rodar(banco, { pushes });
    assertEquals(pushes, [], `motivo ${String(motivo)}`);
    assertEquals(chavesReservadas(banco), []);
    assertEquals(r.status, 200);
  }
});

// ── (4) o aviso nunca muda a resposta ───────────────────────────────────

Deno.test("saúde ILEGÍVEL (JSON torto, valor não objeto): nada, e a rodada responde igual", async () => {
  for (const saude of ["{torto", "123", "null"]) {
    const base = await semAviso(saude);
    const banco = await bancoComSaude(saude);
    const pushes: unknown[] = [];
    const r = await rodar(banco, { pushes });
    assertEquals(pushes, []);
    assertEquals(r.status, base.status);
    assertEquals(r.corpo, base.corpo);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
  }
});

Deno.test("leitura da saúde com ERRO ou que LANÇA: nada, a rodada segue e o batimento sai igual", async () => {
  const saude = saudeComFalha("senha_errada", T0 - MINUTO);
  const base = await semAviso(saude);
  for (const modo of ["erro", "lanca"]) {
    const banco = await bancoComSaude(saude);
    const deOriginal = banco.supabase.from;
    banco.supabase.from = (tabela: string) => {
      const q = deOriginal(tabela);
      if (tabela !== "app_settings") return q;
      let chave = "";
      const eqOriginal = q.eq;
      q.eq = (coluna: string, valor: string) => {
        if (coluna === "key") chave = valor;
        return eqOriginal(coluna, valor);
      };
      const maybeOriginal = q.maybeSingle;
      q.maybeSingle = () => {
        if (chave !== CHAVE_DA_SAUDE) return maybeOriginal();
        if (modo === "lanca") throw new Error("leitura lançou (dublê)");
        return Promise.resolve({ data: null, error: { message: "banco fora do ar (dublê)" } });
      };
      return q;
    };
    const pushes: unknown[] = [];
    const r = await rodar(banco, { pushes });
    assertEquals(pushes, [], modo);
    assertEquals(r.status, base.status, modo);
    assertEquals(r.corpo, base.corpo, modo);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`, modo);
  }
});

Deno.test("push que FALHA, LANÇA (síncrono ou não): a resposta é IDÊNTICA à da rodada com push que funciona", async () => {
  const saude = saudeComFalha("senha_errada", T0 - MINUTO);
  const boa = await rodar(await bancoComSaude(saude));
  for (
    const push of [
      () => Promise.resolve(0),
      () => Promise.reject(new Error("push fora do ar (dublê)")),
      () => {
        throw new Error("push lançou síncrono (dublê)");
      },
    ]
  ) {
    const banco = await bancoComSaude(saude);
    const r = await rodar(banco, { push });
    assertEquals(r.status, boa.status);
    assertEquals(r.corpo, boa.corpo);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
  }
});

Deno.test("reserva FORA DO AR (erro ou lança): NENHUM push no escuro (senão 'um por dia' viraria 'um por rodada'), rodada igual", async () => {
  const saude = saudeComFalha("senha_errada", T0 - MINUTO);
  const base = await semAviso(saude);
  for (const opcoes of [{ falharReserva: true }, { reservaLanca: true }]) {
    const banco = await bancoComSaude(saude, opcoes);
    const pushes: unknown[] = [];
    const r = await rodar(banco, { pushes });
    assertEquals(pushes, [], JSON.stringify(opcoes));
    assertEquals(r.corpo, base.corpo);
  }
});

Deno.test("push que TRAVA para sempre: a rodada espera só o teto do aviso e responde IGUAL", async () => {
  const saude = saudeComFalha("senha_errada", T0 - MINUTO);
  const base = await semAviso(saude);
  const banco = await bancoComSaude(saude);
  const inicio = performance.now();
  const r = await rodar(banco, { push: () => new Promise(() => {}), aviso: { orcamentoMs: 60 } });
  assert(performance.now() - inicio < 2000, "não pode ficar presa no aviso");
  assertEquals(r.corpo, base.corpo);
  assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
});

Deno.test("SÓ roda se sobrar tempo na rodada: sem sobra, nem lê a saúde", async () => {
  const saude = saudeComFalha("senha_errada", T0 - MINUTO);
  const relogio = (decorrido: number) => {
    let primeira = true;
    return () => {
      if (primeira) {
        primeira = false;
        return 0;
      }
      return decorrido;
    };
  };
  const rodarComRelogio = async (decorrido: number) => {
    const banco = await bancoComSaude(saude);
    const pushes: unknown[] = [];
    const resposta = await handler(requisicao(), {
      supabase: banco.supabase,
      fetchImpl: mpRoteirizado([{ status: 200 }]).fetchImpl,
      enviarPush: () => Promise.resolve(),
      enviarComprovante: () => Promise.resolve(),
      enviarAvisoAtrasado: () => Promise.resolve(),
      enviarPushContado: (a: { aviso: unknown }) => {
        pushes.push(a.aviso);
        return Promise.resolve(1);
      },
      vendedorId: "123456",
      agora: relogio(decorrido),
      checagemDaChave: { desligada: true },
      avisoDoEmailDaLoja: { agora: () => T0 },
    });
    await resposta.json();
    return pushes.length;
  };
  // ORCAMENTO_TOTAL (115 s) - decorrido - teto do batimento (5 s) >= 8 s (leitura 3 s + push 5 s).
  assertEquals(await rodarComRelogio(102_000), 1, "sobram exatamente 8 s: roda");
  assertEquals(await rodarComRelogio(102_001), 0, "um milissegundo a menos: nem começa");
});

Deno.test("desligado: nada é lido nem avisado", async () => {
  const banco = await bancoComSaude(saudeComFalha("senha_errada", T0 - MINUTO));
  const pushes: unknown[] = [];
  await rodar(banco, { pushes, aviso: { desligado: true } });
  assertEquals(pushes, []);
  assertEquals(chavesReservadas(banco), []);
});
