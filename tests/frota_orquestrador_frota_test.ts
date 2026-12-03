// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são refs e nomes constantes do próprio arquivo. */
/**
 * scripts/frota/orquestrador/frota.mjs — a release na frota inteira: ensaio do
 * portão, canário sozinho, janela de N lojas, parada (29/11/2026, tarefa 13 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM, num GitHub e em bancos de mentira (um por loja)
 * que respondem como os de verdade — o run nasce do dispatch, termina depois
 * de 30 s, o conferir imprime o VEREDITO do banco DAQUELA loja e o apply grava
 * o ledger e os objetos dela — com a loja.mjs de verdade e o diário de verdade
 * numa pasta temporária:
 *  - o ensaio do portão roda UMA vez, antes de tudo; vermelho = nada começa;
 *  - o canário roda sozinho até PRONTA; parado (ou em pausa) = nenhuma outra
 *    loja começa, e a resposta traz o estado e o comando de conserto (nunca
 *    executado);
 *  - depois, N lojas em voo (padrão e teto 10); a 1ª PARADA fecha a janela:
 *    nenhuma loja nova abre, as em voo param no próximo ponto seguro, e o
 *    estado FROTA_DIVIDIDA lista quem está em qual versão;
 *  - o ritmo do GitHub é UM para a frota inteira (400/h somando as lojas);
 *  - rodar de novo continua de onde parou, sem repetir apply;
 *  - loja de teste nunca é tocada, nem se aparecer no inventário.
 *
 * Nenhuma rede, nenhum run, nenhum sleep real.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import {
  DISPAROS_POR_HORA,
  DISPAROS_POR_MINUTO,
  criarRitmo,
} from "../scripts/frota/orquestrador/disparar.mjs";
import {
  JANELA_MAXIMA,
  JANELA_PADRAO,
  atualizarFrota,
  avaliarEnsaio,
  comandosDaParada,
  disparosDaUltimaHora,
  recusaDoCanarioNoEnsaio,
} from "../scripts/frota/orquestrador/frota.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import { contextoDaRelease } from "../scripts/frota/publicar-release.mjs";

const T0 = Date.parse("2026-11-29T18:00:00Z");
const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const TOPO = "3".repeat(40);
const RAMO = "claude/release-teste";
const V0 = "20260101000000";
const ARQ0 = `${V0}_base.sql`;
const DURACAO_DO_RUN_MS = 30_000;
const LOTE = {
  a: "901a-conferir-o-algo-aplicado",
  b: "901b-antes-o-algo-ausente",
  versao: "20269010000000",
  arquivo: "20269010000000_algo.sql",
};

// lojas inventadas (o repositório é público: nenhum ref real em fixture)
const C = {
  ref: "canariocanariocanari",
  projeto: "loja-canario",
  nome: "Canario",
};
const L2 = {
  ref: "lojadoislojadoisloja",
  projeto: "loja-dois",
  nome: "Loja Dois",
};
const L3 = {
  ref: "lojatreslojatreslojt",
  projeto: "loja-tres",
  nome: "Loja Tres",
};
const L4 = {
  ref: "lojaquatrolojaquatro",
  projeto: "loja-quatro",
  nome: "Loja Quatro",
};
// a loja de TESTE do teste: o ref é o da Almeida Store (a lista fixa decide por
// REF), e o nome é de propósito LIMPO — só o ref a denuncia
const ALMEIDA = {
  ref: "cuemaffjmhkebhmghbap",
  projeto: "loja-leste",
  nome: "Loja Leste",
};

function relogioFalso() {
  let t = T0;
  let queda = null;
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      if (queda) {
        const e = queda;
        queda = null;
        throw e;
      }
      t += ms;
    },
    /** a próxima soneca derruba a execução (o PC caiu no meio). */
    derrubar: (e) => {
      queda = e;
    },
  };
}

/**
 * Tempo VIRTUAL: o relógio só anda quando TODAS as tarefas estão dormindo
 * (um macrotask depois de esvaziar os microtasks), e anda até o despertar
 * mais cedo. Com várias lojas dormindo ao mesmo tempo, o instante que o ritmo
 * concede é o instante que quem ganhou a vez lê — a medida do teto é exata.
 */
function relogioVirtual() {
  let t = T0;
  const dormindo = [];
  let agendado = false;
  const tique = () => {
    agendado = false;
    if (!dormindo.length) return;
    t = Math.max(t, Math.min(...dormindo.map((d) => d.ate)));
    const acordam = dormindo.filter((d) => d.ate <= t);
    for (const d of acordam) dormindo.splice(dormindo.indexOf(d), 1);
    for (const d of acordam) d.ok();
    if (dormindo.length) agendar();
  };
  const agendar = () => {
    if (!agendado) {
      agendado = true;
      setTimeout(tique, 0);
    }
  };
  return {
    agora: () => t,
    dormir: (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      return new Promise((ok) => {
        dormindo.push({ ate: t + ms, ok });
        agendar();
      });
    },
  };
}

const canalDe = (l, extra = {}) => ({
  nome: l.nome,
  migrations: l.projeto,
  functions: l.projeto,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});

function canaisDe(lojas) {
  return {
    ramoDaRelease: RAMO,
    validadeDaEvidenciaHoras: 6,
    canais: Object.fromEntries(
      lojas.map((l) => [l.ref, canalDe(l, l === C ? { canario: true } : {})]),
    ),
    provasDeObjetos: [
      {
        consulta: LOTE.a,
        versoes: [LOTE.versao],
        ausenciaConfirmadaPor: LOTE.b,
        aplicarSozinho: true,
      },
    ],
  };
}

const cadastroDe = (lojas) => ({
  lojas: Object.fromEntries(
    lojas.map((l) => [
      l.projeto,
      {
        projeto: l.projeto,
        ref: l.ref,
        classe: "assinante",
        apelido: l.nome,
        segredoDoToken: "SUPABASE_ACCESS_TOKEN_X",
        functionsNomeadas: true,
        refDasFunctions: l.ref,
      },
    ]),
  ),
});

/**
 * O GitHub e os bancos de mentira. `opcoes`:
 *   lojas         as lojas da frota (padrão C, L2, L3, L4);
 *   applyFalha    refs cujo apply termina em failure;
 *   conferirFalha refs cujo conferir termina em failure;
 *   ledgerIlegivel (ref) → true: o ledger daquela loja não se lê agora.
 */
function mundo(opcoes = {}) {
  const lojas = opcoes.lojas ?? [C, L2, L3, L4];
  const relogio = opcoes.relogio ?? relogioFalso();
  const refDo = new Map(lojas.map((l) => [l.projeto, l.ref]));
  const ledger = new Map(lojas.map((l) => [l.ref, new Set([V0])]));
  const objetos = new Map(lojas.map((l) => [l.ref, new Set()]));
  const runs = [];
  const posts = [];
  const eventos = [];
  const tocadas = new Set();
  let proximo = 5000;
  const iso = (t) => new Date(t).toISOString();

  const terminar = (run) => {
    run.status = "completed";
    run.updatedAt = iso(relogio.agora());
    const ref = refDo.get(run.inputs.projeto);
    if (run.workflow === "conferir-banco-da-loja.yml") {
      const c = run.inputs.consulta;
      const presente = objetos.get(ref).has(LOTE.a);
      const okFalse = c === LOTE.a ? (presente ? 0 : 3) : presente ? 2 : 0;
      run.log = `passo\nVEREDITO-CONSULTA consulta=${c} ref=${ref} sha=${run.headSha} linhas=5 ok_false=${okFalse} ok_nao_booleano=0\n`;
      run.conclusion = opcoes.conferirFalha?.has(ref) ? "failure" : "success";
      return;
    }
    if (run.workflow === "aplicar-migrations.yml") {
      if (opcoes.applyFalha?.has(ref)) {
        run.conclusion = "failure";
        return;
      }
      run.conclusion = "success";
      ledger.get(ref).add(LOTE.versao);
      objetos.get(ref).add(LOTE.a);
      return;
    }
    throw new Error(`workflow que a frota nunca dispara aqui: ${run.workflow}`);
  };
  const avancar = () => {
    for (const r of runs)
      if (
        r.status !== "completed" &&
        relogio.agora() >= r.inicio + DURACAO_DO_RUN_MS
      )
        terminar(r);
  };
  const titulo = (workflow, inputs) =>
    workflow === "aplicar-migrations.yml"
      ? `aplicar em ${inputs.projeto}: ${inputs.migracoes}`
      : `conferir ${inputs.consulta} em ${inputs.projeto}`;
  const criarRun = (workflow, inputs) => {
    const run = {
      databaseId: proximo++,
      workflow,
      ref: RAMO,
      inputs: { ...inputs },
      displayTitle: titulo(workflow, inputs),
      headSha: inputs.expected_sha,
      inicio: relogio.agora(),
      createdAt: iso(relogio.agora()),
      updatedAt: iso(relogio.agora()),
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
      const ref = refDo.get(corpo.inputs.projeto);
      tocadas.add(ref);
      posts.push({
        workflow: m[1],
        ref,
        inputs: { ...corpo.inputs },
        t: relogio.agora(),
      });
      eventos.push(`post:${ref}`);
      if (m[1] === "aplicar-migrations.yml") opcoes.aoAplicar?.(ref, relogio);
      const run = criarRun(m[1], corpo.inputs);
      return resp(200, {
        workflow_run_id: run.databaseId,
        run_url: "u",
        html_url: "h",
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
      });
    }
    throw new Error(`chamada inesperada à API: ${metodo} ${caminho}`);
  };
  const lerRun = async (id) => {
    avancar();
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
  const deps = {
    listarMigrationsNoSha: async (sha) =>
      sha === BASE ? [ARQ0] : [ARQ0, LOTE.arquivo],
    listarFuncoesNoSha: async () => [],
    lerArquivoNoSha: (_sha, c) => {
      if (c === "supabase/config.toml") return "";
      const nome = c.replace(/^supabase\/migrations\//, "");
      if (nome === c) return null;
      // tabela nova em public com RLS no mesmo arquivo: a trava aditiva recusa sem ela
      return "create table public.algo (id int);\nalter table public.algo enable row level security;\n";
    },
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => true,
    migrationList: async (ref) => {
      avancar();
      tocadas.add(ref);
      eventos.push(`ledger:${ref}`);
      if (!ledger.has(ref)) throw new Error(`loja desconhecida: ${ref}`);
      if (opcoes.ledgerIlegivel?.(ref)) throw new Error("sem acesso");
      return JSON.stringify({
        migrations: [...ledger.get(ref)].map((v) => ({ local: v, remote: v })),
      });
    },
    listarRuns: async (workflow) => {
      avancar();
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
    listarFuncoes: async (ref) => {
      tocadas.add(ref);
      throw new Error("nenhuma function nesta frota");
    },
    baixarFuncao: async (ref) => {
      tocadas.add(ref);
      throw new Error("nenhuma function nesta frota");
    },
  };
  const canais = canaisDe(lojas);
  return {
    relogio,
    api,
    lerRun,
    deps,
    runs,
    posts,
    eventos,
    tocadas,
    ledger,
    canais,
    lojas,
    applies: (ref) =>
      posts.filter(
        (p) =>
          p.workflow === "aplicar-migrations.yml" && (!ref || p.ref === ref),
      ),
    postsDe: (ref) => posts.filter((p) => p.ref === ref),
  };
}

/** O ensaio do portão VERDE: só o que o orquestrador anda (prontidão das lojas). */
function ensaioVerde(lojas, extra = {}) {
  return {
    codigo: 1,
    bloqueios: lojas.map((l) => ({
      alvo: `${l.nome} (${l.ref})`,
      motivo: `lote ${LOTE.a} → CONFERIR: sem evidência`,
      ref: l.ref,
      origem: "prontidao",
    })),
    lojas: lojas.map((l) => ({
      ref: l.ref,
      titulo: l.nome,
      dominios: [`${l.projeto}.vercel.app`],
      shasServidos: [BASE],
    })),
    lojasForaDoAr: [],
    ...extra,
  };
}

const PASTAS = [];
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});
let pid = 300;
function diarioEm(m, pasta) {
  const dir = pasta ?? Deno.makeTempDirSync({ prefix: "orq-frota-" });
  if (!pasta) PASTAS.push(dir);
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: ++pid,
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
    ensaio,
    ensaiar,
    emVoo,
    inventario,
    atualizarLoja,
    lojasDoEnsaio,
    ritmo,
    pausarDepoisDoCanario,
    comandoDeResolver,
    modoDoEnsaio,
    canarioProvado,
    loginConferido,
    politica,
    disjuntor,
    aoConcluirLoja,
    devePararExterno,
  } = {},
) {
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais: m.canais,
    deps: m.deps,
  });
  const chamadasDoEnsaio = [];
  const r = await atualizarFrota({
    release: {
      sha: SHA,
      canais: m.canais,
      contexto,
      functions: [],
      shaAnterior: BASE,
    },
    inventario:
      inventario ??
      montarInventario({ cadastro: cadastroDe(m.lojas), canais: m.canais }),
    ensaiar:
      ensaiar ??
      (async () => {
        chamadasDoEnsaio.push(m.eventos.length);
        m.eventos.push("ensaio");
        return ensaio ?? ensaioVerde(lojasDoEnsaio ?? m.lojas);
      }),
    ...(emVoo === undefined ? {} : { emVoo }),
    deps: m.deps,
    provaDeBoot: null,
    diario,
    api: m.api,
    lerRun: m.lerRun,
    relogio: m.relogio,
    ...(atualizarLoja ? { atualizarLoja } : {}),
    ...(ritmo ? { ritmo } : {}),
    ...(disjuntor ? { disjuntor } : {}),
    ...(pausarDepoisDoCanario === undefined ? {} : { pausarDepoisDoCanario }),
    ...(comandoDeResolver === undefined ? {} : { comandoDeResolver }),
    ...(modoDoEnsaio === undefined ? {} : { ensaio: modoDoEnsaio }),
    ...(canarioProvado === undefined ? {} : { canarioProvado }),
    ...(loginConferido === undefined ? {} : { loginConferido }),
    ...(politica === undefined ? {} : { politica }),
    ...(aoConcluirLoja === undefined ? {} : { aoConcluirLoja }),
    ...(devePararExterno === undefined ? {} : { devePararExterno }),
  });
  return { ...r, chamadasDoEnsaio };
}

