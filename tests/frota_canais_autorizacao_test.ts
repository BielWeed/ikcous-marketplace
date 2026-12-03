// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/canais-de-backend.json — o que o orquestrador da frota vai
 * poder fazer SOZINHO (29/11/2026, tarefa 3 do PLANO-ORQUESTRADOR-BANCO-EM-
 * LOTE-29-11; decisões D-1 e D-2 do sócio em 26/11).
 *
 * Nada aqui dispara nada: são as marcas que o orquestrador vai LER, e a
 * validação que lerCanais faz delas ao carregar o arquivo.
 *
 * O QUE ESTES TESTES MEDEM:
 *  - `canario`: booleano; no máximo UM canal; no arquivo real é a IKCOUS
 *    (a loja de desenvolvimento recebe primeiro e sozinha, D-1);
 *  - `aplicarSozinho` por lote: booleano, padrão false (lote sem a marca NÃO
 *    aplica sozinho); recusado junto com `nuncaAplicar`; nenhum lote do
 *    arquivo real está marcado ainda (marcar é a tarefa 16, no PR da
 *    migration, com revisão Opus);
 *  - travaDeTextoDoLote: recusa SQL com DROP TABLE, DROP COLUMN (com ou sem a
 *    palavra COLUMN), DELETE, TRUNCATE, UPDATE (D-2) — e também DROP SCHEMA,
 *    CASCADE e troca de tipo de coluna, que apagam ou reescrevem dado do mesmo
 *    jeito; maiúscula, minúscula e quebra de linha no meio não escapam;
 *    falso positivo fora de comentário e literal (ON UPDATE, BEFORE UPDATE)
 *    também recusa: o caminho é o apply manual, como o D-2 manda; desde
 *    01/12/2026 ela só libera a LISTA DO QUE PODE PASSAR, e o que a trava
 *    antiga não via (texto montado no EXECUTE, função existente que apaga,
 *    RLS e política) RECUSA — os ataques e controles completos estão em
 *    tests/frota_trava_aditiva_test.ts;
 *  - lerCanais RECUSA a marca `aplicarSozinho` num lote cujo SQL a trava
 *    reprova, e num lote cuja versão não tem arquivo de migration;
 *  - Almeida, Brand Meliz e Space (lojas de teste, fora do caminho de
 *    atualização desde 16/10/2026) nunca entram como canal, PELO REF; uma
 *    cliente real com esses nomes no canal ("Almeida Modas") entra normal.
 *
 * Dados inventados (refs "aaaa…", "bbbb…"); o arquivo real só é LIDO.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  canarioDosCanais,
  lerCanais,
  loteAplicaSozinho,
  travaDeTextoDoLote,
} from "../scripts/frota/publicar-release.mjs";

const LOJA_A = "a".repeat(20);
const LOJA_B = "b".repeat(20);
const REF_IKCOUS = "cafkrminfnokvgjqtkle";
// as três lojas de teste (os refs da lista fixa; o nome delas não decide nada)
const REF_ALMEIDA = "cuemaffjmhkebhmghbap";
const REF_BRAND_MELIZ = "htblgvlosaihdgckokld";
const REF_SPACE = "bgwpxpcbffxazrxjduns";
const PROVA = "99a-conferir-algo-aplicado";
const ANTES = "99b-antes-algo-ausente";
const V1 = "20269990000000";
const V2 = "20269991000000";
// sem BEGIN/COMMIT (o apply abre a transação) e com RLS na tabela nova
const SQL_ADITIVO = `SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS public.coisa (id uuid PRIMARY KEY);
ALTER TABLE public.coisa ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
DROP FUNCTION IF EXISTS public.g(int);
CREATE FUNCTION public.g(x int) RETURNS int LANGUAGE sql AS $$ SELECT x $$;`;

/** lerCanais com o objeto num arquivo temporário e as migrations num mapa versão → sql. */
function canaisEmArquivo(objeto, migrations = {}) {
  const arquivo = Deno.makeTempFileSync({ suffix: ".json" });
  Deno.writeTextFileSync(arquivo, JSON.stringify(objeto));
  try {
    return lerCanais(arquivo, {
      lerSqlDaVersao: (versao) =>
        Object.hasOwn(migrations, versao)
          ? [{ arquivo: `${versao}_teste.sql`, sql: migrations[versao] }]
          : [],
    });
  } finally {
    Deno.removeSync(arquivo);
  }
}

const lote = (extra = {}) => ({
  consulta: PROVA,
  versoes: [V1],
  ausenciaConfirmadaPor: ANTES,
  ...extra,
});

// ------------------------------------------------------------------- canário

