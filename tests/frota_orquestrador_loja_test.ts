// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são o ref e os nomes de arquivo constantes do próprio arquivo. */
/**
 * scripts/frota/orquestrador/loja.mjs — o banco de UMA loja, de ponta a ponta
 * (29/11/2026, tarefa 10 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM, num GitHub e num banco de mentira que respondem
 * como os de verdade (o run nasce do dispatch, termina depois de 30 s, o
 * conferir imprime o VEREDITO do que o banco tem AGORA e o apply grava o
 * ledger e os objetos):
 *  - a corrente de cada migration nova é a do portão (decidirLote): ficha "a"
 *    NEGATIVA → ficha "b" POSITIVA → apply → ficha "a" POSITIVA, uma loja,
 *    um lote por vez, na ordem dos lotes;
 *  - lote já aplicado: a ficha "a" positiva basta, nenhum apply;
 *  - qualquer prova contrária, run que não deu certo, prazo, run alheio, ramo
 *    que andou, lote sem `aplicarSozinho` ou SQL que a trava de texto recusa
 *    PARAM a loja ({ estado: "PARADA", motivo, passo, evidencia }) sem apply;
 *  - apply que falhou nunca se repete, nem na próxima execução;
 *  - retomada: run em voo no diário é ESPERADO (o mesmo id, nunca disparado de
 *    novo); INCERTO no diário PARA ("resolver à mão"); apply que já rodou
 *    nesta execução nunca roda de novo;
 *  - loja de teste é recusada antes de qualquer leitura;
 *  - nada de functions, promote ou deploy: só conferir e aplicar.
 *
 * Relógio, GitHub, gh e banco são dublês; o diário é o de verdade numa pasta
 * temporária (nenhuma rede, nenhum run, nenhum sleep real).
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { criarRitmo } from "../scripts/frota/orquestrador/disparar.mjs";
import {
  WORKFLOWS_DA_LOJA,
  atualizarBancoDaLoja,
} from "../scripts/frota/orquestrador/loja.mjs";
import { contextoDaRelease } from "../scripts/frota/publicar-release.mjs";

const T0 = Date.parse("2026-11-29T18:00:00Z");
const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const TOPO = "3".repeat(40);
const RAMO = "claude/release-teste";
// loja inventada (o repositório é público: nenhum ref real em fixture)
const REF = "qwertyuiopasdfghjklz";
const PROJETO = "loja-x";
const V0 = "20260101000000";
const ARQ0 = `${V0}_base.sql`;
const DURACAO_DO_RUN_MS = 30_000;

/** Dois lotes de uma migration cada; `a` prova aplicado, `b` prova ausente. */
const LOTES = [
  {
    a: "901a-conferir-o-algo-aplicado",
    b: "901b-antes-o-algo-ausente",
    versao: "20269010000000",
    arquivo: "20269010000000_algo.sql",
  },
  {
    a: "902a-conferir-o-outro-aplicado",
    b: "902b-antes-o-outro-ausente",
    versao: "20269020000000",
    arquivo: "20269020000000_outro.sql",
  },
];

const LOJA = {
  ref: REF,
  projeto: PROJETO,
  apelido: "Loja X",
  titulo: "Loja X",
  shasServidos: [BASE],
};
const CANAL = {
  nome: "Loja X",
  migrations: PROJETO,
  functions: PROJETO,
  functionsPublicaveis: ["criar-pagamento"],
};

function canaisCom({ lotes = LOTES, aplicarSozinho = true } = {}) {
  return {
    ramoDaRelease: RAMO,
    validadeDaEvidenciaHoras: 6,
    canais: { [REF]: CANAL },
    provasDeObjetos: lotes.map((l) => ({
      consulta: l.a,
      versoes: [l.versao],
      ausenciaConfirmadaPor: l.b,
      aplicarSozinho,
    })),
  };
}

function relogioFalso() {
  let t = T0;
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      t += ms;
    },
    andar: (ms) => {
      t += ms;
    },
  };
}

/**
 * O GitHub e o banco da loja de mentira. `opcoes`:
 *   ledger      versões já no ledger (além da V0);
 *   aplicados   consultas "a" cujos objetos já estão no banco;
 *   lotes       os lotes da release (padrão LOTES);
 *   apply       "success" | "failure" | "sem-efeito" (verde, grava o ledger
 *               mas os objetos não ficam no banco);
 *   sql         { arquivo: texto } do SQL no topo;
 *   aoPostar    (workflow, corpo) → resposta HTTP no lugar do dispatch;
 *   shaDoRun    (workflow) → o commit em que o run nasce (padrão expected_sha);
 *   nuncaTermina  runs que ficam rodando para sempre.
 */
function mundo(opcoes = {}) {
  const lotes = opcoes.lotes ?? LOTES;
  const relogio = relogioFalso();
  const ledger = new Set([V0, ...(opcoes.ledger ?? [])]);
  const objetos = new Set(opcoes.aplicados ?? []);
  const runs = [];
  const posts = [];
  const lidos = [];
  let proximo = 5000;
  const iso = (t) => new Date(t).toISOString();

  const terminar = (run) => {
    run.status = "completed";
    run.updatedAt = iso(relogio.agora());
    if (run.workflow === "conferir-banco-da-loja.yml") {
      const c = run.inputs.consulta;
      const l = lotes.find((x) => x.a === c || x.b === c);
      const presente = objetos.has(l.a);
      const okFalse = c === l.a ? (presente ? 0 : 3) : presente ? 2 : 0;
      run.log = `passo\nVEREDITO-CONSULTA consulta=${c} ref=${REF} sha=${run.headSha} linhas=5 ok_false=${okFalse} ok_nao_booleano=0\n`;
      run.conclusion = "success";
      return;
    }
    if (run.workflow === "aplicar-migrations.yml") {
      const modo = opcoes.apply ?? "success";
      run.conclusion = modo === "failure" ? "failure" : "success";
      if (modo === "failure") return;
      for (const arquivo of run.inputs.migracoes.split(",")) {
        const l = lotes.find((x) => x.arquivo === arquivo);
        ledger.add(l.versao);
        // "sem-efeito": o ledger registra, mas os objetos não ficaram no banco
        if (modo === "success") objetos.add(l.a);
      }
      return;
    }
    throw new Error(`workflow que a loja nunca dispara: ${run.workflow}`);
  };
  const avancar = () => {
    for (const r of runs)
      if (
        r.status !== "completed" &&
        !opcoes.nuncaTermina &&
        relogio.agora() >= r.inicio + DURACAO_DO_RUN_MS
      )
        terminar(r);
  };
  const titulo = (workflow, inputs) =>
    workflow === "aplicar-migrations.yml"
      ? `aplicar em ${inputs.projeto}: ${inputs.migracoes}`
      : `conferir ${inputs.consulta} em ${inputs.projeto}`;
  /** Um run que nasce no GitHub (pelo dispatch, ou por alguém de fora). */
  const criarRun = (workflow, inputs, { inicio = relogio.agora() } = {}) => {
    const run = {
      databaseId: proximo++,
      workflow,
      ref: RAMO,
      inputs: { ...inputs },
      displayTitle: titulo(workflow, inputs),
      headSha: opcoes.shaDoRun?.(workflow) ?? inputs.expected_sha,
      inicio,
      createdAt: iso(inicio),
      updatedAt: iso(inicio),
      status: "in_progress",
      conclusion: null,
      log: "",
    };
    runs.push(run);
    return run;
  };
  const resp = (status, corpo) => ({ status, headers: new Map(), corpo });

  const api = async ({ metodo, caminho, corpo }) => {
    avancar();
    let m =
      /^repos\/BielWeed\/ikcous-marketplace\/actions\/workflows\/([^/]+)\/dispatches$/.exec(
        caminho,
      );
    if (metodo === "POST" && m) {
      posts.push({ workflow: m[1], inputs: { ...corpo.inputs } });
      const outra = opcoes.aoPostar?.(m[1], corpo);
      if (outra) return outra;
      const run = criarRun(m[1], corpo.inputs);
      return resp(200, {
        workflow_run_id: run.databaseId,
        run_url: `https://api.github.com/x/${run.databaseId}`,
        html_url: `https://github.com/x/${run.databaseId}`,
      });
    }
    m = /^repos\/BielWeed\/ikcous-marketplace\/actions\/runs\/(\d+)$/.exec(
      caminho,
    );
    if (metodo === "GET" && m) {
      const run = runs.find((r) => r.databaseId === Number(m[1]));
      return resp(200, {
        id: run.databaseId,
        path: `.github/workflows/${run.workflow}`,
        head_branch: run.ref,
        head_sha: run.headSha,
        event: "workflow_dispatch",
        status: run.status,
      });
    }
    throw new Error(`chamada inesperada à API: ${metodo} ${caminho}`);
  };
  const lerRun = async (id) => {
    avancar();
    lidos.push(id);
    const r = runs.find((x) => x.databaseId === id);
    return {
      databaseId: r.databaseId,
      status: r.status,
      conclusion: r.conclusion,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      headSha: r.headSha,
      displayTitle: r.displayTitle,
      url: `https://github.com/x/${r.databaseId}`,
    };
  };
  const leituras = { ledger: 0, runs: 0 };
  const deps = {
    listarMigrationsNoSha: async (sha) =>
      sha === BASE ? [ARQ0] : [ARQ0, ...lotes.map((l) => l.arquivo)],
    listarFuncoesNoSha: async () => [],
    lerArquivoNoSha: (_sha, c) => {
      if (c === "supabase/config.toml") return "";
      const nome = c.replace(/^supabase\/migrations\//, "");
      if (nome === c) return null;
      return (
        opcoes.sql?.[nome] ??
        "create table public.algo (id int);\nalter table public.algo enable row level security;\n"
      );
    },
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => true,
    migrationList: async () => {
      avancar();
      leituras.ledger++;
      return JSON.stringify({
        migrations: [...ledger].map((v) => ({ local: v, remote: v })),
      });
    },
    listarRuns: async (workflow) => {
      avancar();
      leituras.runs++;
      return runs
        .filter((r) => r.workflow === workflow)
        .map((r) => ({
          databaseId: r.databaseId,
          displayTitle: r.displayTitle,
          headSha: r.headSha,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          conclusion: r.conclusion,
          status: r.status,
        }));
    },
    logDoRun: async (id) => runs.find((r) => r.databaseId === id).log,
    listarFuncoes: async () => {
      throw new Error("a loja.mjs não lê functions");
    },
    baixarFuncao: async () => {
      throw new Error("a loja.mjs não lê functions");
    },
  };
  return {
    relogio,
    api,
    lerRun,
    deps,
    runs,
    posts,
    lidos,
    leituras,
    ledger,
    objetos,
    criarRun,
    avancar,
    /** Os POSTs como "workflow:consulta|migracoes", na ordem. */
    sequencia: () =>
      posts.map((p) =>
        p.workflow === "aplicar-migrations.yml"
          ? `aplicar:${p.inputs.migracoes}`
          : `conferir:${p.inputs.consulta}`,
      ),
    applies: () => posts.filter((p) => p.workflow === "aplicar-migrations.yml"),
  };
}

const PASTAS = [];
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});
/** O diário de verdade numa pasta temporária; `pasta` reaproveita (retomada). */
function diarioEm(m, pasta) {
  const dir = pasta ?? Deno.makeTempDirSync({ prefix: "orq-loja-" });
  if (!pasta) PASTAS.push(dir);
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 100 + PASTAS.length,
    host: "PC-TESTE",
    processoVivo: () => false,
    relogio: m.relogio,
    usuario: "teste",
  });
  return { diario, dir };
}

