// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-require -- teste: as chaves vêm de constantes e do cadastro de fixture; os módulos exigidos são os de scripts/frota deste repositório. */
/**
 * O CADASTRO DA LOJA NOVA nos arquivos do repositório que listam as lojas
 * (nova-loja B5, 26/11/2026; scripts/frota/cadastro-da-loja.mjs).
 *
 * Tudo roda numa CÓPIA temporária da árvore (os scripts de frota, os dois
 * cadastros, a política e os workflows): nenhum arquivo real é tocado e
 * nenhuma loja de verdade é cadastrada.
 *
 * O QUE ESTES TESTES MEDEM:
 *  1. Sem --aplicar: o comando mostra o diff e o SQL e NÃO escreve nada (os
 *     bytes de todos os arquivos da árvore ficam iguais).
 *  2. Com --aplicar: a loja entra em lojas.json (assinante, segredo da ORG
 *     CENTRAL SUPABASE_ACCESS_TOKEN_LOJAS, o mesmo para toda loja nova, A9 do
 *     plano da org central; functionsNomeadas true), em
 *     canais-de-backend.json (o mesmo canal das assinantes) e nos 8 workflows
 *     (pelo GERADOR), e o resultado passa nas guardas que já existem:
 *     validarCadastro, lerCanais, a concordância dos dois cadastros e o
 *     `lojas-nos-workflows.cjs --conferir`.
 *  3. As lojas que já existem ficam byte a byte iguais: o diff fora da loja
 *     nova é vazio (IKCOUS, Savy, os alvos legado e a política, onde moram as
 *     lojas de teste descontinuadas).
 *  4. Rodar duas vezes não muda nada; cadastro interrompido no meio converge.
 *  5. Recusa: slug repetido com outro ref, ref de outra loja, a mesma loja com
 *     outro nome, slug/ref/nome/domínio/chave fora do formato, workflows já
 *     fora de sincronia. A SEGUNDA loja nova (o mesmo segredo da org) NÃO é
 *     recusada por "um segredo por loja".
 *  6. O SQL da caderneta (frota_lojas) só é GERADO: a loja NASCE EM PREPARO (BEGIN, INSERT sem
 *     ON CONFLICT, frota_mudar_estado ativa->adormecida, COMMIT; 02/12/2026).
 *  7. CRLF é preservado.
 *  8. O ENDEREÇO DE RESERVA (A10, 01/12/2026): o canal novo declara o seu
 *     `enderecoDeReserva` (<slug>.vercel.app, o que o passo `endereco` reserva)
 *     e o MESMO endereço entra em politica.json (`enderecosDeReserva`), sem
 *     duplicar na segunda rodada; o resultado passa pelo tests/frota_reserva_test.ts
 *     de verdade (uma cópia dele roda na árvore temporária).
 */
import { createRequire } from "node:module";
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import * as cadastro from "../scripts/frota/cadastro-da-loja.mjs";
import { REFS_PROTEGIDOS } from "../scripts/frota/nova-loja.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import { lerCanais } from "../scripts/frota/publicar-release.mjs";
import {
  cadastroDePartida,
  gravarPartida,
} from "./fixtures/frota-de-partida.ts";
import { problemasDaListaDeEnsaio } from "./fixtures/frota-lista-de-ensaio.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const lojasMod = require(join(RAIZ, "scripts/frota/lojas.cjs"));
const gerador = require(join(RAIZ, "scripts/frota/lojas-nos-workflows.cjs"));

const SCRIPT_REL = "scripts/frota/cadastro-da-loja.mjs";
const ARQUIVOS_COPIADOS = [
  SCRIPT_REL,
  "scripts/frota/lojas.cjs",
  "scripts/frota/lojas-nos-workflows.cjs",
  // o gerador lê o NOME do segredo da org central (desenho (b) da A4, 26/11)
  "scripts/frota/org-central.cjs",
  "scripts/frota/org-central.json",
  "scripts/frota/lojas.json",
  "scripts/frota/canais-de-backend.json",
  "scripts/frota/politica.json",
  // o cadastro importa REFS_PROTEGIDOS do nova-loja.mjs (a mesma lista fixa,
  // não uma cópia): o nova-loja e o que ele importa vêm junto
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
const WORKFLOWS_POR_LOJA = [
  "aplicar-migrations.yml",
  "conferir-banco-da-loja.yml",
  "publicar-functions.yml",
  "instalar-chave-da-loja.yml",
  "medir-auth-da-loja.yml",
  "ativar-email-do-login.yml",
  "ativar-google-do-login.yml",
  "login-da-loja.yml",
  "objetos-da-frota.yml",
];

// A loja INVENTADA: slug, ref e nome que não existem em lugar nenhum.
const NOVA = "loja-da-ana";
const REF_NOVA = "qwertyuiopasdfghjklz";
const NOME_NOVO = "Loja da Ana";
// A9 do plano da org central: a loja nova nasce no segredo da ORG (o mesmo de
// toda loja nova; scripts/frota/org-central.json, segredoDoGitHub), nunca no
// SUPABASE_ACCESS_TOKEN_<SLUG> do modelo antigo (um segredo por loja estoura o
// teto de 100 segredos do repositório por volta da loja nº 90).
const SEGREDO_DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const SEGREDO_DERIVADO = "SUPABASE_ACCESS_TOKEN_LOJA_DA_ANA";
// O endereço de reserva da loja nova: <slug>.vercel.app, o mesmo que o passo
// `endereco` do nova-loja.mjs reserva na Vercel (dominioDaLoja).
const ENDERECO_NOVO = `${NOVA}.vercel.app`;
const CHAVE_PUBLICA = "sb_publishable_exemplo-de-teste_123";
// A release que a produção serve (o --sha: 40 hex minúsculos; a base para acordar a loja depois).
const SHA_NO_AR = "0123456789abcdef0123456789abcdef01234567";
const REF_SAVY = "gnjsrucsmjkajijrakzr";
const REF_CAF = "cafkrminfnokvgjqtkle";
const ARGS_NOVA = ["--loja", NOVA, "--projeto", REF_NOVA, "--nome", NOME_NOVO];

const dec = new TextDecoder();

/** Cópia da árvore mínima: scripts de frota, cadastros, política e workflows,
 * com os cadastros no ponto de partida (só as quatro de sempre): loja já
 * cadastrada no repositório não muda o que estes testes descrevem. */
function arvore(): string {
  const raiz = Deno.makeTempDirSync({ prefix: "cadastro-da-loja-" });
  const copiar = (rel: string) => {
    const destino = join(raiz, rel);
    Deno.mkdirSync(join(destino, ".."), { recursive: true });
    Deno.copyFileSync(join(RAIZ, rel), destino);
  };
  for (const rel of ARQUIVOS_COPIADOS) copiar(rel);
  for (const e of Deno.readDirSync(join(RAIZ, ".github/workflows")))
    if (e.isFile && e.name.endsWith(".yml"))
      copiar(`.github/workflows/${e.name}`);
  gravarPartida(raiz);
  return raiz;
}

/** Todos os arquivos da árvore, caminho relativo → bytes como texto latin1. */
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

async function noArvoreOriginal(fn: (raiz: string) => Promise<void>) {
  const raiz = arvore();
  try {
    await fn(raiz);
  } finally {
    Deno.removeSync(raiz, { recursive: true });
  }
}

/** As guardas que já existem (frota_lojas_test, publicar-release), sobre a árvore. */
async function passaNasGuardas(raiz: string) {
  const cad = lojasMod.carregarLojas(join(raiz, "scripts/frota/lojas.json"));
  const canais = lerCanais(join(raiz, "scripts/frota/canais-de-backend.json"));
  // os dois cadastros concordam (a mesma régua de tests/frota_lojas_test.ts)
  const nomeadas = [
    "send-order-confirmation",
    "calculate-shipping",
    "notify-new-order",
    "send-otp-email",
    "melhor-envio-etiqueta",
    "send-push",
    "credenciais-email",
    "auth-send-email",
  ];
  for (const [ref, c] of Object.entries(canais.canais)) {
    for (const alvo of [c.migrations, c.functions]) {
      const loja = lojasMod.lojaDoProjeto(alvo, cad);
      assert(loja, `canal ${ref}: alvo ${alvo} não está no lojas.json`);
      assertEquals(loja.classe, "assinante");
      assertEquals(loja.ref, ref);
      assertEquals(loja.refDasFunctions, ref);
    }
    assertEquals(
      lojasMod.lojaDoProjeto(c.functions, cad).functionsNomeadas,
      nomeadas.every((n) => c.functionsPublicaveis.includes(n)),
      `canal ${ref}: functionsNomeadas e functionsPublicaveis divergem`,
    );
  }
  // os workflows em sincronia com o cadastro (o gerador de verdade, na árvore)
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
  return { cad, canais };
}

// ---------------------------------------------------------------------------
// 1. Sem --aplicar: nada é escrito
// ---------------------------------------------------------------------------
Deno.test("sem --aplicar: mostra o diff e o SQL e não escreve nenhum byte", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await cadastrar(raiz, [
      ...ARGS_NOVA,
      "--chave-publica",
      CHAVE_PUBLICA,
      "--sha",
      SHA_NO_AR,
    ]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(fotografia(raiz), antes, "o ensaio escreveu na árvore");
    assertStringIncludes(r.saida, `+    "${NOVA}": {`);
    assertStringIncludes(r.saida, `"segredoDoToken": "${SEGREDO_DA_ORG}"`);
    assert(
      !r.saida.includes(SEGREDO_DERIVADO),
      "o segredo do modelo antigo (um por loja) não sai mais",
    );
    // o passo a passo não manda mais o dono criar um segredo para esta loja
    assertStringIncludes(r.saida, "nenhum segredo novo por loja");
    // ...mas o da org pode ainda não existir: o texto não o dá como criado
    assertStringIncludes(r.saida, "se ainda não existe, crie agora");
    assertStringIncludes(r.saida, "a loja não recebe versão");
    assertStringIncludes(r.saida, "o workflow para com erro claro");
    assert(!r.saida.includes("criado UMA vez"), "dá o segredo como criado");
    assertStringIncludes(r.saida, `"${REF_NOVA}": {`);
    assertStringIncludes(r.saida, `secrets.${SEGREDO_DA_ORG}`);
    assertStringIncludes(r.saida, "INSERT INTO public.frota_lojas");
    assertStringIncludes(r.saida, "ENSAIO");
    assertStringIncludes(r.saida, "--aplicar");
  });
});

