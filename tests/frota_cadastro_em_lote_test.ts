// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-require -- teste: as chaves vêm de constantes e do cadastro de fixture; os módulos exigidos são os de scripts/frota deste repositório. */
/**
 * O CADASTRO DE VÁRIAS LOJAS DE UMA VEZ (`--lote <arquivo.json>` de
 * scripts/frota/cadastro-da-loja.mjs; frota/escala 150-300 lojas, 01/12/2026).
 *
 * Tudo roda numa CÓPIA temporária da árvore: nenhum arquivo real é tocado e
 * nenhuma loja de verdade é cadastrada (as lojas daqui são inventadas).
 *
 * O QUE ESTES TESTES MEDEM — as MESMAS garantias do modo unitário:
 *  1. Um lote de N lojas grava exatamente o que N execuções unitárias em
 *     sequência gravariam (a árvore inteira, byte a byte), cada arquivo UMA vez,
 *     na ordem lojas.json, workflows, canais, politica.
 *  2. Sem --aplicar é ensaio: diff de todos os arquivos e o SQL de TODAS as
 *     lojas, nenhum byte gravado. Rodar de novo não muda um byte.
 *  3. Qualquer entrada inválida, duplicada ou protegida recusa o LOTE INTEIRO
 *     (saída 1), com TODOS os motivos por entrada, e nada é gravado.
 *  4. Entrada já cadastrada IDÊNTICA é pulada; DIFERENTE recusa o lote.
 *  5. Parada no meio da gravação converge na rodada seguinte.
 *  6. O arquivo do lote: JSON estrito, campos desconhecidos recusados, nenhum
 *     campo com cara de segredo, tamanho limitado.
 */
import { createRequire } from "node:module";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import * as cadastro from "../scripts/frota/cadastro-da-loja.mjs";
import { REFS_PROTEGIDOS } from "../scripts/frota/nova-loja.mjs";
import { lerCanais } from "../scripts/frota/publicar-release.mjs";
import { gravarPartida } from "./fixtures/frota-de-partida.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const lojasMod = require(join(RAIZ, "scripts/frota/lojas.cjs"));
const gerador = require(join(RAIZ, "scripts/frota/lojas-nos-workflows.cjs"));

const SCRIPT_REL = "scripts/frota/cadastro-da-loja.mjs";
const REL_LOJAS = "scripts/frota/lojas.json";
const REL_CANAIS = "scripts/frota/canais-de-backend.json";
const REL_POLITICA = "scripts/frota/politica.json";
const ARQUIVOS_COPIADOS = [
  SCRIPT_REL,
  "scripts/frota/lojas.cjs",
  "scripts/frota/lojas-nos-workflows.cjs",
  "scripts/frota/org-central.cjs",
  "scripts/frota/org-central.json",
  REL_LOJAS,
  REL_CANAIS,
  REL_POLITICA,
  // o cadastro importa REFS_PROTEGIDOS do nova-loja.mjs; ele e o que ele importa vêm junto
  "scripts/frota/nova-loja.mjs",
  "scripts/frota/supabase-gestao.mjs",
  "scripts/frota/segredos-da-loja.mjs",
  "scripts/frota/publicar-release.mjs",
  // o publicar-release importa a exigência da release e o disjuntor geral (C7 B-F2),
  // além da reserva da caderneta (passo 4b)
  "scripts/frota/exigencia-da-release.mjs",
  "scripts/frota/orquestrador/disjuntor-geral.mjs",
  "scripts/frota/reserva-da-caderneta.mjs",
  "scripts/frota/orquestrador/esperar.mjs",
  "scripts/frota/conferir-frota.mjs",
  "scripts/frota/primeira-admin.mjs",
  "scripts/frota/criar-dona.mjs",
  "scripts/frota/redefinir-dona.mjs",
  "scripts/frota/cofre-local.mjs",
  "scripts/frota/acesso-oauth.mjs",
  "scripts/frota/login-da-loja-nova.mjs",
  "scripts/frota/instalador-banco.mjs",
  "scripts/frota/functions-da-loja.mjs",
  "scripts/publicacao/login-da-loja-regras.cjs",
  "scripts/publicacao/conferir-banco.cjs",
  "scripts/ci/banco/privilegios-padrao.cjs",
  "scripts/ci/banco/util.cjs",
];

const CHAVE_PUBLICA = "sb_publishable_exemplo-de-teste_123";
// A release que a produção serve (o --sha do lote: a mesma para todas as lojas).
const SHA_NO_AR = "0123456789abcdef0123456789abcdef01234567";
// As lojas INVENTADAS: slug, ref e nome que não existem em lugar nenhum.
const A = {
  loja: "loja-da-ana",
  projeto: "qwertyuiopasdfghjklz",
  nome: "Loja da Ana",
};
const B = {
  loja: "loja-da-bia",
  projeto: "zxcvbnmasdfghjklqwer",
  nome: "Loja da Bia",
  dominio: "https://bia.exemplo.com.br",
  chavePublica: CHAVE_PUBLICA,
};
const C = {
  loja: "loja-da-cris",
  projeto: "plmoknijbuhvygctfxrz",
  nome: "Loja da Cris",
  chavePublica: CHAVE_PUBLICA,
};
const SENTINELA = {
  loja: "ikcous-sentinela-1",
  projeto: "mnbvcxzlkjhgfdsapoiu",
  nome: "Sentinela 1",
  ensaio: true,
};
const REF_CAF = "cafkrminfnokvgjqtkle";