const porRef = (r) => Object.fromEntries(r.lojas.map((l) => [l.ref, l]));

// ------------------------------------------------------------ o caminho

Deno.test("canário ok + 3 lojas ok: ensaio 1 vez antes de tudo, canário SOZINHO até PRONTA, depois as 3 — frota PRONTA, um apply por loja", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  // o ensaio foi a primeira coisa, e uma vez só
  assertEquals(r.chamadasDoEnsaio, [0]);
  assertEquals(m.eventos[0], "ensaio");
  // o canário terminou antes de qualquer leitura ou disparo de outra loja
  const primeiroDeOutra = m.eventos.findIndex(
    (e) => e !== "ensaio" && !e.endsWith(C.ref),
  );
  const ultimoDoCanario = m.eventos.findLastIndex((e) => e.endsWith(C.ref));
  assert(
    ultimoDoCanario < primeiroDeOutra,
    `canário misturado: ${m.eventos.join(" ")}`,
  );
  for (const l of [C, L2, L3, L4]) {
    assertEquals(m.applies(l.ref).length, 1, l.nome);
    assertEquals(m.postsDe(l.ref).length, 4, l.nome);
    assertEquals(porRef(r)[l.ref].estado, "PRONTA");
    assertEquals(porRef(r)[l.ref].versao, "RELEASE");
  }
  assertEquals(r.canario, C.ref);
  assertEquals(porRef(r)[C.ref].canario, true);
  assertEquals(r.parada, null);
  assertEquals(r.emVoo, JANELA_PADRAO);
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

// ------------------------------------------------------------ o ensaio

Deno.test("ensaio VERMELHO: nada começa — nenhuma leitura de loja, nenhum disparo, nem do canário", async () => {
  const casos = [
    [
      "bloqueio que não é da prontidão (candidato)",
      ensaioVerde([C, L2, L3, L4], {
        bloqueios: [
          { alvo: "deployment dpl_x", motivo: "candidato não está READY" },
        ],
      }),
    ],
    [
      "bloqueio da prontidão de uma loja que não está no inventário",
      ensaioVerde([C, L2, L3, L4], {
        bloqueios: [
          {
            alvo: "X (xxxxxxxxxxxxxxxxxxxx)",
            motivo: "y",
            ref: "xxxxxxxxxxxxxxxxxxxx",
            origem: "prontidao",
          },
        ],
      }),
    ],
    ["código 3 (incerto)", { ...ensaioVerde([C, L2, L3, L4]), codigo: 3 }],
    ["código 2 (uso errado)", { ...ensaioVerde([C, L2, L3, L4]), codigo: 2 }],
    [
      "código 1 sem bloqueio nenhum",
      { ...ensaioVerde([C, L2, L3, L4]), bloqueios: [] },
    ],
    ["loja do inventário que o ensaio não sondou", ensaioVerde([C, L2, L3])],
    [
      "o canário fora do ar",
      ensaioVerde([L2, L3, L4], {
        lojasForaDoAr: [{ ref: C.ref, estado: "adormecida", dominios: [] }],
      }),
    ],
  ];
  for (const [porque, ensaio] of casos) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, ensaio });
    assertEquals(r.estado, "ENSAIO_VERMELHO", porque);
    assertEquals(r.ensaio.verde, false, porque);
    assert(r.ensaio.problemas.length > 0, porque);
    assertEquals(m.posts, [], porque);
    assertEquals([...m.tocadas], [], porque);
    assertEquals(diario.estado().lojas, {}, porque);
    diario.fechar();
  }
  // o ensaio que lança também é vermelho
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    ensaiar: async () => {
      throw new Error("vercel sem login");
    },
  });
  assertEquals(r.estado, "ENSAIO_VERMELHO");
  assertStringIncludes(r.ensaio.problemas.join(" "), "vercel sem login");
  assertEquals(m.posts, []);
  diario.fechar();
});

Deno.test("avaliarEnsaio: verde só com bloqueios da prontidão de lojas do inventário; loja fora do ar por decisão não recebe e não bloqueia", () => {
  const inv = montarInventario({
    cadastro: cadastroDe([C, L2, L3]),
    canais: canaisDe([C, L2, L3]),
  });
  const verde = avaliarEnsaio(ensaioVerde([C, L2, L3]), inv);
  assertEquals(verde.verde, true, JSON.stringify(verde));
  // pronto de verdade (código 0, nada bloqueia): verde
  assertEquals(
    avaliarEnsaio(
      { ...ensaioVerde([C, L2, L3]), codigo: 0, bloqueios: [] },
      inv,
    ).verde,
    true,
  );
  // código 0 com bloqueio é incoerente: vermelho
  assertEquals(
    avaliarEnsaio({ ...ensaioVerde([C, L2, L3]), codigo: 0 }, inv).verde,
    false,
  );
  // L3 adormecida: não está em `lojas`, está em `lojasForaDoAr` — verde, e fica fora
  const dormindo = avaliarEnsaio(
    ensaioVerde([C, L2], {
      lojasForaDoAr: [{ ref: L3.ref, estado: "adormecida", dominios: [] }],
    }),
    inv,
  );
  assertEquals(dormindo.verde, true, JSON.stringify(dormindo));
  assert(dormindo.foraDoAr.has(L3.ref));
  // a ficha de cada loja (os SHAs que ela serve) vem do ensaio
  assertEquals(verde.lojas.get(L2.ref).shasServidos, [BASE]);
  // nada, ou não-objeto: vermelho
  assertEquals(avaliarEnsaio(null, inv).verde, false);
});

Deno.test("loja fora do ar no ensaio (adormecida por decisão): não recebe a release, não é lida e não divide a frota", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    ensaio: ensaioVerde([C, L2, L4], {
      lojasForaDoAr: [{ ref: L3.ref, estado: "adormecida", dominios: [] }],
    }),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  assertEquals(porRef(r)[L3.ref].estado, "FORA_DO_AR");
  assert(!m.tocadas.has(L3.ref));
  diario.fechar();
});

// ------------------------------------------------------------ o canário

Deno.test("canário PARADA: nenhuma outra loja começa — a resposta traz o estado e o comando de conserto, que NÃO é executado", async () => {
  const m = mundo({ applyFalha: new Set([C.ref]) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "CANARIO_PAROU", JSON.stringify(r, null, 1));
  assertEquals(r.parada.ref, C.ref);
  assertEquals(r.parada.estado, "PARADA");
  assertEquals(r.parada.motivo, "RUN_FALHOU");
  assert(Array.isArray(r.parada.comandos) && r.parada.comandos.length > 0);
  assertStringIncludes(r.parada.comandos[0], C.ref);
  // só o canário foi tocado, e só os passos dele (a, b, o apply que falhou)
  assertEquals([...m.tocadas], [C.ref]);
  assertEquals(m.posts.length, 3);
  for (const l of [L2, L3, L4]) {
    assertEquals(porRef(r)[l.ref].estado, "NAO_ABERTA");
    assertEquals(porRef(r)[l.ref].versao, "ANTERIOR");
  }
  // o canário ficou no meio (o apply foi disparado)
  assertEquals(porRef(r)[C.ref].versao, "PARCIAL");
  diario.fechar();
});

Deno.test("canário em PAUSA_POS_CANARIO: a frota também não segue", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const chamadas = [];
  const r = await rodar(m, {
    diario,
    atualizarLoja: async ({ loja }) => {
      chamadas.push(loja.ref);
      return {
        estado: "PAUSA_POS_CANARIO",
        ref: loja.ref,
        motivo: "SEM_PROVA_DE_BOOT",
        detalhe: "x sem chamada inofensiva",
        manuais: ["x"],
        passos: [],
      };
    },
  });
  assertEquals(r.estado, "PAUSA_POS_CANARIO");
  assertEquals(chamadas, [C.ref]);
  assertEquals(r.parada.motivo, "SEM_PROVA_DE_BOOT");
  assert(r.parada.comandos.some((c) => c.includes("x")));
  diario.fechar();
});

