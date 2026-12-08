// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/**
 * O ALERTA AO DONO decide "a frota parou?" pela JANELA (existe `parada`), não só
 * pelo disjuntor (LOTE Q, Q4, correção da revisão de 02/12/2026).
 *
 * OS DOIS CASOS que a revisão provou de ponta a ponta, com a `atualizarFrota`
 * de VERDADE e o `gravarResumo`:
 *  - CASO 1: quarentena ligada; a loja 5 para (local) e fica em quarentena;
 *    depois a loja 7 LANÇA (estado ERRO). O ERRO não passa pelo disjuntor, a
 *    janela fecha com `disjuntorGeral` sem veredito de teto. O alerta não pode
 *    dizer "A frota não parou" nem esconder a loja 7;
 *  - CASO 2: o disjuntor abre por MESMO_ERRO (lojas A e B) e a loja C, já em
 *    voo, termina PARADA por motivo próprio (PRAZO) DEPOIS de a janela fechar:
 *    o alerta lista as três.
 * E as peças: toda `parada` entra em "O que parou"; sem disjuntor há frase
 * própria ("erro inesperado"); as lojas que falharam e não estão nas listas
 * entram pelo resumo (`lojas`), menos as que só pararam por ordem da janela
 * (FROTA_PAROU), as prontas, as não abertas, as fora do ar e as recusadas.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import { montarAlertaAoDono } from "../scripts/frota/orquestrador/alerta-ao-dono.mjs";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { atualizarFrota } from "../scripts/frota/orquestrador/frota.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import { gravarResumo } from "../scripts/frota/orquestrador/resumo.mjs";
import { CODIGO, codigoDaFrota } from "../scripts/frota/orquestrar-release.mjs";

const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const T0 = Date.parse("2026-12-02T12:00:00Z");
const TITULO = "## ATENÇÃO — precisa de você";
const RETOMADA = "gh workflow run frota.yml -f sha=abc";
const QUEBRA = String.fromCharCode(10);

const refDe = (i) => {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `lojasintetica${s}`.padEnd(20, "x").slice(0, 20);
};
const loja = (i, extra = {}) => ({
  ref: refDe(i),
  titulo: `Loja Sintetica ${i}`,
  estado: "PRONTA",
  motivo: null,
  detalhe: null,
  versao: "RELEASE",
  passos: [],
  ...extra,
});
const parada = (i, motivo, extra = {}) =>
  loja(i, {
    estado: "PARADA",
    motivo,
    detalhe: `detalhe-da-${i}`,
    versao: "ANTERIOR",
    ...extra,
  });
const entrada = (i, motivo = "RUN_FALHOU") => ({
  ref: refDe(i),
  estado: "PARADA",
  motivo,
  detalhe: `detalhe-da-${i}`,
  comandos: [`# conserto-${i}`],
});
const alerta = (e) => {
  const l = montarAlertaAoDono({ retomada: RETOMADA, ...e });
  return l === null ? null : l.join(QUEBRA);
};
const LIGADA = { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 };
const MESMO_ERRO = {
  aberto: true,
  causa: "MESMO_ERRO",
  motivo: "o mesmo erro em 2 lojas",
};
const INESPERADO =
  "**Por quê:** uma loja falhou de um jeito que a proteção automática não cobre (erro inesperado). Por segurança a frota parou.";

// ------------------------------------------------------------ as peças (unidade)

Deno.test("há `parada` e o disjuntor NÃO abriu (a loja que lançou): a janela fechou — o alerta lista a quarentena E a parada, e não diz que a frota não parou", () => {
  const t = alerta({
    disjuntorGeral: null,
    quarentena: [entrada(5)],
    parada: { ...entrada(7, "ERRO"), estado: "ERRO" },
    lojas: [
      parada(5, "RUN_FALHOU"),
      parada(7, "ERRO", { estado: "ERRO" }),
      loja(1),
      loja(2, { estado: "NAO_ABERTA", versao: "ANTERIOR" }),
    ],
  });
  assertStringIncludes(t, "2 lojas pararam");
  assertStringIncludes(t, refDe(5));
  assertStringIncludes(t, refDe(7));
  assertStringIncludes(t, INESPERADO);
  assertStringIncludes(
    t,
    "A frota parou de abrir lojas novas. 1 loja já tinha terminado com o app novo; 1 nem chegou a ser aberta e continua como estava.",
  );
  assert(!t.includes("A frota não parou"));
  assert(!t.includes("o problema é só dela"));
});