const dec = new TextDecoder();

function arvore(): string {
  const raiz = Deno.makeTempDirSync({ prefix: "cadastro-em-lote-" });
  const copiar = (rel: string) => {
    const destino = join(raiz, rel);
    Deno.mkdirSync(join(destino, ".."), { recursive: true });
    Deno.copyFileSync(join(RAIZ, rel), destino);
  };
  for (const rel of ARQUIVOS_COPIADOS) copiar(rel);
  for (const e of Deno.readDirSync(join(RAIZ, ".github/workflows")))
    if (e.isFile && e.name.endsWith(".yml"))
      copiar(`.github/workflows/${e.name}`);
  // os cadastros no ponto de partida: loja já cadastrada no repositório não
  // muda o que o lote descreve
  gravarPartida(raiz);
  return raiz;
}

function fotografia(raiz: string): Record<string, string> {
  const foto: Record<string, string> = {};
  const andar = (dir: string, rel: string) => {
    for (const e of Deno.readDirSync(dir)) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory) andar(join(dir, e.name), r);
      else
        foto[r] = Array.from(Deno.readFileSync(join(dir, e.name)))
          .map((b) => String.fromCharCode(b))
          .join("");
    }
  };
  andar(raiz, "");
  return foto;
}

const ler = (raiz: string, rel: string) =>
  Deno.readTextFileSync(join(raiz, rel));
const lerJsonDe = (raiz: string, rel: string) => JSON.parse(ler(raiz, rel));
const escreverJsonEm = (raiz: string, rel: string, v: unknown) =>
  Deno.writeTextFileSync(join(raiz, rel), `${JSON.stringify(v, null, 2)}\n`);
const restaurar = (raiz: string, rel: string, foto: Record<string, string>) =>
  Deno.writeFileSync(
    join(raiz, rel),
    Uint8Array.from(foto[rel], (c) => c.charCodeAt(0)),
  );

async function cadastrar(raiz: string, args: string[]) {
  const r = await new Deno.Command("node", {
    args: [join(raiz, SCRIPT_REL), ...args],
    cwd: raiz,
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    codigo: r.code,
    saida: dec.decode(r.stdout) + dec.decode(r.stderr),
  };
}

/** Os argumentos do modo unitário que dão a MESMA loja que a entrada do lote. */
const argsUnitarios = (e: Record<string, unknown>) => [
  "--loja",
  e.loja,
  "--projeto",
  e.projeto,
  "--nome",
  e.nome,
  ...(e.dominio ? ["--dominio", e.dominio] : []),
  ...(e.chavePublica ? ["--chave-publica", e.chavePublica] : []),
  ...(e.ensaio ? ["--ensaio"] : []),
];

/** Escreve o arquivo do lote FORA da árvore (a fotografia da árvore não o vê). */
function arquivoDeLote(conteudo: unknown): string {
  const f = Deno.makeTempFileSync({ prefix: "lote-", suffix: ".json" });
  Deno.writeTextFileSync(
    f,
    typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo, null, 2),
  );
  return f;
}

async function emLote(
  raiz: string,
  conteudo: unknown,
  extra: string[] = ["--aplicar"],
) {
  const f = arquivoDeLote(conteudo);
  try {
    return await cadastrar(raiz, ["--lote", f, ...extra]);
  } finally {
    Deno.removeSync(f);
  }
}