// ---------------------------------------------------------------------------
// 2. Com --aplicar: todos os lugares, e as guardas de hoje aceitam
// ---------------------------------------------------------------------------
Deno.test("com --aplicar: a loja entra em lojas.json, canais e nos 8 workflows, e passa nas guardas existentes", async () => {
  await noArvoreOriginal(async (raiz) => {
    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);

    const bruto = JSON.parse(ler(raiz, "scripts/frota/lojas.json"));
    assertEquals(Object.keys(bruto.lojas).at(-1), NOVA, "entra no fim");
    assertEquals(bruto.lojas[NOVA], {
      ref: REF_NOVA,
      classe: "assinante",
      apelido: NOME_NOVO,
      segredoDoToken: SEGREDO_DA_ORG,
      functionsNomeadas: true,
    });
    // o nome do teste é o do org-central.json (não um literal que envelhece)
    assertEquals(
      JSON.parse(ler(raiz, "scripts/frota/org-central.json")).segredoDoGitHub,
      SEGREDO_DA_ORG,
    );
    // a IKCOUS e a Savy NÃO migram: cada uma segue no segredo próprio
    assertEquals(
      bruto.lojas["ikcous-publicada"].segredoDoToken,
      "SUPABASE_ACCESS_TOKEN_IKCOUS",
    );
    assertEquals(bruto.lojas.savy.segredoDoToken, "SUPABASE_ACCESS_TOKEN_SAVY");

    const { cad, canais } = await passaNasGuardas(raiz);
    assertEquals(lojasMod.lojaDoProjeto(NOVA, cad).refDasFunctions, REF_NOVA);
    const savy = canais.canais[REF_SAVY];
    assertEquals(Object.keys(canais.canais).at(-1), REF_NOVA);
    assertEquals(canais.canais[REF_NOVA], {
      nome: NOME_NOVO,
      migrations: NOVA,
      functions: NOVA,
      enderecoDeReserva: ENDERECO_NOVO,
      projetosNoMesmoBanco: [],
      functionsPublicaveis: savy.functionsPublicaveis,
    });

    for (const nome of WORKFLOWS_POR_LOJA) {
      const texto = ler(raiz, `.github/workflows/${nome}`);
      const doc = parse(texto);
      const projeto = (doc.on ?? doc[true]).workflow_dispatch.inputs.projeto;
      assertEquals(projeto.type, "string", `${nome}: projeto deve ser string`);
      assert(
        !Object.hasOwn(projeto, "options"),
        `${nome}: projeto com options`,
      );
      assert(
        !texto.includes("LOJAS-OPCOES"),
        `${nome}: ainda tem LOJAS-OPCOES`,
      );
      assertStringIncludes(texto, `secrets.${SEGREDO_DA_ORG}`, nome);
      assert(!texto.includes(SEGREDO_DERIVADO), `${nome}: segredo derivado`);
      // o segredo da org entra com a guarda POSITIVA de tamanho fixo (o nome
      // que o passo que validou a loja gravou), nunca com a guarda por loja
      const doSegredo = texto
        .split("\n")
        .filter((x) => x.includes(SEGREDO_DA_ORG));
      assert(doSegredo.length >= 1, nome);
      for (const l of doSegredo) {
        assertStringIncludes(
          l,
          `.outputs.segredo == '${SEGREDO_DA_ORG}' && secrets.${SEGREDO_DA_ORG}`,
          `${nome}: segredo da org sem a guarda do passo`,
        );
        assert(!l.includes(`'${NOVA}'`), `${nome}: guarda por loja:\n${l}`);
      }
    }
    // Desde o #1923 o mapa do grupo de concorrência guarda só as lojas que
    // dividem banco com outra; loja de banco próprio usa o próprio nome.
    const aplicar = ler(raiz, ".github/workflows/aplicar-migrations.yml");
    assert(
      !aplicar.includes(`"${NOVA}":`),
      "grupo de concorrência: loja de banco próprio não entra no mapa",
    );
    assertStringIncludes(
      aplicar,
      "[inputs.projeto] || inputs.projeto }}",
      "grupo de concorrência por banco cai no próprio nome da loja",
    );
    assertStringIncludes(r.saida, "gravado");
  });
});