Deno.test("canario: o arquivo real tem a IKCOUS como ÚNICO canário", () => {
  const real = lerCanais();
  assertEquals(canarioDosCanais(real), REF_IKCOUS);
  const canarios = Object.entries(real.canais).filter(
    ([, c]) => c.canario === true,
  );
  assertEquals(
    canarios.map(([r]) => r),
    [REF_IKCOUS],
  );
  assertEquals(real.canais[REF_IKCOUS].nome, "IKCOUS");
});

Deno.test("canario: dois canários, ou canario que não é booleano, são recusados; nenhum canário = null", () => {
  assertThrows(
    () =>
      canaisEmArquivo({
        canais: {
          [LOJA_A]: { nome: "A", canario: true },
          [LOJA_B]: { nome: "B", canario: true },
        },
      }),
    Error,
    "um canário só",
  );
  assertThrows(
    () =>
      canaisEmArquivo({ canais: { [LOJA_A]: { nome: "A", canario: "sim" } } }),
    Error,
    "canario",
  );
  const sem = canaisEmArquivo({ canais: { [LOJA_A]: { nome: "A" } } });
  assertEquals(canarioDosCanais(sem), null);
  const com = canaisEmArquivo({
    canais: { [LOJA_A]: { nome: "A" }, [LOJA_B]: { nome: "B", canario: true } },
  });
  assertEquals(canarioDosCanais(com), LOJA_B);
});

// ---------------------------------------------------- lojas de teste: nunca

Deno.test("lojas de teste (Almeida, Brand Meliz, Space) nunca entram como canal: a decisão é pelo REF, com qualquer nome, limpo ou não", () => {
  for (const ref of [REF_ALMEIDA, REF_BRAND_MELIZ, REF_SPACE]) {
    for (const nome of ["Loja Limpa", "IKCOUS", "Almeida Store", ""]) {
      assertThrows(
        () => canaisEmArquivo({ canais: { [ref]: { nome } } }),
        Error,
        "loja de teste",
        `${ref} / ${nome}`,
      );
    }
  }
});

Deno.test("cliente real com Almeida, Brand Meliz ou Space no NOME é canal normal: o nome não barra o portão (lerCanais não lança)", () => {
  for (const nome of [
    "Almeida Store",
    "Almeida Modas",
    "ALMEIDA",
    "Brand Meliz",
    "brandmeliz",
    "Brand  Méliz",
    "Space Loja dos Kit",
    "Pet Space",
    "space",
    "Spacial Modas",
    "Almeidinha Kids",
    "IKCOUS",
    "Savy",
  ])
    assertEquals(
      Object.keys(canaisEmArquivo({ canais: { [LOJA_A]: { nome } } }).canais),
      [LOJA_A],
      nome,
    );
});

// ------------------------------------------------------------ aplicarSozinho

Deno.test("aplicarSozinho: padrão false; só `true` literal aplica sozinho; nenhum lote real está marcado ainda", () => {
  assertEquals(loteAplicaSozinho(lote()), false);
  assertEquals(loteAplicaSozinho(lote({ aplicarSozinho: false })), false);
  assertEquals(loteAplicaSozinho(lote({ aplicarSozinho: true })), true);
  assertEquals(loteAplicaSozinho(null), false);
  const real = lerCanais();
  assertEquals(
    real.provasDeObjetos.filter((p) => p.aplicarSozinho !== undefined).length,
    0,
    "marcar lote é a tarefa 16, no PR da migration",
  );
});

Deno.test("aplicarSozinho: precisa ser booleano e não convive com nuncaAplicar", () => {
  assertThrows(
    () =>
      canaisEmArquivo(
        { canais: {}, provasDeObjetos: [lote({ aplicarSozinho: "sim" })] },
        { [V1]: SQL_ADITIVO },
      ),
    Error,
    "booleano",
  );
  assertThrows(
    () =>
      canaisEmArquivo(
        {
          canais: {},
          provasDeObjetos: [
            {
              consulta: PROVA,
              versoes: [V1],
              nuncaAplicar: true,
              aplicarSozinho: true,
            },
          ],
        },
        { [V1]: SQL_ADITIVO },
      ),
    Error,
    "nuncaAplicar",
  );
});

Deno.test("aplicarSozinho: lote ADITIVO marcado carrega (controle); lote com DELETE/UPDATE marcado é RECUSADO pelo nome do arquivo e do termo", () => {
  const ok = canaisEmArquivo(
    {
      canais: {},
      provasDeObjetos: [lote({ versoes: [V1, V2], aplicarSozinho: true })],
    },
    { [V1]: SQL_ADITIVO, [V2]: SQL_ADITIVO },
  );
  assertEquals(loteAplicaSozinho(ok.provasDeObjetos[0]), true);
  let erro = null;
  try {
    canaisEmArquivo(
      {
        canais: {},
        provasDeObjetos: [lote({ versoes: [V1, V2], aplicarSozinho: true })],
      },
      {
        [V1]: SQL_ADITIVO,
        [V2]: "BEGIN;\nUPDATE public.coisa SET x = 1;\nCOMMIT;",
      },
    );
  } catch (e) {
    erro = e;
  }
  assert(erro, "a marca num lote com UPDATE não foi recusada");
  assertStringIncludes(erro.message, `${V2}_teste.sql`);
  assertStringIncludes(erro.message, "UPDATE");
  assertStringIncludes(erro.message, PROVA);
});