async function rodar(
  m,
  {
    diario,
    loja = LOJA,
    canal = CANAL,
    canais,
    deveParar,
    ritmo,
    repo,
    passosDeConserto,
  } = {},
) {
  const c = canais ?? canaisCom();
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais: c,
    deps: m.deps,
  });
  return atualizarBancoDaLoja({
    loja,
    canal,
    release: { sha: SHA, canais: c, contexto, functions: [] },
    deps: m.deps,
    diario,
    api: m.api,
    lerRun: m.lerRun,
    relogio: m.relogio,
    ritmo: ritmo ?? criarRitmo({ relogio: m.relogio }),
    ...(deveParar ? { deveParar } : {}),
    ...(repo === undefined ? {} : { repo }),
    ...(passosDeConserto === undefined ? {} : { passosDeConserto }),
  });
}

const disparosDoDiario = (diario) => diario.estado().lojas[REF]?.disparos ?? [];

// ------------------------------------------------------------ o caminho

Deno.test("caminho feliz, 2 migrations: a(neg) → b(pos) → apply → a(pos), um lote por vez, e a loja fica PRONTA", async () => {
  // o apply do 2º lote vence a ficha "a" do 1º (apply no banco depois da
  // evidência, regra do portão): ela é conferida de novo no fim
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  const [l1, l2] = LOTES;
  assertEquals(m.sequencia(), [
    `conferir:${l1.a}`,
    `conferir:${l1.b}`,
    `aplicar:${l1.arquivo}`,
    `conferir:${l1.a}`,
    `conferir:${l2.a}`,
    `conferir:${l2.b}`,
    `aplicar:${l2.arquivo}`,
    `conferir:${l1.a}`,
    `conferir:${l2.a}`,
  ]);
  // só os dois workflows do banco, sempre com o topo e nunca permitir_reaplicar
  for (const p of m.posts) {
    assert(WORKFLOWS_DA_LOJA.includes(p.workflow), p.workflow);
    assertEquals(p.inputs.expected_sha, TOPO);
    assertEquals(p.inputs.projeto, PROJETO);
    assert(!("permitir_reaplicar" in p.inputs));
    assert(!("gravar_ledger" in p.inputs));
  }
  assertEquals(WORKFLOWS_DA_LOJA, [
    "conferir-banco-da-loja.yml",
    "aplicar-migrations.yml",
  ]);
  assert(m.ledger.has(l1.versao) && m.ledger.has(l2.versao));
  // o diário tem cada disparo com o seu run, todos terminados com sucesso
  const ds = disparosDoDiario(diario);
  assertEquals(ds.length, 9);
  for (const d of ds) {
    assertEquals(d.situacao, "TERMINOU");
    assertEquals(d.resultado.estado, "SUCESSO");
    assert(Number.isSafeInteger(d.runId));
  }
  assertEquals(
    ds.map((d) => d.etapa),
    [
      "conferir",
      "conferir",
      "aplicar",
      "conferir",
      "conferir",
      "conferir",
      "aplicar",
      "conferir",
      "conferir",
    ],
  );
  assertEquals(diario.pendentes(), []);
  // a PRONTA diz o que rodou
  assertEquals(r.passos.length, 9);
  diario.fechar();
});

Deno.test('lote já aplicado (ficha "a" positiva): confere e pula, sem apply', async () => {
  const m = mundo({
    ledger: LOTES.map((l) => l.versao),
    aplicados: LOTES.map((l) => l.a),
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA");
  assertEquals(
    m.sequencia(),
    LOTES.map((l) => `conferir:${l.a}`),
  );
  assertEquals(m.applies(), []);
  diario.fechar();
});

/** `n` lotes de uma migration cada (o 1º e o 2º são os de LOTES). */
const lotesDe = (n) =>
  Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    return {
      a: `90${k}a-conferir-o-lote-${k}-aplicado`,
      b: `90${k}b-antes-o-lote-${k}-ausente`,
      versao: `20269${k}00000000`,
      arquivo: `20269${k}00000000_lote${k}.sql`,
    };
  });

Deno.test('loja atrasada com 4 e 5 migrations: todo apply vence as fichas "a" anteriores, a corrente custa 3n + n(n+1)/2 e chega a PRONTA', async () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const lotes = lotesDe(n);
    const m = mundo({ lotes });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, canais: canaisCom({ lotes }) });
    assertEquals(r.estado, "PRONTA", `n=${n}: ${r.motivo} ${r.detalhe}`);
    assertEquals(m.posts.length, 3 * n + (n * (n + 1)) / 2, `n=${n}`);
    assertEquals(m.applies().length, n, `n=${n}`);
    for (const l of lotes) assert(m.ledger.has(l.versao), `n=${n} ${l.versao}`);
    // o lote k: a(neg), b, apply e as k fichas "a" refeitas depois do apply dele
    const k = n;
    assertEquals(
      m.sequencia().slice(-k - 1),
      [
        `aplicar:${lotes[n - 1].arquivo}`,
        ...lotes.map((l) => `conferir:${l.a}`),
      ],
      `n=${n}`,
    );
    diario.fechar();
  }
});

// ------------------------------------------------------------ as paradas

Deno.test('ficha "b" NEGATIVA (estado parcial): PARA a loja, sem apply', async () => {
  // o "a" diz que o lote não está todo lá e o "b" diz que parte dele já está
  const m = mundo();
  const original = m.deps.logDoRun;
  m.deps.logDoRun = async (id) => {
    const run = m.runs.find((r) => r.databaseId === id);
    if (run.inputs.consulta === LOTES[0].b)
      return `VEREDITO-CONSULTA consulta=${LOTES[0].b} ref=${REF} sha=${run.headSha} linhas=5 ok_false=2 ok_nao_booleano=0\n`;
    return original(id);
  };
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "PORTAO_PAROU");
  assertEquals(r.passo.etapa, "parado");
  assertEquals(r.passo.consulta, LOTES[0].a);
  assertStringIncludes(r.detalhe, LOTES[0].b);
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
  ]);
  assertEquals(m.applies(), []);
  diario.fechar();
});

Deno.test("apply que FALHOU: PARA e não reaplica — nem na mesma execução, nem rodando de novo", async () => {
  const m = mundo({ apply: "failure" });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RUN_FALHOU");
  assertEquals(r.passo.etapa, "aplicar");
  assertEquals(r.evidencia.conclusao, "failure");
  assert(Number.isSafeInteger(r.evidencia.runId));
  assertEquals(m.applies().length, 1);
  diario.fechar();

  // o orquestrador roda de novo (mesma release, mesma pasta)
  const posts = m.posts.length;
  const outra = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: outra.diario });
  assertEquals(r2.estado, "PARADA");
  assertEquals(r2.motivo, "FALHA_ANTERIOR");
  assertEquals(m.posts.length, posts, "nenhum disparo novo");
  outra.diario.fechar();
});

Deno.test('lote SEM aplicarSozinho: depois de a(neg) e b(pos), PARA com "apply manual pendente"', async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canais: canaisCom({ aplicarSozinho: false }),
  });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "APPLY_MANUAL");
  assertStringIncludes(r.detalhe, "apply manual pendente");
  assertEquals(r.passo.etapa, "aplicar");
  // o comando que o humano vai rodar está na evidência, sem ter sido disparado
  assertEquals(r.evidencia.disparos[0].workflow, "aplicar-migrations.yml");
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
  ]);
  assertEquals(m.applies(), []);
  diario.fechar();
});

Deno.test("trava de texto: o SQL do lote no topo apaga dado → PARA, sem apply (mesmo com aplicarSozinho)", async () => {
  for (const sql of [
    "delete from public.algo where id = 1;",
    "alter table public.algo drop column x;",
  ]) {
    const m = mundo({ sql: { [LOTES[0].arquivo]: sql } });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario });
    assertEquals(r.estado, "PARADA", sql);
    assertEquals(r.motivo, "TRAVA_DE_TEXTO", sql);
    assertEquals(r.evidencia.achados[0].arquivo, LOTES[0].arquivo);
    assertEquals(m.applies(), [], sql);
    diario.fechar();
  }
  // arquivo que não se lê no topo também não passa
  const m = mundo();
  const ler = m.deps.lerArquivoNoSha;
  m.deps.lerArquivoNoSha = (sha, c) =>
    c.endsWith(LOTES[0].arquivo) ? null : ler(sha, c);
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.motivo, "TRAVA_DE_TEXTO");
  assertEquals(m.applies(), []);
  diario.fechar();
});