Deno.test("a SEGUNDA e a TERCEIRA loja da org: só os três cadastros mudam, nenhum workflow (a linha do segredo da org já está lá)", async () => {
  await noArvoreOriginal(async (raiz) => {
    const primeira = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(primeira.codigo, 0, primeira.saida);
    for (const [slug, ref] of [
      ["loja-da-bia", "zxcvbnmasdfghjklqwer"],
      ["loja-da-cris", "plmoknijbuhvygctfxrz"],
    ]) {
      const antes = fotografia(raiz);
      const r = await cadastrar(raiz, [
        "--loja",
        slug,
        "--projeto",
        ref,
        "--nome",
        slug,
        "--aplicar",
      ]);
      assertEquals(r.codigo, 0, r.saida);
      const depois = fotografia(raiz);
      assertEquals(
        Object.keys(depois)
          .filter((k) => depois[k] !== antes[k])
          .sort(),
        [
          "scripts/frota/canais-de-backend.json",
          "scripts/frota/lojas.json",
          "scripts/frota/politica.json",
        ],
        slug,
      );
      const { cad } = await passaNasGuardas(raiz);
      assertEquals(
        lojasMod.lojaDoProjeto(slug, cad).segredoDoToken,
        SEGREDO_DA_ORG,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 3. As lojas que já existem: byte a byte
// ---------------------------------------------------------------------------
/** `depois` é `antes` com UM trecho inserido; devolve o trecho. */
function trechoInserido(antes: string, depois: string): string {
  let i = 0;
  while (i < antes.length && antes[i] === depois[i]) i++;
  const inserido = depois.slice(i, depois.length - (antes.length - i));
  assertEquals(
    depois,
    antes.slice(0, i) + inserido + antes.slice(i),
    "o arquivo mudou fora de um trecho único inserido",
  );
  return inserido;
}

Deno.test("as lojas que já existem ficam byte a byte iguais: o diff fora da loja nova é vazio", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    const depois = fotografia(raiz);

    const mudaram = Object.keys(depois).filter((k) => depois[k] !== antes[k]);
    assertEquals(Object.keys(depois).sort(), Object.keys(antes).sort());
    assertEquals(
      mudaram.sort(),
      [
        "scripts/frota/canais-de-backend.json",
        "scripts/frota/lojas.json",
        "scripts/frota/politica.json",
        ...WORKFLOWS_POR_LOJA.map((n) => `.github/workflows/${n}`),
      ].sort(),
      "só os dois cadastros, a reserva da política e os workflows por loja podem mudar",
    );

    // lojas.json e canais: UM trecho inserido, que não cita loja existente
    const existentes = ["loja", "sandbox", "ikcous-publicada", "savy"];
    for (const rel of [
      "scripts/frota/lojas.json",
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/politica.json",
    ]) {
      const ins = trechoInserido(antes[rel], depois[rel]);
      for (const x of [...existentes, REF_CAF, REF_SAVY, "IKCOUS", "Savy"])
        assert(!ins.includes(`"${x}"`), `${rel}: o trecho novo cita ${x}`);
      if (rel.endsWith("politica.json")) {
        // a política ganha UM endereço, no fim da lista, e mais nada
        assertEquals(ins.trim().replace(/^,\s*/, ""), `"${ENDERECO_NOVO}"`);
        const pa = JSON.parse(antes[rel]);
        const pd = JSON.parse(depois[rel]);
        assertEquals(pd.enderecosDeReserva, [
          ...pa.enderecosDeReserva,
          ENDERECO_NOVO,
        ]);
        for (const k of Object.keys(pa))
          if (k !== "enderecosDeReserva")
            assertEquals(JSON.stringify(pd[k]), JSON.stringify(pa[k]), k);
        continue;
      }
      const a = JSON.parse(antes[rel]);
      const d = JSON.parse(depois[rel]);
      const mapaA = a.lojas ?? a.canais;
      const mapaD = d.lojas ?? d.canais;
      for (const k of Object.keys(mapaA))
        assertEquals(JSON.stringify(mapaD[k]), JSON.stringify(mapaA[k]), k);
      // o resto da raiz (comentários, provas de objetos) igual
      for (const k of Object.keys(a))
        if (k !== "lojas" && k !== "canais")
          assertEquals(JSON.stringify(d[k]), JSON.stringify(a[k]), k);
    }

    // o canal novo tem o MESMO texto (formato do biome) que o da Savy, trocando
    // só nome, alvo e o endereço de reserva: o da Savy é dela
    // (tests/frota_reserva_test.ts reprova endereço declarado por dois canais),
    // o da loja nova é o dela (<slug>.vercel.app)
    const canaisTxt = depois["scripts/frota/canais-de-backend.json"];
    const bloco = (ref: string) => {
      const ini = canaisTxt.indexOf(`    "${ref}": {`);
      return canaisTxt.slice(ini, canaisTxt.indexOf("\n    }", ini) + 6);
    };
    const linhaDaReservaDaSavy = /(\r?\n {6}"enderecoDeReserva": )"[^"]*",/;
    assert(linhaDaReservaDaSavy.test(bloco(REF_SAVY)), bloco(REF_SAVY));
    assertEquals(
      bloco(REF_NOVA),
      bloco(REF_SAVY)
        .replace(linhaDaReservaDaSavy, `$1"${ENDERECO_NOVO}",`)
        .replace(REF_SAVY, REF_NOVA)
        .replace('"nome": "Savy"', `"nome": "${NOME_NOVO}"`)
        .replaceAll('"savy"', `"${NOVA}"`),
    );

    // workflows: só linhas da loja nova (a cadeia única e o grupo por banco são
    // reescritos com ela); nenhuma linha some além dessas duas
    const GRUPO = "group: banco-da-loja-${{ fromJSON('";
    for (const nome of WORKFLOWS_POR_LOJA) {
      const rel = `.github/workflows/${nome}`;
      const a = antes[rel].split("\n");
      const n = depois[rel].split("\n");
      const novas = n.filter((l) => !a.includes(l));
      assert(
        novas.length >= 1 &&
          novas.every(
            (l) =>
              l.includes(SEGREDO_DA_ORG) ||
              (l.includes(GRUPO) && l.includes(`"${NOVA}":"${REF_NOVA}"`)),
          ),
        `${nome}: linhas novas inesperadas:\n${novas.join("\n")}`,
      );
      const sumiram = a.filter((l) => !n.includes(l));
      assert(
        sumiram.every(
          (l) =>
            l.includes("SUPABASE_ACCESS_TOKEN: ${{ inputs.projeto ==") ||
            l.includes(GRUPO),
        ),
        `${nome}: linhas sumiram:\n${sumiram.join("\n")}`,
      );
      // sem a loja nova, o gerador devolve o arquivo de antes
      assertEquals(
        gerador.sincronizar(depois[rel], cadastroDePartida()),
        antes[rel],
        nome,
      );
    }
  });
});

Deno.test("campo que o cadastro não conhece, nas lojas que já existem, sai byte a byte igual e não vaza para a loja nova", async () => {
  // O próximo campo de canal (como o enderecoDeReserva de 26/11/2026) chega
  // antes de o cadastro saber dele: as lojas existentes não podem perdê-lo, e a
  // loja nova não pode herdar o valor de outra. (lojas.json tem lista FECHADA de
  // campos em lojas.cjs: campo desconhecido ali já é recusa, não entra aqui.)
  await noArvoreOriginal(async (raiz) => {
    const rel = "scripts/frota/canais-de-backend.json";
    const original = ler(raiz, rel);
    const comCampo = original
      .replace(
        /(\r?\n)( {6})"projetosNoMesmoBanco": /g,
        (_m, eol, recuo) =>
          `${eol}${recuo}"campoFuturo": { "x": [1, "dois"] },${eol}${recuo}"projetosNoMesmoBanco": `,
      )
      .replace(/^\{(\r?\n)/, (_m, eol) => `{${eol}  "_campoFuturo": 7,${eol}`);
    const brutoAntes = JSON.parse(comCampo);
    const refsExistentes = Object.keys(brutoAntes.canais);
    assert(refsExistentes.length >= 2);
    for (const r of refsExistentes)
      assertEquals(brutoAntes.canais[r].campoFuturo, { x: [1, "dois"] }, r);
    Deno.writeTextFileSync(join(raiz, rel), comCampo);

    const antes = fotografia(raiz);
    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    const depois = fotografia(raiz);

    const ins = trechoInserido(antes[rel], depois[rel]);
    assert(!ins.includes("campoFuturo"), ins);
    const d = JSON.parse(depois[rel]);
    assertEquals(d._campoFuturo, 7);
    for (const ref of refsExistentes)
      assertEquals(
        JSON.stringify(d.canais[ref]),
        JSON.stringify(brutoAntes.canais[ref]),
        ref,
      );
    assert(!Object.hasOwn(d.canais[REF_NOVA], "campoFuturo"));
    // a política só ganha o endereço da loja nova (a reserva, A10)
    assertEquals(
      JSON.parse(depois["scripts/frota/politica.json"]).enderecosDeReserva,
      [
        ...JSON.parse(antes["scripts/frota/politica.json"]).enderecosDeReserva,
        ENDERECO_NOVO,
      ],
    );

    // e a segunda rodada continua sem mudar nada
    assertEquals(
      (await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"])).codigo,
      0,
    );
    assertEquals(fotografia(raiz), depois);
  });
});

// ---------------------------------------------------------------------------
// 4. Idempotência e cadastro interrompido no meio
// ---------------------------------------------------------------------------
Deno.test("segunda rodada não muda nada (com e sem --aplicar)", async () => {
  await noArvoreOriginal(async (raiz) => {
    assertEquals(
      (await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"])).codigo,
      0,
    );
    const depois1 = fotografia(raiz);
    const r2 = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r2.codigo, 0, r2.saida);
    assertStringIncludes(r2.saida, "nada a fazer");
    assertEquals(fotografia(raiz), depois1);
    const r3 = await cadastrar(raiz, ARGS_NOVA);
    assertEquals(r3.codigo, 0, r3.saida);
    assertStringIncludes(r3.saida, "nada a fazer");
    assertEquals(fotografia(raiz), depois1);
  });
});

// A9 do plano da org central: o segredo da org é de TODA loja nova. A segunda
// não pode ser recusada por "um segredo por loja", e a linha do segredo nos
// workflows não cresce com ela (a guarda é de tamanho fixo).
const SEGUNDA = "loja-da-bia";
const REF_SEGUNDA = "zxcvbnmasdfghjklqwer";
const ARGS_SEGUNDA = [
  "--loja",
  SEGUNDA,
  "--projeto",
  REF_SEGUNDA,
  "--nome",
  "Loja da Bia",
];

Deno.test("a SEGUNDA loja nova divide o segredo da org: não é recusada, os workflows ficam byte a byte iguais, e as lojas de antes seguem iguais", async () => {
  await noArvoreOriginal(async (raiz) => {
    const original = fotografia(raiz);
    const r1 = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r1.codigo, 0, r1.saida);
    const depois1 = fotografia(raiz);

    // ensaio da segunda: aceita, mostra o segredo da org, não escreve
    const e2 = await cadastrar(raiz, ARGS_SEGUNDA);
    assertEquals(e2.codigo, 0, e2.saida);
    assert(!e2.saida.includes("um segredo por loja"), e2.saida);
    assert(!e2.saida.includes("RECUSADO"), e2.saida);
    assertStringIncludes(e2.saida, `"segredoDoToken": "${SEGREDO_DA_ORG}"`);
    assertEquals(fotografia(raiz), depois1, "o ensaio escreveu");

    const r2 = await cadastrar(raiz, [...ARGS_SEGUNDA, "--aplicar"]);
    assertEquals(r2.codigo, 0, r2.saida);
    const depois2 = fotografia(raiz);

    const bruto = JSON.parse(depois2["scripts/frota/lojas.json"]);
    assertEquals(bruto.lojas[NOVA].segredoDoToken, SEGREDO_DA_ORG);
    assertEquals(bruto.lojas[SEGUNDA].segredoDoToken, SEGREDO_DA_ORG);
    // a primeira loja nova e as de antes: byte a byte iguais
    const antes = JSON.parse(depois1["scripts/frota/lojas.json"]);
    for (const k of Object.keys(antes.lojas))
      assertEquals(
        JSON.stringify(bruto.lojas[k]),
        JSON.stringify(antes.lojas[k]),
        k,
      );
    const deHoje = JSON.parse(original["scripts/frota/lojas.json"]);
    for (const k of Object.keys(deHoje.lojas))
      assertEquals(
        JSON.stringify(bruto.lojas[k]),
        JSON.stringify(deHoje.lojas[k]),
        k,
      );
    await passaNasGuardas(raiz);

    // workflows: sem LOJAS-OPCOES e com o segredo da org de tamanho fixo, a
    // segunda loja da org não muda NENHUM byte em nenhum dos 9 workflows
    for (const nome of WORKFLOWS_POR_LOJA) {
      const rel = `.github/workflows/${nome}`;
      assertEquals(
        depois2[rel],
        depois1[rel],
        `${nome}: workflow não deve mudar ao cadastrar a 2ª loja da org`,
      );
      const linhasDaOrg = (ls: string[]) =>
        ls.filter((l) => l.includes(SEGREDO_DA_ORG));
      assert(linhasDaOrg(depois2[rel].split("\n")).length >= 1, nome);
    }

    // e a segunda rodada da segunda loja não muda nada
    const r3 = await cadastrar(raiz, [...ARGS_SEGUNDA, "--aplicar"]);
    assertEquals(r3.codigo, 0, r3.saida);
    assertStringIncludes(r3.saida, "nada a fazer");
    assertEquals(fotografia(raiz), depois2);
  });
});

Deno.test("cadastro interrompido no meio (só lojas.json gravado, ou lojas.json e workflows) converge na rodada seguinte", async () => {
  await noArvoreOriginal(async (referencia) => {
    const original = fotografia(referencia);
    await cadastrar(referencia, [...ARGS_NOVA, "--aplicar"]);
    const fim = fotografia(referencia);
    for (const restaurar of [
      // parou depois de lojas.json
      (rel: string) => rel !== "scripts/frota/lojas.json",
      // parou depois dos workflows (falta só o canal)
      (rel: string) => rel === "scripts/frota/canais-de-backend.json",
    ]) {
      await noArvoreOriginal(async (raiz) => {
        await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
        for (const rel of Object.keys(original))
          if (restaurar(rel))
            Deno.writeFileSync(
              join(raiz, rel),
              Uint8Array.from(original[rel], (c) => c.charCodeAt(0)),
            );
        const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
        assertEquals(r.codigo, 0, r.saida);
        assertEquals(fotografia(raiz), fim);
      });
    }
  });
});

// ---------------------------------------------------------------------------
// 5. Recusas — e nenhuma escreve
// ---------------------------------------------------------------------------
Deno.test("recusa slug repetido com outro ref, ref que já é de outra loja e a mesma loja com outro nome — sem escrever", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const casos = [
      {
        args: ["--loja", "savy", "--projeto", REF_NOVA, "--nome", "Savy"],
        espera: "outro ref",
      },
      {
        args: ["--loja", "sandbox", "--projeto", REF_NOVA, "--nome", "X"],
        espera: "outro ref",
      },
      {
        args: ["--loja", NOVA, "--projeto", REF_SAVY, "--nome", NOME_NOVO],
        espera: "savy",
      },
      {
        args: ["--loja", NOVA, "--projeto", REF_CAF, "--nome", NOME_NOVO],
        espera: "já é",
      },
      {
        // a Savy com o mesmo ref, mas este comando nunca altera loja existente
        args: ["--loja", "savy", "--projeto", REF_SAVY, "--nome", "Savy Nova"],
        espera: "não altera",
      },
      {
        // a IKCOUS: lojas.json igual (apelido CAF), mas o canal se chama IKCOUS
        args: [
          "--loja",
          "ikcous-publicada",
          "--projeto",
          REF_CAF,
          "--nome",
          "CAF",
        ],
        espera: "não altera",
      },
    ];
    for (const c of casos) {
      for (const extra of [[], ["--aplicar"]]) {
        const r = await cadastrar(raiz, [...c.args, ...extra]);
        assertEquals(r.codigo, 1, `${c.args.join(" ")}: ${r.saida}`);
        assertStringIncludes(r.saida, "RECUSADO");
        assertStringIncludes(r.saida, c.espera);
        assertEquals(fotografia(raiz), antes, c.args.join(" "));
      }
    }
  });
});