async function unitarias(raiz: string, entradas: Record<string, unknown>[]) {
  for (const e of entradas) {
    const r = await cadastrar(raiz, [...argsUnitarios(e), "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
  }
}

async function noArvoreOriginal(fn: (raiz: string) => Promise<void>) {
  const raiz = arvore();
  try {
    await fn(raiz);
  } finally {
    Deno.removeSync(raiz, { recursive: true });
  }
}

/** As guardas que já existem, sobre a árvore (a mesma régua do teste unitário). */
async function passaNasGuardas(raiz: string) {
  const cad = lojasMod.carregarLojas(join(raiz, REL_LOJAS));
  const canais = lerCanais(join(raiz, REL_CANAIS));
  for (const [ref, c] of Object.entries(canais.canais))
    for (const alvo of [c.migrations, c.functions]) {
      const loja = lojasMod.lojaDoProjeto(alvo, cad);
      assert(loja, `canal ${ref}: alvo ${alvo} não está no lojas.json`);
      assertEquals(loja.classe, "assinante");
      assertEquals(loja.ref, ref);
    }
  const conferir = await new Deno.Command("node", {
    args: [join(raiz, "scripts/frota/lojas-nos-workflows.cjs"), "--conferir"],
    cwd: raiz,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(
    conferir.code,
    0,
    dec.decode(conferir.stdout) + dec.decode(conferir.stderr),
  );
}

/** Uma cópia do tests/frota_reserva_test.ts de verdade, rodando sobre a árvore. */
async function reservaDeVerdade(raiz: string) {
  const destino = join(raiz, "tests/frota_reserva_test.ts");
  Deno.mkdirSync(join(destino, ".."), { recursive: true });
  Deno.copyFileSync(join(RAIZ, "tests/frota_reserva_test.ts"), destino);
  const r = await new Deno.Command(Deno.execPath(), {
    args: ["test", "--allow-read", "--no-check", "--no-lock", destino],
    cwd: raiz,
    stdout: "piped",
    stderr: "piped",
  }).output();
  return { codigo: r.code, saida: dec.decode(r.stdout) + dec.decode(r.stderr) };
}

// ---------------------------------------------------------------------------
// 1. O lote é o mesmo que N execuções unitárias em sequência
// ---------------------------------------------------------------------------
Deno.test("lote de 4 (com uma sentinela) grava a árvore IGUAL a 4 execuções unitárias em sequência, cada arquivo uma vez, na ordem segura, e passa nas guardas", async () => {
  const entradas = [A, B, SENTINELA, C];
  await noArvoreOriginal(async (sequencial) => {
    await unitarias(sequencial, entradas);
    await noArvoreOriginal(async (raiz) => {
      const original = fotografia(raiz);
      const r = await emLote(raiz, entradas);
      assertEquals(r.codigo, 0, r.saida);
      // a árvore inteira, byte a byte, igual à da sequência unitária
      assertEquals(fotografia(raiz), fotografia(sequencial));
      // e de fato mudou: as 4 lojas estão nos quatro lugares
      assert(original[REL_LOJAS] !== ler(raiz, REL_LOJAS));
      for (const e of entradas) {
        assertStringIncludes(ler(raiz, REL_LOJAS), `"${e.loja}"`);
        assertStringIncludes(ler(raiz, REL_CANAIS), `"${e.projeto}"`);
        assertStringIncludes(ler(raiz, REL_POLITICA), `${e.loja}.vercel.app`);
      }
      // UMA gravação por arquivo, na ordem lojas.json, workflows, canais, politica
      const gravados = r.saida
        .split("\n")
        .filter((l) => l.startsWith("gravado: "))
        .map((l) => l.slice("gravado: ".length).trim());
      assertEquals(new Set(gravados).size, gravados.length, r.saida);
      assertEquals(gravados[0], REL_LOJAS);
      assertEquals(gravados.at(-2), REL_CANAIS);
      assertEquals(gravados.at(-1), REL_POLITICA);
      assert(
        gravados.slice(1, -2).length > 0 &&
          gravados
            .slice(1, -2)
            .every((g) => g.startsWith(".github/workflows/")),
        r.saida,
      );
      // nada de temporário esquecido
      assert(
        Object.keys(fotografia(raiz)).every((k) => !k.endsWith(".tmp")),
        "sobrou temporário",
      );
      await passaNasGuardas(raiz);
      const reserva = await reservaDeVerdade(raiz);
      assertEquals(reserva.codigo, 0, reserva.saida);
    });
  });
});

Deno.test("lote com CRLF nos arquivos: o fim de linha é preservado e o resultado é o da sequência unitária", async () => {
  const entradas = [A, B];
  const crlf = [
    REL_LOJAS,
    REL_CANAIS,
    REL_POLITICA,
    ".github/workflows/medir-auth-da-loja.yml",
  ];
  const prepara = (raiz: string) => {
    for (const rel of crlf)
      Deno.writeTextFileSync(
        join(raiz, rel),
        ler(raiz, rel).replace(/\r?\n/g, "\r\n"),
      );
  };
  await noArvoreOriginal(async (sequencial) => {
    prepara(sequencial);
    await unitarias(sequencial, entradas);
    await noArvoreOriginal(async (raiz) => {
      prepara(raiz);
      const r = await emLote(raiz, entradas);
      assertEquals(r.codigo, 0, r.saida);
      assertEquals(fotografia(raiz), fotografia(sequencial));
      for (const rel of crlf)
        assert(!/[^\r]\n/.test(ler(raiz, rel)), `${rel}: LF solto`);
    });
  });
});

// ---------------------------------------------------------------------------
// 2. Ensaio e idempotência
// ---------------------------------------------------------------------------
Deno.test("sem --aplicar é ensaio: mostra o diff dos arquivos e o SQL de TODAS as lojas e não grava nenhum byte", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await emLote(raiz, [A, B, C], ["--sha", SHA_NO_AR]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(fotografia(raiz), antes, "o ensaio escreveu");
    assertStringIncludes(r.saida, "ENSAIO: nada foi gravado");
    assert(!r.saida.includes("gravado: "), r.saida);
    for (const rel of [REL_LOJAS, REL_CANAIS, REL_POLITICA])
      assertStringIncludes(r.saida, `+++ ${rel}`);
    assertStringIncludes(r.saida, "+++ .github/workflows/");
    for (const e of [A, B, C]) assertStringIncludes(r.saida, e.loja);
    // o SQL da caderneta: o de quem tem chave pública sai; o de quem não tem fica pendente
    assertStringIncludes(r.saida, "INSERT INTO public.frota_lojas");
    assert(!r.saida.includes("ON CONFLICT"), r.saida);
    assertStringIncludes(r.saida, "'bia.exemplo.com.br'");
    assertStringIncludes(r.saida, "PENDENTE");
  });
});

/** Os scripts BEGIN...COMMIT da saída, por loja (a ordem do lote). */
function scriptsDaSaida(saida: string): Map<string, string> {
  const porLoja = new Map<string, string>();
  for (const bloco of saida.split("=== SQL da caderneta: ").slice(1)) {
    const slug = bloco.split("\n")[0];
    const m = bloco.match(/^BEGIN;\n[\s\S]*?^COMMIT;$/m);
    if (m) porLoja.set(slug, m[0]);
  }
  return porLoja;
}

Deno.test("lote: CADA loja nasce em preparo na sua própria transação — N lojas = N INSERT, N portas, N BEGIN/COMMIT, a mesma release em todas", async () => {
  await noArvoreOriginal(async (raiz) => {
    const lote = [{ ...A, chavePublica: CHAVE_PUBLICA }, B, C];
    const r = await emLote(raiz, lote, ["--sha", SHA_NO_AR]);
    assertEquals(r.codigo, 0, r.saida);
    const scripts = scriptsDaSaida(r.saida);
    assertEquals([...scripts.keys()], [A.loja, B.loja, C.loja]);
    for (const e of lote) {
      const script = scripts.get(e.loja) as string;
      // uma transação por loja: cada bloco abre, grava UMA linha, adormece UMA vez e fecha
      for (const t of [
        "BEGIN;",
        "INSERT INTO",
        "frota_mudar_estado(",
        "COMMIT;",
      ])
        assertEquals(script.split(t).length - 1, 1, `${e.loja}: ${t}`);
      assertStringIncludes(script, `VALUES ('${e.loja}', `);
      assertStringIncludes(
        script,
        `p_id => '${e.loja}', p_ref => '${e.projeto}'`,
      );
      assertStringIncludes(script, `p_sha => '${SHA_NO_AR}'`);
      assertStringIncludes(
        script,
        "p_motivo => 'por cadastro-da-loja: loja nova em preparo'",
      );
      assert(!script.includes("ON CONFLICT"), script);
    }
    // o total: nada de loja ativa sobrando
    assertEquals(r.saida.split("INSERT INTO public.frota_lojas").length - 1, 3);
    assertEquals(r.saida.split("frota_mudar_estado(").length - 1, 3);
    assertEquals(r.saida.split("\nBEGIN;").length - 1, 3);
    assertEquals(r.saida.split("\nCOMMIT;").length - 1, 3);
  });
});

Deno.test("lote sem --sha: nenhum INSERT sai (pendente em todas as lojas); --sha torto = uso errado e nada gravado", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await emLote(raiz, [B, C], []);
    assertEquals(r.codigo, 0, r.saida);
    assert(!r.saida.includes("INSERT INTO"), r.saida);
    assert(!r.saida.includes("frota_mudar_estado"), r.saida);
    assertEquals(r.saida.split("PENDENTE").length - 1, 2);
    assertStringIncludes(r.saida, "--sha");
    assertEquals(fotografia(raiz), antes);
    for (const sha of ["abc", "A".repeat(40)]) {
      const t = await emLote(raiz, [B], ["--sha", sha, "--aplicar"]);
      assertEquals(t.codigo, 2, `${sha}: ${t.saida}`);
      assertEquals(fotografia(raiz), antes);
    }
  });
});