Deno.test("release que muda o LOGIN: o canário vai até PRONTA e a frota PAUSA (PAUSA_POS_CANARIO) — nenhuma outra loja começa até um humano conferir o login", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    pausarDepoisDoCanario: ["send-otp-email", "auth-send-email"],
  });
  assertEquals(r.estado, "PAUSA_POS_CANARIO", JSON.stringify(r, null, 1));
  // o canário terminou a release inteira; nenhuma outra loja foi tocada
  assertEquals(porRef(r)[C.ref].estado, "PRONTA");
  assertEquals(porRef(r)[C.ref].versao, "RELEASE");
  assertEquals([...m.tocadas], [C.ref]);
  for (const l of [L2, L3, L4]) {
    assertEquals(porRef(r)[l.ref].estado, "NAO_ABERTA");
    assertEquals(porRef(r)[l.ref].versao, "ANTERIOR");
    assertEquals(m.postsDe(l.ref).length, 0, l.nome);
  }
  assertEquals(r.parada.ref, C.ref);
  assertEquals(r.parada.estado, "PAUSA_POS_CANARIO");
  assertEquals(r.parada.motivo, "CONFERIR_LOGIN");
  assertStringIncludes(r.parada.detalhe, "send-otp-email");
  assert(r.parada.comandos.some((c) => c.includes("--depois-do-canario")));
  diario.fechar();
});

Deno.test("sem login na release (pausarDepoisDoCanario null): a frota segue depois do canário como sempre", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, pausarDepoisDoCanario: null });
  assertEquals(r.estado, "PRONTA");
  for (const l of [L2, L3, L4]) assertEquals(m.applies(l.ref).length, 1);
  diario.fechar();
});

Deno.test("pausarDepoisDoCanario fora do formato (lista vazia, texto, nome inválido) é uso errado: lança antes do ensaio", async () => {
  for (const valor of [[], "send-otp-email", [""], ["Send OTP"]]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    await assertRejects(
      () => rodar(m, { diario, pausarDepoisDoCanario: valor }),
      Error,
      "pausarDepoisDoCanario",
    );
    assertEquals(m.eventos, []);
    diario.fechar();
  }
});

// ------------------------------------------------- o canário publicado ANTES
// (E2-T5): no job da frota o canário já foi publicado fora dele; o job recebe
// só a PROVA ({ ref, sha, estado: "PRONTA" }) e nunca o publica de novo

const PROVA = { ref: C.ref, sha: SHA, estado: "PRONTA" };

/** Nada saiu: nenhum disparo, nenhuma leitura de loja, nada no diário, nem o ensaio. */
function nadaSaiu(m, r, diario, porque) {
  assertEquals(m.posts.length, 0, porque);
  assertEquals([...m.tocadas], [], porque);
  assertEquals(diario.estado().lojas, {}, porque);
  assertEquals(r.chamadasDoEnsaio, [], porque);
}

/**
 * O ensaio do portão com o canário PRONTO de verdade: sondado e sem bloqueio
 * dele (as outras lojas seguem com o bloqueio da prontidão que a frota anda).
 */
function ensaioComOCanarioPronto(lojas) {
  const e = ensaioVerde(lojas);
  return { ...e, bloqueios: e.bloqueios.filter((b) => b.ref !== C.ref) };
}

Deno.test("canário publicado antes, SEM prova (ausente, vazia ou com campo faltando): CANARIO_PAROU e ZERO disparos — nem o canário, nem o ensaio", async () => {
  const casos = [
    ["sem canarioProvado", undefined],
    ["canarioProvado null", null],
    ["canarioProvado texto", "PRONTA"],
    ["objeto vazio", {}],
    ["sem ref", { sha: SHA, estado: "PRONTA" }],
    ["sem sha", { ref: C.ref, estado: "PRONTA" }],
    ["sem estado", { ref: C.ref, sha: SHA }],
    ["ref fora do formato", { ...PROVA, ref: "IKCOUS" }],
    ["sha curto", { ...PROVA, sha: SHA.slice(0, 7) }],
  ];
  for (const [porque, canarioProvado] of casos) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      modoDoEnsaio: "externo",
      ...(canarioProvado === undefined ? {} : { canarioProvado }),
    });
    assertEquals(r.estado, "CANARIO_PAROU", porque);
    assertEquals(r.parada.motivo, "PROVA_AUSENTE", porque);
    assertEquals(r.parada.estado, "CANARIO_PAROU", porque);
    assert(r.parada.comandos.length > 0, porque);
    nadaSaiu(m, r, diario, porque);
    for (const l of [C, L2, L3, L4])
      assertEquals(porRef(r)[l.ref].estado, "NAO_ABERTA", porque);
    diario.fechar();
  }
});

Deno.test("canário publicado antes, prova de OUTRO sha: recusada (CANARIO_PAROU, PROVA_DE_OUTRO_SHA) e ZERO disparos", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: { ...PROVA, sha: BASE },
  });
  assertEquals(r.estado, "CANARIO_PAROU", JSON.stringify(r, null, 1));
  assertEquals(r.parada.motivo, "PROVA_DE_OUTRO_SHA");
  assertStringIncludes(r.parada.detalhe, BASE);
  assertStringIncludes(r.parada.detalhe, SHA);
  nadaSaiu(m, r, diario, "outro sha");
  diario.fechar();
});

Deno.test("canário publicado antes, prova que não é PRONTA (parada, pausa, minúscula): recusada e ZERO disparos", async () => {
  for (const estado of ["PARADA", "PAUSA_POS_CANARIO", "pronta", "ERRO"]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      modoDoEnsaio: "externo",
      canarioProvado: { ...PROVA, estado },
    });
    assertEquals(r.estado, "CANARIO_PAROU", estado);
    assertEquals(r.parada.motivo, "PROVA_NAO_PRONTA", estado);
    nadaSaiu(m, r, diario, estado);
    diario.fechar();
  }
});

Deno.test("canário publicado antes, prova de OUTRA loja que não o canário do inventário: recusada e ZERO disparos", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: { ...PROVA, ref: L2.ref },
  });
  assertEquals(r.estado, "CANARIO_PAROU");
  assertEquals(r.parada.motivo, "PROVA_DE_OUTRA_LOJA");
  nadaSaiu(m, r, diario, "outra loja");
  diario.fechar();
});

Deno.test("canário publicado antes, release que muda o LOGIN sem loginConferido: o job NÃO fura a pausa — PAUSA_POS_CANARIO e ZERO disparos", async () => {
  for (const loginConferido of [undefined, false]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      modoDoEnsaio: "externo",
      canarioProvado: PROVA,
      pausarDepoisDoCanario: ["send-otp-email"],
      ...(loginConferido === undefined ? {} : { loginConferido }),
    });
    const porque = `loginConferido ${loginConferido}`;
    assertEquals(r.estado, "PAUSA_POS_CANARIO", porque);
    assertEquals(r.parada.ref, C.ref, porque);
    assertEquals(r.parada.motivo, "CONFERIR_LOGIN", porque);
    assertStringIncludes(r.parada.detalhe, "send-otp-email");
    assert(
      r.parada.comandos.some((c) => c.includes("login conferido")),
      porque,
    );
    nadaSaiu(m, r, diario, porque);
    for (const l of [L2, L3, L4])
      assertEquals(porRef(r)[l.ref].estado, "NAO_ABERTA", porque);
    diario.fechar();
  }
});

Deno.test("canário publicado antes, login conferido + prova válida: a pausa libera e a frota segue SEM publicar o canário de novo", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: PROVA,
    pausarDepoisDoCanario: ["send-otp-email"],
    loginConferido: true,
    ensaio: ensaioComOCanarioPronto([C, L2, L3, L4]),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  assertEquals(m.postsDe(C.ref).length, 0);
  assert(!m.tocadas.has(C.ref));
  for (const l of [L2, L3, L4]) assertEquals(m.applies(l.ref).length, 1);
  diario.fechar();
});

Deno.test("canário publicado antes, login conferido NUNCA dispensa a prova: sem prova (ou de outro sha) continua CANARIO_PAROU e ZERO disparos", async () => {
  for (const [porque, canarioProvado] of [
    ["sem prova", undefined],
    ["outro sha", { ...PROVA, sha: BASE }],
  ]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      modoDoEnsaio: "externo",
      ...(canarioProvado === undefined ? {} : { canarioProvado }),
      pausarDepoisDoCanario: ["send-otp-email"],
      loginConferido: true,
    });
    assertEquals(r.estado, "CANARIO_PAROU", porque);
    nadaSaiu(m, r, diario, porque);
    diario.fechar();
  }
});

Deno.test("canário publicado antes, prova válida sem pausa e o ensaio o lê PRONTO: a frota segue e o canário NÃO aparece entre os disparos (nem é lido)", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: PROVA,
    ensaio: ensaioComOCanarioPronto([C, L2, L3, L4]),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  // o ensaio do portão continua rodando UMA vez, antes de tudo
  assertEquals(r.chamadasDoEnsaio, [0]);
  assertEquals(m.postsDe(C.ref), []);
  assert(!m.tocadas.has(C.ref));
  assertEquals(diario.estado().lojas?.[C.ref], undefined);
  assertEquals(r.canario, C.ref);
  assertEquals(porRef(r)[C.ref].estado, "PRONTA");
  assertEquals(porRef(r)[C.ref].versao, "RELEASE");
  for (const l of [L2, L3, L4]) {
    assertEquals(m.applies(l.ref).length, 1, l.nome);
    assertEquals(porRef(r)[l.ref].estado, "PRONTA");
  }
  diario.fechar();
});

/** O inventário do job: o canário continua marcado, mas a loja dele sai da lista. */
function inventarioSemALojaDoCanario(m) {
  const inv = montarInventario({
    cadastro: cadastroDe(m.lojas),
    canais: m.canais,
  });
  return { ...inv, lojas: inv.lojas.filter((l) => l.ref !== inv.canario) };
}

Deno.test("canário publicado antes, a loja do canário FORA da lista (o job a tira; o inventário segue dizendo quem é o canário): a prova faz o papel dele", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: PROVA,
    inventario: inventarioSemALojaDoCanario(m),
    ensaio: ensaioComOCanarioPronto([C, L2, L3, L4]),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  assertEquals(r.canario, C.ref);
  assertEquals(m.postsDe(C.ref), []);
  assert(!m.tocadas.has(C.ref));
  for (const l of [L2, L3, L4]) assertEquals(m.applies(l.ref).length, 1);
  diario.fechar();
  // a prova continua tendo de ser DO canário do inventário, e desta versão
  for (const [porque, canarioProvado, motivo] of [
    ["sem prova", undefined, "PROVA_AUSENTE"],
    ["outra loja", { ...PROVA, ref: L2.ref }, "PROVA_DE_OUTRA_LOJA"],
    ["outro sha", { ...PROVA, sha: BASE }, "PROVA_DE_OUTRO_SHA"],
  ]) {
    const m2 = mundo();
    const d2 = diarioEm(m2).diario;
    const r2 = await rodar(m2, {
      diario: d2,
      modoDoEnsaio: "externo",
      ...(canarioProvado === undefined ? {} : { canarioProvado }),
      inventario: inventarioSemALojaDoCanario(m2),
      lojasDoEnsaio: [L2, L3, L4],
    });
    assertEquals(r2.estado, "CANARIO_PAROU", porque);
    assertEquals(r2.parada.motivo, motivo, porque);
    nadaSaiu(m2, r2, d2, porque);
    d2.fechar();
  }
  // modo antigo: o canário fora da lista não roda, e nada começa (como sempre)
  const m3 = mundo();
  const d3 = diarioEm(m3).diario;
  const r3 = await rodar(m3, {
    diario: d3,
    inventario: inventarioSemALojaDoCanario(m3),
    lojasDoEnsaio: [L2, L3, L4],
  });
  assertEquals(r3.estado, "CANARIO_PAROU");
  assertEquals(m3.posts, []);
  d3.fechar();
});