// O banco da IKCOUS e o da Savy (lojas que já vendem) não dependem do lojas.json
// para ficar de fora: a MESMA lista fixa do nova-loja.mjs (REFS_PROTEGIDOS) vale
// aqui. Para a prova, a árvore é adulterada até só essa lista sobrar: a loja do
// ref some do lojas.json, o canal dela some, e os workflows são regerados sem
// ela — sem a lista fixa, o cadastro passaria (revisão Opus do A9).
Deno.test("recusa o ref da IKCOUS, da Savy ou de outro da lista fixa REFS_PROTEGIDOS, mesmo com lojas.json, canais e workflows adulterados sem a loja", async () => {
  assert(REFS_PROTEGIDOS.includes(REF_CAF), "a lista perdeu a IKCOUS");
  assert(REFS_PROTEGIDOS.includes(REF_SAVY), "a lista perdeu a Savy");
  // a lista é a do nova-loja.mjs, importada; uma cópia no cadastro envelheceria
  const fonte = Deno.readTextFileSync(join(RAIZ, SCRIPT_REL));
  assertStringIncludes(
    fonte,
    'import { REFS_PROTEGIDOS } from "./nova-loja.mjs";',
  );
  for (const ref of REFS_PROTEGIDOS)
    assert(!fonte.includes(ref), `o cadastro copiou o ref ${ref}`);
  for (const refProtegido of REFS_PROTEGIDOS) {
    await noArvoreOriginal(async (raiz) => {
      const relLojas = "scripts/frota/lojas.json";
      const relCanais = "scripts/frota/canais-de-backend.json";
      const lojas = JSON.parse(ler(raiz, relLojas));
      for (const [p, l] of Object.entries(lojas.lojas))
        if (l.ref === refProtegido) delete lojas.lojas[p];
      Deno.writeTextFileSync(
        join(raiz, relLojas),
        `${JSON.stringify(lojas, null, 2)}\n`,
      );
      const canais = JSON.parse(ler(raiz, relCanais));
      delete canais.canais[refProtegido];
      Deno.writeTextFileSync(
        join(raiz, relCanais),
        `${JSON.stringify(canais, null, 2)}\n`,
      );
      const cad = lojasMod.carregarLojas(join(raiz, relLojas));
      for (const nome of WORKFLOWS_POR_LOJA) {
        const rel = `.github/workflows/${nome}`;
        Deno.writeTextFileSync(
          join(raiz, rel),
          gerador.sincronizar(ler(raiz, rel), cad),
        );
      }
      // controle: na árvore adulterada, um ref comum é aceito (as outras
      // guardas não recusam nada; quem recusa abaixo é só a lista fixa)
      const controle = await cadastrar(raiz, ARGS_NOVA);
      assertEquals(controle.codigo, 0, controle.saida);

      const antes = fotografia(raiz);
      for (const extra of [[], ["--aplicar"]]) {
        const r = await cadastrar(raiz, [
          "--loja",
          NOVA,
          "--projeto",
          refProtegido,
          "--nome",
          NOME_NOVO,
          ...extra,
        ]);
        assertEquals(r.codigo, 1, `${refProtegido} ${extra}: ${r.saida}`);
        assertStringIncludes(r.saida, "RECUSADO");
        assertStringIncludes(r.saida, `o ref ${refProtegido}`);
        assertStringIncludes(r.saida, "REFS_PROTEGIDOS");
        assertEquals(fotografia(raiz), antes, `${refProtegido}: escreveu`);
      }
    });
  }
});

Deno.test("recusa a loja já cadastrada com outro ref também depois de um cadastro (a segunda loja não sobrescreve a primeira)", async () => {
  await noArvoreOriginal(async (raiz) => {
    assertEquals(
      (await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"])).codigo,
      0,
    );
    const depois = fotografia(raiz);
    for (const args of [
      [
        "--loja",
        NOVA,
        "--projeto",
        "zzzzzzzzzzzzzzzzzzzz",
        "--nome",
        NOME_NOVO,
      ],
      ["--loja", NOVA, "--projeto", REF_NOVA, "--nome", "Outro Nome"],
      ["--loja", "outra-loja", "--projeto", REF_NOVA, "--nome", "Outra"],
    ]) {
      const r = await cadastrar(raiz, [...args, "--aplicar"]);
      assertEquals(r.codigo, 1, `${args.join(" ")}: ${r.saida}`);
      assertEquals(fotografia(raiz), depois, args.join(" "));
    }
  });
});

Deno.test("recusa slug, ref, nome, domínio e chave fora do formato, e argumento torto — uso errado, sem escrever", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const com = (troca: Record<string, string>, extra: string[] = []) => {
      const v = {
        "--loja": NOVA,
        "--projeto": REF_NOVA,
        "--nome": NOME_NOVO,
        ...troca,
      };
      return [...Object.entries(v).flat(), ...extra, "--aplicar"];
    };
    const casos = [
      com({ "--loja": "Loja-Da-Ana" }),
      com({ "--loja": "a" }),
      com({ "--loja": "1loja" }),
      com({ "--loja": "loja_da_ana" }),
      com({ "--loja": "__proto__" }),
      // o nome do segredo teria mais de 24 caracteres depois do prefixo
      com({ "--loja": "uma-loja-com-nome-comprido" }),
      com({ "--projeto": "qwertyuiopasdfghjkl" }),
      com({ "--projeto": "qwertyuiopasdfghjkl1" }),
      com({ "--projeto": "QWERTYUIOPASDFGHJKLZ" }),
      com({ "--nome": "" }),
      com({ "--nome": "Loja d'Ana" }),
      com({ "--nome": "Lojã" }),
      com({}, ["--dominio", "http://lojadaana.com.br"]),
      com({}, ["--dominio", "https://lojadaana.com.br/loja"]),
      com({}, ["--dominio", "https://lojadaana.com.br:8443"]),
      com({}, ["--dominio", "https://lojadaana.com.br/?x=1"]),
      com({}, ["--dominio", "https://localhost"]),
      com({}, ["--chave-publica", "sb_secret_abc"]),
      com({}, ["--chave-publica", "eyJhbGciOiJIUzI1NiJ9.e30.x"]),
      com({}, ["--outra", "x"]),
      com({}, ["--loja", "repetida"]),
      ["--loja", NOVA, "--projeto", REF_NOVA, "--aplicar"],
      ["--loja", NOVA, "--projeto", "--nome", NOME_NOVO],
    ];
    for (const args of casos) {
      const r = await cadastrar(raiz, args);
      assertEquals(r.codigo, 2, `${args.join(" ")}: ${r.saida}`);
      assertEquals(fotografia(raiz), antes, args.join(" "));
    }
  });
});

// A loja chamada `lojas` ganharia o segredo SUPABASE_ACCESS_TOKEN_LOJAS, que é o
// NOME do segredo da org central (scripts/frota/org-central.json): o passo a
// passo mandaria o dono gravar o token dela POR CIMA do da org e derrubaria
// todas as lojas da org (achado da revisão Opus de aac075e73, 26/11/2026).
Deno.test("recusa a loja cujo segredo derivado é o NOME do segredo da org central (--loja lojas) — uso errado, sem escrever", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    for (const aplicar of [[], ["--aplicar"]]) {
      const r = await cadastrar(raiz, [
        "--loja",
        "lojas",
        "--projeto",
        REF_NOVA,
        "--nome",
        NOME_NOVO,
        ...aplicar,
      ]);
      assertEquals(r.codigo, 2, r.saida);
      assertStringIncludes(r.saida, "SUPABASE_ACCESS_TOKEN_LOJAS");
      assertStringIncludes(r.saida, "segredo da org central");
      assertEquals(fotografia(raiz), antes, "escreveu na árvore");
    }
    // a loja com o nome da chave do cofre da org também é recusada: ela leria e
    // gravaria a autorização da org inteira como se fosse a dela
    const chave = await cadastrar(raiz, [
      "--loja",
      "org-ikcous-lojas",
      "--projeto",
      REF_NOVA,
      "--nome",
      NOME_NOVO,
      "--aplicar",
    ]);
    assertEquals(chave.codigo, 2, chave.saida);
    assertStringIncludes(chave.saida, "chave do cofre da org central");
    assertEquals(fotografia(raiz), antes, "escreveu na árvore");
    // o vizinho de nome parecido continua aceito (a recusa é pelo nome exato)
    const ok = await cadastrar(raiz, [
      "--loja",
      "lojas-da-ana",
      "--projeto",
      REF_NOVA,
      "--nome",
      NOME_NOVO,
    ]);
    assertEquals(ok.codigo, 0, ok.saida);
  });
});

Deno.test("recusa quando os workflows já estão fora de sincronia com lojas.json (o diff não seria só da loja nova)", async () => {
  await noArvoreOriginal(async (raiz) => {
    const rel = ".github/workflows/medir-auth-da-loja.yml";
    const texto = ler(raiz, rel);
    const linhaSavy =
      "          SUPABASE_ACCESS_TOKEN_SAVY: ${{ inputs.projeto == 'savy' && secrets.SUPABASE_ACCESS_TOKEN_SAVY || '' }}\n";
    const torto = texto.replace(linhaSavy, "");
    assert(
      torto !== texto,
      "fixture: a linha de segredo da savy não foi achada",
    );
    Deno.writeTextFileSync(join(raiz, rel), torto);
    const antes = fotografia(raiz);
    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "fora de sincronia");
    assertEquals(fotografia(raiz), antes);
  });
});

// ---------------------------------------------------------------------------
// 6. O SQL da caderneta: só gerado
// ---------------------------------------------------------------------------
const MOTIVO_EM_PREPARO = "por cadastro-da-loja: loja nova em preparo";

/** O script inteiro que o comando imprime para UMA loja (a transação da caderneta), a ordem exata. */
const scriptEsperado = (
  { slug, nome, dominio, ref, chave }: Record<string, string>,
  sha = SHA_NO_AR,
) =>
  [
    "BEGIN;",
    "INSERT INTO public.frota_lojas (id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa)",
    `VALUES ('${slug}', '${nome}', '${dominio}', '${ref}', 'https://${ref}.supabase.co', '${chave}', true);`,
    `SELECT * FROM public.frota_mudar_estado(p_id => '${slug}', p_ref => '${ref}', p_de => 'ativa', p_para => 'adormecida', p_sha => '${sha}', p_base => NULL, p_motivo => '${MOTIVO_EM_PREPARO}', p_confirmacao => NULL, p_valido_ate => clock_timestamp() + interval '30 minutes');`,
    "COMMIT;",
  ].join("\n");

Deno.test("o SQL da loja nova: NASCE EM PREPARO (INSERT sem ON CONFLICT + a porta ativa->adormecida, numa transação), nunca executado", async () => {
  await noArvoreOriginal(async (raiz) => {
    const padrao = await cadastrar(raiz, [
      ...ARGS_NOVA,
      "--chave-publica",
      CHAVE_PUBLICA,
      "--sha",
      SHA_NO_AR,
    ]);
    assertEquals(padrao.codigo, 0, padrao.saida);
    assertStringIncludes(
      padrao.saida,
      scriptEsperado({
        slug: NOVA,
        nome: NOME_NOVO,
        dominio: `${NOVA}.vercel.app`,
        ref: REF_NOVA,
        chave: CHAVE_PUBLICA,
      }),
    );
    // repetir o cadastro de loja que já está no ar a poria fora do ar: o INSERT nunca engole o conflito
    assert(!padrao.saida.includes("ON CONFLICT"), padrao.saida);
    assert(!padrao.saida.includes("DO NOTHING"), padrao.saida);
    // o texto diz o estado em que a loja nasce e o que significa o erro de repetição
    assertStringIncludes(padrao.saida, "EM PREPARO");
    assertStringIncludes(padrao.saida, "23505");
    assertStringIncludes(padrao.saida, "--acordar");
    // a conferência não lê a chave e agora mostra o estado e a release de base
    assertStringIncludes(
      padrao.saida,
      `SELECT id, nome, dominio_publico, project_ref, supabase_url, estado, estado_sha FROM public.frota_lojas WHERE id = '${NOVA}' OR project_ref = '${REF_NOVA}' OR dominio_publico = '${NOVA}.vercel.app';`,
    );
    assertStringIncludes(padrao.saida, "adormecida");

    const proprio = await cadastrar(raiz, [
      ...ARGS_NOVA,
      "--dominio",
      "https://Loja.DaAna.com.br/",
      "--chave-publica",
      CHAVE_PUBLICA,
      "--sha",
      SHA_NO_AR,
    ]);
    assertEquals(proprio.codigo, 0, proprio.saida);
    assertStringIncludes(proprio.saida, "'loja.daana.com.br'");
    assert(!proprio.saida.includes(".vercel.app'"), proprio.saida);

    // sem a chave pública: os arquivos do repo seguem; o SQL fica pendente
    const semChave = await cadastrar(raiz, [...ARGS_NOVA, "--sha", SHA_NO_AR]);
    assertEquals(semChave.codigo, 0, semChave.saida);
    assert(!semChave.saida.includes("INSERT INTO"), semChave.saida);
    assertStringIncludes(semChave.saida, "--chave-publica");

    // sem o --sha: o SQL também fica pendente (a porta exige a release de base), NUNCA sai só o INSERT
    const semSha = await cadastrar(raiz, [
      ...ARGS_NOVA,
      "--chave-publica",
      CHAVE_PUBLICA,
    ]);
    assertEquals(semSha.codigo, 0, semSha.saida);
    assert(!semSha.saida.includes("INSERT INTO"), semSha.saida);
    assert(!semSha.saida.includes("frota_mudar_estado"), semSha.saida);
    assertStringIncludes(semSha.saida, "PENDENTE");
    assertStringIncludes(semSha.saida, "--sha");

    // nada de rede nem banco no comando
    const fonte = ler(raiz, SCRIPT_REL);
    for (const proibido of [
      "fetch(",
      "child_process",
      'require("pg")',
      'from "pg"',
    ])
      assert(!fonte.includes(proibido), `o comando usa ${proibido}`);
  });
});