Deno.test("idempotente: rodar o mesmo lote de novo (com e sem --aplicar) não muda um byte", async () => {
  await noArvoreOriginal(async (raiz) => {
    const primeira = await emLote(raiz, [A, B, SENTINELA, C]);
    assertEquals(primeira.codigo, 0, primeira.saida);
    const depois = fotografia(raiz);
    for (const extra of [["--aplicar"], []]) {
      const r = await emLote(raiz, [A, B, SENTINELA, C], extra);
      assertEquals(r.codigo, 0, r.saida);
      assertStringIncludes(r.saida, "nada a fazer");
      assertEquals(fotografia(raiz), depois);
    }
    // a ordem do lote não faz a segunda rodada mudar nada (todas já estão lá)
    const r = await emLote(raiz, [C, SENTINELA, B, A]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(fotografia(raiz), depois);
  });
});

// ---------------------------------------------------------------------------
// 3. Recusa do lote inteiro, com todos os motivos
// ---------------------------------------------------------------------------
Deno.test("uma entrada ruim recusa o LOTE INTEIRO (saída 1) com os motivos de TODAS as ruins, e a boa não é gravada", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await emLote(raiz, [
      A, // 1: boa
      { loja: "Loja Maiuscula", projeto: B.projeto, nome: "x" }, // 2: slug fora do formato
      { loja: "loja-do-caf", projeto: REF_CAF, nome: "Caf" }, // 3: ref protegido
      { ...C, chavePublica: "sb_secret_abc" }, // 4: chave secreta
      { ...B, cor: "azul" }, // 5: campo desconhecido
    ]);
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "nada foi gravado");
    for (const n of [2, 3, 4, 5]) assertStringIncludes(r.saida, `entrada ${n}`);
    assert(
      !r.saida.includes("entrada 1 "),
      `a entrada boa foi acusada: ${r.saida}`,
    );
    assertStringIncludes(r.saida, REF_CAF);
    assertStringIncludes(r.saida, "cor");
    assertEquals(fotografia(raiz), antes, "gravou parcial");
  });
});