Deno.test("trava de texto: o disco que decide se a SECURITY DEFINER já existia é o do TOPO, nunca a pasta local", async () => {
  // 01/12/2026, revisão Opus de af36f9a56. A pasta LOCAL deste repositório
  // tem get_segmented_push_count (20261023, versão menor que a do lote); o
  // topo de mentira não tem. O lote a substitui sem REVOKE: lida do disco
  // local, a trava acharia "substituição" e liberaria o apply.
  const DEFINER =
    "CREATE OR REPLACE FUNCTION public.get_segmented_push_count(p_segment text DEFAULT 'all', p_min_ltv numeric DEFAULT 150, p_days_inactive integer DEFAULT 30) RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT 0::bigint $$;";
  const m = mundo({ sql: { [LOTES[0].arquivo]: DEFINER } });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "TRAVA_DE_TEXTO");
  assertStringIncludes(r.detalhe, "nenhuma migration anterior");
  assertEquals(m.applies(), []);
  diario.fechar();

  // controle: no TOPO uma migration anterior já cria a função → substituição,
  // o apply sai
  const criada = DEFINER.replace("CREATE OR REPLACE", "CREATE");
  const m2 = mundo({ sql: { [LOTES[0].arquivo]: DEFINER, [ARQ0]: criada } });
  const d2 = diarioEm(m2);
  const r2 = await rodar(m2, { diario: d2.diario });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(m2.applies().length, 2);
  d2.diario.fechar();

  // e se uma migration anterior do topo não se lê, não se sabe: recusa
  const m3 = mundo({ sql: { [LOTES[0].arquivo]: DEFINER, [ARQ0]: criada } });
  const ler = m3.deps.lerArquivoNoSha;
  m3.deps.lerArquivoNoSha = (sha, c) => (c.endsWith(ARQ0) ? null : ler(sha, c));
  const d3 = diarioEm(m3);
  const r3 = await rodar(m3, { diario: d3.diario });
  assertEquals(r3.motivo, "TRAVA_DE_TEXTO", JSON.stringify(r3));
  assertEquals(m3.applies(), []);
  d3.diario.fechar();
});

Deno.test('apply verde cujos objetos não ficaram: a ficha "a" final NEGATIVA PARA — nunca PRONTA, nunca reaplica', async () => {
  const m = mundo({ apply: "sem-efeito" });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "PORTAO_PAROU");
  assertStringIncludes(r.detalhe, "divergem");
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
    `aplicar:${LOTES[0].arquivo}`,
    `conferir:${LOTES[0].a}`,
  ]);
  diario.fechar();
});

Deno.test("run alheio: a prova lida depois do conferir é de outro run (alguém disparou o mesmo) → PARA", async () => {
  const m = mundo();
  const lerRuns = m.deps.listarRuns;
  let enfiou = false;
  m.deps.listarRuns = async (workflow, o) => {
    // logo depois do 1º conferir terminar, um run de fora com o mesmo título
    const nosso = m.runs.find((r) => r.inputs.consulta === LOTES[0].a);
    if (!enfiou && nosso?.status === "completed") {
      enfiou = true;
      const alheio = m.criarRun("conferir-banco-da-loja.yml", nosso.inputs, {
        inicio: m.relogio.agora() - DURACAO_DO_RUN_MS - 1,
      });
      m.avancar();
      assertEquals(alheio.status, "completed");
    }
    return lerRuns(workflow, o);
  };
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RUN_ALHEIO");
  assertEquals(m.applies(), []);
  diario.fechar();
});

Deno.test("ramo andou: o run nasceu noutro commit → PARA, e o diário guarda o INCERTO", async () => {
  const m = mundo({ shaDoRun: () => "4".repeat(40) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RAMO_ANDOU");
  assertEquals(m.posts.length, 1);
  const [d] = disparosDoDiario(diario);
  assertEquals(d.resultado.estado, "INCERTO");
  assertEquals(diario.pendentes()[0].oQueFazer, "RESOLVER_A_MAO");
  diario.fechar();
});

Deno.test('dispatch sem resposta (5xx) no apply: PARA com INCERTO, e a próxima execução PARA em "resolver à mão"', async () => {
  const m = mundo({
    aoPostar: (w) =>
      w === "aplicar-migrations.yml"
        ? { status: 502, headers: new Map(), corpo: { message: "Bad" } }
        : null,
  });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "DISPARO_INCERTO");
  assertEquals(m.applies().length, 1);
  diario.fechar();
  const posts = m.posts.length;
  const outra = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: outra.diario });
  assertEquals(r2.motivo, "RESOLVER_A_MAO");
  assertEquals(m.posts.length, posts);
  outra.diario.fechar();
});

Deno.test("prazo: o run não termina → PARA com PRAZO (INCERTO no diário)", async () => {
  const m = mundo({ nuncaTermina: true });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "PRAZO");
  assertEquals(m.posts.length, 1);
  assertEquals(disparosDoDiario(diario)[0].resultado.estado, "INCERTO");
  diario.fechar();
});

Deno.test("conferir que não vira evidência (run verde sem VEREDITO): o mesmo conferir não se repete sem apply no meio → SEM_PROGRESSO", async () => {
  const m = mundo();
  m.deps.logDoRun = async () => "passo sem veredito\n";
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "SEM_PROGRESSO");
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}`]);
  diario.fechar();
});

// ------------------------------------------------------------ retomada

Deno.test("retomada com run EM VOO: espera AQUELE run (mesmo id), nunca dispara o apply de novo", async () => {
  const m = mundo({ lotes: [LOTES[0]] });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  // a execução anterior: a(neg) e b(pos) prontos, o apply disparado, o PC caiu
  const a = m.criarRun("conferir-banco-da-loja.yml", {
    consulta: LOTES[0].a,
    projeto: PROJETO,
    expected_sha: TOPO,
  });
  m.relogio.andar(DURACAO_DO_RUN_MS);
  m.avancar();
  const b = m.criarRun("conferir-banco-da-loja.yml", {
    consulta: LOTES[0].b,
    projeto: PROJETO,
    expected_sha: TOPO,
  });
  m.relogio.andar(DURACAO_DO_RUN_MS);
  m.avancar();
  assertEquals([a.status, b.status], ["completed", "completed"]);
  const inputs = {
    projeto: PROJETO,
    expected_sha: TOPO,
    migracoes: LOTES[0].arquivo,
  };
  const emVoo = m.criarRun("aplicar-migrations.yml", inputs);
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: LOTES[0].a,
    disparo: { workflow: "aplicar-migrations.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, emVoo.databaseId);
  diario.fechar();

  const outra = diarioEm(m, dir);
  const r = await rodar(m, { diario: outra.diario, canais });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assert(m.lidos.includes(emVoo.databaseId), "esperou o run do diário");
  assertEquals(m.applies(), [], "nenhum apply disparado de novo");
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}`]);
  const d = disparosDoDiario(outra.diario).find((x) => x.id === id);
  assertEquals(d.situacao, "TERMINOU");
  assertEquals(d.resultado.estado, "SUCESSO");
  outra.diario.fechar();
});

Deno.test("retomada: run em voo de outra etapa (backfill) também é esperado com o prazo certo; etapa desconhecida PARA", async () => {
  const m = mundo({
    ledger: LOTES.map((l) => l.versao),
    aplicados: LOTES.map((l) => l.a),
  });
  const { diario } = diarioEm(m);
  const inputs = {
    consulta: LOTES[0].a,
    projeto: PROJETO,
    expected_sha: TOPO,
    gravar_ledger: `${LOTES[0].versao}-${LOTES[0].versao}`,
    confirmar: "GRAVAR",
  };
  const run = m.criarRun("conferir-banco-da-loja.yml", inputs);
  const id = diario.anotarDisparo(REF, {
    etapa: "backfill",
    consulta: LOTES[0].a,
    disparo: { workflow: "conferir-banco-da-loja.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, run.databaseId);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assert(m.lidos.includes(run.databaseId));
  assertEquals(
    disparosDoDiario(diario).find((d) => d.id === id).resultado.estado,
    "SUCESSO",
  );
  diario.fechar();

  const m2 = mundo();
  const outra = diarioEm(m2);
  const id2 = outra.diario.anotarDisparo(REF, {
    etapa: "inventada",
    disparo: { workflow: "conferir-banco-da-loja.yml", ref: RAMO, inputs },
  });
  outra.diario.anotarRun(id2, 77);
  const r2 = await rodar(m2, { diario: outra.diario });
  assertEquals(r2.motivo, "RESOLVER_A_MAO");
  assertEquals(m2.lidos, []);
  outra.diario.fechar();
});

Deno.test("retomada com run EM VOO que termina FALHOU: PARA com RUN_FALHOU, anota o fim e não dispara nada", async () => {
  const m = mundo({ lotes: [LOTES[0]], apply: "failure" });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario } = diarioEm(m);
  const inputs = {
    projeto: PROJETO,
    expected_sha: TOPO,
    migracoes: LOTES[0].arquivo,
  };
  const emVoo = m.criarRun("aplicar-migrations.yml", inputs);
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: LOTES[0].a,
    disparo: { workflow: "aplicar-migrations.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, emVoo.databaseId);
  const r = await rodar(m, { diario, canais });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RUN_FALHOU");
  assertEquals(r.evidencia.runId, emVoo.databaseId);
  assertEquals(r.evidencia.conclusao, "failure");
  assertEquals(m.posts, [], "nada disparado");
  assertEquals(m.leituras, { ledger: 0, runs: 0 }, "nem lê o banco");
  const d = disparosDoDiario(diario).find((x) => x.id === id);
  assertEquals(d.resultado.estado, "FALHOU");
  diario.fechar();
});

Deno.test('retomada com INCERTO no diário (terminado ou caído sem id): PARA em "resolver à mão", sem tocar em nada', async () => {
  for (const comFim of [true, false]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const id = diario.anotarDisparo(REF, {
      etapa: "aplicar",
      consulta: LOTES[0].a,
      disparo: {
        workflow: "aplicar-migrations.yml",
        ref: RAMO,
        inputs: {
          projeto: PROJETO,
          expected_sha: TOPO,
          migracoes: LOTES[0].arquivo,
        },
      },
    });
    if (comFim)
      diario.anotarFim(id, { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" });
    const r = await rodar(m, { diario });
    assertEquals(r.estado, "PARADA", String(comFim));
    assertEquals(r.motivo, "RESOLVER_A_MAO", String(comFim));
    assertStringIncludes(r.detalhe, "resolver à mão");
    assertEquals(r.evidencia.pendentes[0].id, id);
    assertEquals(m.posts, []);
    assertEquals(m.leituras, { ledger: 0, runs: 0 }, "nem lê o banco");
    diario.fechar();
  }
});

Deno.test("retomada: apply que JÁ rodou nesta execução nunca roda de novo, mesmo que a prova peça", async () => {
  // o diário diz que o apply rodou verde; o banco diz que não gravou (e as
  // fichas novas pedem o apply): a loja PARA em vez de reaplicar
  const m = mundo({ lotes: [LOTES[0]] });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario } = diarioEm(m);
  const inputs = {
    projeto: PROJETO,
    expected_sha: TOPO,
    migracoes: LOTES[0].arquivo,
  };
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: LOTES[0].a,
    disparo: { workflow: "aplicar-migrations.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, 4999);
  diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  const r = await rodar(m, { diario, canais });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "REAPLICAR");
  assertEquals(m.applies(), []);
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
  ]);
  diario.fechar();
});

// ---------------------------------------------------------- loja de teste

const REF_ALMEIDA = "cuemaffjmhkebhmghbap";
const REF_BRAND_MELIZ = "htblgvlosaihdgckokld";
const REF_SPACE = "bgwpxpcbffxazrxjduns";

Deno.test("loja de TESTE (Almeida, Brand Meliz, Space) é recusada PELO REF antes de qualquer leitura, com nome, apelido e canal limpos", async () => {
  for (const ref of [REF_ALMEIDA, REF_BRAND_MELIZ, REF_SPACE]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, loja: { ...LOJA, ref } });
    assertEquals(r.estado, "RECUSADA", ref);
    assertEquals(r.motivo, "LOJA_DE_TESTE", ref);
    assertEquals(r.ref, ref);
    assertEquals(m.posts, [], ref);
    assertEquals(m.leituras, { ledger: 0, runs: 0 }, ref);
    assertEquals(diario.estado().lojas[ref]?.disparos ?? [], [], ref);
    diario.fechar();
  }
});