Deno.test("sqlDaCaderneta: a ordem BEGIN, INSERT, porta, COMMIT; uma só de cada; aspas do nome escapadas; o motivo é o padrão", () => {
  const ficha = {
    slug: NOVA,
    nome: "Loja d'Ana",
    dominio: `${NOVA}.vercel.app`,
    ref: REF_NOVA,
    chavePublica: CHAVE_PUBLICA,
    sha: SHA_NO_AR,
  };
  const { script, insert, adormecer, conferir } =
    cadastro.sqlDaCaderneta(ficha);
  assertEquals(script, `BEGIN;\n${insert}\n${adormecer}\nCOMMIT;`);
  const ordem = ["BEGIN;", "INSERT INTO", "frota_mudar_estado(", "COMMIT;"].map(
    (t) => script.indexOf(t),
  );
  assert(
    ordem.every((i) => i >= 0),
    script,
  );
  assertEquals(
    [...ordem].sort((a, b) => a - b),
    ordem,
    "ordem trocada",
  );
  for (const t of ["BEGIN;", "INSERT INTO", "frota_mudar_estado(", "COMMIT;"])
    assertEquals(script.split(t).length - 1, 1, `${t} deve aparecer uma vez`);
  assertStringIncludes(script, "'Loja d''Ana'");
  assertStringIncludes(script, `p_motivo => '${MOTIVO_EM_PREPARO}'`);
  assertEquals(cadastro.MOTIVO_EM_PREPARO, MOTIVO_EM_PREPARO);
  assertStringIncludes(script, `p_sha => '${SHA_NO_AR}'`);
  assertStringIncludes(script, "p_de => 'ativa', p_para => 'adormecida'");
  assert(!script.includes("ON CONFLICT"), script);
  // a conferência é só leitura
  assert(/^SELECT /.test(conferir) && !/INSERT|UPDATE|DELETE/.test(conferir));
});

Deno.test("sqlDaCaderneta: sem --sha o script não existe (nunca só o INSERT, que deixaria a loja ativa)", () => {
  const ficha = {
    slug: NOVA,
    nome: NOME_NOVO,
    dominio: `${NOVA}.vercel.app`,
    ref: REF_NOVA,
    chavePublica: CHAVE_PUBLICA,
  };
  assertThrows(() => cadastro.sqlDaCaderneta(ficha), Error, "sha");
  assertThrows(
    () => cadastro.sqlDaCaderneta({ ...ficha, sha: "ABC" }),
    Error,
    "sha",
  );
  // 40 caracteres, mas não hexadecimais minúsculos: a porta recusaria no banco; aqui já recusa
  assertThrows(
    () => cadastro.sqlDaCaderneta({ ...ficha, sha: "G".repeat(40) }),
    Error,
    "sha",
  );
  assertThrows(
    () => cadastro.sqlDaCaderneta({ ...ficha, sha: "A".repeat(40) }),
    Error,
    "sha",
  );
});

Deno.test("--sha: 40 hex minúsculos, uma vez só, com valor — uso errado (saída 2) e nada gravado", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    for (const args of [
      ["--sha", "abc"],
      ["--sha", "A".repeat(40)],
      ["--sha", `${"a".repeat(39)}g`],
      ["--sha", SHA_NO_AR, "--sha", SHA_NO_AR],
      ["--sha"],
    ]) {
      const r = await cadastrar(raiz, [...ARGS_NOVA, ...args, "--aplicar"]);
      assertEquals(r.codigo, 2, `${args.join(" ")}: ${r.saida}`);
      assertEquals(fotografia(raiz), antes);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. Fim de linha
// ---------------------------------------------------------------------------
Deno.test("CRLF é preservado nos dois cadastros e nos workflows", async () => {
  await noArvoreOriginal(async (raiz) => {
    const crlf = [
      "scripts/frota/lojas.json",
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/politica.json",
      ".github/workflows/medir-auth-da-loja.yml",
    ];
    for (const rel of crlf)
      Deno.writeTextFileSync(
        join(raiz, rel),
        ler(raiz, rel).replace(/\r?\n/g, "\r\n"),
      );
    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    for (const rel of crlf) {
      const t = ler(raiz, rel);
      assertStringIncludes(
        t,
        rel.endsWith(".yml") ? SEGREDO_DA_ORG : NOVA,
        rel,
      );
      assert(!/[^\r]\n/.test(t), `${rel}: LF solto depois do cadastro`);
    }
    assertStringIncludes(
      ler(raiz, "scripts/frota/politica.json"),
      ENDERECO_NOVO,
    );
    // arquivo LF continua LF
    const lf = ler(raiz, "scripts/frota/org-central.json");
    assert(!lf.includes("\r"), "arquivo LF ganhou CR");
  });
});

// ---------------------------------------------------------------------------
// 8. O endereço de reserva (A10, 01/12/2026)
// ---------------------------------------------------------------------------
// Antes: o canal nascia sem `enderecoDeReserva` e nada editava politica.json, e o
// tests/frota_reserva_test.ts reprovava o PR de cadastro (check "Testes (Deno —
// edge + unit)") até alguém editar dois arquivos à mão. Agora o cadastro gera os
// dois, e o teste de verdade (uma cópia dele, rodando na árvore temporária)
// passa.
const REL_POLITICA = "scripts/frota/politica.json";
const REL_CANAIS = "scripts/frota/canais-de-backend.json";
const REL_LOJAS = "scripts/frota/lojas.json";

/** Roda uma CÓPIA do tests/frota_reserva_test.ts de verdade sobre a árvore. */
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

const lerJsonDe = (raiz: string, rel: string) => JSON.parse(ler(raiz, rel));
const escreverJsonEm = (raiz: string, rel: string, v: unknown) =>
  Deno.writeTextFileSync(join(raiz, rel), `${JSON.stringify(v, null, 2)}\n`);

Deno.test("reserva: o canal novo e a política ganham o MESMO endereço <slug>.vercel.app, e o frota_reserva_test de verdade passa (e reprova sem um dos dois)", async () => {
  await noArvoreOriginal(async (raiz) => {
    // controle: a árvore de hoje passa no teste de verdade
    const hoje = await reservaDeVerdade(raiz);
    assertEquals(hoje.codigo, 0, hoje.saida);

    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(
      lerJsonDe(raiz, REL_CANAIS).canais[REF_NOVA].enderecoDeReserva,
      ENDERECO_NOVO,
    );
    const reserva = lerJsonDe(raiz, REL_POLITICA).enderecosDeReserva;
    assertEquals(reserva.at(-1), ENDERECO_NOVO);
    assertEquals(reserva.filter((x: string) => x === ENDERECO_NOVO).length, 1);
    assertStringIncludes(r.saida, `reserva ${ENDERECO_NOVO}`);

    const depois = await reservaDeVerdade(raiz);
    assertEquals(depois.codigo, 0, depois.saida);

    // controles negativos: o teste copiado de fato enxerga cada metade
    const semPolitica = lerJsonDe(raiz, REL_POLITICA);
    semPolitica.enderecosDeReserva = semPolitica.enderecosDeReserva.filter(
      (x: string) => x !== ENDERECO_NOVO,
    );
    escreverJsonEm(raiz, REL_POLITICA, semPolitica);
    const a = await reservaDeVerdade(raiz);
    assert(
      a.codigo !== 0,
      "sem a entrada da política o teste deveria reprovar",
    );
    assertStringIncludes(a.saida, ENDERECO_NOVO);
  });
  await noArvoreOriginal(async (raiz) => {
    await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    const canais = lerJsonDe(raiz, REL_CANAIS);
    Reflect.deleteProperty(canais.canais[REF_NOVA], "enderecoDeReserva");
    escreverJsonEm(raiz, REL_CANAIS, canais);
    const b = await reservaDeVerdade(raiz);
    assert(b.codigo !== 0, "sem o endereço do canal o teste deveria reprovar");
    assertStringIncludes(b.saida, REF_NOVA);
  });
});

Deno.test("reserva: o ensaio mostra a mudança da política e não grava; --dominio próprio não muda o endereço de reserva", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const ensaio = await cadastrar(raiz, ARGS_NOVA);
    assertEquals(ensaio.codigo, 0, ensaio.saida);
    assertStringIncludes(ensaio.saida, `--- ${REL_POLITICA}`);
    assertStringIncludes(ensaio.saida, `+    "${ENDERECO_NOVO}"`);
    assertEquals(fotografia(raiz), antes, "o ensaio escreveu na árvore");

    // o domínio público da caderneta pode ser outro; o endereço que o CI
    // confere é sempre o alias <slug>.vercel.app que o passo `endereco` reserva
    const r = await cadastrar(raiz, [
      ...ARGS_NOVA,
      "--dominio",
      "https://loja.daana.com.br",
      "--aplicar",
    ]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(
      lerJsonDe(raiz, REL_CANAIS).canais[REF_NOVA].enderecoDeReserva,
      ENDERECO_NOVO,
    );
    assertEquals(
      lerJsonDe(raiz, REL_POLITICA).enderecosDeReserva.at(-1),
      ENDERECO_NOVO,
    );
    assert(
      !ler(raiz, REL_POLITICA).includes("daana.com.br"),
      "o domínio público entrou na reserva",
    );
  });
});