/** Nada foi disparado nem lido em loja nenhuma (o ensaio rodou). */
function nadaDisparou(m, diario, porque) {
  assertEquals(m.posts.length, 0, porque);
  assertEquals([...m.tocadas], [], porque);
  assertEquals(diario.estado().lojas, {}, porque);
}

/** Um bloqueio do ensaio que é do canário. */
const bloqueioDoCanario = (extra = {}) => ({
  alvo: `${C.nome} (${C.ref})`,
  motivo: `lote ${LOTE.a} → CONFERIR: sem evidência`,
  ref: C.ref,
  origem: "prontidao",
  ...extra,
});

Deno.test("canário publicado antes, mas o ENSAIO não o lê pronto (bloqueio dele, de qualquer origem): CANARIO_PAROU e ZERO disparos — com o canário na lista e fora dela", async () => {
  const casos = [
    [
      "bloqueio da prontidão só no canário",
      {
        ...ensaioComOCanarioPronto([C, L2, L3, L4]),
        bloqueios: [bloqueioDoCanario()],
      },
    ],
    [
      "bloqueio da prontidão no canário e nas outras",
      ensaioVerde([C, L2, L3, L4]),
    ],
    [
      "bloqueio do canário de outra origem",
      {
        ...ensaioComOCanarioPronto([C, L2, L3, L4]),
        bloqueios: [bloqueioDoCanario({ origem: "functions" })],
      },
    ],
  ];
  for (const [porque, ensaio] of casos)
    for (const naLista of [true, false]) {
      const m = mundo();
      const { diario } = diarioEm(m);
      const r = await rodar(m, {
        diario,
        modoDoEnsaio: "externo",
        canarioProvado: PROVA,
        ensaio,
        ...(naLista ? {} : { inventario: inventarioSemALojaDoCanario(m) }),
      });
      const caso = `${porque} (${naLista ? "na lista" : "fora da lista"})`;
      assertEquals(
        r.estado,
        "CANARIO_PAROU",
        `${caso}: ${JSON.stringify(r, null, 1)}`,
      );
      assertEquals(r.parada.ref, C.ref, caso);
      assertEquals(r.parada.motivo, "CANARIO_NAO_PRONTO_NO_ENSAIO", caso);
      assert(r.parada.comandos.length > 0, caso);
      assertEquals(r.chamadasDoEnsaio, [0], caso);
      nadaDisparou(m, diario, caso);
      for (const l of [L2, L3, L4])
        assertEquals(porRef(r)[l.ref].estado, "NAO_ABERTA", caso);
      diario.fechar();
    }
});

Deno.test("canário publicado antes, mas o ensaio diz que ele está FORA DO AR (ou não o sondou): CANARIO_PAROU e ZERO disparos — com o canário na lista e fora dela", async () => {
  const foraDoAr = {
    ...ensaioComOCanarioPronto([L2, L3, L4]),
    lojasForaDoAr: [{ ref: C.ref, estado: "adormecida", dominios: [] }],
  };
  const naoSondado = ensaioComOCanarioPronto([L2, L3, L4]);
  // incoerente (sondado E fora do ar): fora do ar vence — a checagem própria
  const sondadoEForaDoAr = {
    ...ensaioComOCanarioPronto([C, L2, L3, L4]),
    lojasForaDoAr: [{ ref: C.ref, estado: "adormecida", dominios: [] }],
  };
  for (const [porque, ensaio] of [
    ["fora do ar", foraDoAr],
    ["não sondado", naoSondado],
    ["sondado e fora do ar", sondadoEForaDoAr],
  ])
    for (const naLista of [true, false]) {
      const m = mundo();
      const { diario } = diarioEm(m);
      const r = await rodar(m, {
        diario,
        modoDoEnsaio: "externo",
        canarioProvado: PROVA,
        ensaio,
        ...(naLista ? {} : { inventario: inventarioSemALojaDoCanario(m) }),
      });
      const caso = `${porque} (${naLista ? "na lista" : "fora da lista"})`;
      assertEquals(
        r.estado,
        "CANARIO_PAROU",
        `${caso}: ${JSON.stringify(r, null, 1)}`,
      );
      assertEquals(r.parada.motivo, "CANARIO_NAO_PRONTO_NO_ENSAIO", caso);
      nadaDisparou(m, diario, caso);
      diario.fechar();
    }
});

Deno.test("canário publicado antes, a prova pode trazer o runId (inteiro positivo) e ele vai ao resultado para auditoria; runId fora do formato = PROVA_AUSENTE", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: { ...PROVA, runId: 4242 },
    ensaio: ensaioComOCanarioPronto([C, L2, L3, L4]),
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  assertEquals(r.provaDoCanario, {
    ref: C.ref,
    sha: SHA,
    estado: "PRONTA",
    runId: 4242,
  });
  assertEquals(porRef(r)[C.ref].motivo, "PUBLICADO_ANTES");
  assertStringIncludes(porRef(r)[C.ref].detalhe, "4242");
  diario.fechar();
  // sem runId continua aceita (por ora), com runId null no resultado
  const m1 = mundo();
  const d1 = diarioEm(m1).diario;
  const r1 = await rodar(m1, {
    diario: d1,
    modoDoEnsaio: "externo",
    canarioProvado: PROVA,
    ensaio: ensaioComOCanarioPronto([C, L2, L3, L4]),
  });
  assertEquals(r1.estado, "PRONTA");
  assertEquals(r1.provaDoCanario.runId, null);
  d1.fechar();
  for (const runId of [0, -1, 1.5, "4242", null, Number.NaN]) {
    const m2 = mundo();
    const d2 = diarioEm(m2).diario;
    const r2 = await rodar(m2, {
      diario: d2,
      modoDoEnsaio: "externo",
      canarioProvado: { ...PROVA, runId },
    });
    const porque = `runId ${String(runId)}`;
    assertEquals(r2.estado, "CANARIO_PAROU", porque);
    assertEquals(r2.parada.motivo, "PROVA_AUSENTE", porque);
    nadaSaiu(m2, r2, d2, porque);
    d2.fechar();
  }
});

Deno.test("canário publicado antes, inventário SEM canário nenhum: continua INVENTARIO_INVALIDO (a prova não substitui o cadastro) e ZERO disparos", async () => {
  const m = mundo({ lojas: [L2, L3, L4] });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    modoDoEnsaio: "externo",
    canarioProvado: PROVA,
  });
  assertEquals(r.estado, "INVENTARIO_INVALIDO");
  nadaSaiu(m, r, diario, "sem canário no inventário");
  diario.fechar();
});

Deno.test("ensaio/canarioProvado/loginConferido fora do formato é uso errado: lança antes do ensaio (a prova e o login só valem com ensaio externo)", async () => {
  const casos = [
    ["ensaio interno", { modoDoEnsaio: "interno" }],
    ["ensaio true", { modoDoEnsaio: true }],
    ["prova sem ensaio externo", { canarioProvado: PROVA }],
    ["login sem ensaio externo", { loginConferido: true }],
    [
      "login em texto",
      { modoDoEnsaio: "externo", canarioProvado: PROVA, loginConferido: "sim" },
    ],
  ];
  for (const [porque, extra] of casos) {
    const m = mundo();
    const { diario } = diarioEm(m);
    await assertRejects(
      () => rodar(m, { diario, ...extra }),
      Error,
      "atualizarFrota",
      porque,
    );
    assertEquals(m.eventos, [], porque);
    diario.fechar();
  }
});

Deno.test("comandosDaParada: o disparo pendente e a volta viram texto para colar, com o repositório explícito — nada é executado", () => {
  const linhas = comandosDaParada({
    ref: L2.ref,
    estado: "PARADA",
    motivo: "APPLY_MANUAL",
    detalhe: "apply manual pendente",
    evidencia: {
      disparos: [
        {
          workflow: "aplicar-migrations.yml",
          ref: RAMO,
          inputs: { projeto: L2.projeto, migracoes: LOTE.arquivo },
        },
      ],
    },
    comandoDeVolta: { linhas: ["git push x", "gh workflow run y"] },
  });
  assertStringIncludes(linhas[0], "APPLY_MANUAL");
  assert(
    linhas.some(
      (l) =>
        l.startsWith("gh workflow run aplicar-migrations.yml") &&
        l.includes('--repo "BielWeed/ikcous-marketplace"') &&
        l.includes(`-f "migracoes=${LOTE.arquivo}"`),
    ),
    linhas.join("\n"),
  );
  assert(linhas.includes("git push x"));
});

// ------------------------------------------------------------ a janela