Deno.test("slug repetido no lote recusa tudo: com o mesmo ref e com outro ref", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    for (const repetida of [
      { ...A }, // idêntica
      { ...A, projeto: B.projeto }, // mesmo slug, outro ref
    ]) {
      const r = await emLote(raiz, [A, C, repetida]);
      assertEquals(r.codigo, 1, r.saida);
      assertStringIncludes(r.saida, "slug repetido");
      assertStringIncludes(r.saida, A.loja);
      assertEquals(fotografia(raiz), antes);
    }
  });
});

Deno.test("ref repetido com outro slug e domínio repetido recusam tudo", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const mesmoRef = await emLote(raiz, [A, { ...C, projeto: A.projeto }, B]);
    assertEquals(mesmoRef.codigo, 1, mesmoRef.saida);
    assertStringIncludes(mesmoRef.saida, "ref repetido");
    assertStringIncludes(mesmoRef.saida, "entrada 1");
    assertStringIncludes(mesmoRef.saida, "entrada 2");
    // a caderneta tem dominio_publico UNIQUE: dois com o mesmo domínio colidem
    const mesmoDominio = await emLote(raiz, [B, { ...C, dominio: B.dominio }]);
    assertEquals(mesmoDominio.codigo, 1, mesmoDominio.saida);
    assertStringIncludes(mesmoDominio.saida, "domínio repetido");
    // o domínio PADRÃO (<slug>.vercel.app) de uma colide com o explícito da outra
    const padraoVsExplicito = await emLote(raiz, [
      A,
      { ...C, dominio: `https://${A.loja}.vercel.app` },
    ]);
    assertEquals(padraoVsExplicito.codigo, 1, padraoVsExplicito.saida);
    assertStringIncludes(padraoVsExplicito.saida, "domínio repetido");
    assertEquals(fotografia(raiz), antes);
  });
});

Deno.test("protegida no MEIO do lote (IKCOUS, Savy, lojasQueNuncaDormem, slug que já existe com outro ref) não grava NADA", async () => {
  const REF_OUTRA_REAL = "abcdefghijklmnopqrst";
  assert(!REFS_PROTEGIDOS.includes(REF_OUTRA_REAL));
  await noArvoreOriginal(async (raiz) => {
    const politica = lerJsonDe(raiz, REL_POLITICA);
    politica.lojasQueNuncaDormem.push({
      ref: REF_OUTRA_REAL,
      nome: "Loja Real Nova",
    });
    escreverJsonEm(raiz, REL_POLITICA, politica);
    const antes = fotografia(raiz);
    const lojasHoje = lerJsonDe(raiz, REL_LOJAS).lojas;
    const slugDe = (ref: string) =>
      Object.keys(lojasHoje).find((s) => lojasHoje[s].ref === ref);
    // controle: o lote sem a protegida entra
    const casos = [
      ...REFS_PROTEGIDOS.map((ref) => ({
        rotulo: `ref protegido ${ref}`,
        entrada: { loja: "loja-do-meio", projeto: ref, nome: "Meio" },
      })),
      {
        rotulo: "ref de lojasQueNuncaDormem",
        entrada: {
          loja: "ikcous-sentinela-2",
          projeto: REF_OUTRA_REAL,
          nome: "Sentinela 2",
          ensaio: true,
        },
      },
      ...REFS_PROTEGIDOS.filter(slugDe).map((ref) => ({
        rotulo: `slug ${slugDe(ref)} (já cadastrado) com outro ref`,
        entrada: { loja: slugDe(ref), projeto: B.projeto, nome: "Outra" },
      })),
      ...REFS_PROTEGIDOS.filter(slugDe).map((ref) => ({
        rotulo: `slug ${slugDe(ref)} (já cadastrado) com o ref dele`,
        entrada: { loja: slugDe(ref), projeto: ref, nome: "Igual?" },
      })),
    ];
    assert(casos.length >= 4);
    for (const { rotulo, entrada } of casos) {
      const r = await emLote(raiz, [A, entrada, C]);
      assertEquals(r.codigo, 1, `${rotulo}: ${r.saida}`);
      assertStringIncludes(r.saida, "entrada 2");
      assertEquals(fotografia(raiz), antes, `${rotulo}: gravou`);
    }
    const controle = await emLote(raiz, [A, C]);
    assertEquals(controle.codigo, 0, controle.saida);
  });
});