Deno.test("reserva: a segunda rodada não duplica o endereço, e o cadastro interrompido (só a política, ou só o canal) converge", async () => {
  await noArvoreOriginal(async (raiz) => {
    for (const _ of [1, 2, 3])
      assertEquals(
        (await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"])).codigo,
        0,
      );
    const lista = lerJsonDe(raiz, REL_POLITICA).enderecosDeReserva;
    assertEquals(lista.filter((x: string) => x === ENDERECO_NOVO).length, 1);
  });
  await noArvoreOriginal(async (referencia) => {
    const original = fotografia(referencia);
    await cadastrar(referencia, [...ARGS_NOVA, "--aplicar"]);
    const fim = fotografia(referencia);
    for (const restaurar of [
      // parou antes da política (ela é gravada por último)
      (rel: string) => rel === REL_POLITICA,
      // a política já tinha o endereço, mas o canal não
      (rel: string) => rel === REL_CANAIS,
    ]) {
      await noArvoreOriginal(async (raiz) => {
        await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
        for (const rel of Object.keys(original))
          if (restaurar(rel))
            Deno.writeFileSync(
              join(raiz, rel),
              Uint8Array.from(original[rel], (c) => c.charCodeAt(0)),
            );
        const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
        assertEquals(r.codigo, 0, r.saida);
        assertEquals(fotografia(raiz), fim);
      });
    }
  });
});

Deno.test("reserva: a segunda loja nova ganha o endereço dela, ao lado do da primeira", async () => {
  await noArvoreOriginal(async (raiz) => {
    await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    const r = await cadastrar(raiz, [...ARGS_SEGUNDA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(lerJsonDe(raiz, REL_POLITICA).enderecosDeReserva.slice(-2), [
      ENDERECO_NOVO,
      `${SEGUNDA}.vercel.app`,
    ]);
    const v = await reservaDeVerdade(raiz);
    assertEquals(v.codigo, 0, v.saida);
  });
});

Deno.test("reserva: recusa (sem escrever) o endereço que já é de outra loja, a política sem lista e o endereço fora do formato", async () => {
  const semEscrever = async (
    raiz: string,
    args: string[],
    codigo: number,
    espera: string,
  ) => {
    const antes = fotografia(raiz);
    for (const extra of [[], ["--aplicar"]]) {
      const r = await cadastrar(raiz, [...args, ...extra]);
      assertEquals(r.codigo, codigo, `${args.join(" ")}: ${r.saida}`);
      assertStringIncludes(r.saida, espera);
      assertEquals(fotografia(raiz), antes, `${args.join(" ")}: escreveu`);
    }
  };
  await noArvoreOriginal(async (raiz) => {
    // o nome da loja nova cai no endereço da IKCOUS e no da Savy
    await semEscrever(
      raiz,
      ["--loja", "ickous-marketplace", "--projeto", REF_NOVA, "--nome", "X"],
      1,
      "já é de outra loja",
    );
    await semEscrever(
      raiz,
      ["--loja", "savycollection", "--projeto", REF_NOVA, "--nome", "X"],
      1,
      "já é de outra loja",
    );
    // nome que termina em hífen: o host não é um endereço válido
    await semEscrever(
      raiz,
      ["--loja", "loja-da-ana-", "--projeto", REF_NOVA, "--nome", "X"],
      2,
      "endereço de reserva",
    );
  });
  await noArvoreOriginal(async (raiz) => {
    // outro canal já declara o endereço
    const canais = lerJsonDe(raiz, REL_CANAIS);
    canais.canais[REF_SAVY].enderecoDeReserva = ENDERECO_NOVO;
    escreverJsonEm(raiz, REL_CANAIS, canais);
    const politica = lerJsonDe(raiz, REL_POLITICA);
    politica.enderecosDeReserva[1] = ENDERECO_NOVO;
    escreverJsonEm(raiz, REL_POLITICA, politica);
    await semEscrever(raiz, ARGS_NOVA, 1, "já é de outra loja");
  });
  await noArvoreOriginal(async (raiz) => {
    // o endereço é um dos esperados (manutenção/redirecionamento) da política
    const politica = lerJsonDe(raiz, REL_POLITICA);
    politica.enderecosEsperados.push({
      dominio: ENDERECO_NOVO,
      estado: "manutencao",
    });
    escreverJsonEm(raiz, REL_POLITICA, politica);
    await semEscrever(raiz, ARGS_NOVA, 1, "já é de outra loja");
  });
  for (const torta of [undefined, "texto", { a: 1 }]) {
    await noArvoreOriginal(async (raiz) => {
      const politica = lerJsonDe(raiz, REL_POLITICA);
      if (torta === undefined)
        Reflect.deleteProperty(politica, "enderecosDeReserva");
      else politica.enderecosDeReserva = torta;
      escreverJsonEm(raiz, REL_POLITICA, politica);
      await semEscrever(raiz, ARGS_NOVA, 1, "enderecosDeReserva");
    });
  }
});

Deno.test("reserva: loja já cadastrada com outro ref continua recusada, e a política não muda", async () => {
  await noArvoreOriginal(async (raiz) => {
    await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    const depois = fotografia(raiz);
    const r = await cadastrar(raiz, [
      "--loja",
      NOVA,
      "--projeto",
      "zzzzzzzzzzzzzzzzzzzz",
      "--nome",
      NOME_NOVO,
      "--aplicar",
    ]);
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "outro ref");
    assertEquals(fotografia(raiz), depois);
  });
});

Deno.test("inserirItemNaLista: acrescenta ao fim da lista da RAIZ, no formato do biome, sem tocar o resto", () => {
  const politica = Deno.readTextFileSync(join(RAIZ, REL_POLITICA));
  const novo = cadastro.inserirItemNaLista(
    politica,
    "enderecosDeReserva",
    "nova.vercel.app",
  );
  const a = JSON.parse(politica);
  const d = JSON.parse(novo);
  assertEquals(d.enderecosDeReserva, [
    ...a.enderecosDeReserva,
    "nova.vercel.app",
  ]);
  // a lista de dentro de _comentario (mesmo nome de chave) fica intacta
  assertEquals(d._comentario, a._comentario);
  assertEquals(trechoInserido(politica, novo), ',\n    "nova.vercel.app"');

  // CRLF
  const crlf = politica.replace(/\n/g, "\r\n");
  const novoCrlf = cadastro.inserirItemNaLista(
    crlf,
    "enderecosDeReserva",
    "nova.vercel.app",
  );
  assertEquals(novoCrlf, novo.replace(/\n/g, "\r\n"));

  // cabe numa linha: continua numa linha
  assertEquals(
    cadastro.inserirItemNaLista('{\n  "x": ["a"]\n}\n', "x", "b"),
    '{\n  "x": ["a", "b"]\n}\n',
  );
  // lista vazia
  assertEquals(
    cadastro.inserirItemNaLista('{\n  "x": []\n}\n', "x", "b"),
    '{\n  "x": ["b"]\n}\n',
  );
  // estoura 80 colunas: vira uma lista por linha
  const longo = "a".repeat(40);
  assertEquals(
    cadastro.inserirItemNaLista(
      `{\n  "x": ["${longo}"]\n}\n`,
      "x",
      `${longo}b`,
    ),
    `{\n  "x": [\n    "${longo}",\n    "${longo}b"\n  ]\n}\n`,
  );
});

Deno.test("inserirItemNaLista: chave ausente, que não é lista ou só aninhada recusa", () => {
  for (const texto of [
    '{\n  "y": []\n}\n',
    '{\n  "x": {}\n}\n',
    '{\n  "x": "a"\n}\n',
    '{\n  "y": { "x": [] }\n}\n',
    '{\n  "x": [],\n  "x": []\n}\n',
  ])
    assertThrows(
      () => cadastro.inserirItemNaLista(texto, "x", "b"),
      cadastro.Recusa,
      undefined,
      texto,
    );
});

Deno.test("inserirItemNaLista: a vírgula que segue a lista conta nas 80 colunas (a última chave não tem vírgula)", () => {
  const a = "a".repeat(32);
  const b = "b".repeat(33);
  // linha da chave (7) + lista numa linha (73) = 80: cabe sem vírgula depois
  assertEquals(
    cadastro.inserirItemNaLista(`{\n  "x": ["${a}"]\n}\n`, "x", b),
    `{\n  "x": ["${a}", "${b}"]\n}\n`,
  );
  // com outra chave depois (a vírgula faz 81): uma por linha
  assertEquals(
    cadastro.inserirItemNaLista(`{\n  "x": ["${a}"],\n  "y": 1\n}\n`, "x", b),
    `{\n  "x": [\n    "${a}",\n    "${b}"\n  ],\n  "y": 1\n}\n`,
  );
});

Deno.test("inserirItemNaLista: lista que não começa na linha da chave, ou com item que não é texto, recusa", () => {
  for (const texto of ['{\n  "x":\n  ["a"]\n}\n', '{\n  "x": [1]\n}\n'])
    assertThrows(
      () => cadastro.inserirItemNaLista(texto, "x", "b"),
      cadastro.Recusa,
      undefined,
      texto,
    );
});

Deno.test("o endereço de reserva é o dominioDaLoja do nova-loja.mjs (<slug>.vercel.app): a derivação não diverge da do passo `endereco`", () => {
  assertEquals(cadastro.enderecoDeReservaDaLoja("loja-da-ana"), ENDERECO_NOVO);
  const novaLoja = Deno.readTextFileSync(
    join(RAIZ, "scripts/frota/nova-loja.mjs"),
  );
  assert(
    novaLoja.includes("const dominioDaLoja = (slug) => `${slug}.vercel.app`;"),
    "o dominioDaLoja do nova-loja.mjs mudou: a reserva do cadastro (enderecoDeReservaDaLoja) tem de acompanhar",
  );
});

// ---------------------------------------------------------------------------
// 9. A loja de ENSAIO (sentinela, T13, 01/12/2026): `--ensaio`
// ---------------------------------------------------------------------------
// O ensaio da frota precisa de 1 a 3 lojas `ikcous-sentinela-N` para o job da
// frota atualizá-las SEM travar a publicação da IKCOUS e da Savy: a sentinela
// entra em politica.json lojasSemBackendGerenciado (a regra "loja de teste" do
// portão, que o orquestrador da frota NÃO lê), e só ela. O comando RECUSA, sem
// gravar nada: --ensaio com slug fora do padrão, sentinela sem --ensaio, ref da
// IKCOUS/Savy (REFS_PROTEGIDOS) ou de lojasQueNuncaDormem. Rodar de novo não
// muda nada nem duplica. Nenhuma loja de verdade é cadastrada: tudo roda na
// cópia temporária da árvore.
const SENT = "ikcous-sentinela-1";
const REF_SENT = "mnbvcxzlkjhgfdsapoiu";
const SENT2 = "ikcous-sentinela-2";
const REF_SENT2 = "poiuytrewqasdfghjklm";
const ARGS_SENT = [
  "--loja",
  SENT,
  "--projeto",
  REF_SENT,
  "--nome",
  "Sentinela 1",
  "--ensaio",
];
const ARGS_SENT2 = [
  "--loja",
  SENT2,
  "--projeto",
  REF_SENT2,
  "--nome",
  "Sentinela 2",
  "--ensaio",
];
const CHAVE_LISTA = "lojasSemBackendGerenciado";

/**
 * A MESMA régua forte do teste de política (tests/frota_conferir_test.ts), a
 * mesma função (tests/fixtures/frota-lista-de-ensaio.ts): cada item da lista
 * casa o RE_SENTINELA exato, é chave do cadastro com o mesmo ref e não tem o ref
 * de loja real (REFS_PROTEGIDOS, lojasQueNuncaDormem, assinante do cadastro).
 * `cadastroBruto` é o lojas.json BRUTO ({ lojas: { ... } }) da mesma árvore.
 */
function listaSoTemSentinela(
  politica: Record<string, unknown>,
  cadastroBruto: { lojas: unknown },
) {
  const lista = politica[CHAVE_LISTA];
  assert(Array.isArray(lista), `${CHAVE_LISTA} não é lista`);
  const problemas = problemasDaListaDeEnsaio(lista, {
    lojas: cadastroBruto.lojas,
    refsReais: [
      ...REFS_PROTEGIDOS,
      ...(politica.lojasQueNuncaDormem as { ref: string }[]).map((l) => l.ref),
      REF_CAF,
      REF_SAVY,
    ],
  });
  assertEquals(problemas, [], problemas.join(" | "));
}

/** O que a política tem além da lista de ensaio e do endereço de reserva (deve ficar igual). */
function politicaSemOEnsaio(politica: Record<string, unknown>) {
  const copia = structuredClone(politica);
  Reflect.deleteProperty(copia, CHAVE_LISTA);
  Reflect.deleteProperty(copia, "enderecosDeReserva");
  return copia;
}

const trecho = (ref: string, nome: string) =>
  `    { "ref": "${ref}", "nome": "${nome}" }`;

Deno.test("ensaio: sem --aplicar mostra a mudança da política e não grava; com --aplicar a sentinela entra em lojasSemBackendGerenciado (só nela) e nos cadastros", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    const politicaAntes = lerJsonDe(raiz, REL_POLITICA);
    assertEquals(politicaAntes[CHAVE_LISTA], []);

    const ensaio = await cadastrar(raiz, ARGS_SENT);
    assertEquals(ensaio.codigo, 0, ensaio.saida);
    assertStringIncludes(ensaio.saida, `--- ${REL_POLITICA}`);
    assertStringIncludes(
      ensaio.saida,
      trecho(REF_SENT, SENT).replace("    ", "+    "),
    );
    assertStringIncludes(ensaio.saida, "loja de ENSAIO");
    assertEquals(fotografia(raiz), antes, "o ensaio escreveu na árvore");

    const r = await cadastrar(raiz, [...ARGS_SENT, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    const politica = lerJsonDe(raiz, REL_POLITICA);
    // o `nome` da lista é o slug (o que o teste de política exige: ^ikcous-sentinela-)
    assertEquals(politica[CHAVE_LISTA], [{ ref: REF_SENT, nome: SENT }]);
    assertEquals(politica.enderecosDeReserva.at(-1), `${SENT}.vercel.app`);
    listaSoTemSentinela(politica, lerJsonDe(raiz, REL_LOJAS));
    // o resto da política (as lojas que nunca dormem, os motivos, os endereços esperados...) não muda
    assertEquals(
      politicaSemOEnsaio(politica),
      politicaSemOEnsaio(politicaAntes),
    );
    assertEquals(
      politica.lojasQueNuncaDormem,
      politicaAntes.lojasQueNuncaDormem,
    );
    // no texto: o trecho exato, no estilo do biome, e nenhum outro byte da lista mudou
    assertStringIncludes(
      ler(raiz, REL_POLITICA),
      `  "${CHAVE_LISTA}": [\n${trecho(REF_SENT, SENT)}\n  ],\n  "lojasQueNuncaDormem": [`,
    );

    // a sentinela é uma loja assinante de verdade nos cadastros, e as guardas aceitam
    const { cad, canais } = await passaNasGuardas(raiz);
    assertEquals(lojasMod.lojaDoProjeto(SENT, cad).refDasFunctions, REF_SENT);
    assertEquals(canais.canais[REF_SENT].nome, "Sentinela 1");
    const reserva = await reservaDeVerdade(raiz);
    assertEquals(reserva.codigo, 0, reserva.saida);

    // DENTRO do job da frota: o inventário do orquestrador não lê a lista, a sentinela entra
    const inv = montarInventario({ cadastro: cad, canais });
    assert(
      inv.lojas.some((l: { ref: string }) => l.ref === REF_SENT),
      "a sentinela ficou fora do inventário do job da frota",
    );
    assertEquals(
      inv.lojas.filter((l: { ref: string }) =>
        [REF_CAF, REF_SAVY].includes(l.ref),
      ).length,
      2,
      "a IKCOUS e a Savy saíram do inventário",
    );
  });
});

Deno.test("ensaio: a segunda e a terceira sentinela entram em fila, uma por linha, no estilo do biome, sem mexer na primeira", async () => {
  await noArvoreOriginal(async (raiz) => {
    assertEquals(
      (await cadastrar(raiz, [...ARGS_SENT, "--aplicar"])).codigo,
      0,
    );
    const depoisDaPrimeira = ler(raiz, REL_POLITICA);
    const r = await cadastrar(raiz, [...ARGS_SENT2, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    const texto = ler(raiz, REL_POLITICA);
    assertStringIncludes(
      texto,
      `  "${CHAVE_LISTA}": [\n${trecho(REF_SENT, SENT)},\n${trecho(REF_SENT2, SENT2)}\n  ],\n`,
    );
    assertEquals(lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA], [
      { ref: REF_SENT, nome: SENT },
      { ref: REF_SENT2, nome: SENT2 },
    ]);
    listaSoTemSentinela(
      lerJsonDe(raiz, REL_POLITICA),
      lerJsonDe(raiz, REL_LOJAS),
    );
    // a primeira sentinela continua byte a byte onde estava
    assertStringIncludes(depoisDaPrimeira, trecho(REF_SENT, SENT));
    // a terceira (slug de dois dígitos também vale)
    const r3 = await cadastrar(raiz, [
      "--loja",
      "ikcous-sentinela-10",
      "--projeto",
      "asdfghjklqwertyuiopz",
      "--nome",
      "Sentinela 10",
      "--ensaio",
      "--aplicar",
    ]);
    assertEquals(r3.codigo, 0, r3.saida);
    assertEquals(lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA].length, 3);
  });
});

Deno.test("ensaio: recusa --ensaio com slug fora do padrão ikcous-sentinela-N — uso errado, sem escrever", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    for (const slug of [
      NOVA,
      "ikcous-sentinela",
      "ikcous-sentinela-",
      "ikcous-sentinela-0",
      "ikcous-sentinela-01",
      "ikcous-sentinela-100",
      "ikcous-sentinela-1a",
      "ikcous-sentinela-1-b",
      "x-ikcous-sentinela-1",
      "ikcous-marketplace",
      "savy",
    ])
      for (const extra of [[], ["--aplicar"]]) {
        const r = await cadastrar(raiz, [
          "--loja",
          slug,
          "--projeto",
          REF_SENT,
          "--nome",
          "X",
          "--ensaio",
          ...extra,
        ]);
        assertEquals(r.codigo, 2, `${slug} ${extra}: ${r.saida}`);
        assertStringIncludes(r.saida, "--ensaio");
        assertEquals(fotografia(raiz), antes, `${slug}: escreveu`);
      }
  });
});