Deno.test("loja 2 PARADA com janela 2: a loja 4 NÃO abre, a 3 (em voo) termina o passo e para no próximo ponto seguro — FROTA_DIVIDIDA com a versão de cada uma", async () => {
  // a 2 para no 1º run (o conferir falha); a 3 está em voo ao mesmo tempo
  const m = mundo({ conferirFalha: new Set([L2.ref]) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, emVoo: 2 });
  assertEquals(r.estado, "FROTA_DIVIDIDA", JSON.stringify(r, null, 1));
  assertEquals(r.parada.ref, L2.ref);
  assertEquals(r.parada.motivo, "RUN_FALHOU");
  const lojas = porRef(r);
  assertEquals(lojas[C.ref].versao, "RELEASE");
  assertEquals(lojas[L2.ref].estado, "PARADA");
  assertEquals(lojas[L2.ref].versao, "ANTERIOR");
  // a 3 parou no ponto seguro: nenhum apply saiu
  assertEquals(lojas[L3.ref].estado, "PARADA");
  assertEquals(lojas[L3.ref].motivo, "FROTA_PAROU");
  assertEquals(m.applies(L3.ref), []);
  assertEquals(lojas[L3.ref].versao, "ANTERIOR");
  // a 4 nunca abriu: nada lido, nada disparado
  assertEquals(lojas[L4.ref].estado, "NAO_ABERTA");
  assertEquals(lojas[L4.ref].versao, "ANTERIOR");
  assert(!m.tocadas.has(L4.ref));
  assertEquals(m.postsDe(L4.ref), []);
  // nada ficou pendente no diário: rodar de novo continua daqui
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("loja 2 com o APPLY que falhou e janela 2: a 3 (com o apply já em voo) termina com a prova dele; a 4 não abre — três versões na frota", async () => {
  const m = mundo({ applyFalha: new Set([L2.ref]) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, emVoo: 2 });
  assertEquals(r.estado, "FROTA_DIVIDIDA", JSON.stringify(r, null, 1));
  const lojas = porRef(r);
  assertEquals(
    [C, L2, L3, L4].map((l) => [l.nome, lojas[l.ref].versao]),
    [
      ["Canario", "RELEASE"],
      ["Loja Dois", "PARCIAL"],
      ["Loja Tres", "RELEASE"],
      ["Loja Quatro", "ANTERIOR"],
    ],
  );
  assertEquals(m.applies(L2.ref).length, 1, "o apply que falhou não se repete");
  assertEquals(m.postsDe(L4.ref), []);
  diario.fechar();
});

// ------------------------------------------------------------ a quarentena (LOTE Q, Q3), com a loja.mjs de verdade

const POLITICA_DA_CASA = lerPolitica();
const comQuarentena = (q) => ({ ...POLITICA_DA_CASA, quarentena: q });

Deno.test("quarentena LIGADA, loja 2 com o conferir que falhou (RUN_FALHOU, etapa conferir): a janela NÃO fecha — a 3 e a 4 terminam PRONTA, a 2 fica PARADA e em `quarentena`", async () => {
  const m = mundo({ conferirFalha: new Set([L2.ref]) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    emVoo: 1,
    politica: comQuarentena({ ativa: true, tetoDeLojas: 3, tetoPercentual: 5 }),
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA", JSON.stringify(r, null, 1));
  assertEquals(r.parada, null);
  const lojas = porRef(r);
  assertEquals(lojas[L2.ref].estado, "PARADA");
  assertEquals(lojas[L2.ref].motivo, "RUN_FALHOU");
  assertEquals(lojas[L2.ref].versao, "ANTERIOR");
  assertEquals(lojas[L3.ref].estado, "PRONTA");
  assertEquals(lojas[L4.ref].estado, "PRONTA");
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [L2.ref],
  );
  assertEquals(r.disjuntorGeral, null);
  // a loja em quarentena não foi tentada de novo (um conferir só)
  assertEquals(m.postsDe(L2.ref).length, 1);
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("quarentena LIGADA, a MESMA falha (RUN_FALHOU no conferir) em 2 lojas: a 2ª abre o disjuntor e a janela fecha — a 4 não abre", async () => {
  const m = mundo({ conferirFalha: new Set([L2.ref, L3.ref]) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    emVoo: 1,
    politica: comQuarentena({ ativa: true, tetoDeLojas: 3, tetoPercentual: 5 }),
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA", JSON.stringify(r, null, 1));
  assertEquals(r.parada.ref, L3.ref);
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [L2.ref],
  );
  assertEquals(r.disjuntorGeral.aberto, true);
  assertStringIncludes(r.disjuntorGeral.motivo, "mesmo erro");
  assertEquals(porRef(r)[L4.ref].estado, "NAO_ABERTA");
  assertEquals(m.postsDe(L4.ref), []);
  diario.fechar();
});

Deno.test("quarentena LIGADA, o canário (IKCOUS) falha com causa local: CANARIO_PAROU, nenhuma outra loja começa — a quarentena nunca vale para o canário", async () => {
  const m = mundo({ conferirFalha: new Set([C.ref]) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    politica: comQuarentena({ ativa: true, tetoDeLojas: 3, tetoPercentual: 5 }),
  });
  assertEquals(r.estado, "CANARIO_PAROU", JSON.stringify(r, null, 1));
  for (const l of [L2, L3, L4]) assertEquals(m.postsDe(l.ref), [], l.nome);
  diario.fechar();
});

Deno.test("quarentena DESLIGADA (ativa:false) com a loja.mjs de verdade: o resultado é IDÊNTICO ao de quem nem passa a política (a 1ª parada fecha a janela)", async () => {
  const hoje = async (politica) => {
    const m = mundo({ conferirFalha: new Set([L2.ref]) });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, emVoo: 2, politica });
    diario.fechar();
    return { r, posts: m.posts, eventos: m.eventos };
  };
  const base = await hoje(undefined);
  for (const politica of [
    comQuarentena({ ativa: false, tetoDeLojas: 3, tetoPercentual: 5 }),
    (({ quarentena: _q, ...resto }) => resto)(POLITICA_DA_CASA),
    comQuarentena("torta"),
  ]) {
    const outro = await hoje(politica);
    assertEquals(JSON.stringify(outro.r), JSON.stringify(base.r));
    assertEquals(JSON.stringify(outro.posts), JSON.stringify(base.posts));
    assertEquals(outro.eventos, base.eventos);
  }
  assertEquals("quarentena" in base.r, false);
  assertEquals(base.r.parada.ref, L2.ref);
});

Deno.test("teto da janela: padrão 10, nunca mais de 10 lojas em voo; fora de 1..10 é uso errado (lança antes de qualquer leitura)", async () => {
  assertEquals(JANELA_PADRAO, 10);
  assertEquals(JANELA_MAXIMA, 10);
  // 13 lojas: o canário e mais 12 — no máximo 10 ao mesmo tempo
  const muitas = Array.from({ length: 12 }, (_, i) => ({
    ref: `lojaextra${String.fromCharCode(97 + i)}`.padEnd(20, "x"),
    projeto: `loja-extra-${i}`,
    nome: `Loja Extra ${i}`,
  }));
  const m = mundo({ lojas: [C, ...muitas] });
  const { diario } = diarioEm(m);
  let ativas = 0;
  let maximo = 0;
  const r = await rodar(m, {
    diario,
    atualizarLoja: async ({ loja, relogio }) => {
      ativas += 1;
      maximo = Math.max(maximo, ativas);
      await relogio.dormir(1000);
      await relogio.dormir(1000);
      ativas -= 1;
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  assertEquals(maximo, 10);
  diario.fechar();
  for (const emVoo of [0, 11, 2.5, "3"]) {
    const n = mundo();
    const { diario: d } = diarioEm(n);
    await assertRejects(() => rodar(n, { diario: d, emVoo }), Error, "emVoo");
    assertEquals(n.eventos, [], String(emVoo));
    d.fechar();
  }
});

// ------------------------------------------------------------ o ritmo

Deno.test("orçamento ÚNICO de disparos: todas as lojas recebem o MESMO ritmo (e o mesmo disjuntor) — a soma respeita 400/h e 30/min", async () => {
  const muitas = Array.from({ length: 11 }, (_, i) => ({
    ref: `lojaritmo${String.fromCharCode(97 + i)}`.padEnd(20, "y"),
    projeto: `loja-ritmo-${i}`,
    nome: `Loja Ritmo ${i}`,
  }));
  const m = mundo({ lojas: [C, ...muitas], relogio: relogioVirtual() });
  const { diario } = diarioEm(m);
  const ritmos = new Set();
  const disjuntores = new Set();
  const instantes = [];
  const r = await rodar(m, {
    diario,
    atualizarLoja: async ({ loja, ritmo, disjuntor, relogio }) => {
      ritmos.add(ritmo);
      disjuntores.add(disjuntor);
      // 40 disparos por loja: 480 no total, mais que a cota de uma hora
      for (let i = 0; i < 40; i++) {
        await ritmo.vez();
        instantes.push(relogio.agora());
      }
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(r.estado, "PRONTA");
  assertEquals(ritmos.size, 1);
  assertEquals(disjuntores.size, 1);
  instantes.sort((a, b) => a - b);
  const noMaximo = (janelaMs) => {
    let max = 0;
    let i = 0;
    for (let j = 0; j < instantes.length; j++) {
      while (instantes[j] - instantes[i] >= janelaMs) i++;
      max = Math.max(max, j - i + 1);
    }
    return max;
  };
  assertEquals(instantes.length, 480);
  assert(noMaximo(3_600_000) <= DISPAROS_POR_HORA, `${noMaximo(3_600_000)}/h`);
  assert(noMaximo(60_000) <= DISPAROS_POR_MINUTO, `${noMaximo(60_000)}/min`);
  diario.fechar();
});

// ------------------------------------------------------------ a retomada

Deno.test("retomada no meio: a execução que caiu com o apply da loja 2 em voo — a seguinte espera AQUELE run, não reaplica nada, e termina a frota", async () => {
  const m = mundo({
    aoAplicar: (ref, relogio) => {
      // o PC cai logo depois do dispatch do apply da loja 2
      if (ref === L2.ref) relogio.derrubar(new Error("o PC desligou no meio"));
    },
  });
  const { diario, dir } = diarioEm(m);
  const r1 = await rodar(m, { diario, emVoo: 1 });
  assertEquals(r1.estado, "FROTA_DIVIDIDA", JSON.stringify(r1, null, 1));
  assertEquals(porRef(r1)[L2.ref].estado, "ERRO");
  assertStringIncludes(porRef(r1)[L2.ref].detalhe, "o PC desligou");
  assertEquals(porRef(r1)[L3.ref].estado, "NAO_ABERTA");
  // o diário tem o apply da 2 em voo (o PC caiu antes do fim)
  assertEquals(
    diario.pendentes().map((p) => [p.loja, p.workflow, p.oQueFazer]),
    [[L2.ref, "aplicar-migrations.yml", "ESPERAR"]],
  );
  // a trava fica (o PC caiu): a próxima execução a retoma
  const antes = m.posts.length;
  const { diario: d2 } = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2, emVoo: 1 });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2, null, 1));
  // o canário já estava pronto: nada dele se dispara de novo
  assertEquals(
    m.posts.slice(antes).filter((p) => p.ref === C.ref),
    [],
  );
  // um apply por loja nas duas execuções somadas: nenhum se repetiu
  for (const l of [C, L2, L3, L4])
    assertEquals(m.applies(l.ref).length, 1, l.nome);
  assertEquals(d2.pendentes(), []);
  d2.fechar();
});

Deno.test("retomada depois de uma parada passageira (ledger ilegível na loja 2): a 2ª execução continua de onde parou, sem repetir o canário", async () => {
  let ilegivel = true;
  const m = mundo({ ledgerIlegivel: (ref) => ilegivel && ref === L2.ref });
  const { diario, dir } = diarioEm(m);
  const r1 = await rodar(m, { diario, emVoo: 1 });
  assertEquals(r1.estado, "FROTA_DIVIDIDA");
  assertEquals(porRef(r1)[L2.ref].estado, "PARADA");
  diario.fechar();
  ilegivel = false;
  const antes = m.posts.length;
  const { diario: d2 } = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2, emVoo: 1 });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2, null, 1));
  assertEquals(
    m.posts.slice(antes).filter((p) => p.ref === C.ref),
    [],
  );
  for (const l of [C, L2, L3, L4])
    assertEquals(m.applies(l.ref).length, 1, l.nome);
  d2.fechar();
});

// ------------------------------------------------------- loja de teste

Deno.test("loja de TESTE no cadastro: o inventário a recusa e a frota nunca a toca", async () => {
  const m = mundo({ lojas: [C, L2, ALMEIDA] });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, lojasDoEnsaio: [C, L2] });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r, null, 1));
  assert(r.recusadas.some((x) => x.ref === ALMEIDA.ref));
  assert(!m.tocadas.has(ALMEIDA.ref));
  assertEquals(m.postsDe(ALMEIDA.ref), []);
  diario.fechar();
});