Deno.test("a lista fixa REFS_PROTEGIDOS vale no lote: ref da IKCOUS ou da Savy no meio recusa tudo, mesmo com lojas.json, canais e workflows adulterados sem a loja", async () => {
  for (const refProtegido of REFS_PROTEGIDOS) {
    await noArvoreOriginal(async (raiz) => {
      const lojas = lerJsonDe(raiz, REL_LOJAS);
      for (const [p, l] of Object.entries(lojas.lojas))
        if (l.ref === refProtegido) delete lojas.lojas[p];
      escreverJsonEm(raiz, REL_LOJAS, lojas);
      const canais = lerJsonDe(raiz, REL_CANAIS);
      delete canais.canais[refProtegido];
      escreverJsonEm(raiz, REL_CANAIS, canais);
      const cad = lojasMod.carregarLojas(join(raiz, REL_LOJAS));
      for (const e of Deno.readDirSync(join(raiz, ".github/workflows"))) {
        const rel = `.github/workflows/${e.name}`;
        if (e.name.endsWith(".yml"))
          Deno.writeTextFileSync(
            join(raiz, rel),
            gerador.sincronizar(ler(raiz, rel), cad),
          );
      }
      // controle: na árvore adulterada, um lote com ref comum é aceito (só a lista fixa recusa)
      assertEquals((await emLote(raiz, [A, C], [])).codigo, 0);
      const antes = fotografia(raiz);
      for (const extra of [[], ["--aplicar"]]) {
        const r = await emLote(
          raiz,
          [A, { loja: "loja-do-meio", projeto: refProtegido, nome: "Meio" }, C],
          extra,
        );
        assertEquals(r.codigo, 1, `${refProtegido} ${extra}: ${r.saida}`);
        assertStringIncludes(r.saida, "entrada 2");
        assertStringIncludes(r.saida, "REFS_PROTEGIDOS");
        assertEquals(fotografia(raiz), antes, `${refProtegido}: escreveu`);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 4. Entrada já cadastrada: idêntica pula, diferente recusa
// ---------------------------------------------------------------------------
Deno.test("entrada já cadastrada IDÊNTICA é pulada (o resto entra); DIFERENTE recusa o lote inteiro", async () => {
  await noArvoreOriginal(async (raiz) => {
    await unitarias(raiz, [A]);
    const comAna = fotografia(raiz);
    // referência: B e C depois de A, em sequência unitária
    await noArvoreOriginal(async (ref) => {
      await unitarias(ref, [A, B, C]);
      const r = await emLote(raiz, [A, B, C]);
      assertEquals(r.codigo, 0, r.saida);
      assertStringIncludes(r.saida, "pulada");
      assertEquals(fotografia(raiz), fotografia(ref));
    });
    // diferente: mesmo slug e ref, outro nome; ou outro ref
    await noArvoreOriginal(async (raiz2) => {
      await unitarias(raiz2, [A]);
      const base = fotografia(raiz2);
      for (const diferente of [
        { ...A, nome: "Outro Nome" },
        { ...A, projeto: B.projeto },
      ]) {
        const r = await emLote(raiz2, [diferente, B, C]);
        assertEquals(r.codigo, 1, r.saida);
        assertStringIncludes(r.saida, "entrada 1");
        assertEquals(fotografia(raiz2), base, "gravou B e C");
      }
    });
    assert(Object.keys(comAna).length > 0);
  });
});

// ---------------------------------------------------------------------------
// 5. Parada no meio da gravação converge
// ---------------------------------------------------------------------------
Deno.test("parada no meio converge: depois de cada arquivo gravado, e com parte feita pelo modo unitário, a rodada seguinte completa", async () => {
  const entradas = [A, B, SENTINELA, C];
  await noArvoreOriginal(async (referencia) => {
    const original = fotografia(referencia);
    assertEquals((await emLote(referencia, entradas)).codigo, 0);
    const fim = fotografia(referencia);
    const workflows = Object.keys(original)
      .filter(
        (k) => k.startsWith(".github/workflows/") && original[k] !== fim[k],
      )
      .sort();
    assert(workflows.length >= 3, "poucos workflows mudam");
    // o que cada parada deixa gravado
    const paradas: Record<string, string[]> = {
      "só lojas.json": [REL_LOJAS],
      "lojas.json e 2 workflows": [REL_LOJAS, ...workflows.slice(0, 2)],
      "lojas.json e todos os workflows": [REL_LOJAS, ...workflows],
      "até o canal": [REL_LOJAS, ...workflows, REL_CANAIS],
    };
    for (const [nome, gravados] of Object.entries(paradas)) {
      await noArvoreOriginal(async (raiz) => {
        await emLote(raiz, entradas);
        for (const rel of Object.keys(original))
          if (!gravados.includes(rel)) restaurar(raiz, rel, original);
        const r = await emLote(raiz, entradas);
        assertEquals(r.codigo, 0, `${nome}: ${r.saida}`);
        assertEquals(fotografia(raiz), fim, nome);
      });
    }
    // parte do lote já feita pelo modo unitário (lojas.json e workflows com o prefixo)
    for (const prefixo of [[A], [A, B]]) {
      await noArvoreOriginal(async (raiz) => {
        await unitarias(raiz, prefixo);
        const r = await emLote(raiz, entradas);
        assertEquals(r.codigo, 0, `prefixo ${prefixo.length}: ${r.saida}`);
        assertEquals(fotografia(raiz), fim, `prefixo ${prefixo.length}`);
      });
    }
  });
});

Deno.test("workflows fora de sincronia recusam o lote (com o motivo do lote, não de uma entrada) sem gravar", async () => {
  await noArvoreOriginal(async (raiz) => {
    const rel = ".github/workflows/medir-auth-da-loja.yml";
    Deno.writeTextFileSync(
      join(raiz, rel),
      ler(raiz, rel).replace(
        /(# LOJAS-[A-Z-]+-INICIO[^\n]*\n)/,
        "$1      - lixo\n",
      ),
    );
    const antes = fotografia(raiz);
    assert(antes[rel].includes("lixo"), "não consegui desincronizar");
    const r = await emLote(raiz, [A, B]);
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "fora de sincronia");
    assertEquals(fotografia(raiz), antes);
  });
});

// ---------------------------------------------------------------------------
// 6. O arquivo do lote: forma, tamanho, campos, segredo
// ---------------------------------------------------------------------------
Deno.test("o arquivo do lote: vazio, não-lista, JSON torto, chave repetida e arquivo ausente são uso errado (saída 2); entrada que não é objeto recusa (saída 1) — nada gravado", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    for (const [rotulo, conteudo] of [
      ["lote vazio", []],
      ["não é lista", { lojas: [A] }],
      ["JSON torto", "[{"],
      ["texto vazio", ""],
      [
        "chave repetida na entrada",
        `[{"loja":"${A.loja}","loja":"${C.loja}","projeto":"${A.projeto}","nome":"x"}]`,
      ],
    ] as const) {
      const r = await emLote(raiz, conteudo);
      assertEquals(r.codigo, 2, `${rotulo}: ${r.saida}`);
      assertStringIncludes(r.saida, "USO ERRADO");
      assertEquals(fotografia(raiz), antes, rotulo);
    }
    const ausente = await cadastrar(raiz, [
      "--lote",
      join(raiz, "nao-existe.json"),
    ]);
    assertEquals(ausente.codigo, 2, ausente.saida);
    for (const torta of [null, "texto", 7, [A]]) {
      const r = await emLote(raiz, [A, torta]);
      assertEquals(r.codigo, 1, `${JSON.stringify(torta)}: ${r.saida}`);
      assertStringIncludes(r.saida, "entrada 2");
      assertEquals(fotografia(raiz), antes);
    }
  });
});

Deno.test("limite de tamanho: 51 entradas são recusadas com mensagem clara, sem gravar; 50 entram, convergem e passam nas guardas", async () => {
  const muitas = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      loja: `loja-lote-${i}`,
      // 20 letras minúsculas, todas diferentes entre si
      projeto: `abcdefghijklmnopq${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}x`,
      nome: `Loja do lote ${i}`,
    }));
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await emLote(raiz, muitas(51));
    assertEquals(r.codigo, 2, r.saida);
    assertStringIncludes(r.saida, "50");
    assertStringIncludes(r.saida, "51");
    assertEquals(fotografia(raiz), antes);
    const ok = await emLote(raiz, muitas(50));
    assertEquals(ok.codigo, 0, ok.saida);
    assertEquals(
      Object.keys(lerJsonDe(raiz, REL_LOJAS).lojas).filter((k) =>
        k.startsWith("loja-lote-"),
      ).length,
      50,
    );
    await passaNasGuardas(raiz);
    const depois = fotografia(raiz);
    assertEquals((await emLote(raiz, muitas(50))).codigo, 0);
    assertEquals(fotografia(raiz), depois);
  });
});