Deno.test("ensaio: recusa slug de sentinela SEM --ensaio (ela travaria o portão da IKCOUS e da Savy) — uso errado, sem escrever", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = fotografia(raiz);
    for (const [slug, ref] of [
      [SENT, REF_SENT],
      [SENT2, REF_SENT2],
      ["ikcous-sentinela-10", REF_SENT],
    ])
      for (const extra of [[], ["--aplicar"]]) {
        const r = await cadastrar(raiz, [
          "--loja",
          slug,
          "--projeto",
          ref,
          "--nome",
          "Sentinela",
          ...extra,
        ]);
        assertEquals(r.codigo, 2, `${slug} ${extra}: ${r.saida}`);
        assertStringIncludes(r.saida, "--ensaio");
        assertEquals(fotografia(raiz), antes, `${slug}: escreveu`);
      }
  });
});

Deno.test("ensaio: recusa o ref da IKCOUS, da Savy ou de qualquer REFS_PROTEGIDOS — sem escrever", async () => {
  for (const refProtegido of REFS_PROTEGIDOS) {
    await noArvoreOriginal(async (raiz) => {
      const antes = fotografia(raiz);
      for (const extra of [[], ["--aplicar"]]) {
        const r = await cadastrar(raiz, [
          "--loja",
          SENT,
          "--projeto",
          refProtegido,
          "--nome",
          "Sentinela 1",
          "--ensaio",
          ...extra,
        ]);
        assertEquals(r.codigo, 1, `${refProtegido} ${extra}: ${r.saida}`);
        assertStringIncludes(r.saida, "RECUSADO");
        assertStringIncludes(r.saida, `o ref ${refProtegido}`);
        assertEquals(fotografia(raiz), antes, `${refProtegido}: escreveu`);
      }
      // a lista da política continua vazia: a IKCOUS e a Savy seguem NO portão
      assertEquals(lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA], []);
    });
  }
});

Deno.test("ensaio: recusa o ref de uma loja de lojasQueNuncaDormem (mesmo fora de REFS_PROTEGIDOS e do lojas.json) e a política sem essa lista — sem escrever", async () => {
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
    // controle: com um ref comum a mesma árvore aceita (quem recusa abaixo é só a lista)
    assertEquals((await cadastrar(raiz, ARGS_SENT)).codigo, 0);
    for (const extra of [[], ["--aplicar"]]) {
      const r = await cadastrar(raiz, [
        "--loja",
        SENT,
        "--projeto",
        REF_OUTRA_REAL,
        "--nome",
        "Sentinela 1",
        "--ensaio",
        ...extra,
      ]);
      assertEquals(r.codigo, 1, `${extra}: ${r.saida}`);
      assertStringIncludes(r.saida, "lojasQueNuncaDormem");
      assertEquals(fotografia(raiz), antes, "escreveu");
    }
  });
  for (const torta of [undefined, "texto", { a: 1 }]) {
    await noArvoreOriginal(async (raiz) => {
      const politica = lerJsonDe(raiz, REL_POLITICA);
      if (torta === undefined)
        Reflect.deleteProperty(politica, "lojasQueNuncaDormem");
      else politica.lojasQueNuncaDormem = torta;
      escreverJsonEm(raiz, REL_POLITICA, politica);
      const antes = fotografia(raiz);
      const r = await cadastrar(raiz, [...ARGS_SENT, "--aplicar"]);
      assertEquals(r.codigo, 1, r.saida);
      assertStringIncludes(r.saida, "lojasQueNuncaDormem");
      assertEquals(fotografia(raiz), antes);
    });
  }
});