Deno.test("loja com o ref das FUNCTIONS de uma loja de teste (ref do banco limpo) também é RECUSADA antes de qualquer leitura", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    loja: { ...LOJA, refDasFunctions: REF_SPACE },
  });
  assertEquals(r.estado, "RECUSADA");
  assertEquals(r.motivo, "LOJA_DE_TESTE");
  assertEquals(m.posts, []);
  assertEquals(m.leituras, { ledger: 0, runs: 0 });
  diario.fechar();
});

Deno.test("cliente real com Almeida, Brand Meliz ou Space no NOME (projeto, apelido, título, canal) NÃO é recusada como loja de teste: segue a corrente normal", async () => {
  for (const [loja, canal] of [
    [
      {
        ...LOJA,
        projeto: "almeida-modas",
        apelido: "Almeida Modas",
        titulo: "Almeida Modas",
      },
      { ...CANAL, nome: "Almeida Modas", migrations: "almeida-modas" },
    ],
    [{ ...LOJA, projeto: "brand-meliz" }, CANAL],
    [{ ...LOJA, apelido: "Almeida" }, CANAL],
    [LOJA, { ...CANAL, nome: "Space Loja" }],
    [{ ...LOJA, titulo: "Pet Space" }, CANAL],
    // o inventário já exige canal.migrations === projeto da loja: aqui o nome
    // no alvo do canal, sozinho, não recusa (quem decide é o ref da loja)
    [LOJA, { ...CANAL, migrations: "brand-meliz" }],
  ]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, loja, canal });
    assert(
      r.motivo !== "LOJA_DE_TESTE" && r.estado !== "RECUSADA",
      `${loja.projeto}/${loja.apelido}/${loja.titulo}/${canal.nome}: ${JSON.stringify(r).slice(0, 300)}`,
    );
    assert(m.leituras.ledger + m.leituras.runs + m.posts.length > 0, "andou");
    diario.fechar();
  }
});

// ------------- a frota parou (frota.mjs): o passo em curso termina, o próximo não sai

Deno.test("frota parou ANTES de começar: nenhum disparo, PARADA FROTA_PAROU, nada no diário", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, deveParar: () => true });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "FROTA_PAROU");
  assertEquals(m.posts, []);
  assertEquals(disparosDoDiario(diario), []);
  diario.fechar();
});

Deno.test("frota parou no meio de um conferir: o run em curso termina, o apply seguinte NÃO sai", async () => {
  let parou = false;
  const m = mundo({
    aoPostar: (_w, corpo) => {
      // a frota fecha a janela enquanto o b do 1º lote roda
      if (corpo.inputs.consulta === LOTES[0].b) parou = true;
      return null;
    },
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, deveParar: () => parou });
  assertEquals(r.motivo, "FROTA_PAROU", JSON.stringify(r));
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
  ]);
  assertEquals(m.applies(), []);
  // o b terminou e foi anotado: nada pendente para a próxima execução
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test('frota parou durante um APPLY: o apply termina e a ficha "a" do lote ainda roda — nenhum apply sem prova; o lote seguinte não começa', async () => {
  let parou = false;
  const m = mundo({
    aoPostar: (w) => {
      if (w === "aplicar-migrations.yml") parou = true;
      return null;
    },
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, deveParar: () => parou });
  assertEquals(r.motivo, "FROTA_PAROU", JSON.stringify(r));
  const [l1] = LOTES;
  assertEquals(m.sequencia(), [
    `conferir:${l1.a}`,
    `conferir:${l1.b}`,
    `aplicar:${l1.arquivo}`,
    `conferir:${l1.a}`,
  ]);
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test('frota parou com um APPLY em voo no diário (retomada): espera o MESMO run, roda a ficha "a" dele e para', async () => {
  const m = mundo();
  const { diario, dir } = diarioEm(m);
  const inputs = {
    projeto: PROJETO,
    expected_sha: TOPO,
    migracoes: LOTES[0].arquivo,
  };
  const emVoo = m.criarRun("aplicar-migrations.yml", inputs);
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: LOTES[0].a,
    disparo: { workflow: "aplicar-migrations.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, emVoo.databaseId);
  diario.fechar();
  const outra = diarioEm(m, dir);
  const r = await rodar(m, { diario: outra.diario, deveParar: () => true });
  assertEquals(r.motivo, "FROTA_PAROU", JSON.stringify(r));
  assert(m.lidos.includes(emVoo.databaseId));
  assertEquals(m.applies(), []);
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}`]);
  outra.diario.fechar();
});

Deno.test("a frota fecha ENQUANTO o apply espera a vez no ritmo (400/h esgotado): o apply NÃO sai; o diário nem chega a anotar a intenção, e a próxima execução aplica normalmente", async () => {
  let parou = false;
  let vezes = 0;
  // o ritmo da frota: a 3ª vez (o apply do 1º lote) só é concedida depois
  // que outra loja falhou e fechou a janela
  const ritmo = {
    vez: async () => {
      vezes += 1;
      if (vezes === 3) parou = true;
    },
  };
  const m = mundo({ lotes: [LOTES[0]] });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canais,
    ritmo,
    deveParar: () => parou,
  });
  assertEquals(r.motivo, "FROTA_PAROU", JSON.stringify(r));
  assertEquals(m.applies(), [], "o apply que esperava na fila não saiu");
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
  ]);
  // a intenção só vai ao disco logo antes do POST: o apply que parou na fila
  // não deixa registro nenhum (nem DISPARANDO, nem NAO_SAIU)
  assertEquals(
    disparosDoDiario(diario).filter(
      (d) => d.workflow === "aplicar-migrations.yml",
    ),
    [],
  );
  assertEquals(diario.pendentes(), []);
  diario.fechar();
  // a próxima execução: nem FALHA_ANTERIOR nem REAPLICAR — o apply nunca saiu
  const outra = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: outra.diario, canais });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(m.applies().length, 1);
  outra.diario.fechar();
});

/** A execução anterior: apply do 1º lote com SUCESSO, e a ficha "a" depois dele ainda não provada. */
function applyFeitoSemProva(m, diario, { conferirFim }) {
  const inputs = {
    projeto: PROJETO,
    expected_sha: TOPO,
    migracoes: LOTES[0].arquivo,
  };
  const apply = m.criarRun("aplicar-migrations.yml", inputs);
  m.relogio.andar(DURACAO_DO_RUN_MS);
  m.avancar();
  assertEquals(apply.conclusion, "success");
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: LOTES[0].a,
    disparo: { workflow: "aplicar-migrations.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, apply.databaseId);
  diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  // o conferir da ficha "a" depois do apply caiu no limite ou ficou incerto
  const c = diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: LOTES[0].a,
    disparo: {
      workflow: "conferir-banco-da-loja.yml",
      ref: RAMO,
      inputs: { consulta: LOTES[0].a, projeto: PROJETO, expected_sha: TOPO },
    },
  });
  diario.anotarFim(c, conferirFim);
  diario.resolverIncerto(c, {
    comoFoi: "conferi o Actions: nenhum run nasceu",
  });
}

Deno.test('retomada com o apply JÁ terminado (SUCESSO) e a ficha "a" dele sem prova (conferir em LIMITE/INCERTO, resolvido à mão): com a janela fechada, a ficha "a" ainda roda antes de parar', async () => {
  for (const conferirFim of [
    { estado: "LIMITE", motivo: null },
    { estado: "INCERTO", motivo: "RESPOSTA_PERDIDA" },
  ]) {
    const m = mundo();
    const { diario, dir } = diarioEm(m);
    applyFeitoSemProva(m, diario, { conferirFim });
    diario.fechar();
    const outra = diarioEm(m, dir);
    const r = await rodar(m, { diario: outra.diario, deveParar: () => true });
    assertEquals(r.motivo, "FROTA_PAROU", JSON.stringify(r));
    assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}`], conferirFim.estado);
    assertEquals(m.applies(), []);
    outra.diario.fechar();
  }
});

Deno.test('retomada com o apply JÁ provado (a ficha "a" SUCESSO depois dele): janela fechada para na hora, sem conferir de novo', async () => {
  const m = mundo();
  const { diario, dir } = diarioEm(m);
  applyFeitoSemProva(m, diario, { conferirFim: { estado: "LIMITE" } });
  // depois, a ficha "a" foi conferida com sucesso
  const run = m.criarRun("conferir-banco-da-loja.yml", {
    consulta: LOTES[0].a,
    projeto: PROJETO,
    expected_sha: TOPO,
  });
  m.relogio.andar(DURACAO_DO_RUN_MS);
  m.avancar();
  const id = diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: LOTES[0].a,
    disparo: {
      workflow: "conferir-banco-da-loja.yml",
      ref: RAMO,
      inputs: {
        consulta: LOTES[0].a,
        projeto: PROJETO,
        expected_sha: TOPO,
        // outra chave de inputs: não é "o mesmo disparo" do LIMITE resolvido
        confirmar: "sim",
      },
    },
  });
  diario.anotarRun(id, run.databaseId);
  diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  diario.fechar();
  const outra = diarioEm(m, dir);
  const r = await rodar(m, { diario: outra.diario, deveParar: () => true });
  assertEquals(r.motivo, "FROTA_PAROU", JSON.stringify(r));
  assertEquals(m.posts, []);
  outra.diario.fechar();
});