Deno.test("limite de bytes do arquivo: 257 KB é recusado (saída 2, nada gravado), mesmo sendo um lote válido; 256 KB ainda é lido", async () => {
  // um lote VÁLIDO de uma loja, só engordado com espaços: sem o limite, entraria
  const engordado = (kb: number) => {
    const base = JSON.stringify([A]);
    return base + " ".repeat(kb * 1024 - base.length);
  };
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const grande = await emLote(raiz, engordado(257));
    assertEquals(grande.codigo, 2, grande.saida);
    assertStringIncludes(grande.saida, "USO ERRADO");
    assertStringIncludes(grande.saida, "256 KB");
    assertEquals(fotografia(raiz), antes);
    const naBorda = await emLote(raiz, engordado(256), []);
    assertEquals(naBorda.codigo, 0, naBorda.saida);
  });
});

Deno.test('nome de campo com cara de segredo nunca é repetido na saída (sai "(nome omitido)")', async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await emLote(raiz, [{ ...A, SenhaForte99: "x" }]);
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "cara de segredo");
    assertStringIncludes(r.saida, "(nome omitido)");
    assert(!r.saida.includes("SenhaForte99"), "repetiu o nome do campo");
    assertEquals(fotografia(raiz), antes);
  });
});

Deno.test("campo desconhecido é recusado; campo com cara de segredo é recusado SEM repetir o valor, no nome do campo e no valor", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    // valores FALSOS, montados em pedaços para o secretlint não ver token no texto
    const TOKEN = ["sbp", "_0123456789abcdef0123456789abcdef01234567"].join("");
    const JWT_FALSO = [
      "eyJ",
      "hbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.x1y2z3w4",
    ].join("");
    const CHAVE_SECRETA_FALSA = ["sb", "_secret_0123456789abcdef"].join("");
    const desconhecido = await emLote(raiz, [{ ...A, cor: "azul" }]);
    assertEquals(desconhecido.codigo, 1, desconhecido.saida);
    assertStringIncludes(desconhecido.saida, "campo desconhecido");
    assertStringIncludes(desconhecido.saida, "cor");
    for (const [rotulo, entrada] of [
      ["campo token", { ...A, token: TOKEN }],
      ["campo segredo", { ...A, segredo: TOKEN }],
      ["campo senha", { ...A, senha: "abc" }],
      ["campo accessToken", { ...A, accessToken: TOKEN }],
      ["campo chaveSecreta", { ...A, chaveSecreta: TOKEN }],
      ["token no nome", { ...A, nome: TOKEN }],
      [
        "jwt no nome",
        {
          ...A,
          nome: JWT_FALSO,
        },
      ],
      [
        "chave secreta no lugar da pública",
        { ...A, chavePublica: CHAVE_SECRETA_FALSA },
      ],
    ] as const) {
      const r = await emLote(raiz, [entrada]);
      assertEquals(r.codigo, 1, `${rotulo}: ${r.saida}`);
      assertStringIncludes(r.saida, "segredo");
      assert(
        !r.saida.includes("0123456789abcdef"),
        `${rotulo}: repetiu o valor`,
      );
      assert(!r.saida.includes("eyJhbGci"), `${rotulo}: repetiu o valor`);
      assertEquals(fotografia(raiz), antes, rotulo);
    }
  });
});

