// @ts-nocheck
/**
 * scripts/frota/nivel-exigido.mjs — o nível de banco que esta versão do código exige (lote Q, Q7).
 *
 * O QUE ESTES TESTES MEDEM (cada um cai se a guarda correspondente for tirada):
 *  - O JSON commitado (src/hospedagem/nivel-exigido.json) é o cálculo sobre o supabase/migrations REAL: é a guarda
 *    de "entrou migration nova e eu esqueci de rodar --escrever";
 *  - o que NÃO conta: rollback, _arquivadas, versões de politica.json migrationsForaDaRelease (texto ou objeto);
 *  - o MAIOR é numérico: versão de 13 dígitos convive com a de 14 e o texto "9…" não vence o "1…";
 *  - zeros à esquerda, nome fora do padrão (ignorado, como o portão em publicar-release.mjs) e entrada inválida;
 *  - pasta sem nada que conte LANÇA (nunca nível 0 silencioso), em todos os modos do comando, sem gravar;
 *  - --conferir: em dia sai 0; migration nova sem atualizar o JSON, JSON adiantado, ausente, ilegível ou com
 *    "nivel" torto saem 1 (é o que um passo de CI usaria); --escrever é idempotente e o que ele grava passa no --conferir;
 *  - uso errado sai 2.
 * Dependências do comando são dublês (nenhum disco além da leitura do repo real nos testes que o declaram); nada de rede/banco.
 */
import {
  assert,
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  RE_MIGRATION,
  atualizarEspelho,
  calcularNivelExigido,
  conferirNivel,
  dependenciasReais,
  executar,
  lerNivelDoEspelho,
  lerNivelDoJson,
  main,
  serializarNivel,
} from "../scripts/frota/nivel-exigido.mjs";
import { migrationsDaRelease } from "../scripts/frota/publicar-release.mjs";

const M_ALTA = "20269999000000";
const REAIS = ["20261600000000_a.sql", "20261690000000_b.sql"];

/** O espelho TS no formato que os testes do porteiro exigem: uma linha `export const NIVEL_EXIGIDO = <14 dígitos>;`. */
function espelhoCom(nivel, fim = "\n") {
  return [
    "// comentário que --escrever NÃO pode tocar (cita NIVEL_EXIGIDO sem ser a declaração)",
    `export const NIVEL_EXIGIDO = ${nivel};`,
    "",
  ].join(fim);
}

/** Dublê das dependências do comando: o "disco" é um objeto em memória. */
function disco({
  arquivos = REAIS,
  politica = {},
  json = null,
  espelho = espelhoCom(20261690000000),
} = {}) {
  const estado = { json, escritas: [], espelho, escritasEspelho: [] };
  return {
    estado,
    deps: {
      listarMigrations: () => arquivos,
      lerPolitica: () => politica,
      lerJson: () => estado.json,
      escreverJson: (t) => {
        estado.escritas.push(t);
        estado.json = t;
      },
      lerEspelho: () => estado.espelho,
      escreverEspelho: (t) => {
        estado.escritasEspelho.push(t);
        estado.espelho = t;
      },
    },
  };
}

// ---------------------------------------------------------------- o repo real

Deno.test("o JSON commitado é o cálculo sobre o supabase/migrations real (guarda de 'esqueci de atualizar')", () => {
  const reais = dependenciasReais();
  const calculado = calcularNivelExigido({
    arquivos: reais.listarMigrations(),
    foraDaRelease: reais.lerPolitica().migrationsForaDaRelease,
  });
  const texto = reais.lerJson();
  assert(texto !== null, "src/hospedagem/nivel-exigido.json não existe");
  assertEquals(lerNivelDoJson(texto), calculado);
  // o formato do arquivo é o que --escrever grava (mexer à mão no formato também derruba)
  assertEquals(texto, serializarNivel(calculado));
  // o ESPELHO TS commitado também é o cálculo, e no formato que --escrever grava (L6-32)
  const espelho = reais.lerEspelho();
  assert(espelho !== null, "src/hospedagem/nivel-exigido.ts não existe");
  assertEquals(lerNivelDoEspelho(espelho), calculado);
  assertEquals(atualizarEspelho(espelho, calculado), espelho);
});