Deno.test("aplicarSozinho: versão SEM arquivo de migration (ou com dois) é recusada; lote sem a marca nem lê o SQL", () => {
  assertThrows(
    () =>
      canaisEmArquivo(
        { canais: {}, provasDeObjetos: [lote({ aplicarSozinho: true })] },
        {},
      ),
    Error,
    "sem arquivo",
  );
  const arquivo = Deno.makeTempFileSync({ suffix: ".json" });
  Deno.writeTextFileSync(
    arquivo,
    JSON.stringify({
      canais: {},
      provasDeObjetos: [lote({ aplicarSozinho: true })],
    }),
  );
  try {
    assertThrows(
      () =>
        lerCanais(arquivo, {
          lerSqlDaVersao: () => [
            { arquivo: `${V1}_a.sql`, sql: SQL_ADITIVO },
            { arquivo: `${V1}_b.sql`, sql: SQL_ADITIVO },
          ],
        }),
      Error,
      "mais de um arquivo",
    );
  } finally {
    Deno.removeSync(arquivo);
  }
  // aplicarSozinho: false é o padrão escrito: também não lê SQL nem exige arquivo
  assertEquals(
    canaisEmArquivo(
      { canais: {}, provasDeObjetos: [lote({ aplicarSozinho: false })] },
      {},
    ).provasDeObjetos[0].aplicarSozinho,
    false,
  );
  let leu = false;
  const c = lerCanais(undefined, {
    lerSqlDaVersao: () => {
      leu = true;
      return [];
    },
  });
  assert(c.provasDeObjetos.length > 0);
  assertEquals(leu, false, "lote sem aplicarSozinho não pode depender do SQL");
});

// ------------------------------------------------------- travaDeTextoDoLote

const trava = (sql) => travaDeTextoDoLote([{ arquivo: "x.sql", sql }]);

Deno.test("travaDeTextoDoLote: SQL aditivo passa (controle)", () => {
  assertEquals(trava(SQL_ADITIVO), { ok: true, achados: [] });
  assertEquals(travaDeTextoDoLote([]), { ok: true, achados: [] });
});

Deno.test("travaDeTextoDoLote: cada termo do D-2 recusa, com o termo, o arquivo e a linha", () => {
  const casos = [
    ["DROP TABLE public.coisa;", "DROP TABLE"],
    ["ALTER TABLE public.coisa DROP COLUMN x;", "DROP COLUMN"],
    ["DELETE FROM public.coisa;", "DELETE"],
    ["TRUNCATE public.coisa;", "TRUNCATE"],
    ["UPDATE public.coisa SET x = 1;", "UPDATE"],
  ];
  for (const [sql, termo] of casos) {
    const r = travaDeTextoDoLote([
      {
        arquivo: "20269990000000_x.sql",
        sql: `SET LOCAL lock_timeout = '5s';\n${sql}\nSET LOCAL statement_timeout = '60s';`,
      },
    ]);
    assertEquals(r.ok, false, sql);
    // um achado só: DROP COLUMN casa duas regras na mesma linha e sai uma vez
    assertEquals(r.achados.length, 1, JSON.stringify(r.achados));
    assertEquals(r.achados[0], {
      arquivo: "20269990000000_x.sql",
      termo,
      linha: 2,
    });
  }
});

Deno.test("travaDeTextoDoLote: caixa, espaço e quebra de linha no meio do termo não escapam", () => {
  for (const sql of [
    "drop table public.coisa;",
    "Drop\n  Table public.coisa;",
    "alter table t drop\tcolumn x;",
    "delete from t;",
    "update t set x = 1;",
    "truncate\nt;",
  ])
    assertEquals(trava(sql).ok, false, sql);
});