Deno.test("--lote não mistura com os argumentos de uma loja só, não repete e exige valor — uso errado (saída 2)", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const f = arquivoDeLote([A]);
    try {
      for (const args of [
        ["--lote", f, "--loja", A.loja],
        ["--lote", f, "--projeto", A.projeto],
        ["--lote", f, "--nome", A.nome],
        ["--lote", f, "--dominio", "https://x.exemplo.com"],
        ["--lote", f, "--chave-publica", CHAVE_PUBLICA],
        ["--lote", f, "--ensaio"],
        ["--lote", f, "--lote", f],
        ["--lote"],
        ["--lote", "--aplicar"],
      ]) {
        const r = await cadastrar(raiz, [...args, "--aplicar"]);
        assertEquals(r.codigo, 2, `${args.join(" ")}: ${r.saida}`);
        assertEquals(fotografia(raiz), antes);
      }
    } finally {
      Deno.removeSync(f);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. O plano em processo: ordem e pureza
// ---------------------------------------------------------------------------
Deno.test("planejarLote: devolve as mudanças na ordem segura, não toca o disco e só acusa o que está errado", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const plano = cadastro.planejarLote([A, B, SENTINELA, C], raiz);
    assertEquals(plano.motivos, []);
    const rels = plano.mudancas.map((m) => m.rel);
    assertEquals(rels[0], REL_LOJAS);
    assertEquals(rels.at(-2), REL_CANAIS);
    assertEquals(rels.at(-1), REL_POLITICA);
    assert(rels.slice(1, -2).every((r) => r.startsWith(".github/workflows/")));
    assertEquals(new Set(rels).size, rels.length, "arquivo repetido no plano");
    assertEquals(
      plano.entradas.map((e) => e.estado),
      ["entra", "entra", "entra", "entra"],
    );
    assertEquals(fotografia(raiz), antes, "o plano escreveu");

    const ruim = cadastro.planejarLote(
      [A, { loja: "x", projeto: "curto", nome: "x" }],
      raiz,
    );
    assertEquals(ruim.entradas[0].motivos, []);
    assert(ruim.entradas[1].motivos.length > 0);
    assertEquals(fotografia(raiz), antes);
  });
});