Deno.test("loja de TESTE que aparece no inventário mesmo assim (inventário adulterado): RECUSADA, nenhuma leitura, nenhum disparo", async () => {
  const m = mundo({ lojas: [C, L2, ALMEIDA] });
  const { diario } = diarioEm(m);
  const inv = montarInventario({
    cadastro: cadastroDe([C, L2]),
    canais: canaisDe([C, L2]),
  });
  inv.lojas.push({
    ref: ALMEIDA.ref,
    projeto: ALMEIDA.projeto,
    apelido: ALMEIDA.nome,
    titulo: ALMEIDA.nome,
    canario: false,
    canal: canalDe(ALMEIDA),
  });
  const chamadas = [];
  const r = await rodar(m, {
    diario,
    inventario: inv,
    atualizarLoja: async ({ loja }) => {
      chamadas.push(loja.ref);
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(porRef(r)[ALMEIDA.ref].estado, "RECUSADA");
  assert(!chamadas.includes(ALMEIDA.ref), chamadas.join(","));
  assert(!m.tocadas.has(ALMEIDA.ref));
  assertEquals(r.estado, "PRONTA");
  diario.fechar();
});

Deno.test("inventário com problema (nenhum canário, canário duplo…): nada começa, nem o ensaio", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const semCanario = montarInventario({
    cadastro: cadastroDe([C, L2]),
    canais: {
      ...canaisDe([C, L2]),
      canais: {
        [C.ref]: canalDe(C),
        [L2.ref]: canalDe(L2),
      },
    },
  });
  const r = await rodar(m, { diario, inventario: semCanario });
  assertEquals(r.estado, "INVENTARIO_INVALIDO");
  assert(r.problemas.length > 0);
  assertEquals(m.eventos, []);
  assertEquals(m.posts, []);
  diario.fechar();
});

Deno.test("cota da hora ESGOTADA: o apply da loja 3 espera a vez no ritmo, a loja 2 falha nesse meio-tempo — quando a vez chega, a frota já parou e o apply da 3 NÃO sai", async () => {
  // a cota de 9 por hora: o canário gasta 4; as lojas 2 e 3 gastam a e b
  // (8); o apply da 2 leva a 9ª, e o da 3 fica uma hora na fila do ritmo
  const relogio = relogioVirtual();
  const m = mundo({
    lojas: [C, L2, L3],
    applyFalha: new Set([L2.ref]),
    relogio,
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    emVoo: 2,
    ritmo: criarRitmo({ relogio, porMinuto: 1000, porHora: 9 }),
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA", JSON.stringify(r, null, 1));
  assertEquals(r.parada.ref, L2.ref);
  assertEquals(m.applies(L2.ref).length, 1);
  // o ponto da revisão: a migration que quebrou a 2 nunca chega à 3
  assertEquals(m.applies(L3.ref), []);
  const l3 = porRef(r)[L3.ref];
  assertEquals(l3.estado, "PARADA");
  assertEquals(l3.motivo, "FROTA_PAROU");
  // o apply que não saiu não conta como versão gravada
  assertEquals(l3.versao, "ANTERIOR");
  assertEquals(diario.pendentes(), []);
  diario.fechar();
});

Deno.test("o ritmo da frota começa com os disparos da última hora do diário: rodar de novo logo depois de gastar a cota não começa do zero", async () => {
  const relogio = relogioVirtual();
  const m = mundo({ lojas: [C, L2], relogio });
  const { diario } = diarioEm(m);
  // a execução anterior (o mesmo diário) acabou de fazer 29 disparos, e um
  // que nunca saiu (NAO_SAIU) e não conta
  const disparo = (i) => ({
    workflow: "conferir-banco-da-loja.yml",
    ref: RAMO,
    inputs: { consulta: `c${i}`, projeto: L2.projeto },
  });
  for (let i = 0; i < 30; i++) {
    const id = diario.anotarDisparo(L2.ref, {
      etapa: "conferir",
      consulta: `c${i}`,
      disparo: disparo(i),
    });
    if (i < 29) {
      diario.anotarRun(id, 900 + i);
      diario.anotarFim(id, { estado: "SUCESSO" });
    } else diario.anotarFim(id, { estado: "NAO_SAIU", motivo: "FROTA_PAROU" });
  }
  const esperas = [];
  const r = await rodar(m, {
    diario,
    atualizarLoja: async ({ loja, ritmo, relogio: rel }) => {
      for (let i = 0; i < 2; i++) {
        const antes = rel.agora();
        await ritmo.vez();
        esperas.push([loja.ref, rel.agora() - antes]);
      }
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(r.estado, "PRONTA");
  // os 29 do último minuto + 1 = 30/min: a 1ª vez sai na hora e a 2ª espera
  // o minuto virar (sem a semente, nenhuma esperaria; contando o NAO_SAIU, a
  // 1ª já esperaria)
  assertEquals(esperas.slice(0, 2), [
    [C.ref, 0],
    [C.ref, 60_000],
  ]);
  diario.fechar();
});

Deno.test("cada loja recebe a marca do canário (true só nele, false explícito nas outras): é ela que decide functions em lote ou uma por vez", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const vistas = [];
  const r = await rodar(m, {
    diario,
    atualizarLoja: async ({ loja }) => {
      vistas.push([loja.ref, loja.canario]);
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(r.estado, "PRONTA");
  assertEquals(
    vistas.sort(),
    [
      [C.ref, true],
      [L2.ref, false],
      [L3.ref, false],
      [L4.ref, false],
    ].sort(),
  );
  diario.fechar();
});

// ------------- achado 1 (01/12): o conserto manda o comando exato de destravar

Deno.test("achado 1: o canário PARA com o apply FALHOU — os comandos da parada (e a loja) trazem o comando exato de destravar com o id do disparo; o padrão leva o sha da release", async () => {
  for (const comandoDeResolver of [
    (id) => `RESOLVER ${id} --sha ${SHA} --saida "C:\\fora"`,
    undefined,
  ]) {
    const m = mundo({ applyFalha: new Set([C.ref]) });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, comandoDeResolver });
    assertEquals(r.parada.motivo, "RUN_FALHOU");
    const apply = diario
      .estado()
      .lojas[C.ref].disparos.find(
        (d) => d.workflow === "aplicar-migrations.yml",
      );
    const linha = r.parada.comandos.find((c) => c.includes(apply.id));
    assert(linha, r.parada.comandos.join("\n"));
    if (comandoDeResolver) assertEquals(linha, comandoDeResolver(apply.id));
    else {
      assertStringIncludes(linha, `--resolver ${apply.id}`);
      assertStringIncludes(linha, "--como-foi");
      assertStringIncludes(linha, `--sha ${SHA}`);
    }
    assert(!linha.startsWith("#"), "a linha é o comando, para colar");
    assertStringIncludes(r.parada.comandos.at(-1), "resolver");
    assertEquals(porRef(r)[C.ref].resolver, [linha]);
    // as lojas que nem abriram não têm o que resolver
    assertEquals(porRef(r)[L2.ref].resolver, []);
    diario.fechar();
  }
});

Deno.test("achado 1: o apply que um humano provou que NÃO rodou (--resolver nao-rodou/falhou-corrigido) não deixa a loja PARCIAL", async () => {
  const m = mundo({ applyFalha: new Set([C.ref]) });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(porRef(r)[C.ref].versao, "PARCIAL");
  const apply = diario
    .estado()
    .lojas[C.ref].disparos.find((d) => d.workflow === "aplicar-migrations.yml");
  diario.resolverDisparo(apply.id, {
    como: "falhou-corrigido",
    motivo: "o run falhou antes do SQL",
    prova: {
      consulta: apply.consulta,
      estado: "NEGATIVA",
      runId: 99,
      criadoEm: new Date(Date.parse(apply.disparadoEm) + 1).toISOString(),
      ledger: { lido: true, doApply: [] },
    },
  });
  diario.fechar();
  const outra = diarioEm(m, dir);
  const r2 = await rodar(m, {
    diario: outra.diario,
    atualizarLoja: async ({ loja }) => ({
      estado: "PARADA",
      ref: loja.ref,
      motivo: "X",
      passos: [],
    }),
  });
  assertEquals(porRef(r2)[C.ref].versao, "ANTERIOR");
  assertEquals(porRef(r2)[C.ref].resolver, []);
  outra.diario.fechar();
});

Deno.test("loja PARADA que já recebeu a FUNCTION da release (publicar-functions.yml com efeito) é PARCIAL, não ANTERIOR — e a que só teve o disparo sem efeito, ou só um conferir, é ANTERIOR", async () => {
  const quem = [
    // [disparo no diário, versão esperada, por quê]
    [
      { workflow: "publicar-functions.yml", fim: "SUCESSO" },
      "PARCIAL",
      "function publicada com sucesso",
    ],
    [
      { workflow: "publicar-functions.yml", fim: "FALHOU" },
      "PARCIAL",
      "function que falhou no meio pode ter ido ao ar",
    ],
    [
      { workflow: "publicar-functions.yml", fim: "NAO_SAIU" },
      "ANTERIOR",
      "o disparo nunca chegou à API",
    ],
    [
      { workflow: "conferir-banco-da-loja.yml", fim: "SUCESSO" },
      "ANTERIOR",
      "conferir só lê",
    ],
  ];
  for (const [{ workflow, fim }, esperada, porque] of quem) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const id = diario.anotarDisparo(C.ref, {
      etapa: workflow === "publicar-functions.yml" ? "publicar-functions" : "b",
      disparo: {
        workflow,
        ref: RAMO,
        inputs:
          workflow === "publicar-functions.yml"
            ? { projeto: C.projeto, functions: "login", expected_sha: SHA }
            : { projeto: C.projeto, consulta: LOTE.b, expected_sha: SHA },
      },
    });
    if (fim !== "NAO_SAIU") diario.anotarRun(id, 777);
    diario.anotarFim(id, { estado: fim });
    const r = await rodar(m, {
      diario,
      atualizarLoja: async ({ loja }) => ({
        estado: "PARADA",
        ref: loja.ref,
        motivo: "PROVA_DE_BOOT_FALHOU",
        passos: [],
      }),
    });
    assertEquals(r.estado, "CANARIO_PAROU", JSON.stringify(r, null, 1));
    assertEquals(porRef(r)[C.ref].versao, esperada, porque);
    // as lojas que nem abriram continuam na versão anterior
    assertEquals(porRef(r)[L2.ref].versao, "ANTERIOR");
    diario.fechar();
  }
});

Deno.test("achado 1: comandosDaParada — com o que resolver, as linhas vêm antes do 'rodar de novo', e o fim diz para resolver primeiro; sem, o texto de sempre", () => {
  const r = {
    ref: L2.ref,
    estado: "PARADA",
    motivo: "RESOLVER_A_MAO",
    detalhe: "x",
  };
  const com = comandosDaParada(r, { resolver: ["node x --resolver a#1"] });
  const i = com.indexOf("node x --resolver a#1");
  assert(i > 0, com.join("\n"));
  assertStringIncludes(com.at(-1), "depois de resolver");
  const sem = comandosDaParada(r);
  assert(!sem.some((l) => l.includes("--resolver")));
  assertStringIncludes(sem.at(-1), "rodar a frota de novo");
});

// ------------------------------------------------------------------------
// A borda de cada guarda, uma de cada vez (caça de mutação de 01/12/2026):
// cada caso abaixo tem UM defeito só, para que nenhuma outra checagem
// segure o veredito no lugar da guarda que o teste nomeia.
// ------------------------------------------------------------------------

Deno.test("semente do ritmo: só entra o disparo da última hora — 59 min conta, 61 não, cravado em agora-1h NÃO (a hora já fechou), sem fim anotado conta como agora, NAO_SAIU nunca", () => {
  const agora = T0;
  const MIN = 60_000;
  const estado = (disparos, extra = {}) => ({
    lojas: { [L2.ref]: { disparos }, ...extra },
  });
  const fim = (t) => new Date(t).toISOString();
  const d = (terminouEm, resultado) => ({
    terminouEm,
    ...(resultado ? { resultado } : {}),
  });
  const instantes = disparosDaUltimaHora(
    estado(
      [
        d(fim(agora - 59 * MIN)),
        d(fim(agora - 61 * MIN)),
        d(fim(agora - 60 * MIN)),
        d(fim(agora - 60 * MIN + 1)),
        d(fim(agora - 60 * MIN - 1)),
      ],
      // outra loja: o orçamento é UM para a frota inteira
      { [L3.ref]: { disparos: [d(fim(agora - 5 * MIN))] } },
    ),
    agora,
  );
  assertEquals(
    [...instantes].sort((a, b) => a - b),
    [agora - 59 * MIN, agora - 60 * MIN + 1, agora - 5 * MIN].sort(
      (a, b) => a - b,
    ),
  );
  // sem fim anotado (em voo, ou caído no meio) ou com fim ilegível: agora
  assertEquals(
    disparosDaUltimaHora(
      estado([d(undefined), d("não é data"), d(null), d("")]),
      agora,
    ),
    [agora, agora, agora, agora],
  );
  // o que nunca chegou à API não conta, mesmo recente
  assertEquals(
    disparosDaUltimaHora(
      estado([
        d(fim(agora - MIN), { estado: "NAO_SAIU" }),
        d(fim(agora - MIN), { estado: "SUCESSO" }),
      ]),
      agora,
    ),
    [agora - MIN],
  );
  // diário vazio, sem lojas ou com loja sem lista: nenhum instante
  assertEquals(disparosDaUltimaHora(undefined, agora), []);
  assertEquals(disparosDaUltimaHora({}, agora), []);
  assertEquals(
    disparosDaUltimaHora({ lojas: { [L2.ref]: {}, [L3.ref]: null } }, agora),
    [],
  );
});

Deno.test("o ritmo da frota é semeado SÓ pela última hora: 400 disparos de 61 min atrás não seguram nada, e os de 59 min seguram a próxima vez até a hora fechar", async () => {
  for (const [minutosAtras, esperaEsperada] of [
    [61, 0],
    [59, 60_000],
  ]) {
    const relogio = relogioVirtual();
    const m = mundo({ lojas: [C, L2], relogio });
    // o diário só precisa dizer o que gravou: 400 disparos (o teto da hora)
    // terminados todos no mesmo instante do passado
    const doPassado = new Date(T0 - minutosAtras * 60_000).toISOString();
    const estado = {
      lojas: {
        [L2.ref]: {
          disparos: Array.from({ length: DISPAROS_POR_HORA }, (_, i) => ({
            id: `${L2.ref}#${i}`,
            workflow: "conferir-banco-da-loja.yml",
            situacao: "TERMINOU",
            terminouEm: doPassado,
            resultado: { estado: "SUCESSO" },
          })),
        },
      },
    };
    const esperas = [];
    const r = await rodar(m, {
      diario: { estado: () => estado },
      atualizarLoja: async ({ loja, ritmo, relogio: rel }) => {
        const antes = rel.agora();
        await ritmo.vez();
        esperas.push([loja.ref, rel.agora() - antes]);
        return { estado: "PRONTA", ref: loja.ref, passos: [] };
      },
    });
    assertEquals(r.estado, "PRONTA", `${minutosAtras} min`);
    assertEquals(esperas[0], [C.ref, esperaEsperada], `${minutosAtras} min`);
  }
});

/** Um inventário válido, para o caso que muda UMA coisa nele. */
const inventarioValido = () =>
  montarInventario({
    cadastro: cadastroDe([C, L2]),
    canais: canaisDe([C, L2]),
  });

Deno.test("INVENTARIO_INVALIDO: (a) canário presente mas `problemas` não vazio — só o problema do cadastro, nada de 'sem canário'; (b) sem canário e `problemas` vazio — a frase do canário, e em ambos nada é lido nem disparado", async () => {
  const sem = ["canario", null, undefined, ""];
  const casos = [
    [
      "(a) problema do cadastro",
      { ...inventarioValido(), problemas: ["cadastro com defeito de teste"] },
      ["cadastro com defeito de teste"],
    ],
    ...sem
      .filter((c) => c !== "canario")
      .map((c) => [
        `(b) canário ${JSON.stringify(c)}`,
        { ...inventarioValido(), canario: c, problemas: [] },
        ["o inventário não tem canário: nada começa"],
      ]),
  ];
  for (const [porque, inventario, problemas] of casos) {
    const m = mundo({ lojas: [C, L2] });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, inventario });
    assertEquals(r.estado, "INVENTARIO_INVALIDO", porque);
    assertEquals(r.problemas, problemas, porque);
    assertEquals(r.chamadasDoEnsaio, [], `${porque}: nem o ensaio`);
    assertEquals(m.eventos, [], porque);
    assertEquals(m.posts, [], porque);
    assertEquals(diario.estado().lojas, {}, porque);
    diario.fechar();
  }
  // (a) e (b) juntos: as duas frases, na ordem (o do cadastro primeiro)
  const m = mundo({ lojas: [C, L2] });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    inventario: { ...inventarioValido(), canario: null, problemas: ["x"] },
  });
  assertEquals(r.problemas, ["x", "o inventário não tem canário: nada começa"]);
  diario.fechar();
});

Deno.test("avaliarEnsaio: cada defeito sozinho deixa o ensaio vermelho, com a frase dele — bloqueio de outra origem com ref DO inventário; código 0 com UM bloqueio; sem lista de bloqueios; ficha sem shasServidos array", () => {
  const inv = montarInventario({
    cadastro: cadastroDe([C, L2, L3]),
    canais: canaisDe([C, L2, L3]),
  });
  const verde = ensaioVerde([C, L2, L3]);
  const comoSoUm = (ensaio, frase, porque) => {
    const a = avaliarEnsaio(ensaio, inv);
    assertEquals(a.verde, false, porque);
    assertEquals(
      a.problemas.length,
      1,
      `${porque}: ${a.problemas.join(" | ")}`,
    );
    assertStringIncludes(a.problemas[0], frase, porque);
  };
  // (11) origem diferente de "prontidao", mas o ref é de uma loja do inventário
  for (const origem of ["functions", "candidato", undefined, null, ""])
    comoSoUm(
      {
        ...verde,
        bloqueios: [
          ...verde.bloqueios,
          {
            alvo: "L2 functions",
            motivo: "function velha",
            ref: L2.ref,
            origem,
          },
        ],
      },
      "function velha",
      `origem ${JSON.stringify(origem)}`,
    );
  // ... e a recíproca: origem "prontidao" com ref FORA do inventário
  comoSoUm(
    {
      ...verde,
      bloqueios: [
        ...verde.bloqueios,
        {
          alvo: "X",
          motivo: "loja de fora",
          ref: "xxxxxxxxxxxxxxxxxxxx",
          origem: "prontidao",
        },
      ],
    },
    "loja de fora",
    "ref fora do inventário",
  );
  // (12) código 0 e exatamente UM bloqueio (a prontidão de uma loja): incoerente
  comoSoUm(
    {
      ...verde,
      codigo: 0,
      bloqueios: [verde.bloqueios[0]],
    },
    "o ensaio diz pronto e traz bloqueio",
    "código 0 com um bloqueio",
  );
  // ... e o espelho: código 1 sem nenhum
  comoSoUm(
    { ...verde, codigo: 1, bloqueios: [] },
    "o ensaio diz bloqueado e não diz por quê",
    "código 1 sem bloqueio",
  );
  // sem a lista de bloqueios (ausente, ou não é lista): uma frase só
  for (const bloqueios of [undefined, null, "x", { length: 1 }])
    comoSoUm(
      { ...verde, codigo: 0, bloqueios },
      "não trouxe a lista de bloqueios",
      `bloqueios ${JSON.stringify(bloqueios)}`,
    );
  // (13) a loja está em `lojas` do ensaio, mas sem os SHAs que ela serve
  for (const shasServidos of [undefined, null, "abc", { 0: BASE }, 7])
    comoSoUm(
      {
        ...verde,
        lojas: verde.lojas.map((l) =>
          l.ref === L3.ref ? { ref: l.ref, titulo: l.titulo, shasServidos } : l,
        ),
      },
      "não foi sondada",
      `shasServidos ${JSON.stringify(shasServidos)}`,
    );
  // controle: lista vazia de SHAs É uma sondagem (a loja não serve nenhum)
  assertEquals(
    avaliarEnsaio(
      {
        ...verde,
        lojas: verde.lojas.map((l) =>
          l.ref === L3.ref ? { ...l, shasServidos: [] } : l,
        ),
      },
      inv,
    ).verde,
    true,
  );
});

Deno.test("ensaio vermelho por UM defeito só (origem alheia com ref do inventário; código 0 com um bloqueio; ficha sem shasServidos): nada começa — nenhuma leitura, nenhum disparo", async () => {
  const base = () => ensaioVerde([C, L2, L3, L4]);
  const casos = [
    [
      "bloqueio de functions de uma loja do inventário",
      {
        ...base(),
        bloqueios: [
          ...base().bloqueios,
          {
            alvo: "L2",
            motivo: "function velha",
            ref: L2.ref,
            origem: "functions",
          },
        ],
      },
    ],
    [
      "código 0 com um bloqueio",
      { ...base(), codigo: 0, bloqueios: [base().bloqueios[0]] },
    ],
    [
      "loja sondada sem shasServidos",
      {
        ...base(),
        lojas: base().lojas.map((l) =>
          l.ref === L4.ref ? { ref: l.ref, titulo: l.titulo } : l,
        ),
      },
    ],
  ];
  for (const [porque, ensaio] of casos) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, ensaio });
    assertEquals(r.estado, "ENSAIO_VERMELHO", porque);
    assertEquals(r.ensaio.problemas.length, 1, porque);
    assertEquals(m.posts, [], porque);
    assertEquals([...m.tocadas], [], porque);
    assertEquals(diario.estado().lojas, {}, porque);
    diario.fechar();
  }
});