Deno.test("ensaio: a lista da política torta, ou o ref/nome já nela com outro dono, recusa sem escrever", async () => {
  for (const torta of [undefined, "texto", { a: 1 }, [1], [{ ref: 7 }]]) {
    await noArvoreOriginal(async (raiz) => {
      const politica = lerJsonDe(raiz, REL_POLITICA);
      if (torta === undefined) Reflect.deleteProperty(politica, CHAVE_LISTA);
      else politica[CHAVE_LISTA] = torta;
      escreverJsonEm(raiz, REL_POLITICA, politica);
      const antes = fotografia(raiz);
      const r = await cadastrar(raiz, [...ARGS_SENT, "--aplicar"]);
      assertEquals(r.codigo, 1, `${JSON.stringify(torta)}: ${r.saida}`);
      assertStringIncludes(r.saida, CHAVE_LISTA);
      assertEquals(fotografia(raiz), antes);
    });
  }
  for (const [existente, espera] of [
    // o ref já está na lista com outro nome
    [{ ref: REF_SENT, nome: "Almeida Store" }, "outro nome"],
    // o nome da sentinela já está na lista com outro ref
    [{ ref: REF_SENT2, nome: SENT }, "outro ref"],
  ] as [Record<string, string>, string][]) {
    await noArvoreOriginal(async (raiz) => {
      const politica = lerJsonDe(raiz, REL_POLITICA);
      politica[CHAVE_LISTA] = [existente];
      escreverJsonEm(raiz, REL_POLITICA, politica);
      const antes = fotografia(raiz);
      for (const extra of [[], ["--aplicar"]]) {
        const r = await cadastrar(raiz, [...ARGS_SENT, ...extra]);
        assertEquals(r.codigo, 1, `${JSON.stringify(existente)}: ${r.saida}`);
        assertStringIncludes(r.saida, espera);
        assertEquals(fotografia(raiz), antes);
      }
    });
  }
});

Deno.test("ensaio: idempotente — rodar de novo (com e sem --aplicar) não muda nem duplica; cadastro interrompido converge", async () => {
  await noArvoreOriginal(async (raiz) => {
    assertEquals(
      (await cadastrar(raiz, [...ARGS_SENT, "--aplicar"])).codigo,
      0,
    );
    const depois1 = fotografia(raiz);
    for (const extra of [["--aplicar"], []]) {
      const r = await cadastrar(raiz, [...ARGS_SENT, ...extra]);
      assertEquals(r.codigo, 0, r.saida);
      assertStringIncludes(r.saida, "nada a fazer");
      assertEquals(fotografia(raiz), depois1);
    }
    assertEquals(lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA].length, 1);
    // a segunda sentinela depois da primeira também é idempotente
    await cadastrar(raiz, [...ARGS_SENT2, "--aplicar"]);
    const depois2 = fotografia(raiz);
    for (const args of [ARGS_SENT, ARGS_SENT2]) {
      const r = await cadastrar(raiz, [...args, "--aplicar"]);
      assertEquals(r.codigo, 0, r.saida);
      assertEquals(fotografia(raiz), depois2);
    }
    assertEquals(lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA].length, 2);
  });
  // a política tem a reserva mas ainda não a lista (ou o contrário): a rodada seguinte completa
  await noArvoreOriginal(async (raiz) => {
    await cadastrar(raiz, [...ARGS_SENT, "--aplicar"]);
    const fim = fotografia(raiz);
    Deno.writeTextFileSync(
      join(raiz, REL_POLITICA),
      ler(raiz, REL_POLITICA).replace(
        /"lojasSemBackendGerenciado": \[[^\]]*\]/,
        `"${CHAVE_LISTA}": []`,
      ),
    );
    assertEquals(lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA], []);
    const r = await cadastrar(raiz, [...ARGS_SENT, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    assertEquals(fotografia(raiz), fim);
  });
});

Deno.test("ensaio: a régua do teste reprova loja real com nome falso de sentinela, nome fora do padrão exato e ref diferente do cadastro", async () => {
  await noArvoreOriginal(async (raiz) => {
    // controle: a sentinela que o --ensaio grava passa na régua forte
    assertEquals(
      (await cadastrar(raiz, [...ARGS_SENT, "--aplicar"])).codigo,
      0,
    );
    listaSoTemSentinela(
      lerJsonDe(raiz, REL_POLITICA),
      lerJsonDe(raiz, REL_LOJAS),
    );
    // uma loja comum de verdade (assinante, fora da lista fixa) no cadastro
    assertEquals(
      (await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"])).codigo,
      0,
    );
    const lojas = lerJsonDe(raiz, REL_LOJAS);
    const politica = lerJsonDe(raiz, REL_POLITICA);
    const reprova = (lista: unknown, trecho: string) => {
      const e = assertThrows(() =>
        listaSoTemSentinela({ ...politica, [CHAVE_LISTA]: lista }, lojas),
      );
      assertStringIncludes(String(e), trecho);
    };
    // a loja real com o nome falso `ikcous-sentinela-9` (o furo da régua fraca)
    reprova([{ ref: REF_NOVA, nome: "ikcous-sentinela-9" }], "loja real");
    reprova(
      [{ ref: REF_NOVA, nome: "ikcous-sentinela-9" }],
      "não está no cadastro",
    );
    // o nome só começa certo: não é sentinela
    reprova(
      [{ ref: REF_SENT, nome: "ikcous-sentinela-qualquer" }],
      "não é uma sentinela",
    );
    // a sentinela existe no cadastro, mas o ref da lista é outro
    reprova([{ ref: REF_SENT2, nome: SENT }], "não está no cadastro");
    // o ref da lista é o da IKCOUS, mesmo sob o nome da sentinela do cadastro
    reprova([{ ref: REF_CAF, nome: SENT }], "loja real");
  });
});

Deno.test("ensaio: cadastro comum (sem --ensaio) não toca a lista de ensaio, e a política resultante segue válida", async () => {
  await noArvoreOriginal(async (raiz) => {
    const antes = ler(raiz, REL_POLITICA);
    const r = await cadastrar(raiz, [...ARGS_NOVA, "--aplicar"]);
    assertEquals(r.codigo, 0, r.saida);
    const depois = ler(raiz, REL_POLITICA);
    assertEquals(
      lerJsonDe(raiz, REL_POLITICA)[CHAVE_LISTA],
      JSON.parse(antes)[CHAVE_LISTA],
    );
    // só o endereço de reserva entrou
    assertEquals(trechoInserido(antes, depois), `,\n    "${ENDERECO_NOVO}"`);
    listaSoTemSentinela(
      lerJsonDe(raiz, REL_POLITICA),
      lerJsonDe(raiz, REL_LOJAS),
    );
    // a loja comum e a sentinela convivem: cada uma no seu lugar
    assertEquals(
      (await cadastrar(raiz, [...ARGS_SENT, "--aplicar"])).codigo,
      0,
    );
    const politica = lerJsonDe(raiz, REL_POLITICA);
    assertEquals(politica[CHAVE_LISTA], [{ ref: REF_SENT, nome: SENT }]);
    assert(politica.enderecosDeReserva.includes(ENDERECO_NOVO));
    await passaNasGuardas(raiz);
  });
});

Deno.test("inserirEntradaNaLista: lista de objetos no estilo do biome (uma linha se couber; senão um por linha), CRLF e o resto byte a byte", () => {
  const e = { ref: "a", nome: "b" };
  assertEquals(
    cadastro.inserirEntradaNaLista('{\n  "x": [],\n  "y": 1\n}\n', "x", e),
    '{\n  "x": [{ "ref": "a", "nome": "b" }],\n  "y": 1\n}\n',
  );
  // um item que cabe + outro: sempre um por linha
  assertEquals(
    cadastro.inserirEntradaNaLista(
      '{\n  "x": [{ "ref": "a", "nome": "b" }],\n  "y": 1\n}\n',
      "x",
      { ref: "c", nome: "d" },
    ),
    '{\n  "x": [\n    { "ref": "a", "nome": "b" },\n    { "ref": "c", "nome": "d" }\n  ],\n  "y": 1\n}\n',
  );
  // dois itens, mais um
  assertEquals(
    cadastro.inserirEntradaNaLista(
      '{\n  "x": [\n    { "ref": "a", "nome": "b" },\n    { "ref": "c", "nome": "d" }\n  ]\n}\n',
      "x",
      { ref: "e", nome: "f" },
    ),
    '{\n  "x": [\n    { "ref": "a", "nome": "b" },\n    { "ref": "c", "nome": "d" },\n    { "ref": "e", "nome": "f" }\n  ]\n}\n',
  );
  // não cabe em 80 colunas: um por linha, já no primeiro
  const longo = "r".repeat(40);
  assertEquals(
    cadastro.inserirEntradaNaLista('{\n  "x": []\n}\n', "x", {
      ref: longo,
      nome: longo,
    }),
    `{\n  "x": [\n    { "ref": "${longo}", "nome": "${longo}" }\n  ]\n}\n`,
  );
  // CRLF
  assertEquals(
    cadastro.inserirEntradaNaLista(
      '{\r\n  "x": [],\r\n  "y": 1\r\n}\r\n',
      "x",
      {
        ref: "a",
        nome: "b",
      },
    ),
    '{\r\n  "x": [{ "ref": "a", "nome": "b" }],\r\n  "y": 1\r\n}\r\n',
  );
  // a política de verdade: o resto do arquivo não muda
  const politica = Deno.readTextFileSync(join(RAIZ, REL_POLITICA));
  const novo = cadastro.inserirEntradaNaLista(politica, CHAVE_LISTA, {
    ref: REF_SENT,
    nome: SENT,
  });
  assertEquals(
    trechoInserido(politica, novo),
    `\n${trecho(REF_SENT, SENT)}\n  `,
  );
});

Deno.test("inserirEntradaNaLista: chave ausente, que não é lista, só aninhada, item que não é objeto ou lista formatada fora do estilo recusa (não reformata o que já está lá)", () => {
  const e = { ref: "a", nome: "b" };
  for (const texto of [
    '{\n  "y": []\n}\n',
    '{\n  "x": {}\n}\n',
    '{\n  "x": "a"\n}\n',
    '{\n  "y": { "x": [] }\n}\n',
    '{\n  "x": [],\n  "x": []\n}\n',
    '{\n  "x":\n  []\n}\n',
    '{\n  "x": ["a"]\n}\n',
    '{\n  "x": [1]\n}\n',
    '{\n  "x": [[]]\n}\n',
    '{\n  "x": [null]\n}\n',
    // objeto já escrito aberto, ou com espaços diferentes: o estilo não bate
    '{\n  "x": [\n    {\n      "ref": "a",\n      "nome": "b"\n    }\n  ]\n}\n',
    '{\n  "x": [{"ref":"a","nome":"b"}]\n}\n',
  ])
    assertThrows(
      () => cadastro.inserirEntradaNaLista(texto, "x", e),
      cadastro.Recusa,
      undefined,
      texto,
    );
});