Deno.test("sem `parada` (a janela NÃO fechou) o texto continua o da quarentena: 'A frota não parou'", () => {
  const t = alerta({
    disjuntorGeral: null,
    quarentena: [entrada(5)],
    parada: null,
    lojas: [parada(5, "RUN_FALHOU"), loja(1), loja(2)],
  });
  assertStringIncludes(t, "A frota não parou");
  assertStringIncludes(t, "o problema é só dela");
  assert(!t.includes("erro inesperado"));
});

Deno.test("a causa NAO_CONSULTADO (o frota.mjs fechou sem consultar o disjuntor) usa a frase do erro inesperado e leva o detalhe técnico", () => {
  const t = alerta({
    disjuntorGeral: {
      aberto: true,
      causa: "NAO_CONSULTADO",
      motivo: "a loja parou com o estado ERRO, que a quarentena não cobre",
    },
    quarentena: [],
    parada: { ...entrada(7, "ERRO"), estado: "ERRO" },
    lojas: [parada(7, "ERRO", { estado: "ERRO" })],
  });
  assertStringIncludes(t, INESPERADO);
  assertStringIncludes(t, "que a quarentena não cobre");
});

Deno.test("falha SIMULTÂNEA: a loja C (em voo) terminou PARADA por motivo próprio depois do disjuntor — entra em 'O que parou', com a contagem certa", () => {
  const t = alerta({
    disjuntorGeral: MESMO_ERRO,
    quarentena: [entrada(1)],
    parada: entrada(2),
    lojas: [
      parada(1, "RUN_FALHOU"),
      parada(2, "RUN_FALHOU"),
      parada(3, "PRAZO"),
      loja(4),
      loja(5, { estado: "NAO_ABERTA", versao: "ANTERIOR" }),
    ],
  });
  assertStringIncludes(t, "3 lojas pararam");
  for (const i of [1, 2, 3]) assertStringIncludes(t, refDe(i));
  assertStringIncludes(t, "PRAZO");
  assertStringIncludes(
    t,
    "**Por quê:** o mesmo erro apareceu em 2 ou mais lojas.",
  );
});

Deno.test("do resumo `lojas` só entram as que FALHARAM: ficam de fora PRONTA, NAO_ABERTA, FORA_DO_AR, RECUSADA e quem só parou por ordem da janela (FROTA_PAROU)", () => {
  const t = alerta({
    disjuntorGeral: MESMO_ERRO,
    quarentena: [entrada(1)],
    parada: entrada(2),
    lojas: [
      parada(1, "RUN_FALHOU"),
      parada(2, "RUN_FALHOU"),
      loja(3),
      loja(4, { estado: "NAO_ABERTA", versao: "ANTERIOR" }),
      loja(5, { estado: "FORA_DO_AR", versao: "ANTERIOR" }),
      loja(6, { estado: "RECUSADA", versao: "ANTERIOR" }),
      parada(7, "FROTA_PAROU"),
      // estes SIM falharam
      parada(8, "ERRO", { estado: "ERRO" }),
      loja(9, { estado: "PAUSA_POS_CANARIO", motivo: "SEM_PROVA_DE_BOOT" }),
    ],
  });
  assertStringIncludes(t, "4 lojas pararam");
  for (const i of [1, 2, 8, 9]) assertStringIncludes(t, refDe(i));
  for (const i of [3, 4, 5, 6, 7])
    assert(
      !t.includes(`${refDe(i)}\``),
      `a loja ${i} não devia estar na lista`,
    );
  assertStringIncludes(t, "1 que estava em andamento parou");
});