Deno.test("o repo real: a régua é a do portão (migrationsDaRelease) e o nível é um número de 14 dígitos", () => {
  const reais = dependenciasReais();
  const politica = reais.lerPolitica();
  const arquivos = reais.listarMigrations();
  const doPortao = migrationsDaRelease(arquivos, politica);
  assert(
    doPortao.length > 100,
    "o repo real deveria ter centenas de migrations",
  );
  const maior = doPortao.map(BigInt).reduce((a, b) => (b > a ? b : a));
  assertEquals(
    calcularNivelExigido({
      arquivos,
      foraDaRelease: politica.migrationsForaDaRelease,
    }),
    Number(maior),
  );
  assert(/^\d{14}$/.test(String(Number(maior))));
});

Deno.test("o repo real: as exclusões existem de verdade (há rollback, _arquivadas e fora-da-release a excluir)", () => {
  const reais = dependenciasReais();
  const todos = reais.listarMigrations();
  const politica = reais.lerPolitica();
  assert(
    todos.some((n) => n.startsWith("rollback-manual")),
    "esperava rollbacks no repo",
  );
  assert(politica.migrationsForaDaRelease.length > 0);
  // listarMigrations só devolve arquivos: a pasta _arquivadas nem entra
  assert(!todos.includes("_arquivadas"));
});

