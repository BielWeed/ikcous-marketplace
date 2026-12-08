// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e de refs/dias montados no próprio arquivo, nunca de entrada externa. */
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T2: a COLETA
 * (`scripts/ci/vigia-de-gasto/coletar.mjs`, com `estado.mjs`) contra o SERVIDOR
 * FALSO local (`tests/fixtures/vigia-de-gasto/servidor-falso.ts`). Nenhuma rede
 * de verdade, nenhum token de verdade, nenhuma loja.
 *
 * O que estes testes provam (e que o esqueleto das peças puras não provava):
 *  - o token só vem de `SUPABASE_ACCESS_TOKEN_VIGIA` e nunca aparece em nenhuma
 *    saída, nem quando o servidor o devolve no corpo de um erro;
 *  - no máximo 1 pedido por endpoint, projeto e dia (429 vira falha, não nova
 *    tentativa), com a janela de logs de 24 h e o limitador de pedidos por minuto;
 *  - leitura que falha vira entrada de `falhas` (status HTTP, ou `null` quando
 *    não houve resposta ou ela não se lê) e deixa o vigia CEGO; sem segredo, sem
 *    lista de projetos ou com configuração torta o resultado é vermelho e o
 *    programa sai com 1, nunca verde;
 *  - o estado: o ciclo inteiro é guardado, o dia lido substitui o do estado
 *    anterior, dia que faltou dentro da janela é reposto e o que passou dela
 *    continua acusado;
 *  - a rodada é idempotente: repetir a do mesmo dia dá o mesmo estado e o mesmo
 *    veredito.
 *
 * ESTRUTURA (a mesma dos testes das peças puras): cada comportamento é um CASO
 * nomeado, que recebe os módulos. Os módulos de verdade rodam todos os casos. Os
 * MUTANTES (cópia da pasta com um defeito plantado) rodam o caso que TEM de
 * reprovar: um mutante vivo é um limite que ninguém mede.
 */
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertNotMatch,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  GB,
  SLUG,
  TOKEN_FALSO,
  refs,
  subirServidor,
} from "./fixtures/vigia-de-gasto/servidor-falso.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const PASTA = join(RAIZ, "scripts/ci/vigia-de-gasto");
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const HOJE = "2026-12-15";
const ONTEM = "2026-12-14";

const lista = (n) => refs(n);
const [R0, R1, R2] = lista(3);

/** Carrega os módulos de uma pasta (a real, ou uma cópia com um defeito plantado). */
async function carregar(dir) {
  const url = (n) => toFileUrl(join(dir, n)).href;
  return {
    coletar: await import(url("coletar.mjs")),
    estado: await import(url("estado.mjs")),
    avisar: await import(url("avisar.mjs")),
    pasta: dir,
  };
}

const ambiente = (extra = {}) => ({
  SUPABASE_ACCESS_TOKEN_VIGIA: TOKEN_FALSO,
  ...extra,
});
const limitadorRapido = (m) =>
  m.coletar.criarLimitador({ porMinuto: 1_000_000 });

/** Uma rodada contra o servidor falso. */
async function rodada(m, s, extra = {}) {
  return await m.coletar.rodar({
    env: ambiente(),
    hoje: HOJE,
    slug: SLUG,
    historico: { situacao: "primeira" },
    base: s.base,
    limitador: limitadorRapido(m),
    ...extra,
  });
}

/** O texto de um estado anterior com `dias` (cada loja em `lojas`) e `desde`. */
function historicoCom({ desde, dias, lojas, registro }) {
  const reg = registro ?? {
    bytesSemCache: 0.018 * GB,
    bytesComCache: 0.002 * GB,
    funcoes: 10,
  };
  return {
    situacao: "baixado",
    texto: JSON.stringify({
      versao: 1,
      desde,
      dias: Object.fromEntries(
        dias.map((d) => [
          d,
          { lojas: Object.fromEntries(lojas.map((r) => [r, reg])) },
        ]),
      ),
    }),
  };
}
const dia = (n) => `2026-12-${String(n).padStart(2, "0")}`;

/** Ciclo que começa em ontem: sem histórico, a rodada lê só esse dia. */
const SO_ONTEM = () => ({ env: ambiente({ VIGIA_CICLO_DIA: "14" }) });

const motivosDoCego = (r) =>
  r.resultado.alarmes
    .filter((a) => a.regra === "cego")
    .flatMap((a) => a.motivos);
const pedidosDe = (s, ref, endpoint) =>
  s.pedidos.filter((p) => p.ref === ref && p.endpoint === endpoint);

const CASOS = [];
const caso = (nome, fn) => CASOS.push([nome, fn]);

// ---------- o token ----------

caso(
  "token: só vem de SUPABASE_ACCESS_TOKEN_VIGIA, sem fallback e sem espaço",
  (m) => {
    const { lerToken, NOME_DO_SEGREDO } = m.coletar;
    assertEquals(NOME_DO_SEGREDO, "SUPABASE_ACCESS_TOKEN_VIGIA");
    assertEquals(lerToken({ SUPABASE_ACCESS_TOKEN_VIGIA: "abc" }), "abc");
    assertEquals(lerToken({ SUPABASE_ACCESS_TOKEN_VIGIA: "  abc \n" }), "abc");
    // os outros segredos do repositório nunca servem de reserva
    for (const outro of [
      "SUPABASE_ACCESS_TOKEN",
      "SUPABASE_ACCESS_TOKEN_LOJAS",
      "SUPABASE_ACCESS_TOKEN_LOJA",
    ]) {
      assertEquals(lerToken({ [outro]: "valor" }), null, outro);
    }
    for (const ruim of [undefined, null, "", "   ", "a b", "a\nb", 42, {}]) {
      assertEquals(
        lerToken({ SUPABASE_ACCESS_TOKEN_VIGIA: ruim }),
        null,
        String(ruim),
      );
    }
    assertEquals(lerToken(undefined), null);
  },
);

// ---------- o limitador ----------

caso(
  "limitador: nunca mais que N pedidos começam em 60 s (relógio falso)",
  async (m) => {
    let agora = 0;
    const dormidas = [];
    const esperarVez = m.coletar.criarLimitador({
      porMinuto: 3,
      agora: () => agora,
      dormir: (ms) => {
        dormidas.push(ms);
        // um limitador que não progride (mutante) não pode travar o teste
        if (dormidas.length > 50) throw new Error("o limitador não progride");
        agora += ms;
        return Promise.resolve();
      },
    });
    const inicios = [];
    // 8 trabalhadores pedindo ao mesmo tempo: ninguém fura a janela
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        await esperarVez();
        inicios.push(agora);
      }),
    );
    assertEquals(inicios.length, 8);
    for (const t of inicios) {
      const naJanela = inicios.filter((x) => x <= t && t - x < 60_000).length;
      assert(naJanela <= 3, `${naJanela} pedidos em 60 s, em t=${t}`);
    }
    assertEquals(
      [...inicios].sort((a, b) => a - b),
      [0, 0, 0, 60_000, 60_000, 60_000, 120_000, 120_000],
    );
    assert(dormidas.every((ms) => ms > 0));
  },
);
caso(
  "limitador: sem a janela cheia ninguém espera, e valor inválido lança",
  async (m) => {
    let dormiu = 0;
    const esperarVez = m.coletar.criarLimitador({
      porMinuto: 5,
      agora: () => 0,
      dormir: () => {
        dormiu += 1;
        return Promise.resolve();
      },
    });
    for (let i = 0; i < 5; i++) await esperarVez();
    assertEquals(dormiu, 0, "os 5 primeiros cabem na janela");
    for (const ruim of [0, -1, 1.5, "3", undefined, Number.NaN]) {
      assertThrows(
        () => m.coletar.criarLimitador({ porMinuto: ruim }),
        TypeError,
        "`porMinuto` tem de ser",
      );
    }
  },
);
caso(
  "limitador: o padrão fica abaixo do limite oficial de 120 por minuto",
  (m) => {
    assert(m.coletar.PEDIDOS_POR_MINUTO <= 120);
    assert(m.coletar.PEDIDOS_POR_MINUTO >= 30);
    assertEquals(m.coletar.CONCORRENCIA, 8);
    assertEquals(m.coletar.DIAS_DE_REPOSICAO, 6);
  },
);