Deno.test("recusaDoCanarioNoEnsaio: o canário só é lido pronto se o ensaio o sondou COM a lista de SHAs — sem `shasServidos` (ausente ou não-lista) recusa, e a frase diz que o ensaio não o sondou", () => {
  const sondado = (extra) => ({
    bloqueios: [],
    lojasForaDoAr: [],
    lojas: [{ ref: C.ref, titulo: C.nome, ...extra }],
  });
  assertEquals(
    recusaDoCanarioNoEnsaio(sondado({ shasServidos: [BASE] }), C.ref),
    null,
  );
  assertEquals(
    recusaDoCanarioNoEnsaio(sondado({ shasServidos: [] }), C.ref),
    null,
  );
  for (const shasServidos of [undefined, null, "abc", { 0: BASE }, 7]) {
    const r = recusaDoCanarioNoEnsaio(sondado({ shasServidos }), C.ref);
    assertEquals(
      r?.motivo,
      "CANARIO_NAO_PRONTO_NO_ENSAIO",
      JSON.stringify(shasServidos),
    );
    assertStringIncludes(r.detalhe, "o ensaio não o sondou");
  }
  // sondar OUTRA loja com a lista não sonda o canário
  const r = recusaDoCanarioNoEnsaio(
    { bloqueios: [], lojas: [{ ref: L2.ref, shasServidos: [BASE] }] },
    C.ref,
  );
  assertEquals(r?.motivo, "CANARIO_NAO_PRONTO_NO_ENSAIO");
});