Deno.test("CLI de verdade (node) sobre o repo real: --conferir sai 0", async () => {
  const r = await new Deno.Command("node", {
    args: ["scripts/frota/nivel-exigido.mjs", "--conferir"],
    cwd: new URL("..", import.meta.url).pathname.replace(
      /^\/([A-Za-z]:)/,
      "$1",
    ),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const saida =
    new TextDecoder().decode(r.stdout) + new TextDecoder().decode(r.stderr);
  assertEquals(r.code, 0, saida);
  assert(saida.includes("em dia"), saida);
});

// ---------------------------------------------------------------- o que conta

Deno.test("o maior número de migration que conta", () => {
  assertEquals(
    calcularNivelExigido({
      arquivos: [
        "20261600000000_a.sql",
        "20261690000000_b.sql",
        "20261650000000_c.sql",
      ],
      foraDaRelease: [],
    }),
    20261690000000,
  );
});

Deno.test("rollback não conta, mesmo com número maior que o de qualquer migration", () => {
  const arquivos = [
    ...REAIS,
    `rollback-manual-${M_ALTA}_x.sql`,
    `rollback-manual-destrutivo-${M_ALTA}_x.sql`,
  ];
  assertEquals(
    calcularNivelExigido({ arquivos, foraDaRelease: [] }),
    20261690000000,
  );
});

Deno.test("_arquivadas não conta: nem a pasta, nem um caminho que desça nela", () => {
  const arquivos = [
    ...REAIS,
    "_arquivadas",
    `_arquivadas/${M_ALTA}_velha.sql`,
    `supabase/migrations/_arquivadas/${M_ALTA}_velha.sql`,
  ];
  assertEquals(
    calcularNivelExigido({ arquivos, foraDaRelease: [] }),
    20261690000000,
  );
});

Deno.test("migrationsForaDaRelease não conta, em texto ou no objeto de politica.json", () => {
  const arquivos = [...REAIS, `${M_ALTA}_fora.sql`];
  assertEquals(
    calcularNivelExigido({ arquivos, foraDaRelease: [M_ALTA] }),
    20261690000000,
  );
  assertEquals(
    calcularNivelExigido({
      arquivos,
      foraDaRelease: [{ versao: M_ALTA, motivo: "x", conferencia: "y" }],
    }),
    20261690000000,
  );
  // sem a exclusão, ela conta (o teste acima não passa por acaso)
  assertEquals(
    calcularNivelExigido({ arquivos, foraDaRelease: [] }),
    Number(M_ALTA),
  );
  assertEquals(calcularNivelExigido({ arquivos }), Number(M_ALTA));
});

Deno.test("fora-da-release exclui só a versão listada: a de cima continua valendo", () => {
  const arquivos = [...REAIS, "20261695000000_c.sql"];
  assertEquals(
    calcularNivelExigido({ arquivos, foraDaRelease: ["20261690000000"] }),
    20261695000000,
  );
});

Deno.test("o maior é NUMÉRICO: 13 dígitos convivem com 14 e 'maior no texto' não vence", () => {
  // no texto, "9999999999999" > "20261600000000"; no número, é 100x menor
  assertEquals(
    calcularNivelExigido({
      arquivos: ["9999999999999_x.sql", "20261600000000_a.sql"],
      foraDaRelease: [],
    }),
    20261600000000,
  );
  assertEquals(
    calcularNivelExigido({
      arquivos: ["20261600000000_a.sql", "9999999999999_x.sql"],
      foraDaRelease: [],
    }),
    20261600000000,
  );
  // só 13 dígitos (como as 2026110000000_* do repo): conta
  assertEquals(
    calcularNivelExigido({
      arquivos: ["2026110000100_c.sql", "2026110000000_o.sql"],
      foraDaRelease: [],
    }),
    2026110000100,
  );
});

Deno.test("zeros à esquerda valem pelo número, não pelo texto", () => {
  assertEquals(
    calcularNivelExigido({
      arquivos: ["00000000000007_x.sql"],
      foraDaRelease: [],
    }),
    7,
  );
  assertEquals(
    calcularNivelExigido({
      arquivos: [
        "00000000000007_x.sql",
        "00000000000010_y.sql",
        "00000000000009_z.sql",
      ],
      foraDaRelease: [],
    }),
    10,
  );
});

Deno.test("nome fora do padrão é IGNORADO (a régua do portão), nunca vira nível", () => {
  const lixo = [
    "README.md",
    ".gitkeep",
    `${M_ALTA}.sql`, // sem _nome
    `${M_ALTA}_x.sql.bak`,
    `${M_ALTA}_x.SQL`,
    `${M_ALTA}_x.txt`,
    "202699990000000_x.sql", // 15 dígitos
    "202699990000_x.sql", // 12 dígitos
    `v${M_ALTA}_x.sql`,
    `${M_ALTA}-x.sql`,
    `${M_ALTA}_a/b.sql`,
  ];
  assertEquals(
    calcularNivelExigido({ arquivos: [...REAIS, ...lixo], foraDaRelease: [] }),
    20261690000000,
  );
  // e o portão concorda, nome a nome, com o que este arquivo ignora
  for (const nome of lixo) {
    assertEquals(RE_MIGRATION.exec(nome), null, nome);
    assertEquals(
      migrationsDaRelease([nome], { migrationsForaDaRelease: [] }),
      [],
      nome,
    );
  }
});

Deno.test("a régua é a MESMA do portão: mesmo conjunto de nomes aceitos", () => {
  const nomes = [
    ...REAIS,
    "2026110000000_a.sql",
    "rollback-manual-20261600000000_a.sql",
    "_arquivadas",
    "x.sql",
    "20261700000000_ok.sql",
  ];
  const doPortao = migrationsDaRelease(nomes, { migrationsForaDaRelease: [] });
  const meus = nomes
    .filter((n) => RE_MIGRATION.test(n))
    .map((n) => RE_MIGRATION.exec(n)[1]);
  assertEquals([...new Set(meus)].sort(), doPortao);
});

// ---------------------------------------------------------------- erros claros

Deno.test("pasta vazia LANÇA com mensagem clara (nunca nível 0)", () => {
  assertThrows(
    () => calcularNivelExigido({ arquivos: [], foraDaRelease: [] }),
    Error,
    "nenhuma migration conta",
  );
});

Deno.test("só rollback, só _arquivadas ou tudo fora-da-release também lançam", () => {
  assertThrows(
    () =>
      calcularNivelExigido({
        arquivos: [`rollback-manual-${M_ALTA}_x.sql`, "_arquivadas"],
        foraDaRelease: [],
      }),
    Error,
    "nenhuma migration conta",
  );
  assertThrows(
    () =>
      calcularNivelExigido({
        arquivos: [`_arquivadas/${M_ALTA}_x.sql`],
        foraDaRelease: [],
      }),
    Error,
    "nenhuma migration conta",
  );
  assertThrows(
    () =>
      calcularNivelExigido({
        arquivos: [`${M_ALTA}_x.sql`],
        foraDaRelease: [M_ALTA],
      }),
    Error,
    "nenhuma migration conta",
  );
});

Deno.test("versão 0 (00000000000000_x.sql) não é nível: lança", () => {
  assertThrows(
    () =>
      calcularNivelExigido({
        arquivos: ["00000000000000_x.sql"],
        foraDaRelease: [],
      }),
    Error,
    "maior que 0",
  );
});

Deno.test("entrada torta lança: arquivos que não é lista, foraDaRelease que não é lista ou com versão ilegível", () => {
  assertThrows(
    () => calcularNivelExigido({ arquivos: "x.sql", foraDaRelease: [] }),
    Error,
    "lista",
  );
  assertThrows(() => calcularNivelExigido(), Error, "lista");
  assertThrows(
    () =>
      calcularNivelExigido({
        arquivos: REAIS,
        foraDaRelease: "20261690000000",
      }),
    Error,
    "lista",
  );
  assertThrows(
    () => calcularNivelExigido({ arquivos: REAIS, foraDaRelease: ["abc"] }),
    Error,
    "versão inválida",
  );
  assertThrows(
    () => calcularNivelExigido({ arquivos: REAIS, foraDaRelease: [{}] }),
    Error,
    "versão inválida",
  );
  assertThrows(
    () => calcularNivelExigido({ arquivos: REAIS, foraDaRelease: [null] }),
    Error,
    "versão inválida",
  );
});

Deno.test("itens que não são texto na lista de arquivos são ignorados, sem derrubar", () => {
  assertEquals(
    calcularNivelExigido({
      arquivos: [null, 5, undefined, ...REAIS],
      foraDaRelease: [],
    }),
    20261690000000,
  );
});

// ---------------------------------------------------------------- o formato do JSON

Deno.test("serializarNivel: formato do biome, curto, e lerNivelDoJson devolve o mesmo número", () => {
  const t = serializarNivel(20261693000000);
  assertEquals(t, '{\n  "nivel": 20261693000000\n}\n');
  assertEquals(lerNivelDoJson(t), 20261693000000);
  assert(new TextEncoder().encode(t).length <= 40);
  assertThrows(() => serializarNivel(0), Error, "inválido");
  assertThrows(() => serializarNivel(-5), Error, "inválido");
  assertThrows(() => serializarNivel(1.5), Error, "inválido");
  assertThrows(() => serializarNivel("20261693000000"), Error, "inválido");
  assertThrows(() => serializarNivel(Number.NaN), Error, "inválido");
});

Deno.test("lerNivelDoJson recusa o que não é { nivel: inteiro > 0 }", () => {
  for (const ruim of [
    "",
    "{",
    "null",
    "[]",
    "5",
    '{"nivel":"20261693000000"}',
    '{"nivel":0}',
    '{"nivel":-1}',
    '{"nivel":1.5}',
    "{}",
    '{"nivel":null}',
  ]) {
    assertThrows(() => lerNivelDoJson(ruim), Error, undefined, ruim);
  }
  // chaves a mais são toleradas (o que vale é o nivel)
  assertEquals(lerNivelDoJson('{"nivel":7,"x":1}'), 7);
});

Deno.test("conferirNivel: em dia, adiantado, atrasado, ausente e ilegível", () => {
  assertEquals(
    conferirNivel({ calculado: 5, texto: serializarNivel(5) }).ok,
    true,
  );
  const velho = conferirNivel({ calculado: 6, texto: serializarNivel(5) });
  assertEquals(velho.ok, false);
  assertEquals(velho.gravado, 5);
  assertEquals(
    conferirNivel({ calculado: 5, texto: serializarNivel(6) }).ok,
    false,
  );
  assertEquals(conferirNivel({ calculado: 5, texto: null }).ok, false);
  assertEquals(conferirNivel({ calculado: 5, texto: "{" }).ok, false);
});

// ---------------------------------------------------------------- o comando

Deno.test("sem flag: imprime o número e não grava nada", () => {
  const { deps, estado } = disco();
  const r = executar([], deps);
  assertEquals(r, { codigo: 0, saida: ["20261690000000"], erros: [] });
  assertEquals(estado.escritas, []);
});

Deno.test("--conferir em dia sai 0", () => {
  const { deps } = disco({ json: serializarNivel(20261690000000) });
  const r = executar(["--conferir"], deps);
  assertEquals(r.codigo, 0);
  assert(r.saida[0].includes("em dia"));
});

Deno.test("--conferir FALHA quando uma migration nova entra sem atualizar o JSON (o caso que o CI vai pegar)", () => {
  const { deps, estado } = disco({ json: serializarNivel(20261690000000) });
  const comNova = {
    ...deps,
    listarMigrations: () => [...REAIS, "20261700000000_nova.sql"],
  };
  const r = executar(["--conferir"], comNova);
  assertEquals(r.codigo, 1);
  assert(r.erros.join("\n").includes("DESATUALIZADO"));
  assert(
    r.erros.join("\n").includes("--escrever"),
    "a saída precisa dizer como consertar",
  );
  assertEquals(estado.escritas, [], "--conferir nunca grava");
});

Deno.test("--conferir FALHA com o JSON adiantado (migration movida para _arquivadas/fora da release)", () => {
  const { deps } = disco({ json: serializarNivel(20269999000000) });
  assertEquals(executar(["--conferir"], deps).codigo, 1);
});

Deno.test("--conferir FALHA com JSON ausente, ilegível ou com nivel torto", () => {
  for (const json of [
    null,
    "{",
    "",
    '{"nivel":"20261690000000"}',
    '{"nivel":0}',
    "[]",
  ]) {
    const { deps } = disco({ json });
    const r = executar(["--conferir"], deps);
    assertEquals(r.codigo, 1, String(json));
    assert(r.erros.length > 0);
  }
});

Deno.test("--conferir com falha de leitura do JSON (não só ausente) sai 1 com a causa", () => {
  const { deps } = disco();
  const r = executar(["--conferir"], {
    ...deps,
    lerJson: () => {
      throw new Error("EACCES");
    },
  });
  assertEquals(r.codigo, 1);
  assert(r.erros.join("\n").includes("EACCES"));
});

Deno.test("--escrever grava o texto exato e o que gravou passa no --conferir", () => {
  const { deps, estado } = disco();
  const r = executar(["--escrever"], deps);
  assertEquals(r.codigo, 0);
  assertEquals(estado.escritas, ['{\n  "nivel": 20261690000000\n}\n']);
  assertEquals(executar(["--conferir"], deps).codigo, 0);
});

Deno.test("--escrever é idempotente: rodar duas vezes deixa o mesmo arquivo", () => {
  const { deps, estado } = disco();
  executar(["--escrever"], deps);
  const primeiro = estado.json;
  executar(["--escrever"], deps);
  assertEquals(estado.json, primeiro);
});

Deno.test("--escrever conserta um JSON velho", () => {
  const { deps, estado } = disco({ json: serializarNivel(1) });
  assertEquals(executar(["--conferir"], deps).codigo, 1);
  assertEquals(executar(["--escrever"], deps).codigo, 0);
  assertEquals(lerNivelDoJson(estado.json), 20261690000000);
});

Deno.test("pasta vazia: nenhum modo devolve 0 nem grava (sai 1 com mensagem)", () => {
  for (const modo of [[], ["--escrever"], ["--conferir"]]) {
    const { deps, estado } = disco({ arquivos: [], json: serializarNivel(5) });
    const r = executar(modo, deps);
    assertEquals(r.codigo, 1, modo.join(" "));
    assert(r.erros.join("\n").includes("nenhuma migration conta"));
    assertEquals(r.saida, []);
    assertEquals(estado.escritas, []);
  }
});

Deno.test("politica.json ilegível: sai 1 e não grava (nunca calcula sem a lista de exclusões)", () => {
  const { deps, estado } = disco();
  const r = executar(["--escrever"], {
    ...deps,
    lerPolitica: () => {
      throw new Error("politica.json ausente");
    },
  });
  assertEquals(r.codigo, 1);
  assertEquals(estado.escritas, []);
});

Deno.test("o comando aplica migrationsForaDaRelease da política", () => {
  const { deps } = disco({
    arquivos: [...REAIS, `${M_ALTA}_fora.sql`],
    politica: {
      migrationsForaDaRelease: [
        { versao: M_ALTA, motivo: "m", conferencia: "c" },
      ],
    },
  });
  assertEquals(executar([], deps).saida, ["20261690000000"]);
});

Deno.test("uso errado sai 2 e não grava", () => {
  for (const argv of [
    ["--nada"],
    ["--escrever", "--conferir"],
    ["x"],
    ["--conferir", "--outra"],
  ]) {
    const { deps, estado } = disco();
    const r = executar(argv, deps);
    assertEquals(r.codigo, 2, argv.join(" "));
    assertEquals(estado.escritas, []);
  }
});

Deno.test("main devolve o código do comando (exceção inesperada vira 1)", () => {
  const { deps } = disco({ json: serializarNivel(20261690000000) });
  assertEquals(main(["--conferir"], deps), 0);
  assertEquals(
    main([], {
      listarMigrations: () => {
        throw new Error("disco quebrou");
      },
      lerPolitica: () => ({}),
    }),
    1,
  );
});

// ---------------------------------------------------------------- o espelho TS (L6-32)

Deno.test("lerNivelDoEspelho lê a declaração; recusa ausente, duplicada, com menos de 14 dígitos ou torta", () => {
  assertEquals(lerNivelDoEspelho(espelhoCom(20261690000000)), 20261690000000);
  assertEquals(
    lerNivelDoEspelho(espelhoCom(20261690000000, "\r\n")),
    20261690000000,
  );
  for (const ruim of [
    "",
    "// nada",
    "export const NIVEL_EXIGIDO = 2026169000000;\n", // 13 dígitos: o teste do porteiro exige 14
    "export const NIVEL_EXIGIDO = 20261690000000\n", // sem ;
    "const NIVEL_EXIGIDO = 20261690000000;\n", // sem export
    "export const NIVEL_EXIGIDO = '20261690000000';\n",
    `${espelhoCom(20261690000000)}${espelhoCom(20261690000000)}`, // duas declarações
  ]) {
    assertThrows(() => lerNivelDoEspelho(ruim), Error, undefined, ruim);
  }
});

Deno.test("atualizarEspelho troca SÓ o número e preserva o resto (comentário, fim de linha); é idempotente", () => {
  assertEquals(
    atualizarEspelho(espelhoCom(20261690000000), 20261699000000),
    espelhoCom(20261699000000),
  );
  assertEquals(
    atualizarEspelho(espelhoCom(20261690000000, "\r\n"), 20261699000000),
    espelhoCom(20261699000000, "\r\n"),
  );
  const uma = atualizarEspelho(espelhoCom(20261690000000), 20261699000000);
  assertEquals(atualizarEspelho(uma, 20261699000000), uma);
});

Deno.test("atualizarEspelho recusa espelho irreconhecível e nível que não é de 14 dígitos (nada é adivinhado)", () => {
  assertThrows(() => atualizarEspelho("", 20261699000000), Error, "espelho");
  assertThrows(
    () => atualizarEspelho(espelhoCom(20261690000000), 2026169900000),
    Error,
    "14 dígitos",
  );
  assertThrows(
    () => atualizarEspelho(espelhoCom(20261690000000), 0),
    Error,
    "inválido",
  );
});

Deno.test("--escrever grava O JSON E O ESPELHO, e os dois batem com o cálculo (o vermelho do #2366 não volta)", () => {
  // migration nova entrou: o cálculo sobe e os DOIS arquivos precisam subir juntos
  const { deps, estado } = disco({
    arquivos: [...REAIS, "20261700000000_nova.sql"],
    json: serializarNivel(20261690000000),
    espelho: espelhoCom(20261690000000),
  });
  const r = executar(["--escrever"], deps);
  assertEquals(r.codigo, 0);
  assertEquals(lerNivelDoJson(estado.json), 20261700000000);
  assertEquals(lerNivelDoEspelho(estado.espelho), 20261700000000);
  assertEquals(estado.espelho, espelhoCom(20261700000000));
  assertEquals(executar(["--conferir"], deps).codigo, 0);
});

Deno.test("--escrever com o espelho já certo é idempotente nos dois arquivos", () => {
  const { deps, estado } = disco();
  executar(["--escrever"], deps);
  const [j, e] = [estado.json, estado.espelho];
  assertEquals(e, espelhoCom(20261690000000));
  executar(["--escrever"], deps);
  assertEquals([estado.json, estado.espelho], [j, e]);
});

Deno.test("--escrever com espelho ausente ou irreconhecível sai 1 e NÃO grava nem o JSON (nada pela metade)", () => {
  for (const espelho of [null, "", "// sem declaração\n"]) {
    const { deps, estado } = disco({
      arquivos: [...REAIS, "20261700000000_nova.sql"],
      json: serializarNivel(20261690000000),
      espelho,
    });
    const r = executar(["--escrever"], deps);
    assertEquals(r.codigo, 1, String(espelho));
    assert(r.erros.join("\n").includes("espelho"), r.erros.join("\n"));
    assertEquals(estado.escritas, [], "o JSON não pode ser gravado sozinho");
    assertEquals(estado.escritasEspelho, []);
  }
});

Deno.test("--escrever com falha ao gravar o espelho: o JSON já gravado é o único estado novo, e rodar de novo conserta", () => {
  const { deps, estado } = disco({
    arquivos: [...REAIS, "20261700000000_nova.sql"],
    json: serializarNivel(20261690000000),
  });
  let falhar = true;
  const comFalha = {
    ...deps,
    escreverEspelho: (t) => {
      if (falhar) throw new Error("EACCES");
      deps.escreverEspelho(t);
    },
  };
  // o main devolve 1 (erro inesperado), não 0: a divergência nunca passa por sucesso
  assertEquals(main(["--escrever"], comFalha), 1);
  assertEquals(executar(["--conferir"], deps).codigo, 1);
  falhar = false;
  assertEquals(main(["--escrever"], comFalha), 0);
  assertEquals(executar(["--conferir"], deps).codigo, 0);
  assertEquals(estado.espelho, espelhoCom(20261700000000));
});

Deno.test("--conferir FALHA com o espelho TS velho, adiantado, ausente ou torto, mesmo com o JSON em dia; e nunca grava", () => {
  for (const espelho of [
    espelhoCom(20261600000000),
    espelhoCom(20269999000000),
    null,
    "",
  ]) {
    const { deps, estado } = disco({
      json: serializarNivel(20261690000000),
      espelho,
    });
    const r = executar(["--conferir"], deps);
    assertEquals(r.codigo, 1, String(espelho));
    assert(r.erros.join("\n").includes("nivel-exigido.ts"), r.erros.join("\n"));
    assertEquals(estado.escritas, []);
    assertEquals(estado.escritasEspelho, []);
  }
});

Deno.test("disco de verdade (pasta temporária): --escrever grava JSON e espelho, conferir passa, e o repositório real não é tocado", async () => {
  const raiz = await Deno.makeTempDir({ prefix: "nivel-exigido-" });
  try {
    await Deno.mkdir(`${raiz}/supabase/migrations`, { recursive: true });
    await Deno.mkdir(`${raiz}/scripts/frota`, { recursive: true });
    await Deno.mkdir(`${raiz}/src/hospedagem`, { recursive: true });
    for (const n of ["20261600000000_a.sql", "20261710000000_nova.sql"]) {
      await Deno.writeTextFile(`${raiz}/supabase/migrations/${n}`, "-- x\n");
    }
    await Deno.writeTextFile(
      `${raiz}/scripts/frota/politica.json`,
      JSON.stringify({ migrationsForaDaRelease: [] }),
    );
    await Deno.writeTextFile(
      `${raiz}/src/hospedagem/nivel-exigido.json`,
      serializarNivel(20261600000000),
    );
    const velho = espelhoCom(20261600000000, "\r\n");
    await Deno.writeTextFile(`${raiz}/src/hospedagem/nivel-exigido.ts`, velho);
    const antesReal = await Deno.readTextFile(
      new URL("../src/hospedagem/nivel-exigido.ts", import.meta.url),
    );

    const deps = dependenciasReais(raiz);
    assertEquals(main(["--conferir"], deps), 1);
    assertEquals(main(["--escrever"], deps), 0);
    assertEquals(
      await Deno.readTextFile(`${raiz}/src/hospedagem/nivel-exigido.json`),
      serializarNivel(20261710000000),
    );
    assertEquals(
      await Deno.readTextFile(`${raiz}/src/hospedagem/nivel-exigido.ts`),
      espelhoCom(20261710000000, "\r\n"),
    );
    assertEquals(main(["--conferir"], deps), 0);
    // nenhum temporário sobrou na pasta
    const sobras = [];
    for await (const e of Deno.readDir(`${raiz}/src/hospedagem`)) {
      if (e.name.endsWith(".tmp")) sobras.push(e.name);
    }
    assertEquals(sobras, []);
    assertEquals(
      await Deno.readTextFile(
        new URL("../src/hospedagem/nivel-exigido.ts", import.meta.url),
      ),
      antesReal,
    );
  } finally {
    await Deno.remove(raiz, { recursive: true });
  }
});