Deno.test("a mesma loja nas três fontes (quarentena, parada e resumo) aparece UMA vez, e o corte de 10 vale para todas juntas", () => {
  const t = alerta({
    disjuntorGeral: MESMO_ERRO,
    quarentena: [entrada(1)],
    parada: entrada(1),
    lojas: [parada(1, "RUN_FALHOU")],
  });
  assertEquals(t.split(refDe(1)).length - 1, 1);
  const muitas = Array.from({ length: 13 }, (_, k) => parada(k + 1, "PRAZO"));
  const g = alerta({
    disjuntorGeral: MESMO_ERRO,
    quarentena: [],
    parada: null,
    lojas: muitas,
  });
  assertStringIncludes(g, "13 lojas pararam");
  assertStringIncludes(g, "… e mais 3");
});

Deno.test("a `parada` entra em 'O que parou' mesmo quando o resumo `lojas` não a traz (ou não existe)", () => {
  for (const lojas of [[], undefined, [loja(1)]]) {
    const t = alerta({
      disjuntorGeral: MESMO_ERRO,
      quarentena: [entrada(1)],
      parada: entrada(2),
      lojas,
    });
    assertStringIncludes(t, "2 lojas pararam");
    assertStringIncludes(t, refDe(2));
  }
});

Deno.test("CONTROLE: sem disjuntor aberto e sem quarentena não há alerta, mesmo com `parada` e lojas paradas no resumo (é o resumo de hoje)", () => {
  for (const e of [
    { parada: entrada(1), lojas: [parada(1, "RUN_FALHOU")] },
    {
      disjuntorGeral: null,
      quarentena: [],
      parada: entrada(1),
      lojas: [parada(1, "RUN_FALHOU")],
    },
    { disjuntorGeral: null, quarentena: null, parada: entrada(1), lojas: [] },
  ])
    assertEquals(montarAlertaAoDono(e), null, JSON.stringify(e));
});

Deno.test("a loja que CAUSOU a parada vem PRIMEIRO: com 10 lojas locais na quarentena e uma protegida parando a frota, a protegida está na lista e o corte de 10 corta as outras", () => {
  const t = alerta({
    disjuntorGeral: { aberto: true, causa: "PROTEGIDA", motivo: "protegida" },
    quarentena: Array.from({ length: 10 }, (_, k) => entrada(k + 1)),
    parada: entrada(99, "ERRO"),
    lojas: [],
  });
  assertStringIncludes(t, "11 lojas pararam");
  assertStringIncludes(t, refDe(99));
  assertStringIncludes(t, "… e mais 1");
  assert(
    !t.includes(`${refDe(10)}\``),
    "a décima da quarentena é a que cai no corte, não a da parada",
  );
});

Deno.test("a `parada` que JÁ está na quarentena também vai para o início da lista, sem aparecer duas vezes", () => {
  const t = alerta({
    disjuntorGeral: MESMO_ERRO,
    quarentena: Array.from({ length: 12 }, (_, k) => entrada(k + 1)),
    parada: entrada(12),
    lojas: [],
  });
  assertEquals(t.split(refDe(12)).length - 1, 1);
  assertStringIncludes(t, "12 lojas pararam");
  assertStringIncludes(t, "… e mais 2");
});

// ------------------------------------------------------------ ponta a ponta (frota de verdade + resumo)