// ---------- o ciclo e o estado (função pura) ----------

caso("ciclo: o ciclo da assinatura, que pode não começar no dia 1", (m) => {
  const { cicloPorDia } = m.estado;
  // dia 1 é o mês civil
  assertEquals(cicloPorDia(1, "2026-12-14"), {
    inicio: "2026-12-01",
    fim: "2027-01-01",
  });
  // ontem antes do dia da assinatura: o ciclo começou no mês anterior
  assertEquals(cicloPorDia(15, "2026-12-14"), {
    inicio: "2026-11-15",
    fim: "2026-12-15",
  });
  // no próprio dia da assinatura o ciclo novo já valeu (o início é inclusivo)
  assertEquals(cicloPorDia(15, "2026-12-15"), {
    inicio: "2026-12-15",
    fim: "2027-01-15",
  });
  // vira o ano para trás e para a frente
  assertEquals(cicloPorDia(15, "2027-01-03"), {
    inicio: "2026-12-15",
    fim: "2027-01-15",
  });
  assertEquals(cicloPorDia(15, "2026-01-03"), {
    inicio: "2025-12-15",
    fim: "2026-01-15",
  });
  // mês curto: o dia 31 vale o último dia do mês
  assertEquals(cicloPorDia(31, "2026-03-01"), {
    inicio: "2026-02-28",
    fim: "2026-03-31",
  });
  assertEquals(cicloPorDia(30, "2026-02-28"), {
    inicio: "2026-02-28",
    fim: "2026-03-30",
  });
  for (const ruim of [0, 32, 1.5, "15", undefined, -1]) {
    assertThrows(() => cicloPorDia(ruim, "2026-12-14"), TypeError);
  }
});
caso(
  "estado: os dias a coletar são ontem e os que faltam na janela, nunca antes de desde",
  (m) => {
    const { diasParaColetar } = m.estado;
    const com = (dias) =>
      Object.fromEntries(dias.map((d) => [d, { lojas: {} }]));
    // nada falta: só ontem (e ontem é lido de novo, a rodada é repetível)
    assertEquals(
      diasParaColetar({
        ontem: dia(14),
        desde: dia(1),
        diasDoEstado: com([
          dia(8),
          dia(9),
          dia(10),
          dia(11),
          dia(12),
          dia(13),
          dia(14),
        ]),
        reposicao: 6,
      }),
      [dia(14)],
    );
    // faltam 11 e 12: entram, do mais antigo ao mais novo, e ontem por último
    assertEquals(
      diasParaColetar({
        ontem: dia(14),
        desde: dia(1),
        diasDoEstado: com([dia(8), dia(9), dia(10), dia(13)]),
        reposicao: 6,
      }),
      [dia(11), dia(12), dia(14)],
    );
    // o que passou da janela de reposição (antes de 08) não é pedido
    assertEquals(
      diasParaColetar({
        ontem: dia(14),
        desde: dia(1),
        diasDoEstado: {},
        reposicao: 6,
      }),
      [dia(8), dia(9), dia(10), dia(11), dia(12), dia(13), dia(14)],
    );
    // e nunca antes de `desde`: o vigia não existia
    assertEquals(
      diasParaColetar({
        ontem: dia(14),
        desde: dia(12),
        diasDoEstado: {},
        reposicao: 6,
      }),
      [dia(12), dia(13), dia(14)],
    );
    assertEquals(
      diasParaColetar({
        ontem: dia(14),
        desde: dia(14),
        diasDoEstado: {},
        reposicao: 6,
      }),
      [dia(14)],
    );
  },
);
caso(
  "estado: mesclar guarda o ciclo inteiro, o dia lido substitui o do estado e `desde` não muda",
  (m) => {
    const { mesclarEstado } = m.estado;
    const reg = (n) => ({ bytesSemCache: n, bytesComCache: 0, funcoes: 0 });
    const anterior = {
      desde: dia(2),
      dias: Object.fromEntries(
        Array.from({ length: 24 }, (_, i) => [
          dia(i + 1),
          { lojas: { [R0]: reg(1) } },
        ]),
      ),
    };
    anterior.dias["2026-11-20"] = { lojas: { [R0]: reg(1) } };
    const novo = mesclarEstado({
      anterior,
      ontem: dia(25),
      ciclo: { inicio: dia(1), fim: "2027-01-01" },
      lidos: { [dia(25)]: { [R0]: reg(9) }, [dia(24)]: { [R0]: reg(7) } },
    });
    assertEquals(novo.versao, 1);
    assertEquals(novo.desde, dia(2), "o desde da rodada anterior fica");
    const chaves = Object.keys(novo.dias);
    // o ciclo todo (01 a 25) fica, mesmo além de 14 dias; novembro (fora) sai
    assertEquals(chaves[0], dia(1));
    assertEquals(chaves.length, 25);
    assert(!chaves.includes("2026-11-20"));
    assertEquals(
      chaves,
      [...chaves].sort(),
      "ordenado, para o arquivo ser estável",
    );
    // o dia lido de novo substitui, não soma
    assertEquals(novo.dias[dia(24)].lojas[R0].bytesSemCache, 7);
    assertEquals(novo.dias[dia(25)].lojas[R0].bytesSemCache, 9);
    // não altera o que recebeu
    assertEquals(anterior.dias[dia(24)].lojas[R0].bytesSemCache, 1);
  },
);
caso(
  "estado: sem o ciclo comprido, a janela de 14 dias antes de ontem fica; o que é depois de ontem sai",
  (m) => {
    const { mesclarEstado } = m.estado;
    const reg = { bytesSemCache: 1, bytesComCache: 0, funcoes: 0 };
    const dias = {};
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-15", "2026-12-16"]) {
      dias[d] = { lojas: { [R0]: reg } };
    }
    // ciclo que começou hoje (dia 15): ainda guarda os 14 dias de antes de ontem
    const novo = mesclarEstado({
      anterior: { desde: "2026-12-01", dias },
      ontem: dia(15),
      ciclo: { inicio: dia(15), fim: "2027-01-15" },
      lidos: {},
    });
    assertEquals(Object.keys(novo.dias), [dia(1), dia(2), dia(15)]);
    // primeira rodada: sem estado anterior, `desde` é ontem
    const primeira = mesclarEstado({
      anterior: null,
      ontem: dia(15),
      ciclo: { inicio: dia(1), fim: "2027-01-01" },
      lidos: { [dia(15)]: { [R0]: reg } },
    });
    assertEquals(primeira.desde, dia(15));
    assertEquals(Object.keys(primeira.dias), [dia(15)]);
  },
);
caso(
  "estado: ler o anterior falha fechado com arquivo ou registro torto",
  (m) => {
    const { lerEstadoAnterior } = m.estado;
    const bom = {
      versao: 1,
      desde: dia(1),
      dias: {
        [dia(2)]: {
          lojas: { [R0]: { bytesSemCache: 1, bytesComCache: 0, funcoes: 0 } },
        },
      },
    };
    const lido = lerEstadoAnterior(JSON.stringify(bom));
    assertEquals(lido.erro, undefined);
    assertEquals(lido.desde, dia(1));
    assertEquals(Object.keys(lido.dias), [dia(2)]);
    const tortos = [
      "",
      "{",
      "null",
      "[]",
      JSON.stringify({ ...bom, versao: 2 }),
      JSON.stringify({ ...bom, desde: "dezembro" }),
      JSON.stringify({ ...bom, desde: "2026-02-30" }),
      JSON.stringify({ versao: 1, desde: dia(1) }),
      JSON.stringify({ ...bom, dias: { "dez-2": { lojas: {} } } }),
      JSON.stringify({
        ...bom,
        dias: {
          [dia(2)]: {
            lojas: {
              [R0]: { bytesSemCache: -1, bytesComCache: 0, funcoes: 0 },
            },
          },
        },
      }),
      JSON.stringify({ ...bom, dias: { [dia(2)]: { lojas: { curto: {} } } } }),
    ];
    for (const t of tortos) {
      assert(
        typeof lerEstadoAnterior(t).erro === "string",
        `devia ser erro: ${t.slice(0, 60)}`,
      );
    }
  },
);