// ---------------- achado 2 (01/12): Ctrl+C enquanto o disparo espera a vez

Deno.test("achado 2: Ctrl+C enquanto o apply espera a vez no ritmo (até 1 h) NÃO deixa DISPARANDO no diário — a próxima execução aplica normalmente, sem 'resolver à mão'", async () => {
  const m = mundo({ lotes: [LOTES[0]] });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  // a 3ª vez (o apply) nunca é concedida: o processo morre na fila
  let vezes = 0;
  let naFila;
  const naFilaPromessa = new Promise((ok) => {
    naFila = ok;
  });
  const ritmo = {
    vez: () => {
      vezes += 1;
      if (vezes < 3) return Promise.resolve();
      naFila();
      return new Promise(() => {});
    },
  };
  // a execução fica pendurada para sempre na fila: é o Ctrl+C
  rodar(m, { diario, canais, ritmo });
  await naFilaPromessa;
  assertEquals(m.sequencia(), [
    `conferir:${LOTES[0].a}`,
    `conferir:${LOTES[0].b}`,
  ]);
  // o que está NO DISCO no instante do Ctrl+C
  const noDisco = JSON.parse(Deno.readTextFileSync(`${dir}/diario.json`)).lojas[
    REF
  ].disparos;
  assertEquals(
    noDisco.filter((d) => d.situacao === "DISPARANDO"),
    [],
    "a intenção só vai ao disco depois da vez, logo antes do POST",
  );
  assertEquals(
    noDisco.filter((d) => d.workflow === "aplicar-migrations.yml"),
    [],
  );
  // a próxima execução, outro processo (a trava do morto é velha): aplica e
  // fica PRONTA
  const outra = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 9001,
    host: "PC-TESTE",
    processoVivo: () => false,
    relogio: m.relogio,
    usuario: "teste",
  });
  assertEquals(outra.retomada, true);
  assertEquals(outra.diario.pendentes(), []);
  const r2 = await rodar(m, { diario: outra.diario, canais });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(m.applies().length, 1);
  outra.diario.fechar();
});

Deno.test("achado 2: o diário que RECUSA a intenção (depois da vez) segura o POST — PARA em DIARIO_RECUSOU sem nenhum disparo", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const recusa = Object.create(diario);
  recusa.anotarDisparo = () => {
    throw new Error("o diário não grava segredo");
  };
  let vezes = 0;
  const ritmo = {
    vez: async () => {
      vezes += 1;
    },
  };
  const r = await rodar(m, { diario: recusa, ritmo });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "DIARIO_RECUSOU");
  assertStringIncludes(r.detalhe, "segredo");
  assertEquals(m.posts, [], "sem a intenção no disco, o POST não sai");
  assertEquals(vezes, 1, "a recusa vem depois da vez (logo antes do POST)");
  diario.fechar();
});

// ------------- achado 1 (01/12): a loja parada se destrava pelo --resolver

/** A ficha "a" lida depois do disparo `d`, como o --resolver a grava. */
const provaDepoisDe = (d, estado, ledger = { lido: true, doApply: [] }) => ({
  consulta: d.consulta,
  estado,
  runId: 777,
  criadoEm: new Date(Date.parse(d.disparadoEm) + 1000).toISOString(),
  ledger,
});

Deno.test('achado 1: apply INCERTO (5xx) → a próxima PARA em RESOLVER_A_MAO com o comando exato (--resolver <id>); resolvido nao-rodou com a ficha "a" NEGATIVA depois dele, a seguinte APLICA e fica PRONTA', async () => {
  let falhar = true;
  const m = mundo({
    lotes: [LOTES[0]],
    aoPostar: (w) =>
      w === "aplicar-migrations.yml" && falhar
        ? { status: 502, headers: new Map(), corpo: { message: "Bad" } }
        : null,
  });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario, canais });
  assertEquals(r.motivo, "DISPARO_INCERTO");
  diario.fechar();
  const d2 = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2.diario, canais });
  assertEquals(r2.motivo, "RESOLVER_A_MAO");
  const [apply] = disparosDoDiario(d2.diario).filter(
    (d) => d.workflow === "aplicar-migrations.yml",
  );
  assertStringIncludes(r2.detalhe, `--resolver ${apply.id}`);
  // o humano confere o Actions (nenhum run) e a ficha "a" depois do disparo
  d2.diario.resolverDisparo(apply.id, {
    como: "nao-rodou",
    motivo: "nenhum run do apply no Actions; ficha a depois diz ausente",
    prova: provaDepoisDe(apply, "NEGATIVA"),
  });
  d2.diario.fechar();
  falhar = false;
  const d3 = diarioEm(m, dir);
  const r3 = await rodar(m, { diario: d3.diario, canais });
  assertEquals(r3.estado, "PRONTA", JSON.stringify(r3));
  assertEquals(m.applies().length, 2, "o 502 e o apply de agora");
  d3.diario.fechar();
});

Deno.test('achado 1: apply INCERTO resolvido RODOU (ficha "a" POSITIVA) conta como feito — se a prova voltar a pedir o apply, PARA em REAPLICAR, nunca reaplica', async () => {
  const m = mundo({
    lotes: [LOTES[0]],
    aoPostar: (w) =>
      w === "aplicar-migrations.yml"
        ? { status: 502, headers: new Map(), corpo: { message: "Bad" } }
        : null,
  });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  await rodar(m, { diario, canais });
  const [apply] = disparosDoDiario(diario).filter(
    (d) => d.workflow === "aplicar-migrations.yml",
  );
  diario.resolverDisparo(apply.id, {
    como: "rodou",
    motivo: "o run do apply nasceu e ficou verde",
    prova: provaDepoisDe(apply, "POSITIVA"),
  });
  diario.fechar();
  const applies = m.applies().length;
  const d2 = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2.diario, canais });
  assertEquals(r2.motivo, "REAPLICAR", JSON.stringify(r2));
  assertEquals(m.applies().length, applies, "nenhum apply novo");
  d2.diario.fechar();
});

Deno.test('achado 1: apply que FALHOU → FALHA_ANTERIOR com o comando exato; resolvido falhou-corrigido (ficha "a" NEGATIVA, ledger sem o arquivo), a seguinte REFAZ e fica PRONTA', async () => {
  const opcoes = { lotes: [LOTES[0]], apply: "failure" };
  const m = mundo(opcoes);
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario, canais });
  assertEquals(r.motivo, "RUN_FALHOU");
  diario.fechar();
  const d2 = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2.diario, canais });
  assertEquals(r2.motivo, "FALHA_ANTERIOR");
  const [apply] = disparosDoDiario(d2.diario).filter(
    (d) => d.workflow === "aplicar-migrations.yml",
  );
  assertStringIncludes(r2.detalhe, `--resolver ${apply.id}`);
  d2.diario.resolverDisparo(apply.id, {
    como: "falhou-corrigido",
    motivo: "o run falhou antes do SQL; a causa foi consertada",
    prova: provaDepoisDe(apply, "NEGATIVA"),
  });
  d2.diario.fechar();
  opcoes.apply = "success";
  const d3 = diarioEm(m, dir);
  const r3 = await rodar(m, { diario: d3.diario, canais });
  assertEquals(r3.estado, "PRONTA", JSON.stringify(r3));
  assertEquals(m.applies().length, 2);
  d3.diario.fechar();
});