Deno.test("travaDeTextoDoLote: as formas que apagam ou reescrevem dado SEM a palavra exata também recusam", () => {
  for (const [sql, termo] of [
    // o Postgres aceita DROP sem COLUMN dentro do ALTER TABLE
    ["ALTER TABLE public.coisa DROP x;", "DROP COLUMN"],
    ["ALTER TABLE public.coisa\n  DROP IF EXISTS x;", "DROP COLUMN"],
    ["DROP SCHEMA velho;", "DROP SCHEMA"],
    ["DROP TYPE public.t CASCADE;", "CASCADE"],
    [
      "ALTER TABLE t ALTER COLUMN x TYPE bigint USING x::bigint;",
      "TIPO DE COLUNA",
    ],
    ["ALTER TABLE t ALTER x SET DATA TYPE text;", "TIPO DE COLUNA"],
  ]) {
    const r = trava(sql);
    assertEquals(r.ok, false, sql);
    assert(
      r.achados.some((a) => a.termo === termo),
      `${sql} → ${JSON.stringify(r.achados)}`,
    );
  }
  // a linha é a do DROP, não a do ALTER TABLE que começou o comando
  assertEquals(
    trava(
      "CREATE INDEX i ON public.t (a);\nALTER TABLE public.coisa\n  DROP IF EXISTS x;",
    ).achados,
    [{ arquivo: "x.sql", termo: "DROP COLUMN", linha: 3 }],
  );
  // o que o ALTER TABLE derruba e não é linha também recusa desde 01/12: a
  // chave única que segura o pagamento em dobro é uma CONSTRAINT
  for (const sql of [
    "ALTER TABLE t DROP CONSTRAINT c;",
    "ALTER TABLE t ALTER COLUMN x DROP DEFAULT;",
    "ALTER TABLE t ALTER COLUMN x DROP NOT NULL;",
  ])
    assertEquals(trava(sql).ok, false, sql);
  // controle: ADD COLUMN passa
  assertEquals(trava("ALTER TABLE t ADD COLUMN x int;"), {
    ok: true,
    achados: [],
  });
});

Deno.test("travaDeTextoDoLote: falso positivo (BEFORE UPDATE, palavra dentro de outra) — o termo inteiro recusa fora de comentário e literal, pedaço de palavra não", () => {
  // comentário não é comando (desde 01/12): a palavra ali não recusa
  assertEquals(
    trava("-- antes daqui um DELETE apagava tudo\nCREATE INDEX i ON a (id);"),
    { ok: true, achados: [] },
  );
  assertEquals(
    trava(
      "CREATE TRIGGER t BEFORE UPDATE ON x FOR EACH ROW EXECUTE FUNCTION f();",
    ).ok,
    false,
  );
  // pedaço de identificador não é o termo
  for (const sql of [
    "CREATE TABLE t (updated_at timestamptz, deleted boolean);\nALTER TABLE t ENABLE ROW LEVEL SECURITY;",
    "CREATE INDEX i ON t (atualizar_updatecount);",
    "CREATE FUNCTION public.on_delete_x() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;",
  ])
    assertEquals(trava(sql), { ok: true, achados: [] }, sql);
});

Deno.test("travaDeTextoDoLote: o que a trava antiga NÃO via (texto montado no EXECUTE, função existente que apaga, RLS e política) RECUSA — e os dois comentários dizem isso", () => {
  for (const sql of [
    "DO $$ BEGIN EXECUTE 'DEL' || 'ETE FROM public.coisa'; END $$;",
    "SELECT public.limpar_tudo();",
    "CALL public.limpar_tudo();",
    "DROP POLICY IF EXISTS so_o_dono ON public.coisa;",
    "ALTER TABLE public.coisa DISABLE ROW LEVEL SECURITY;",
    "GRANT ALL ON public.coisa TO anon;",
  ])
    assertEquals(trava(sql).ok, false, sql);
  // o cadastro diz, em ASCII como os outros, o que ela libera, o que recusa
  // e o que fica com a revisão Opus
  const c = String(
    JSON.parse(
      Deno.readTextFileSync(
        new URL("../scripts/frota/canais-de-backend.json", import.meta.url),
      ),
    )._comentarioAplicarSozinho,
  );
  assert(/^[\x20-\x7e]*$/.test(c), "o _comentarioAplicarSozinho e ASCII");
  for (const trecho of [
    "LISTA DO QUE PODE PASSAR",
    "comentario",
    "literal",
    "EXECUTE",
    "SELECT f()",
    "DROP POLICY",
    "DISABLE ROW LEVEL SECURITY",
    "GRANT para anon ou PUBLIC",
    "corpo de funcao",
    "revisao Opus",
  ])
    assertStringIncludes(c, trecho);
  // e o comentário da trava no código diz o mesmo
  const fonte = Deno.readTextFileSync(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url),
  );
  const doc = fonte.slice(
    fonte.indexOf("A trava de texto do apply automático"),
    fonte.indexOf("export const TERMOS_DA_TRAVA"),
  );
  for (const trecho of [
    "LISTA DO QUE PODE PASSAR",
    "NORMALIZA",
    "EXECUTE",
    "SELECT f()",
    "DROP POLICY",
    "DISABLE e NO",
    "GRANT para anon ou PUBLIC",
    "NÃO julga",
    "CORPO de função",
    "revisão Opus",
  ])
    assertStringIncludes(doc, trecho);
});