// ---------- a lista de projetos ----------

caso(
  "projetos: a lista vem inteira mesmo quando o servidor corta a página em menos de 100",
  async (m) => {
    const s = await subirServidor({ refs: lista(100), limitePagina: 40 });
    try {
      const ctx = {
        base: s.base,
        token: TOKEN_FALSO,
        fetchFn: fetch,
        limitador: limitadorRapido(m),
        tempoLimiteMs: 5000,
      };
      const r = await m.coletar.listarProjetos(ctx, SLUG);
      assertEquals(r.erro, undefined);
      assertEquals(r.projetos.length, 100);
      assertEquals(
        s.pedidos.filter((p) => p.endpoint === "projetos").length,
        3,
      );
      assertEquals(new Set(r.projetos.map((p) => p.ref)).size, 100);
    } finally {
      await s.fechar();
    }
  },
);

// ---------- a rodada, contra o servidor falso ----------

caso(
  "rodada: o robô é nomeado, 1 pedido por endpoint, projeto e dia, janela de 24 h, concorrência 8",
  async (m) => {
    const todas = lista(40);
    const s = await subirServidor({
      refs: todas,
      // um pico de verdade: só ontem
      gbDoDia: (ref, d) => (ref === todas[17] && d === ONTEM ? 40 : 0.02),
    });
    try {
      const r = await rodada(m, s);
      assertEquals(r.coletou, true);
      assertEquals(r.resultado.nLojas, 40);
      assertEquals(r.resultado.veredito, "vermelho");
      const pico = r.resultado.alarmes.find((a) => a.motivo === "pico");
      assertEquals(pico.culpadas[0].ref, todas[17]);
      assertStringIncludes(r.mensagem.corpoDaIssue, `${todas[17]} (40,0 GB)`);
      // 1 pedido por (ref, endpoint, dia): sem histórico são 7 dias
      const contagem = new Map();
      for (const p of s.pedidos.filter((x) => x.ref)) {
        const k = `${p.ref}|${p.endpoint}|${p.dia}`;
        contagem.set(k, (contagem.get(k) ?? 0) + 1);
      }
      assertEquals(Math.max(...contagem.values()), 1);
      assertEquals(s.pedidos.length, 1 + 40 * (7 * 2 + 1));
      assert(
        s.pedidos.filter((p) => p.dia).every((p) => p.dia <= ONTEM),
        "nenhum dia ainda aberto foi pedido",
      );
      assert(s.janelas.length === 560 && s.janelas.every((h) => h === 24));
      assert(s.maxSimultaneos() <= 8, `simultâneos: ${s.maxSimultaneos()}`);
      // o token só viajou no cabeçalho de autorização
      assert(s.cabecalhos.every((c) => c === `Bearer ${TOKEN_FALSO}`));
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: 429 vira falha com o status, sem repetir o pedido, e as outras lojas seguem",
  async (m) => {
    const s = await subirServidor({
      falhas: { [R1]: { endpoint: "logs:saida", status: 429 } },
    });
    try {
      const r = await rodada(m, s, SO_ONTEM());
      assertEquals(r.coletou, true);
      assertEquals(
        pedidosDe(s, R1, "logs:saida").length,
        1,
        "429 não é repetido",
      );
      const falha = motivosDoCego(r).filter(
        (x) => x.tipo === "falha-de-leitura",
      );
      assertEquals(
        falha.map((f) => [f.ref, f.etapa, f.status]),
        [[R1, "logs", 429]],
      );
      assert(
        motivosDoCego(r).some(
          (x) => x.tipo === "sem-registro-do-dia" && x.ref === R1,
        ),
      );
      // as outras lojas foram lidas
      assertEquals(Object.keys(r.estado.dias[ONTEM].lojas).sort(), [R0, R2]);
      assertEquals(r.resultado.veredito, "vermelho");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: resposta que não se lê e redirecionamento viram falha (status null e 302), sem seguir o redirecionamento",
  async (m) => {
    const s = await subirServidor({
      corpoTorto: { [R0]: "addons" },
      redirecionar: { [R1]: "logs:funcoes" },
    });
    try {
      const r = await rodada(m, s, SO_ONTEM());
      const falhas = motivosDoCego(r)
        .filter((x) => x.tipo === "falha-de-leitura")
        .map((f) => [f.ref, f.etapa, f.status])
        .sort();
      assertEquals(
        falhas,
        [
          [R0, "addons", null],
          [R1, "funcoes", 302],
        ].sort(),
      );
      assertEquals(r.resultado.veredito, "vermelho");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: loja que nunca responde vira falha com status null (tempo limite) e não trava a rodada",
  async (m) => {
    const s = await subirServidor({ lento: { [R1]: "logs:saida" } });
    try {
      const inicio = Date.now();
      const r = await rodada(m, s, { ...SO_ONTEM(), tempoLimiteMs: 200 });
      assert(
        Date.now() - inicio < 5000,
        "esperou o tempo limite, não para sempre",
      );
      const falhas = motivosDoCego(r).filter(
        (x) => x.tipo === "falha-de-leitura",
      );
      assertEquals(
        falhas.map((f) => [f.ref, f.etapa, f.status]),
        [[R1, "logs", null]],
      );
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: lista de projetos com erro é vigia cego, nada é lido e não há estado novo",
  async (m) => {
    for (const status of [401, 429, 500]) {
      const s = await subirServidor({
        falhas: { "*": { endpoint: "projetos", status } },
      });
      try {
        const r = await rodada(m, s);
        assertEquals(r.coletou, false, `HTTP ${status}`);
        assertEquals(r.resultado.veredito, "vermelho");
        assertEquals(r.estado, null);
        assertEquals(motivosDoCego(r), [
          { tipo: "coleta-falhou", motivo: "projetos" },
        ]);
        assertEquals(r.chaves, { cego: 1 });
        assertStringIncludes(r.mensagem.corpoDaIssue, "lista de projetos");
        assertEquals(
          s.pedidos.filter((p) => p.ref).length,
          0,
          "sem a lista não se lê loja nenhuma",
        );
      } finally {
        await s.fechar();
      }
    }
  },
);
caso(
  "rodada: sem o segredo nenhum pedido sai e o resultado é vigia cego, nunca verde",
  async (m) => {
    const s = await subirServidor();
    try {
      for (const env of [
        {},
        { SUPABASE_ACCESS_TOKEN_VIGIA: "" },
        // o segredo das lojas NÃO serve de reserva
        {
          SUPABASE_ACCESS_TOKEN_LOJAS: TOKEN_FALSO,
          SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
        },
      ]) {
        const r = await rodada(m, s, { env });
        assertEquals(r.coletou, false);
        assertEquals(r.resultado.veredito, "vermelho");
        assertEquals(motivosDoCego(r), [
          { tipo: "coleta-falhou", motivo: "sem-token" },
        ]);
        assertStringIncludes(
          r.mensagem.corpoDaIssue,
          "SUPABASE_ACCESS_TOKEN_VIGIA",
        );
        assertEquals(r.estado, null);
      }
      assertEquals(s.pedidos.length, 0, "sem segredo, nenhum pedido");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: configuração inválida ou org sem slug é cego, sem rede",
  async (m) => {
    const s = await subirServidor();
    try {
      for (const env of [
        ambiente({ VIGIA_CICLO_DIA: "0" }),
        ambiente({ VIGIA_CICLO_DIA: "32" }),
        ambiente({ VIGIA_CICLO_DIA: "quinze" }),
        ambiente({ VIGIA_LIMITE_USD_POR_LOJA: "muito" }),
      ]) {
        const r = await rodada(m, s, { env });
        assertEquals(r.coletou, false, JSON.stringify(env));
        assertEquals(motivosDoCego(r)[0].motivo, "configuracao");
      }
      for (const slug of [
        null,
        undefined,
        "",
        "curto",
        "ABCDEFGHIJORGCENTRAL",
        `${SLUG}x`,
      ]) {
        const r = await rodada(m, s, { slug });
        assertEquals(r.coletou, false, String(slug));
        assertEquals(motivosDoCego(r)[0].motivo, "org");
      }
      assertEquals(s.pedidos.length, 0);
    } finally {
      await s.fechar();
    }
  },
);
/** Os dias do mês 12 de `de` a `ate`. */
const diasDe = (de, ate) =>
  Array.from({ length: ate - de + 1 }, (_, i) => dia(de + i));
const faltando = (r) =>
  motivosDoCego(r)
    .filter((x) => x.tipo === "dia-faltando")
    .map((x) => x.dia);
/** A rodada do dia seguinte, partindo do estado que `r` deixou. */
const amanha = (m, s, r) =>
  rodada(m, s, {
    hoje: "2026-12-16",
    historico: { situacao: "baixado", texto: JSON.stringify(r.estado) },
  });

caso(
  "rodada: sem histórico lê 7 dias para trás (ontem menos 6), e diz de onde a soma começa",
  async (m) => {
    const s = await subirServidor();
    try {
      const r = await rodada(m, s);
      assertEquals(r.coletou, true);
      assertEquals(r.resultado.veredito, "verde");
      assertEquals(r.estado.versao, 1);
      for (const ref of [R0, R1, R2]) {
        const pedidos = pedidosDe(s, ref, "logs:saida").map((p) => p.dia);
        assertEquals(pedidos.sort(), diasDe(8, 14), ref);
      }
      assertEquals(r.estado.desde, dia(8));
      assertEquals(Object.keys(r.estado.dias), diasDe(8, 14));
      // zero é gravado como zero: a loja sem saída de dados tem registro
      assertEquals(Object.keys(r.estado.dias[ONTEM].lojas).length, 3);
      // a soma do ciclo é dos 7 dias, não só de ontem (3 lojas x 0,02 GB x 7)
      const semCache = r.resultado.extra.itens.find(
        (i) => i.item === "saidaSemCache",
      );
      assertEquals(Math.round(semCache.usado * 1000), 378);
      assertEquals(r.chaves, {});
      assertEquals(r.mensagem.corpoDaIssue, null);
      // o ciclo começou em 01 e só há dado desde 08: isso é dito, não calado
      assertStringIncludes(r.mensagem.resumo, "só soma a partir de 2026-12-08");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: sem histórico, o começo do ciclo limita a leitura para trás, sem aviso de soma parcial",
  async (m) => {
    const s = await subirServidor();
    try {
      const r = await rodada(m, s, {
        env: ambiente({ VIGIA_CICLO_DIA: "12" }),
      });
      const pedidos = pedidosDe(s, R0, "logs:saida").map((p) => p.dia);
      assertEquals(pedidos.sort(), diasDe(12, 14));
      assertEquals(r.estado.desde, dia(12));
      assertEquals(r.resultado.veredito, "verde");
      assertNotMatch(r.mensagem.resumo, /só soma a partir de/);
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: dia antigo sem NENHUM log não vira zero: a soma começa no primeiro dia com log, e não fica vermelho",
  async (m) => {
    const s = await subirServidor({ semLog: (d) => d <= dia(10) });
    try {
      const r = await rodada(m, s);
      assertEquals(r.estado.desde, dia(11));
      assertEquals(Object.keys(r.estado.dias), diasDe(11, 14));
      assertEquals(r.resultado.veredito, "verde");
      assertStringIncludes(r.mensagem.resumo, "só soma a partir de 2026-12-11");
      const seguinte = await amanha(m, s, r);
      assertEquals(faltando(seguinte), []);
      assertEquals(seguinte.resultado.veredito, "verde");
      assertEquals(seguinte.estado.desde, dia(11));
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: dia antigo que a API recusa acusa uma vez e não deixa o vigia vermelho para sempre",
  async (m) => {
    const s = await subirServidor({
      recusar: (d) => (d <= dia(10) ? 400 : undefined),
    });
    try {
      const r = await rodada(m, s);
      assertEquals(r.resultado.veredito, "vermelho", "a recusa é dita");
      assert(motivosDoCego(r).some((x) => x.status === 400));
      assertEquals(r.estado.desde, dia(11));
      assertEquals(faltando(r), []);
      const seguinte = await amanha(m, s, r);
      assertEquals(faltando(seguinte), []);
      assertEquals(seguinte.resultado.veredito, "verde");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: dia sem log DEPOIS de um dia com log é zero de verdade (a retenção só apaga o lado antigo)",
  async (m) => {
    const s = await subirServidor({ semLog: (d) => d === dia(11) });
    try {
      const r = await rodada(m, s);
      assertEquals(r.estado.desde, dia(8));
      assertEquals(r.estado.dias[dia(11)].lojas[R0], {
        bytesSemCache: 0,
        bytesComCache: 0,
        funcoes: 0,
      });
      assertEquals(faltando(r), []);
      assertEquals(r.resultado.veredito, "verde");
    } finally {
      await s.fechar();
    }
  },
);
caso("rodada: organização sem log nenhum começa em ontem", async (m) => {
  const s = await subirServidor({ semLog: () => true });
  try {
    const r = await rodada(m, s);
    assertEquals(r.estado.desde, ONTEM);
    assertEquals(Object.keys(r.estado.dias), [ONTEM]);
    assertEquals(r.resultado.veredito, "verde");
  } finally {
    await s.fechar();
  }
});
caso(
  "rodada: dia do meio que falhou na primeira rodada continua esperado e é relido na seguinte",
  async (m) => {
    let quebrado = true;
    const s = await subirServidor({
      recusar: (d) => (quebrado && d === dia(11) ? 500 : undefined),
    });
    try {
      const r = await rodada(m, s);
      assertEquals(r.estado.desde, dia(8));
      assertEquals(faltando(r), [dia(11)]);
      quebrado = false;
      const seguinte = await amanha(m, s, r);
      assert(seguinte.estado.dias[dia(11)], "o dia foi relido");
      assertEquals(seguinte.resultado.veredito, "verde");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: loja sem nenhum tráfego é gravada com ZERO (e não some do estado)",
  async (m) => {
    const s = await subirServidor({
      gbDoDia: (ref) => (ref === R1 ? 0 : 0.02),
    });
    try {
      const r = await rodada(m, s);
      assertEquals(r.estado.dias[ONTEM].lojas[R1], {
        bytesSemCache: 0,
        bytesComCache: 0,
        funcoes: 10,
      });
      assertEquals(r.resultado.veredito, "verde");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: dia que faltou dentro da janela é reposto (1 pedido por endpoint e dia) e o que passou da janela continua acusado",
  async (m) => {
    const s = await subirServidor();
    try {
      const todas = [R0, R1, R2];
      // estado: 01, 02, (03 falta), 04 a 10, 13; faltam 11 e 12 (na janela) e 14 (ontem)
      const historico = historicoCom({
        desde: dia(1),
        dias: [1, 2, 4, 5, 6, 7, 8, 9, 10, 13].map(dia),
        lojas: todas,
      });
      const r = await rodada(m, s, { historico });
      assertEquals(r.coletou, true);
      const pedidos = s.pedidos.filter((p) => p.ref);
      const contagem = new Map();
      for (const p of pedidos) {
        const k = `${p.ref}|${p.endpoint}|${p.dia}`;
        contagem.set(k, (contagem.get(k) ?? 0) + 1);
      }
      assertEquals(Math.max(...contagem.values()), 1);
      for (const ref of todas) {
        const dias = pedidosDe(s, ref, "logs:saida")
          .map((p) => p.dia)
          .sort();
        assertEquals(dias, [dia(11), dia(12), dia(14)], ref);
        assertEquals(
          pedidosDe(s, ref, "addons").length,
          1,
          "adicionais: 1 só vez",
        );
      }
      // o estado novo tem os dias repostos
      for (const d of [11, 12, 14]) assert(r.estado.dias[dia(d)], `dia ${d}`);
      assertEquals(r.estado.desde, dia(1));
      // o dia 03, que passou da janela de reposição, continua acusado
      const faltando = motivosDoCego(r)
        .filter((x) => x.tipo === "dia-faltando")
        .map((x) => x.dia);
      assertEquals(faltando, [dia(3)]);
      assertEquals(r.resultado.veredito, "vermelho");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: repetir a rodada do mesmo dia dá o mesmo estado e o mesmo veredito (idempotente)",
  async (m) => {
    const s = await subirServidor({ robo: R2 });
    try {
      const a = await rodada(m, s);
      const daPrimeira = s.pedidos.length;
      const b = await rodada(m, s, {
        historico: { situacao: "baixado", texto: JSON.stringify(a.estado) },
      });
      assertEquals(b.estado, a.estado);
      assertEquals(b.resultado.veredito, a.resultado.veredito);
      assertEquals(b.chaves, a.chaves);
      // a segunda rodada só pediu ontem (nada faltava)
      const segunda = s.pedidos.slice(daPrimeira);
      assert(segunda.filter((p) => p.dia).every((p) => p.dia === ONTEM));
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: histórico que não baixou para SEM ler nada e sem estado novo; o ilegível vira estado ilegível (cego)",
  async (m) => {
    const s = await subirServidor();
    try {
      // não baixou: nada é lido e não há estado novo (um estado só com ontem
      // substituiria o histórico bom, e o perderia)
      const semHistorico = await rodada(m, s, {
        historico: { situacao: "erro" },
      });
      assertEquals(semHistorico.coletou, false);
      assertEquals(semHistorico.estado, null);
      assertEquals(motivosDoCego(semHistorico), [
        { tipo: "coleta-falhou", motivo: "historico" },
      ]);
      assertStringIncludes(
        semHistorico.mensagem.corpoDaIssue,
        "não pôde ser baixado",
      );
      assertEquals(semHistorico.resultado.veredito, "vermelho");
      assertEquals(s.pedidos.length, 0, "sem o histórico nenhum pedido sai");

      const ilegivel = await rodada(m, s, {
        historico: { situacao: "baixado", texto: "{ isto não é json" },
      });
      assertEquals(ilegivel.coletou, true);
      assertEquals(ilegivel.resultado.veredito, "vermelho");
      assert(motivosDoCego(ilegivel).some((x) => x.tipo === "estado-ilegivel"));
      // o estado novo nasce limpo, para a rodada seguinte não herdar o torto
      assertEquals(ilegivel.estado.desde, dia(8));
      assertEquals(Object.keys(ilegivel.estado.dias), diasDe(8, 14));
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: se TODAS as lojas com visitas vêm com zero byte, é cegueira (o formato dos logs pode ter mudado)",
  async (m) => {
    const s = await subirServidor({ semBytes: true });
    try {
      const r = await rodada(m, s);
      assertEquals(r.resultado.veredito, "vermelho");
      const falha = motivosDoCego(r).find((x) => x.etapa === "saida-sem-bytes");
      assert(falha, "o sinal de saída sem bytes tem de aparecer");
      assertStringIncludes(
        r.mensagem.corpoDaIssue,
        "0 bytes de saída de dados",
      );
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: o ciclo da assinatura e o limite de teste vêm do ambiente",
  async (m) => {
    const s = await subirServidor();
    try {
      const comCiclo = await rodada(m, s, {
        env: ambiente({ VIGIA_CICLO_DIA: "10" }),
      });
      assertEquals(comCiclo.resultado.ciclo, {
        inicio: "2026-12-10",
        fim: "2027-01-10",
      });
      const padrao = await rodada(m, s);
      assertEquals(padrao.resultado.ciclo, {
        inicio: "2026-12-01",
        fim: "2027-01-01",
      });
      // limite negativo força o vermelho (o teste do alarme, sem esperar gasto)
      const forcado = await rodada(m, s, {
        env: ambiente({ VIGIA_LIMITE_USD_POR_LOJA: "-1" }),
      });
      assertEquals(forcado.resultado.veredito, "vermelho");
      assert(forcado.resultado.alarmes.some((a) => a.regra === "dinheiro"));
      assertEquals(padrao.resultado.veredito, "verde");
    } finally {
      await s.fechar();
    }
  },
);
caso(
  "rodada: o token e o corpo das respostas nunca aparecem nas saídas, nem quando o servidor os devolve",
  async (m) => {
    const s = await subirServidor({
      ecoar: true,
      falhas: {
        [R0]: { endpoint: "logs:saida", status: 401 },
        [R1]: { endpoint: "addons", status: 500 },
      },
    });
    try {
      const r = await rodada(m, s, SO_ONTEM());
      const saidas = [
        JSON.stringify(r.resultado),
        JSON.stringify(r.estado),
        JSON.stringify(r.chaves),
        r.mensagem.titulo,
        r.mensagem.resumo,
        r.mensagem.corpoDaIssue ?? "",
        m.coletar.textoDoAviso(r),
      ];
      assertEquals(
        motivosDoCego(r).filter((x) => x.tipo === "falha-de-leitura").length,
        2,
      );
      for (const texto of saidas) {
        assertNotMatch(texto, /token-de-teste|Bearer|loja-ficticia/);
      }
    } finally {
      await s.fechar();
    }
  },
);

// ---------- o programa (saídas e código de saída) ----------

caso(
  "programa: grava estado, aviso, resumo e vermelho=true e sai 0; sem segredo sai 1 com alarme",
  async (m) => {
    const s = await subirServidor({
      gbDoDia: (ref, d) => (ref === R1 && d === ONTEM ? 40 : 0.02),
    });
    const dir = Deno.makeTempDirSync({ prefix: "vigia-coletar-" });
    try {
      const resumo = join(dir, "resumo.md");
      const saidaDoGh = join(dir, "output.txt");
      const env = ambiente({
        GITHUB_STEP_SUMMARY: resumo,
        GITHUB_OUTPUT: saidaDoGh,
      });
      const opcoes = (pasta) => ({
        saida: join(dir, pasta),
        historico: join(dir, "nao-existe", "estado.json"),
        hoje: HOJE,
        slug: SLUG,
        rede: { base: s.base, limitador: limitadorRapido(m) },
      });
      const codigo = await m.coletar.main(env, opcoes("ok"));
      assertEquals(codigo, 0, "coletou: sai 0 mesmo vermelho");
      const estado = JSON.parse(
        Deno.readTextFileSync(join(dir, "ok", "estado.json")),
      );
      assertEquals(
        m.estado.lerEstadoAnterior(JSON.stringify(estado)).erro,
        undefined,
      );
      const lido = m.avisar.lerAviso(
        Deno.readTextFileSync(join(dir, "ok", "aviso.json")),
      );
      assertEquals(lido.erro, undefined);
      assertEquals(lido.aviso.veredito, "vermelho");
      assert(typeof lido.aviso.corpo === "string");
      assert(Object.keys(lido.aviso.chaves).includes("ritmo-pico"));
      assertStringIncludes(Deno.readTextFileSync(resumo), "VERMELHO");
      assertEquals(Deno.readTextFileSync(saidaDoGh), "vermelho=true\n");

      // sem o segredo: sai 1, mas o aviso de vigia cego é gravado e vermelho=true
      Deno.removeSync(saidaDoGh);
      const sem = ambiente({
        GITHUB_STEP_SUMMARY: resumo,
        GITHUB_OUTPUT: saidaDoGh,
      });
      sem.SUPABASE_ACCESS_TOKEN_VIGIA = "";
      const codigoSem = await m.coletar.main(sem, opcoes("sem"));
      assertEquals(codigoSem, 1);
      const avisoSem = m.avisar.lerAviso(
        Deno.readTextFileSync(join(dir, "sem", "aviso.json")),
      ).aviso;
      assertEquals(avisoSem.chaves, { cego: 1 });
      assertStringIncludes(avisoSem.corpo, "SUPABASE_ACCESS_TOKEN_VIGIA");
      assertEquals(Deno.readTextFileSync(saidaDoGh), "vermelho=true\n");
      assertEquals(
        [...Deno.readDirSync(join(dir, "sem"))].map((e) => e.name),
        ["aviso.json"],
        "sem coleta não há estado novo",
      );

      // verde: vermelho=false e sem corpo de issue
      Deno.removeSync(saidaDoGh);
      const s2 = await subirServidor();
      try {
        const verde = await m.coletar.main(env, {
          ...opcoes("verde"),
          rede: { base: s2.base, limitador: limitadorRapido(m) },
        });
        assertEquals(verde, 0);
        assertEquals(Deno.readTextFileSync(saidaDoGh), "vermelho=false\n");
        const avisoVerde = m.avisar.lerAviso(
          Deno.readTextFileSync(join(dir, "verde", "aviso.json")),
        ).aviso;
        assertEquals(avisoVerde.corpo, null);
        assertEquals(avisoVerde.chaves, {});
      } finally {
        await s2.fechar();
      }
    } finally {
      await s.fechar();
      Deno.removeSync(dir, { recursive: true });
    }
  },
);
caso(
  "programa: erro inesperado é vigia cego (exit 1), nunca verde, e não imprime a mensagem do erro",
  async (m) => {
    const dir = Deno.makeTempDirSync({ prefix: "vigia-coletar-" });
    try {
      const saidaDoGh = join(dir, "output.txt");
      const codigo = await m.coletar.main(
        ambiente({ GITHUB_OUTPUT: saidaDoGh }),
        {
          saida: join(dir, "x"),
          historico: join(dir, "nao-existe.json"),
          hoje: HOJE,
          slug: SLUG,
          rede: {
            base: "http://127.0.0.1:1",
            // um limitador que explode: o erro tem de virar "cego", não exceção
            limitador: () => {
              throw new Error(`explodiu com ${TOKEN_FALSO}`);
            },
          },
        },
      );
      assertEquals(codigo, 1);
      const aviso = m.avisar.lerAviso(
        Deno.readTextFileSync(join(dir, "x", "aviso.json")),
      ).aviso;
      assertEquals(aviso.chaves, { cego: 1 });
      assertNotMatch(
        Deno.readTextFileSync(join(dir, "x", "aviso.json")),
        /explodiu|token-de-teste/,
      );
      assertEquals(Deno.readTextFileSync(saidaDoGh), "vermelho=true\n");
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  },
);
caso(
  "programa: se o valor do segredo estivesse numa saída, nada é gravado",
  (m) => {
    const dir = Deno.makeTempDirSync({ prefix: "vigia-coletar-" });
    try {
      const saida = join(dir, "saida");
      const rodadaFalsa = (resumo) => ({
        estado: null,
        chaves: {},
        mensagem: {
          veredito: "verde",
          titulo: "t",
          resumo,
          corpoDaIssue: null,
        },
      });
      const env = { GITHUB_OUTPUT: join(dir, "out.txt") };
      assertEquals(
        m.coletar.gravarSaidas({
          saida,
          env,
          segredo: TOKEN_FALSO,
          rodada: rodadaFalsa(`vazou ${TOKEN_FALSO} aqui`),
        }),
        false,
      );
      assertEquals([...Deno.readDirSync(dir)].length, 0, "nada gravado");
      assertEquals(
        m.coletar.gravarSaidas({
          saida,
          env,
          segredo: TOKEN_FALSO,
          rodada: rodadaFalsa("sem segredo"),
        }),
        true,
      );
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  },
);
caso(
  "fonte: o token só é lido de env.SUPABASE_ACCESS_TOKEN_VIGIA, nunca de arquivo",
  (m) => {
    const fonte = Deno.readTextFileSync(join(m.pasta, "coletar.mjs"))
      .split(/\r?\n/)
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join("\n");
    assertEquals(fonte.match(/SUPABASE_ACCESS_TOKEN\w*/g)?.sort(), [
      "SUPABASE_ACCESS_TOKEN_VIGIA",
    ]);
    // o único arquivo lido é o estado da rodada anterior
    const leituras = fonte.match(/readFileSync\([^)]*\)/g) ?? [];
    assertEquals(leituras.length, 1);
    assertStringIncludes(leituras[0], "caminho");
    // nada de eco do ambiente nem de URL com segredo
    assertNotMatch(
      fonte,
      /console\.\w+\([^)]*\$\{[^}]*(token|segredo|credencial|env)/i,
    );
    assertNotMatch(fonte, /JSON\.stringify\(env\)|process\.env\b[^\n]*console/);
  },
);

// ---------- os módulos de verdade ----------

const real = await carregar(PASTA);

for (const [nome, fn] of CASOS) {
  Deno.test(`vigia de gasto, coleta: ${nome}`, SEM_SANITIZAR, () => fn(real));
}

// ---------- mutantes ----------

/** Cópia da pasta com UM defeito plantado num arquivo; o trecho tem de existir uma vez só. */
async function carregarMutante(arquivo, velho, novo, nome) {
  const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-coleta-mutante-" });
  for (const e of Deno.readDirSync(PASTA)) {
    if (e.isFile && e.name.endsWith(".mjs")) {
      Deno.copyFileSync(join(PASTA, e.name), join(dir, e.name));
    }
  }
  const caminho = join(dir, arquivo);
  const src = Deno.readTextFileSync(caminho);
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez em ${arquivo}`,
  );
  Deno.writeTextFileSync(caminho, src.replace(velho, novo));
  return await carregar(dir);
}

const SO_AGORA =
  "rodada: o robô é nomeado, 1 pedido por endpoint, projeto e dia, janela de 24 h, concorrência 8";

/** [nome, arquivo, trecho original, trecho mutado, caso que TEM de reprovar] */
const MUTANTES: Array<[string, string, string, string, string]> = [
  [
    "o token cai no segredo das lojas quando falta o do vigia",
    "coletar.mjs",
    "const valor = env?.[NOME_DO_SEGREDO];",
    "const valor = env?.[NOME_DO_SEGREDO] ?? env?.SUPABASE_ACCESS_TOKEN_LOJAS;",
    "token: só vem de SUPABASE_ACCESS_TOKEN_VIGIA, sem fallback e sem espaço",
  ],
  [
    "token com espaço no meio aceito",
    "coletar.mjs",
    "&& !/\\s/.test(token) ? token : null;",
    "? token : null;",
    "token: só vem de SUPABASE_ACCESS_TOKEN_VIGIA, sem fallback e sem espaço",
  ],
  [
    "limitador: a janela deixa passar um a mais (<= no lugar de <)",
    "coletar.mjs",
    "if (inicios.length < porMinuto) {",
    "if (inicios.length <= porMinuto) {",
    "limitador: nunca mais que N pedidos começam em 60 s (relógio falso)",
  ],
  [
    "limitador: pedido de 60 s atrás ainda ocupa a janela (> no lugar de >=)",
    "coletar.mjs",
    "t - inicios[0] >= 60_000",
    "t - inicios[0] > 60_000",
    "limitador: nunca mais que N pedidos começam em 60 s (relógio falso)",
  ],
  [
    "limitador: nunca esquece os pedidos antigos",
    "coletar.mjs",
    "while (inicios.length > 0 && t - inicios[0] >= 60_000) inicios.shift();",
    "",
    "limitador: nunca mais que N pedidos começam em 60 s (relógio falso)",
  ],
  [
    "limitador: porMinuto inválido aceito",
    "coletar.mjs",
    "if (!Number.isInteger(porMinuto) || porMinuto < 1) {",
    "if (false) {",
    "limitador: sem a janela cheia ninguém espera, e valor inválido lança",
  ],
  [
    "redirecionamento seguido",
    "coletar.mjs",
    'redirect: "manual",',
    'redirect: "follow",',
    "rodada: resposta que não se lê e redirecionamento viram falha (status null e 302), sem seguir o redirecionamento",
  ],
  [
    "4xx e 5xx passam como leitura boa",
    "coletar.mjs",
    "Number.isInteger(status) && status >= 200 && status < 300;",
    "Number.isInteger(status) && status >= 200 && status < 600;",
    "rodada: 429 vira falha com o status, sem repetir o pedido, e as outras lojas seguem",
  ],
  [
    "resposta ilegível não vira falha",
    "coletar.mjs",
    "    falhas.push({ ref, etapa, status: null });\n    return null;",
    "    return null;",
    "rodada: resposta que não se lê e redirecionamento viram falha (status null e 302), sem seguir o redirecionamento",
  ],
  [
    "o tempo limite não vale",
    "coletar.mjs",
    "signal: AbortSignal.timeout(ctx.tempoLimiteMs),",
    "",
    "rodada: loja que nunca responde vira falha com status null (tempo limite) e não trava a rodada",
  ],
  [
    "concorrência de 80 em vez de 8",
    "coletar.mjs",
    "export const CONCORRENCIA = 8;",
    "export const CONCORRENCIA = 80;",
    SO_AGORA,
  ],
  [
    "a janela de logs passa de 24 h",
    "coletar.mjs",
    "const fim = encodeURIComponent(`${somarDias(dia, 1)}T00:00:00Z`);",
    "const fim = encodeURIComponent(`${somarDias(dia, 2)}T00:00:00Z`);",
    SO_AGORA,
  ],
  [
    "sem segredo a coleta segue assim mesmo",
    "coletar.mjs",
    'if (credencial === null) return cego("sem-token");',
    "",
    "rodada: sem o segredo nenhum pedido sai e o resultado é vigia cego, nunca verde",
  ],
  [
    "configuração inválida ignorada",
    "coletar.mjs",
    'if (diaDoCiclo === null || limite === null) return cego("configuracao");',
    "",
    "rodada: configuração inválida ou org sem slug é cego, sem rede",
  ],
  [
    "slug da org sem conferência",
    "coletar.mjs",
    'if (typeof slug !== "string" || !RE_SLUG.test(slug)) return cego("org");',
    "",
    "rodada: configuração inválida ou org sem slug é cego, sem rede",
  ],
  [
    "lista de projetos com erro segue como se nada",
    "coletar.mjs",
    'if (listados.erro) return cego("projetos", ciclo);',
    "",
    "rodada: lista de projetos com erro é vigia cego, nada é lido e não há estado novo",
  ],
  [
    "paginação pula de 100 em 100 mesmo quando a página veio menor",
    "coletar.mjs",
    "offset += pagina.projetos.length;",
    "offset += POR_PAGINA;",
    "projetos: a lista vem inteira mesmo quando o servidor corta a página em menos de 100",
  ],
  [
    "o sinal de saída sem bytes não entra nas falhas",
    "coletar.mjs",
    "if (sinal) falhas.push(sinal);",
    "",
    "rodada: se TODAS as lojas com visitas vêm com zero byte, é cegueira (o formato dos logs pode ter mudado)",
  ],
  [
    "histórico que não baixou passa em silêncio",
    "coletar.mjs",
    'if (historico.situacao === "erro") return cego("historico", ciclo);',
    "",
    "rodada: histórico que não baixou para SEM ler nada e sem estado novo; o ilegível vira estado ilegível (cego)",
  ],
  [
    "estado anterior ilegível aceito como primeira rodada",
    "coletar.mjs",
    "estadoIlegivel = true; // as regras dizem",
    "estadoIlegivel = false; // as regras dizem",
    "rodada: histórico que não baixou para SEM ler nada e sem estado novo; o ilegível vira estado ilegível (cego)",
  ],
  [
    "`desde` da rodada anterior esquecido (vira ontem)",
    "coletar.mjs",
    "desde: estado.desde,",
    "desde: ontem,",
    "rodada: dia que faltou dentro da janela é reposto (1 pedido por endpoint e dia) e o que passou da janela continua acusado",
  ],
  [
    "sem histórico volta a ler só ontem",
    "coletar.mjs",
    "const limiteDosLogs = somarDias(ontem, -DIAS_DE_REPOSICAO);",
    "const limiteDosLogs = ontem;",
    "rodada: sem histórico lê 7 dias para trás (ontem menos 6), e diz de onde a soma começa",
  ],
  [
    "sem histórico lê antes do começo do ciclo",
    "coletar.mjs",
    ": ciclo.inicio > limiteDosLogs",
    ": ciclo.inicio < limiteDosLogs",
    "rodada: sem histórico, o começo do ciclo limita a leitura para trás, sem aviso de soma parcial",
  ],
  [
    "dia antigo sem log é gravado como zero",
    "coletar.mjs",
    "Object.entries(lidos).filter(([d]) => d >= comecoSemHistorico),",
    "Object.entries(lidos),",
    "rodada: dia antigo sem NENHUM log não vira zero: a soma começa no primeiro dia com log, e não fica vermelho",
  ],
  [
    "o começo da soma não olha se o dia tinha log",
    "coletar.mjs",
    "dados.diasComLog.has(d) && Object.hasOwn(lidos, d)",
    "Object.hasOwn(lidos, d)",
    "rodada: dia antigo sem NENHUM log não vira zero: a soma começa no primeiro dia com log, e não fica vermelho",
  ],
  [
    "o começo da soma é o primeiro dia pedido, lido ou não",
    "coletar.mjs",
    "dias.find((d) => dados.diasComLog.has(d) && Object.hasOwn(lidos, d)) ??",
    "dias[0] ??",
    "rodada: dia antigo que a API recusa acusa uma vez e não deixa o vigia vermelho para sempre",
  ],
  [
    "soma parcial calada",
    "coletar.mjs",
    "if (estado.desde > ciclo.inicio) resultado.contadoDesde = estado.desde;",
    "",
    "rodada: sem histórico lê 7 dias para trás (ontem menos 6), e diz de onde a soma começa",
  ],
  [
    "o ciclo da assinatura ignorado",
    "coletar.mjs",
    "const ciclo = cicloPorDia(diaDoCiclo ?? 1, ontem);",
    "const ciclo = cicloPorDia(1, ontem);",
    "rodada: o ciclo da assinatura e o limite de teste vêm do ambiente",
  ],
  [
    "o limite de teste ignorado",
    "coletar.mjs",
    "...(limite === undefined ? {} : { limiteUsdPorLoja: limite }),",
    "",
    "rodada: o ciclo da assinatura e o limite de teste vêm do ambiente",
  ],
  [
    "a conferência do segredo nas saídas removida",
    "coletar.mjs",
    "if (segredo && textos.some((t) => t.includes(segredo))) return false;",
    "",
    "programa: se o valor do segredo estivesse numa saída, nada é gravado",
  ],
  [
    "coleta que não rodou sai 0",
    "coletar.mjs",
    "if (!rodada.coletou) {\n    console.error(",
    "if (false) {\n    console.error(",
    "programa: grava estado, aviso, resumo e vermelho=true e sai 0; sem segredo sai 1 com alarme",
  ],
  [
    "vermelho sempre falso",
    "coletar.mjs",
    'const vermelho = rodada.mensagem.veredito === "vermelho";',
    "const vermelho = false;",
    "programa: grava estado, aviso, resumo e vermelho=true e sai 0; sem segredo sai 1 com alarme",
  ],
  [
    "erro inesperado deixa a exceção subir",
    "coletar.mjs",
    "  } catch {\n    // erro inesperado: nunca verde",
    "  } catch (e) {\n    throw e;\n    // erro inesperado: nunca verde",
    "programa: erro inesperado é vigia cego (exit 1), nunca verde, e não imprime a mensagem do erro",
  ],
  [
    "o corpo da resposta vai no lugar do status da falha",
    "coletar.mjs",
    "    falhas.push({ ref, etapa, status: r.status });",
    "    falhas.push({ ref, etapa, status: r.texto });",
    "rodada: o token e o corpo das respostas nunca aparecem nas saídas, nem quando o servidor os devolve",
  ],
  [
    "ciclo: no dia da assinatura o ciclo novo ainda não valeu (< no lugar de <=)",
    "estado.mjs",
    "noMesDeOntem <= msDoDia(ontem)",
    "noMesDeOntem < msDoDia(ontem)",
    "ciclo: o ciclo da assinatura, que pode não começar no dia 1",
  ],
  [
    "ciclo: mês curto não limita o dia 31",
    "estado.mjs",
    "Math.min(diaDoMes, ultimo)",
    "diaDoMes",
    "ciclo: o ciclo da assinatura, que pode não começar no dia 1",
  ],
  [
    "reposição: vai além de `desde` (min no lugar de max)",
    "estado.mjs",
    "const piso = Math.max(msDoDia(desde), msDoDia(somarDias(ontem, -reposicao)));",
    "const piso = Math.min(msDoDia(desde), msDoDia(somarDias(ontem, -reposicao)));",
    "estado: os dias a coletar são ontem e os que faltam na janela, nunca antes de desde",
  ],
  [
    "reposição: pede todos os dias, mesmo os que já estão no estado",
    "estado.mjs",
    "if (!Object.hasOwn(diasDoEstado, dia)) faltando.push(dia);",
    "faltando.push(dia);",
    "estado: os dias a coletar são ontem e os que faltam na janela, nunca antes de desde",
  ],
  [
    "mesclar: corta o estado em 14 dias e perde o ciclo (max no lugar de min)",
    "estado.mjs",
    "const corte = Math.min(",
    "const corte = Math.max(",
    "estado: mesclar guarda o ciclo inteiro, o dia lido substitui o do estado e `desde` não muda",
  ],
  [
    "mesclar: guarda dias depois de ontem",
    "estado.mjs",
    "if (ms >= corte && ms <= msDoDia(ontem)) dias[dia] = { lojas };",
    "if (ms >= corte) dias[dia] = { lojas };",
    "estado: sem o ciclo comprido, a janela de 14 dias antes de ontem fica; o que é depois de ontem sai",
  ],
  [
    "mesclar: perde o `desde` da rodada anterior",
    "estado.mjs",
    "const desde = anterior ? anterior.desde : comecoSemHistorico;",
    "const desde = comecoSemHistorico;",
    "estado: mesclar guarda o ciclo inteiro, o dia lido substitui o do estado e `desde` não muda",
  ],
  [
    "mesclar: o estado anterior vence o dia lido agora",
    "estado.mjs",
    "for (const [dia, lojas] of Object.entries(lidos)) juntar(dia, lojas);",
    "for (const [dia, lojas] of Object.entries(lidos)) if (!dias[dia]) juntar(dia, lojas);",
    "estado: mesclar guarda o ciclo inteiro, o dia lido substitui o do estado e `desde` não muda",
  ],
  [
    "ler o anterior: registro torto aceito",
    "estado.mjs",
    "if (lido.erro) return { erro: lido.erro };",
    "",
    "estado: ler o anterior falha fechado com arquivo ou registro torto",
  ],
  [
    "ler o anterior: `desde` sem conferência",
    "estado.mjs",
    "!diaValido(bruto.desde)",
    "false",
    "estado: ler o anterior falha fechado com arquivo ou registro torto",
  ],
];

for (const [nome, arquivo, velho, novo, casoQueDeveCair] of MUTANTES) {
  Deno.test(
    `vigia de gasto, coleta: mutante reprovado, ${nome}`,
    SEM_SANITIZAR,
    async () => {
      const alvo = CASOS.find(([n]) => n === casoQueDeveCair);
      assert(alvo, `o caso "${casoQueDeveCair}" não existe`);
      const mutante = await carregarMutante(arquivo, velho, novo, nome);
      let falhou = false;
      try {
        // um mutante que trava (sem tempo limite, sem progresso) conta como reprovado
        let relogio;
        const espera = new Promise((_, rejeita) => {
          relogio = setTimeout(() => rejeita(new Error("travou")), 8000);
        });
        try {
          await Promise.race([alvo[1](mutante), espera]);
        } finally {
          clearTimeout(relogio);
          espera.catch(() => undefined);
        }
      } catch {
        falhou = true;
      }
      assert(
        falhou,
        `o caso "${casoQueDeveCair}" deixou o mutante "${nome}" passar`,
      );
    },
  );
}