Deno.test("achado 1: conferir que FALHOU resolvido RODOU não para mais a loja (conta como feito; a prova decide o passo seguinte)", async () => {
  const m = mundo({ lotes: [LOTES[0]] });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  const inputs = { consulta: LOTES[0].a, projeto: PROJETO, expected_sha: TOPO };
  const id = diario.anotarDisparo(REF, {
    etapa: "conferir",
    consulta: LOTES[0].a,
    disparo: { workflow: "conferir-banco-da-loja.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, 4998);
  diario.anotarFim(id, { estado: "FALHOU", conclusao: "failure" });
  diario.fechar();
  const d2 = diarioEm(m, dir);
  assertEquals(
    (await rodar(m, { diario: d2.diario, canais })).motivo,
    "FALHA_ANTERIOR",
  );
  d2.diario.resolverDisparo(id, {
    como: "rodou",
    motivo: "o run 4998 falhou no passo de resumo, a consulta rodou",
  });
  d2.diario.fechar();
  const d3 = diarioEm(m, dir);
  const r3 = await rodar(m, { diario: d3.diario, canais });
  assertEquals(r3.estado, "PRONTA", JSON.stringify(r3));
  d3.diario.fechar();
});

// ------------------------------------------------------------------------
// A borda de cada guarda, uma de cada vez (caça de mutação de 01/12/2026):
// cada caso abaixo muda UMA coisa, para que nenhuma outra checagem segure o
// veredito no lugar da guarda que o teste nomeia.
// ------------------------------------------------------------------------

const DEFINER_SEM_REVOKE =
  "CREATE OR REPLACE FUNCTION public.get_segmented_push_count(p_segment text DEFAULT 'all', p_min_ltv numeric DEFAULT 150, p_days_inactive integer DEFAULT 30) RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT 0::bigint $$;";
const DEFINER_JA_CRIADA = DEFINER_SEM_REVOKE.replace(
  "CREATE OR REPLACE",
  "CREATE",
);
const lidoNoTopo = (c) => c.replace(/^supabase\/migrations\//, "");

Deno.test("trava de texto: só as migrations de versão MENOR que a do lote dizem se a SECURITY DEFINER já existia — a do próprio lote (mesma versão) e as posteriores nem são lidas, nem se ilegíveis atrapalham", async () => {
  // o topo lista, além do que o lote tem, uma irmã da MESMA versão do lote e
  // uma migration POSTERIOR; nenhuma das duas se lê (a leitura devolve null).
  // Se a trava lesse uma delas, "não sei" exigiria o REVOKE e o apply não sairia.
  const IRMA = "20269010000000_irma_do_lote.sql";
  const POSTERIOR = "20269990000000_depois.sql";
  const m = mundo({
    lotes: [LOTES[0]],
    sql: { [LOTES[0].arquivo]: DEFINER_SEM_REVOKE, [ARQ0]: DEFINER_JA_CRIADA },
  });
  const listar = m.deps.listarMigrationsNoSha;
  m.deps.listarMigrationsNoSha = async (sha) => [
    ...(await listar(sha)),
    ...(sha === TOPO ? [IRMA, POSTERIOR] : []),
  ];
  const ler = m.deps.lerArquivoNoSha;
  const lidos = [];
  m.deps.lerArquivoNoSha = (sha, c) => {
    lidos.push(lidoNoTopo(c));
    return [IRMA, POSTERIOR].some((n) => c.endsWith(n)) ? null : ler(sha, c);
  };
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canais: canaisCom({ lotes: [LOTES[0]] }),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.applies().length, 1);
  assert(!lidos.includes(IRMA), "a irmã de mesma versão não se lê");
  assert(!lidos.includes(POSTERIOR), "a posterior não se lê");
  assertEquals(
    lidos.filter((n) => n === LOTES[0].arquivo).length,
    1,
    "o arquivo do lote se lê uma vez só (a do apply), nunca como 'anterior' de si mesmo",
  );
  assert(lidos.includes(ARQ0), "a anterior se lê");
  diario.fechar();

  // e a do PRÓPRIO lote, listada no topo, nunca vale como "já existia": sem
  // nenhuma anterior que crie a função, a SECURITY DEFINER sem REVOKE é recusada
  const m2 = mundo({
    lotes: [LOTES[0]],
    sql: { [LOTES[0].arquivo]: DEFINER_SEM_REVOKE },
  });
  const d2 = diarioEm(m2);
  const r2 = await rodar(m2, {
    diario: d2.diario,
    canais: canaisCom({ lotes: [LOTES[0]] }),
  });
  assertEquals(r2.motivo, "TRAVA_DE_TEXTO", JSON.stringify(r2));
  assertStringIncludes(r2.detalhe, "nenhuma migration anterior");
  assertEquals(m2.applies(), []);
  d2.diario.fechar();
});

Deno.test("trava de texto: leitura das migrations anteriores que FALHA (lista que lança ou não é lista; uma anterior que lança ou não é texto, mesmo depois de outra lida) vale 'não sei' — a trava EXIGE o REVOKE e o apply não sai", async () => {
  const ARQ1 = "20260102000000_segunda.sql";
  const casos = {
    "a lista lança": (m) => {
      const l = m.deps.listarMigrationsNoSha;
      m.deps.listarMigrationsNoSha = async (sha) => {
        if (sha === TOPO) throw new Error("git show falhou");
        return l(sha);
      };
    },
    "a lista não é lista": (m) => {
      const l = m.deps.listarMigrationsNoSha;
      m.deps.listarMigrationsNoSha = async (sha) =>
        sha === TOPO ? "20260101000000_base.sql" : l(sha);
    },
    "a 2ª anterior lança (a 1ª já lida cria a função)": (m) => {
      const ler = m.deps.lerArquivoNoSha;
      m.deps.lerArquivoNoSha = (sha, c) => {
        if (c.endsWith(ARQ1)) throw new Error("git show falhou");
        return ler(sha, c);
      };
    },
    "a 2ª anterior não é texto (a 1ª já lida cria a função)": (m) => {
      const ler = m.deps.lerArquivoNoSha;
      m.deps.lerArquivoNoSha = (sha, c) =>
        c.endsWith(ARQ1) ? undefined : ler(sha, c);
    },
  };
  for (const [porque, quebrar] of Object.entries(casos)) {
    const m = mundo({
      lotes: [LOTES[0]],
      sql: {
        [LOTES[0].arquivo]: DEFINER_SEM_REVOKE,
        [ARQ0]: DEFINER_JA_CRIADA,
      },
    });
    const listar = m.deps.listarMigrationsNoSha;
    // a 2ª anterior existe no topo (a do lote vem depois dela)
    m.deps.listarMigrationsNoSha = async (sha) =>
      sha === TOPO ? [ARQ0, ARQ1, LOTES[0].arquivo] : listar(sha);
    quebrar(m);
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      canais: canaisCom({ lotes: [LOTES[0]] }),
    });
    assertEquals(r.estado, "PARADA", `${porque}: ${JSON.stringify(r)}`);
    assertEquals(r.motivo, "TRAVA_DE_TEXTO", porque);
    assertEquals(m.applies(), [], porque);
    diario.fechar();
  }
  // controle: sem nenhuma quebra, as duas anteriores se leem e o apply sai
  const m = mundo({
    lotes: [LOTES[0]],
    sql: { [LOTES[0].arquivo]: DEFINER_SEM_REVOKE, [ARQ0]: DEFINER_JA_CRIADA },
  });
  const listar = m.deps.listarMigrationsNoSha;
  m.deps.listarMigrationsNoSha = async (sha) =>
    sha === TOPO ? [ARQ0, ARQ1, LOTES[0].arquivo] : listar(sha);
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canais: canaisCom({ lotes: [LOTES[0]] }),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  diario.fechar();
});

Deno.test('retomada: o apply do lote 1 SUCESSO e a ficha "a" dele ainda sem prova — um conferir SUCESSO de OUTRA consulta (lote 2), ou o conferir da MESMA consulta mas de ANTES do apply, NÃO prova o lote 1: com a janela fechada a ficha "a" do lote 1 ainda roda', async () => {
  const conferirNoDiario = (diario, consulta, runId) => {
    const id = diario.anotarDisparo(REF, {
      etapa: "conferir",
      consulta,
      disparo: {
        workflow: "conferir-banco-da-loja.yml",
        ref: RAMO,
        inputs: { consulta, projeto: PROJETO, expected_sha: TOPO },
      },
    });
    diario.anotarRun(id, runId);
    diario.anotarFim(id, { estado: "SUCESSO", conclusao: "success" });
  };
  for (const [porque, antes, depois] of [
    ["conferir de OUTRA consulta depois do apply", false, true],
    ["conferir da MESMA consulta ANTES do apply", true, false],
  ]) {
    const m = mundo();
    const { diario, dir } = diarioEm(m);
    if (antes) conferirNoDiario(diario, LOTES[0].a, 4001);
    applyFeitoSemProva(m, diario, { conferirFim: { estado: "LIMITE" } });
    if (depois) conferirNoDiario(diario, LOTES[1].a, 4002);
    diario.fechar();
    const outra = diarioEm(m, dir);
    const r = await rodar(m, { diario: outra.diario, deveParar: () => true });
    assertEquals(r.motivo, "FROTA_PAROU", `${porque}: ${JSON.stringify(r)}`);
    assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}`], porque);
    assertEquals(m.applies(), [], porque);
    outra.diario.fechar();
  }
});

Deno.test("disparo RECUSADO pela API (422): a loja PARA em DISPARO_RECUSADO e a próxima rodada PARA em FALHA_ANTERIOR sem disparar nada; resolvido nao-rodou, a seguinte dispara de novo", async () => {
  let recusar = true;
  const m = mundo({
    lotes: [LOTES[0]],
    aoPostar: () =>
      recusar
        ? {
            status: 422,
            headers: new Map(),
            corpo: { message: "Validation Failed" },
          }
        : null,
  });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario, canais });
  assertEquals(r.motivo, "DISPARO_RECUSADO", JSON.stringify(r));
  assertEquals(m.posts.length, 1);
  const [d] = disparosDoDiario(diario);
  assertEquals(d.situacao, "TERMINOU");
  assertEquals(d.resultado.estado, "RECUSADO");
  assertEquals(
    diario.pendentes(),
    [],
    "RECUSADO não é incerto: ninguém espera",
  );
  diario.fechar();

  // rodar de novo (a API ainda recusaria): para ANTES de disparar
  const d2 = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2.diario, canais });
  assertEquals(r2.estado, "PARADA");
  assertEquals(r2.motivo, "FALHA_ANTERIOR", JSON.stringify(r2));
  assertStringIncludes(r2.detalhe, "RECUSADO");
  assertStringIncludes(r2.detalhe, `--resolver ${d.id}`);
  assertEquals(r2.evidencia.disparo.resultado.estado, "RECUSADO");
  assertEquals(m.posts.length, 1, "nenhum disparo novo");
  // um humano conferiu o Actions (nenhum run) e disse que não rodou
  d2.diario.resolverDisparo(d.id, {
    como: "nao-rodou",
    motivo: "a API recusou o dispatch; nenhum run no Actions",
  });
  d2.diario.fechar();
  recusar = false;
  const d3 = diarioEm(m, dir);
  const r3 = await rodar(m, { diario: d3.diario, canais });
  assertEquals(r3.estado, "PRONTA", JSON.stringify(r3));
  d3.diario.fechar();
});

/** A resposta do GitHub quando a cota PRIMÁRIA acaba (a única que se repete). */
const LIMITE_PRIMARIO = () => ({
  status: 403,
  headers: new Map([["x-ratelimit-remaining", "0"]]),
  corpo: { message: "API rate limit exceeded" },
});

Deno.test("2ª tentativa depois do limite primário: o diário tem UMA intenção só (a 2ª pergunta não anota de novo) e o disparo fecha normalmente", async () => {
  let limitou = false;
  const m = mundo({
    lotes: [LOTES[0]],
    aoPostar: () => {
      if (limitou) return null;
      limitou = true;
      return LIMITE_PRIMARIO();
    },
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canais: canaisCom({ lotes: [LOTES[0]] }),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  // o 1º POST bateu na cota; o 2º foi o run: o diário não duplicou o disparo
  assertEquals(m.posts.length, 5);
  assertEquals(disparosDoDiario(diario).length, 4);
  assertEquals(
    m.posts.slice(0, 2).map((p) => p.inputs.consulta),
    [LOTES[0].a, LOTES[0].a],
  );
  assertEquals(
    disparosDoDiario(diario).filter(
      (d) =>
        d.workflow === "conferir-banco-da-loja.yml" &&
        d.consulta === LOTES[0].a,
    ).length,
    2,
    "a ficha a (neg) e a ficha a (pos) do fim; o POST que bateu na cota não deixa uma 3ª",
  );
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("2ª tentativa depois do limite primário e a frota fecha enquanto o disparo espera a cota: o diário fecha a UMA intenção com NAO_SAIU (nem DISPARANDO, nem 2 intenções) e a próxima execução segue sem 'resolver à mão'", async () => {
  let limitou = false;
  const m = mundo({
    lotes: [LOTES[0]],
    aoPostar: () => {
      if (limitou) return null;
      limitou = true;
      return LIMITE_PRIMARIO();
    },
  });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario, dir } = diarioEm(m);
  // deveParar é perguntado: 1) antes de disparar, 2) antes do 1º POST, 3) antes
  // do 2º POST (depois da espera da cota): é aí que a frota fecha
  let perguntas = 0;
  const r = await rodar(m, {
    diario,
    canais,
    deveParar: () => ++perguntas >= 3,
  });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "FROTA_PAROU");
  assertEquals(perguntas, 3);
  assertEquals(m.posts.length, 1, "só o POST que bateu na cota saiu");
  const ds = disparosDoDiario(diario);
  assertEquals(ds.length, 1, "uma intenção só");
  assertEquals(ds[0].situacao, "TERMINOU");
  assertEquals(ds[0].resultado.estado, "NAO_SAIU");
  assertEquals(diario.pendentes(), []);
  diario.fechar();

  const d2 = diarioEm(m, dir);
  assertEquals(d2.diario.pendentes(), []);
  const r2 = await rodar(m, { diario: d2.diario, canais });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  d2.diario.fechar();
});

Deno.test("uso errado do disparo ANTES da intenção (ritmo sem vez, ritmo que lança, repositório inválido): PARADA/DISPARO_RECUSADO, nenhum POST e o diário VAZIO — e o que lança DEPOIS da intenção vira DISPARO_INCERTO com o INCERTO no diário", async () => {
  const casos = [
    ["ritmo sem vez", { ritmo: {} }],
    [
      "ritmo que lança",
      {
        ritmo: {
          vez: async () => {
            throw new Error("ritmo quebrado");
          },
        },
      },
    ],
    ["repositório inválido", { repo: "não é dono/repositório" }],
  ];
  for (const [porque, opcoes] of casos) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, ...opcoes });
    assertEquals(r.estado, "PARADA", porque);
    assertEquals(
      r.motivo,
      "DISPARO_RECUSADO",
      `${porque}: ${JSON.stringify(r)}`,
    );
    assertEquals(m.posts, [], porque);
    assertEquals(disparosDoDiario(diario), [], porque);
    assertEquals(diario.pendentes(), [], porque);
    diario.fechar();
  }

  // DEPOIS da intenção: o ritmo concede a 1ª vez, o POST bate na cota, e na 2ª
  // vez ele lança — um run pode ter nascido (o POST já saiu): INCERTO
  let limitou = false;
  const m = mundo({
    lotes: [LOTES[0]],
    aoPostar: () => {
      if (limitou) return null;
      limitou = true;
      return LIMITE_PRIMARIO();
    },
  });
  let vezes = 0;
  const ritmo = {
    vez: async () => {
      vezes += 1;
      if (vezes === 2) throw new Error("ritmo caiu na 2ª vez");
    },
  };
  const { diario, dir } = diarioEm(m);
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const r = await rodar(m, { diario, canais, ritmo });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "DISPARO_INCERTO", JSON.stringify(r));
  assertStringIncludes(r.detalhe, "ritmo caiu");
  const [d] = disparosDoDiario(diario);
  assertEquals(d.resultado.estado, "INCERTO");
  assertEquals(d.resultado.motivo, "ERRO_INESPERADO");
  diario.fechar();
  const d2 = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2.diario, canais });
  assertEquals(r2.motivo, "RESOLVER_A_MAO");
  d2.diario.fechar();
});

Deno.test("a espera que termina INCERTO: o run lido é OUTRO (id diferente) → RUN_ALHEIO; qualquer outra incerteza (conclusão desconhecida) → RUN_INCERTO — cada um com o motivo da espera na evidência e o INCERTO no diário", async () => {
  // OUTRO_RUN: a leitura devolve um run de id diferente do que o diário anotou
  const m = mundo({ lotes: [LOTES[0]] });
  const lerRun = m.lerRun;
  const alheio = async (id) => ({ ...(await lerRun(id)), databaseId: id + 1 });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { diario } = diarioEm(m);
  const r = await atualizarComLerRun(m, { diario, canais, lerRun: alheio });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RUN_ALHEIO", JSON.stringify(r));
  assertEquals(r.evidencia.motivo, "OUTRO_RUN");
  assertEquals(r.evidencia.estado, "INCERTO");
  assertEquals(m.posts.length, 1);
  const [d] = disparosDoDiario(diario);
  assertEquals(d.resultado.estado, "INCERTO");
  assertEquals(d.resultado.motivo, "OUTRO_RUN");
  diario.fechar();

  // conclusão que o leitor não conhece: incerto, mas NÃO é run alheio
  const m2 = mundo({ lotes: [LOTES[0]] });
  const ler2 = m2.lerRun;
  const estranha = async (id) => {
    const r = await ler2(id);
    return r.status === "completed"
      ? { ...r, conclusion: "inventada-pelo-teste" }
      : r;
  };
  const d2 = diarioEm(m2);
  const r2 = await atualizarComLerRun(m2, {
    diario: d2.diario,
    canais,
    lerRun: estranha,
  });
  assertEquals(r2.motivo, "RUN_INCERTO", JSON.stringify(r2));
  assertEquals(r2.evidencia.motivo, "CONCLUSAO_DESCONHECIDA");
  assertEquals(disparosDoDiario(d2.diario)[0].resultado.estado, "INCERTO");
  d2.diario.fechar();
});

/** Como `rodar`, mas com o `lerRun` trocado (a leitura do run que o teste quer adulterar). */
async function atualizarComLerRun(m, { diario, canais, lerRun }) {
  const c = canais ?? canaisCom();
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais: c,
    deps: m.deps,
  });
  return atualizarBancoDaLoja({
    loja: LOJA,
    canal: CANAL,
    release: { sha: SHA, canais: c, contexto, functions: [] },
    deps: m.deps,
    diario,
    api: m.api,
    lerRun,
    relogio: m.relogio,
    ritmo: criarRitmo({ relogio: m.relogio }),
  });
}

Deno.test("segunda linha de defesa: passo do portão com etapa que dispara (conferir/aplicar) mas disparo FORA da corrente do banco (gravar_ledger, publicar-functions, workflow desconhecido) PARA em PORTAO_PAROU — nenhum POST, nada no diário", async () => {
  const disparos = {
    "conferir com gravar_ledger": {
      workflow: "conferir-banco-da-loja.yml",
      inputs: { gravar_ledger: "true" },
    },
    "aplicar com gravar_ledger": {
      workflow: "aplicar-migrations.yml",
      inputs: { gravar_ledger: "true" },
    },
    "publicar-functions.yml numa etapa de conferir": {
      workflow: "publicar-functions.yml",
      inputs: { functions: "login" },
    },
    "workflow desconhecido": { workflow: "qualquer-outro.yml", inputs: {} },
  };
  for (const [porque, d] of Object.entries(disparos)) {
    for (const etapa of ["conferir", "aplicar"]) {
      const m = mundo();
      const { diario } = diarioEm(m);
      const chamadas = [];
      const r = await rodar(m, {
        diario,
        passosDeConserto: (loja, pront) => {
          chamadas.push(pront.bancoPronto);
          return [
            {
              loja: loja.ref,
              parte: "banco",
              etapa,
              consulta: LOTES[0].a,
              nota: "passo de mentira",
              disparos: [
                {
                  workflow: d.workflow,
                  ref: RAMO,
                  inputs: {
                    projeto: PROJETO,
                    consulta: LOTES[0].a,
                    expected_sha: TOPO,
                    ...d.inputs,
                  },
                },
              ],
            },
          ];
        },
      });
      const caso = `${porque} / ${etapa}: ${JSON.stringify(r)}`;
      assertEquals(r.estado, "PARADA", caso);
      assertEquals(r.motivo, "PORTAO_PAROU", caso);
      assertStringIncludes(r.detalhe, "fora da corrente do banco", caso);
      assertStringIncludes(r.detalhe, d.workflow, caso);
      assertEquals(chamadas, [false], caso);
      assertEquals(m.posts, [], caso);
      assertEquals(disparosDoDiario(diario), [], caso);
      diario.fechar();
    }
  }
});

Deno.test("o portão injetado é opcional e o que vale é o import: sem passar nada a corrente anda como sempre; passar algo que não é função é uso errado (lança antes de qualquer leitura)", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  diario.fechar();
  const m2 = mundo();
  const d2 = diarioEm(m2);
  await assertRejects(
    () => rodar(m2, { diario: d2.diario, passosDeConserto: "não é função" }),
    Error,
    "passosDeConserto precisa ser uma função",
  );
  assertEquals(m2.leituras, { ledger: 0, runs: 0 });
  assertEquals(m2.posts, []);
  d2.diario.fechar();
});

Deno.test("a prontidão do banco que LANÇA (o que o leitor não captura: ficha da loja sem os SHAs que ela serve, relógio que quebra) PARA a loja em LEITURA_FALHOU — a promessa não rejeita, nada é disparado, nada vai ao diário", async () => {
  const quebras = {
    "a ficha da loja não traz shasServidos": (_m) => ({
      loja: { ...LOJA, shasServidos: undefined },
    }),
    "o relógio quebra na leitura": (m) => {
      m.relogio.agora = () => {
        throw new Error("relógio sem hora");
      };
      return {};
    },
  };
  for (const [porque, quebrar] of Object.entries(quebras)) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const opcoes = quebrar(m);
    const r = await rodar(m, { diario, ...opcoes });
    assertEquals(r.estado, "PARADA", `${porque}: ${JSON.stringify(r)}`);
    assertEquals(r.motivo, "LEITURA_FALHOU", porque);
    assertStringIncludes(r.detalhe, "a prontidão do banco não foi lida");
    assertEquals(m.posts, [], porque);
    assertEquals(disparosDoDiario(diario), [], porque);
    diario.fechar();
  }
});

Deno.test("trava de texto: lote SEM SECURITY DEFINER não lista nem lê migration anterior nenhuma no topo — só lê o SQL que vai aplicar", async () => {
  const m = mundo({ lotes: [LOTES[0]] });
  const listagens = [];
  const listar = m.deps.listarMigrationsNoSha;
  m.deps.listarMigrationsNoSha = async (sha) => {
    listagens.push(sha);
    return listar(sha);
  };
  const lidos = [];
  const ler = m.deps.lerArquivoNoSha;
  m.deps.lerArquivoNoSha = (sha, c) => {
    lidos.push(c);
    return ler(sha, c);
  };
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canais: canaisCom({ lotes: [LOTES[0]] }),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.applies().length, 1);
  assertEquals(
    lidos.filter((c) => c.startsWith("supabase/migrations/")),
    [`supabase/migrations/${LOTES[0].arquivo}`],
    "só o arquivo do apply",
  );
  assertEquals(
    listagens.filter((sha) => sha === TOPO),
    [],
    "nenhuma listagem das anteriores no topo",
  );
  diario.fechar();
});

/**
 * O portão que SEMPRE pede um conferir novo e diferente: o expected_sha do
 * passo (ctxConserto.topo) muda a cada leitura, e o log nunca traz o VEREDITO
 * — a ficha nunca vira evidência, mas nenhum disparo se repete (a chave é
 * nova). Só o limite de passos pode parar essa corrente. `aoPostar` corta o
 * laço de teste se a guarda não parar (nunca fica preso).
 */
async function correnteQueNaoAnda(n, { corteDePosts = 5 * n + 6 } = {}) {
  const lotes = lotesDe(n);
  const canais = canaisCom({ lotes });
  // o corte: se a guarda não parar a corrente, a API passa a recusar
  let m = null;
  const aoPostar = () =>
    m.posts.length > corteDePosts
      ? {
          status: 422,
          headers: new Map(),
          corpo: { message: "corte do teste" },
        }
      : null;
  m = mundo({ lotes, aoPostar });
  m.deps.logDoRun = async () => "passo sem veredito\n";
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais,
    deps: m.deps,
  });
  let leituras = 0;
  const ctx = { ...contexto.ctxConserto };
  Object.defineProperty(ctx, "topo", {
    enumerable: true,
    get: () => String(++leituras).padStart(40, "0"),
  });
  contexto.ctxConserto = ctx;
  const { diario } = diarioEm(m);
  const r = await atualizarBancoDaLoja({
    loja: LOJA,
    canal: CANAL,
    release: { sha: SHA, canais, contexto, functions: [] },
    deps: m.deps,
    diario,
    api: m.api,
    lerRun: m.lerRun,
    relogio: m.relogio,
    ritmo: criarRitmo({ relogio: m.relogio }),
  });
  diario.fechar();
  return { r, m };
}

Deno.test("limite de passos: a corrente em que o portão sempre pede um conferir NOVO para exatamente na volta 5 × lotes — nem uma antes, nem uma depois", async () => {
  for (const n of [1, 2, 3]) {
    const { r, m } = await correnteQueNaoAnda(n);
    assertEquals(r.estado, "PARADA", `n=${n}: ${JSON.stringify(r)}`);
    assertEquals(r.motivo, "SEM_PROGRESSO", `n=${n}`);
    assertStringIncludes(r.detalhe, `${5 * n} passos`);
    assertEquals(
      m.posts.length,
      5 * n,
      `n=${n}: um disparo por volta, até a 5n`,
    );
    assertEquals(
      new Set(m.posts.map((p) => p.inputs.expected_sha)).size,
      5 * n,
      `n=${n}: nenhum disparo se repetiu (a chave é nova a cada volta)`,
    );
  }
});

// ------------------------------------------- a lista de runs compartilhada

/**
 * A lista de runs do GitHub que o leitor real compartilha entre as lojas
 * (criarLeitorDeRuns) guarda o que leu até o robô AVISAR (deps.invalidarRuns).
 * O dublê abaixo é o pior caso: a lista fica guardada para sempre, até o aviso.
 */
function comListaCompartilhada(m, { avisar = true } = {}) {
  const lerRuns = m.deps.listarRuns;
  const guardadas = new Map();
  const avisos = [];
  const leituras = [];
  m.deps.listarRuns = async (workflow, o) => {
    leituras.push({ workflow, posts: m.posts.length, avisos: avisos.length });
    if (!guardadas.has(workflow))
      guardadas.set(workflow, await lerRuns(workflow, o));
    return guardadas.get(workflow);
  };
  if (avisar)
    m.deps.invalidarRuns = ({ workflow, projeto }) => {
      avisos.push({ workflow, projeto });
      if (guardadas.has(workflow)) guardadas.delete(workflow);
    };
  return { avisos, leituras };
}

Deno.test("lista compartilhada: o robô avisa o leitor DEPOIS de cada disparo e DEPOIS de cada espera, com o workflow e o projeto certos", async () => {
  const m = mundo();
  const { avisos, leituras } = comListaCompartilhada(m);
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  // dois avisos por disparo (um ao disparar, outro ao terminar a espera)
  assertEquals(avisos.length, m.posts.length * 2);
  for (const a of avisos) {
    assert(WORKFLOWS_DA_LOJA.includes(a.workflow), a.workflow);
    assertEquals(a.projeto, PROJETO);
  }
  for (const w of WORKFLOWS_DA_LOJA) {
    assertEquals(
      avisos.filter((a) => a.workflow === w).length,
      m.posts.filter((p) => p.workflow === w).length * 2,
      w,
    );
  }
  // nenhuma leitura de lista depois de um disparo sem os 2 avisos dele
  for (const l of leituras) {
    const feitos = m.posts.slice(0, l.posts);
    const avisados = avisos.slice(0, l.avisos);
    for (const w of WORKFLOWS_DA_LOJA) {
      assertEquals(
        avisados.filter((a) => a.workflow === w).length,
        feitos.filter((p) => p.workflow === w).length * 2,
        `leitura com disparo de ${w} ainda sem os 2 avisos`,
      );
    }
  }
  diario.fechar();
});

Deno.test("lista compartilhada: com a lista guardada e o aviso a cada disparo, a corrente anda até PRONTA com a MESMA sequência de disparos", async () => {
  const sem = mundo();
  const { diario: d1 } = diarioEm(sem);
  const base = await rodar(sem, { diario: d1 });
  assertEquals(base.estado, "PRONTA");
  d1.fechar();
  const m = mundo();
  comListaCompartilhada(m);
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.sequencia(), sem.sequencia());
  diario.fechar();
});

Deno.test("lista compartilhada (mutante): SEM o aviso a lista guardada esconde o run novo e a loja NÃO chega a PRONTA", async () => {
  const m = mundo();
  comListaCompartilhada(m, { avisar: false });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assert(
    r.estado !== "PRONTA",
    "uma lista velha nunca pode dar a loja como pronta",
  );
  diario.fechar();
});

Deno.test("lista compartilhada: a retomada de um run em voo (apply do diário) avisa o leitor com o workflow e o projeto DELE depois de esperar", async () => {
  const m = mundo({ lotes: [LOTES[0]] });
  const canais = canaisCom({ lotes: [LOTES[0]] });
  const { avisos } = comListaCompartilhada(m);
  const { diario, dir } = diarioEm(m);
  const a = m.criarRun("conferir-banco-da-loja.yml", {
    consulta: LOTES[0].a,
    projeto: PROJETO,
    expected_sha: TOPO,
  });
  m.relogio.andar(DURACAO_DO_RUN_MS);
  m.avancar();
  const b = m.criarRun("conferir-banco-da-loja.yml", {
    consulta: LOTES[0].b,
    projeto: PROJETO,
    expected_sha: TOPO,
  });
  m.relogio.andar(DURACAO_DO_RUN_MS);
  m.avancar();
  assertEquals([a.status, b.status], ["completed", "completed"]);
  const inputs = {
    projeto: PROJETO,
    expected_sha: TOPO,
    migracoes: LOTES[0].arquivo,
  };
  const emVoo = m.criarRun("aplicar-migrations.yml", inputs);
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: LOTES[0].a,
    disparo: { workflow: "aplicar-migrations.yml", ref: RAMO, inputs },
  });
  diario.anotarRun(id, emVoo.databaseId);
  diario.fechar();

  const outra = diarioEm(m, dir);
  const r = await rodar(m, { diario: outra.diario, canais });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.applies(), [], "nenhum apply disparado de novo");
  // o 1º aviso é o da espera do apply que vinha do diário
  assertEquals(avisos[0], {
    workflow: "aplicar-migrations.yml",
    projeto: PROJETO,
  });
  outra.diario.fechar();
});

Deno.test("lista compartilhada: dispatch INCERTO (502) ou que LANÇA também avisa o leitor — um run pode ter nascido sem a resposta chegar", async () => {
  // 502 no apply: o robô para, mas o run pode existir e a lista lida antes não o tem
  const m502 = mundo({
    aoPostar: (w) =>
      w === "aplicar-migrations.yml"
        ? { status: 502, headers: new Map(), corpo: { message: "Bad" } }
        : null,
  });
  const a502 = comListaCompartilhada(m502);
  const d502 = diarioEm(m502);
  const r502 = await rodar(m502, { diario: d502.diario });
  assertEquals(r502.motivo, "DISPARO_INCERTO");
  assert(
    a502.avisos.some(
      (a) => a.workflow === "aplicar-migrations.yml" && a.projeto === PROJETO,
    ),
    "o apply incerto tinha de avisar",
  );
  d502.diario.fechar();

  // a chamada à API lança no apply (erro inesperado depois da intenção anotada)
  const mLanca = mundo();
  const apiBoa = mLanca.api;
  mLanca.api = async (req) => {
    if (String(req.caminho).includes("aplicar-migrations.yml"))
      throw new Error("conexão caiu");
    return await apiBoa(req);
  };
  const aLanca = comListaCompartilhada(mLanca);
  const dLanca = diarioEm(mLanca);
  const rLanca = await rodar(mLanca, { diario: dLanca.diario });
  assertEquals(rLanca.estado, "PARADA");
  assert(
    aLanca.avisos.some(
      (a) => a.workflow === "aplicar-migrations.yml" && a.projeto === PROJETO,
    ),
    "o apply que lançou tinha de avisar",
  );
  dLanca.diario.fechar();
});