Deno.test("canário publicado antes e sondado pelo ensaio SEM shasServidos: CANARIO_PAROU (CANARIO_NAO_PRONTO_NO_ENSAIO) — também quando o job tirou a loja dele da lista, onde só esta checagem o segura", async () => {
  const semShas = (lojas) => {
    const e = ensaioComOCanarioPronto(lojas);
    return {
      ...e,
      lojas: e.lojas.map((l) =>
        l.ref === C.ref ? { ref: l.ref, titulo: l.titulo } : l,
      ),
    };
  };
  for (const naLista of [true, false]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      modoDoEnsaio: "externo",
      canarioProvado: PROVA,
      ensaio: semShas([C, L2, L3, L4]),
      ...(naLista ? {} : { inventario: inventarioSemALojaDoCanario(m) }),
    });
    const caso = naLista ? "na lista" : "fora da lista";
    assertEquals(
      r.estado,
      "CANARIO_PAROU",
      `${caso}: ${JSON.stringify(r.problemas)}`,
    );
    assertEquals(r.parada.motivo, "CANARIO_NAO_PRONTO_NO_ENSAIO", caso);
    nadaDisparou(m, diario, caso);
    diario.fechar();
  }
});

Deno.test("loja de TESTE que o inventário traz com nome limpo: só o REF a entrega (o do banco ou o das functions) — RECUSADA, atualizarLoja nunca chamada, nada tocado; o NOME (projeto, apelido, título, canal) não recusa ninguém", async () => {
  const OUTRA = {
    ref: "outraoutraoutraoutra",
    projeto: "loja-limpa",
    nome: "Loja Limpa",
  };
  const variantes = {
    "ref do Brand Meliz": { ref: "htblgvlosaihdgckokld" },
    "ref do Space": { ref: "bgwpxpcbffxazrxjduns" },
    "só o ref das functions (Space)": {
      refDasFunctions: "bgwpxpcbffxazrxjduns",
    },
  };
  /** Roda a frota com `defeito` aplicado à loja extra; devolve o que chamou. */
  async function rodarComLojaExtra(defeito) {
    const chave = defeito.ref ?? OUTRA.ref;
    const m = mundo({ lojas: [C, L2] });
    const { diario } = diarioEm(m);
    const inv = montarInventario({
      cadastro: cadastroDe([C, L2]),
      canais: canaisDe([C, L2]),
    });
    inv.lojas.push({
      ref: OUTRA.ref,
      projeto: OUTRA.projeto,
      apelido: OUTRA.nome,
      titulo: OUTRA.nome,
      canario: false,
      canal: canalDe(OUTRA),
      ...defeito,
    });
    const chamadas = [];
    const r = await rodar(m, {
      diario,
      inventario: inv,
      lojasDoEnsaio: [C, L2, { ...OUTRA, ref: chave }],
      atualizarLoja: async ({ loja }) => {
        chamadas.push(loja.ref);
        return { estado: "PRONTA", ref: loja.ref, passos: [] };
      },
    });
    diario.fechar();
    return { r, chamadas, dela: porRef(r)[chave], chave };
  }
  for (const [porque, defeito] of Object.entries(variantes)) {
    const { r, chamadas, dela, chave } = await rodarComLojaExtra(defeito);
    assertEquals(dela.estado, "RECUSADA", porque);
    assertEquals(dela.motivo, "LOJA_DE_TESTE", porque);
    assert(!chamadas.includes(chave), `${porque}: ${chamadas.join(",")}`);
    assertEquals(r.estado, "PRONTA", porque);
  }
  // controle: o mesmo inventário sem defeito algum — a loja entra
  {
    const { chamadas } = await rodarComLojaExtra({});
    assert(chamadas.includes(OUTRA.ref), "a loja limpa entra");
  }
  // o NOME (projeto, apelido, título, canal) não recusa cliente real: ela entra
  const comNome = {
    "projeto almeida-modas": { projeto: "almeida-modas" },
    "apelido Almeida Modas": { apelido: "Almeida Modas" },
    "título Pet Space": { titulo: "Pet Space" },
    "canal.nome Space Loja": {
      canal: { ...canalDe(OUTRA), nome: "Space Loja" },
    },
    "canal.migrations brand-meliz": {
      canal: { ...canalDe(OUTRA), migrations: "brand-meliz" },
    },
  };
  for (const [porque, defeito] of Object.entries(comNome)) {
    const { r, chamadas, dela } = await rodarComLojaExtra(defeito);
    assert(
      chamadas.includes(OUTRA.ref),
      `${porque}: a cliente real devia entrar (${dela?.estado}/${dela?.motivo})`,
    );
    assertEquals(dela.estado, "PRONTA", porque);
    assertEquals(r.estado, "PRONTA", porque);
  }
});

// ------------- Escala 300 (A3/A4): disjuntor com relógio, aoConcluirLoja e devePararExterno

Deno.test("A4: aoConcluirLoja é chamado a cada loja concluída (inclusive canário) com índice monotônico e parcial EM_ANDAMENTO; erro no callback nunca derruba a frota", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const eventos = [];
  const r = await rodar(m, {
    diario,
    emVoo: 2,
    aoConcluirLoja: async (ev) => {
      eventos.push({
        indice: ev.indice,
        total: ev.total,
        ref: ev.loja.ref,
        estado: ev.loja.estado,
        estadoParcial: ev.parcial.estado,
      });
      // simula disco cheio síncrono/assíncrono na 2ª loja: não pode derrubar a frota
      if (ev.indice === 2) throw new Error("disco cheio simulado");
    },
  });
  assertEquals(r.estado, "PRONTA");
  assertEquals(eventos.length, 4);
  assertEquals(
    eventos.map((e) => e.indice),
    [1, 2, 3, 4],
  );
  for (const e of eventos) {
    assertEquals(e.total, 4);
    assertEquals(e.estado, "PRONTA");
    assertEquals(e.estadoParcial, "EM_ANDAMENTO");
  }
  assertEquals(eventos[0].ref, C.ref, "canário é o 1º a concluir");
  diario.fechar();
});

Deno.test("A4: devePararExterno fecha a janela sem abrir novas lojas (e para durante o canário); exceção no callback falha fechada", async () => {
  // 1) durante a janela (emVoo: 1): após L2 concluir, devePararExterno vira true -> L3 e L4 ficam NAO_ABERTA
  const m = mundo();
  const { diario } = diarioEm(m);
  let parar = false;
  const abertas = [];
  const r = await rodar(m, {
    diario,
    emVoo: 1,
    devePararExterno: () => parar,
    atualizarLoja: async ({ loja }) => {
      abertas.push(loja.ref);
      if (loja.ref === L2.ref) parar = true;
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(abertas, [C.ref, L2.ref]);
  assertEquals(porRef(r)[L3.ref].estado, "NAO_ABERTA");
  assertEquals(porRef(r)[L4.ref].estado, "NAO_ABERTA");
  diario.fechar();

  // 2) devePararExterno lançando exceção falha fechada (para de abrir novas lojas)
  const m2 = mundo();
  const d2 = diarioEm(m2);
  let quebrar = false;
  const abertas2 = [];
  const r2 = await rodar(m2, {
    diario: d2.diario,
    emVoo: 1,
    devePararExterno: () => {
      if (quebrar) throw new Error("erro no sinal");
      return false;
    },
    atualizarLoja: async ({ loja }) => {
      abertas2.push(loja.ref);
      if (loja.ref === C.ref) quebrar = true;
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  assertEquals(r2.estado, "FROTA_DIVIDIDA");
  assertEquals(abertas2, [C.ref]);
  d2.diario.fechar();
});

Deno.test("A4: aoConcluirLoja ou devePararExterno que não é função recusa ANTES do ensaio", async () => {
  for (const extra of [{ aoConcluirLoja: 123 }, { devePararExterno: "sim" }]) {
    const m = mundo();
    const { diario } = diarioEm(m);
    await assertRejects(() => rodar(m, { diario, ...extra }), Error);
    assertEquals(m.eventos, []);
    diario.fechar();
  }
});

Deno.test("A3: frota cria disjuntor ligado ao relógio — queda de 40 s com 3 lojas em voo concorrentes (6+ erros 502) NÃO abre o disjuntor", async () => {
  const m = mundo({ relogio: relogioVirtual() });
  const { diario } = diarioEm(m);
  let janelaQuedaInicio = null;
  let erros502Injetados = 0;
  const lerRunOriginal = m.lerRun;
  m.lerRun = async (id) => {
    const t = m.relogio.agora();
    // depois que o canário já concluiu e as 3 lojas abriram, derruba a API por 40 s
    if (m.applies(C.ref).length >= 1 && m.posts.length >= 6) {
      janelaQuedaInicio ??= t;
      if (t < janelaQuedaInicio + 40_000) {
        erros502Injetados += 1;
        const e = new Error("HTTP 502: Bad Gateway");
        e.status = 502;
        throw e;
      }
    }
    return lerRunOriginal(id);
  };
  const r = await rodar(m, { diario, emVoo: 3 });
  assert(
    erros502Injetados >= 6,
    `esperava rajada de >= 6 erros 502 em 40 s, houve ${erros502Injetados}`,
  );
  assertEquals(r.estado, "PRONTA", JSON.stringify(r.parada));
  diario.fechar();
});

Deno.test("A4: aoConcluirLoja também é chamado para loja que entra em quarentena (não é pulado) e devePararExterno no canário para com CANARIO_PAROU", async () => {
  // 1) quarentena ligada: L2 para por causa local e segue; aoConcluirLoja recebe TODAS as 4 lojas
  const m = mundo();
  const { diario } = diarioEm(m);
  const politicaBase = lerPolitica();
  const politica = {
    ...politicaBase,
    quarentena: { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 },
  };
  const vistos = [];
  const r = await rodar(m, {
    diario,
    emVoo: 1,
    politica,
    atualizarLoja: async ({ loja }) =>
      loja.ref === L2.ref
        ? {
            estado: "PARADA",
            ref: loja.ref,
            motivo: "RUN_FALHOU",
            detalhe: "apply falhou",
            passo: { etapa: "aplicar" },
            passos: [],
          }
        : { estado: "PRONTA", ref: loja.ref, passos: [] },
    aoConcluirLoja: (ev) => {
      vistos.push({
        indice: ev.indice,
        ref: ev.loja.ref,
        estado: ev.loja.estado,
        quarentena: ev.parcial.quarentena?.map((q) => q.ref) ?? [],
      });
    },
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(
    vistos.map((v) => v.ref),
    [C.ref, L2.ref, L3.ref, L4.ref],
    "loja em quarentena não pode pular aoConcluirLoja",
  );
  assertEquals(vistos[1].quarentena, [L2.ref]);
  diario.fechar();

  // 2) devePararExterno já ativo durante o canário: canário recebe deveParar() === true e para
  const m2 = mundo();
  const d2 = diarioEm(m2);
  let canarioViuParar = false;
  const r2 = await rodar(m2, {
    diario: d2.diario,
    devePararExterno: () => true,
    atualizarLoja: async ({ loja, deveParar }) => {
      if (loja.ref === C.ref) {
        canarioViuParar = deveParar();
        return {
          estado: "PARADA",
          ref: loja.ref,
          motivo: "FROTA_PAROU",
          detalhe: "parada externa",
          passos: [],
        };
      }
      throw new Error("nenhuma outra loja deveria abrir");
    },
  });
  assertEquals(canarioViuParar, true);
  assertEquals(r2.estado, "CANARIO_PAROU");
  d2.diario.fechar();
});