function cenario({ n = 20, saidas = {}, emVoo = 1, politica }) {
  const lojas = Array.from({ length: n }, (_, i) => ({
    ref: refDe(i),
    projeto: `loja-sint-${i}`,
    nome: `Loja Sintetica ${i}`,
  }));
  const canais = {
    ramoDaRelease: "claude/release-teste",
    canais: Object.fromEntries(
      lojas.map((l, i) => [
        l.ref,
        {
          nome: l.nome,
          migrations: l.projeto,
          functions: l.projeto,
          functionsPublicaveis: ["criar-pagamento"],
          ...(i === 0 ? { canario: true } : {}),
        },
      ]),
    ),
  };
  const cadastro = {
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
  };
  const relogio = { agora: () => T0, dormir: async () => {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alerta-janela-"));
  const { diario } = abrirDiario({
    pasta: path.join(dir, "d"),
    sha: SHA,
    pid: 4242,
    host: "PC-TESTE",
    processoVivo: () => false,
    relogio,
    usuario: "teste",
  });
  const tick = async (k) => {
    for (let i = 0; i < k; i++) await new Promise((ok) => setTimeout(ok, 0));
  };
  const rodar = async () => {
    const resultado = await atualizarFrota({
      release: {
        sha: SHA,
        canais,
        contexto: {},
        functions: [],
        shaAnterior: BASE,
      },
      inventario: montarInventario({ cadastro, canais }),
      ensaiar: async () => ({
        codigo: 1,
        bloqueios: lojas.map((l) => ({
          alvo: `${l.nome} (${l.ref})`,
          motivo: "prontidao da loja",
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
      }),
      emVoo,
      deps: {},
      provaDeBoot: null,
      diario,
      api: async () => {
        throw new Error("sem API");
      },
      lerRun: async () => {
        throw new Error("sem lerRun");
      },
      relogio,
      atualizarLoja: async ({ loja: l, deveParar }) => {
        const s = saidas[l.ref];
        const r = typeof s === "function" ? await s({ deveParar, tick }) : s;
        return r ?? { estado: "PRONTA", ref: l.ref, passos: [] };
      },
      politica: politica ?? {
        ...lerPolitica(),
        quarentena: { ...LIGADA },
      },
    });
    diario.fechar();
    const pasta = path.join(dir, "saida");
    gravarResumo({ pasta, resultado, retomada: RETOMADA });
    const md = fs.readFileSync(path.join(pasta, "resumo.md"), "utf8");
    fs.rmSync(dir, { recursive: true, force: true });
    return { resultado, md };
  };
  return rodar();
}

const paradaDaLoja = (ref, motivo, etapa = "aplicar") => ({
  estado: "PARADA",
  ref,
  motivo,
  detalhe: `${motivo} em ${ref}`,
  passo: { etapa, consulta: "c", nota: "n" },
  evidencia: {},
  passos: [],
});

Deno.test("CASO 1 ponta a ponta: a loja 5 vai para a quarentena e a loja 7 LANÇA — a janela fecha e o resumo diz 2 lojas, que a frota parou, e não esconde a 7", async () => {
  const { resultado: r, md } = await cenario({
    saidas: {
      [refDe(5)]: paradaDaLoja(refDe(5), "RUN_FALHOU"),
      [refDe(7)]: () => {
        throw new Error("explodiu");
      },
    },
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.parada.ref, refDe(7));
  assertEquals(r.parada.estado, "ERRO");
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [refDe(5)],
  );
  assertEquals(codigoDaFrota(r, []), CODIGO.PARADA);
  const alertaDoMd = md.split("## Lojas")[0];
  assertEquals(md.split(QUEBRA).filter((l) => l.startsWith("## "))[0], TITULO);
  assertStringIncludes(alertaDoMd, "2 lojas pararam");
  assertStringIncludes(alertaDoMd, refDe(5));
  assertStringIncludes(alertaDoMd, refDe(7));
  assertStringIncludes(alertaDoMd, "A frota parou de abrir lojas novas.");
  assertStringIncludes(alertaDoMd, "erro inesperado");
  assert(
    !md.includes("A frota não parou"),
    "o texto de 'não parou' é falso aqui",
  );
  assertStringIncludes(alertaDoMd, "12 nem chegaram a ser abertas");
});

Deno.test("CASO 1 variante: a PRIMEIRA falha é a que lança (nada em quarentena ainda) com a quarentena ligada — o alerta existe e a loja aparece", async () => {
  const { resultado: r, md } = await cenario({
    saidas: {
      [refDe(3)]: () => {
        throw new Error("explodiu");
      },
    },
  });
  assertEquals(r.quarentena, []);
  assertEquals(r.parada.estado, "ERRO");
  assertEquals(md.split(QUEBRA).filter((l) => l.startsWith("## "))[0], TITULO);
  assertStringIncludes(md, "1 loja parou");
  assertStringIncludes(md, refDe(3));
  assertStringIncludes(md, "erro inesperado");
});

Deno.test("CASO 2 ponta a ponta: o disjuntor abre por MESMO_ERRO e a loja C, já em voo, termina PRAZO depois da janela — o resumo lista as três", async () => {
  const lentas = Object.fromEntries(
    Array.from({ length: 8 }, (_, k) => [
      refDe(4 + k),
      async ({ tick }) => {
        await tick(10);
        return undefined;
      },
    ]),
  );
  const { resultado: r, md } = await cenario({
    n: 12,
    emVoo: 3,
    saidas: {
      ...lentas,
      [refDe(1)]: async ({ tick }) => {
        await tick(1);
        return paradaDaLoja(refDe(1), "RUN_FALHOU");
      },
      [refDe(2)]: async ({ tick }) => {
        await tick(3);
        return paradaDaLoja(refDe(2), "RUN_FALHOU");
      },
      [refDe(3)]: async ({ tick, deveParar }) => {
        await tick(6);
        assert(deveParar(), "a janela já fechou");
        return paradaDaLoja(refDe(3), "PRAZO", "conferir");
      },
    },
  });
  assertEquals(r.disjuntorGeral.causa, "MESMO_ERRO");
  assertEquals(r.parada.ref, refDe(2));
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [refDe(1)],
  );
  const alertaDoMd = md.split("## Lojas")[0];
  assertStringIncludes(alertaDoMd, "3 lojas pararam");
  for (const i of [1, 2, 3]) assertStringIncludes(alertaDoMd, refDe(i));
  assertStringIncludes(alertaDoMd, "PRAZO");
});

Deno.test("código de saída: o 3 (disparo sem desfecho) também vence PRONTA + quarentena; sem pendente, PRONTA + quarentena é 1", () => {
  const incoerente = {
    estado: "PRONTA",
    lojas: [loja(1)],
    quarentena: [entrada(1)],
    disjuntorGeral: null,
  };
  assertEquals(codigoDaFrota(incoerente, [{ id: "x" }]), CODIGO.INCERTO);
  assertEquals(codigoDaFrota(incoerente, []), CODIGO.PARADA);
  assertEquals(
    codigoDaFrota({ ...incoerente, estado: "FROTA_DIVIDIDA" }, [{ id: "x" }]),
    CODIGO.INCERTO,
  );
});

Deno.test("resumo: com a causa NAO_CONSULTADO a seção de quarentena não diz que o disjuntor geral abriu (ele nem foi consultado); com disjuntor de verdade a frase antiga fica", async () => {
  const { resultado: r, md } = await cenario({
    saidas: {
      [refDe(5)]: paradaDaLoja(refDe(5), "RUN_FALHOU"),
      [refDe(7)]: () => {
        throw new Error("explodiu");
      },
    },
  });
  assertEquals(r.disjuntorGeral.causa, "NAO_CONSULTADO");
  const secao = md.split("## Lojas em quarentena")[1].split("###")[0];
  assertStringIncludes(
    secao,
    "parar de abrir lojas novas porque uma loja terminou com erro inesperado; o disjuntor geral não chegou a ser consultado",
  );
  assert(!secao.includes("até o disjuntor geral abrir"));
  // controle: o disjuntor aberto de verdade mantém a frase de sempre
  const quarentenaComDisjuntor = {
    ...r,
    disjuntorGeral: { aberto: true, causa: "MESMO_ERRO", motivo: "m" },
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alerta-janela-"));
  gravarResumo({
    pasta: dir,
    resultado: quarentenaComDisjuntor,
    retomada: RETOMADA,
  });
  const md2 = fs.readFileSync(path.join(dir, "resumo.md"), "utf8");
  fs.rmSync(dir, { recursive: true, force: true });
  assertStringIncludes(md2, "até o disjuntor geral abrir");
});
