#!/usr/bin/env node
/* eslint-disable security/detect-non-literal-fs-filename -- lê e grava só arquivos fixos do repositório (supabase/migrations, scripts/frota/politica.json, src/hospedagem/nivel-exigido.json e nivel-exigido.ts); nenhum caminho vem de entrada externa. */
/**
 * nivel-exigido.mjs — o NÍVEL de banco que esta versão do código exige (lote Q, Q7, 02/12/2026).
 *
 * POR QUE EXISTE: a válvula de nível (futura) precisa comparar "o que o banco da loja já aplicou"
 * (public.nivel_do_banco(), o MAIOR número de migration aplicada) com "o que este código exige". Este
 * arquivo produz o segundo número, a partir do que está commitado: o maior número de migration que
 * CONTA para a release. O número fica gravado em src/hospedagem/nivel-exigido.json (a fonte) e no ESPELHO
 * src/hospedagem/nivel-exigido.ts (a constante NIVEL_EXIGIDO que o porteiro importa na borda). Os dois andam juntos:
 * --escrever grava os dois, --conferir recusa se qualquer um divergir do cálculo.
 *
 * O QUE CONTA (a mesma régua do portão de publicação, scripts/frota/publicar-release.mjs):
 *   - só o ARQUIVO `<13 ou 14 dígitos>_<nome>.sql` direto em supabase/migrations (RE_MIGRATION de lá, copiada);
 *   - NÃO conta rollback: `rollback-manual-*.sql` não começa com o número, logo não casa o padrão;
 *   - NÃO conta supabase/migrations/_arquivadas/: é pasta, e o nome dela não casa o padrão;
 *   - NÃO conta as versões de politica.json migrationsForaDaRelease (migração que se aplica à parte, loja por
 *     loja): se contassem, a válvula exigiria de toda loja uma migração que a release não aplica;
 *   - nome fora do padrão (sem número, número de 12 ou 15 dígitos, sem .sql, subpasta) é IGNORADO, como em
 *     migrationsDaRelease(): é o que o portão faz hoje. O CLI do Supabase ignoraria o mesmo arquivo? Não
 *     necessariamente (ele só pede `<número>_<nome>.sql`, e este padrão é mais estrito); a régua que vale
 *     aqui é a do portão, para os dois nunca discordarem.
 *   - o MAIOR é pelo valor NUMÉRICO (BigInt), não pelo texto: versões de 13 e de 14 dígitos coexistem no
 *     repositório (2026110000000_*.sql), e no texto "9..." venceria "1...".
 *   - pasta sem nenhuma migration que conte LANÇA erro: nível 0 por engano deixaria passar toda loja.
 *
 * Uso:
 *   node scripts/frota/nivel-exigido.mjs              imprime o número calculado
 *   node scripts/frota/nivel-exigido.mjs --escrever   grava o número no JSON E no espelho nivel-exigido.ts
 *   node scripts/frota/nivel-exigido.mjs --conferir   compara JSON e espelho com o cálculo: sai 1 se um estiver velho
 *                                                     (migration nova entrou sem rodar --escrever)
 * O espelho: --escrever troca SÓ o número da linha `export const NIVEL_EXIGIDO = <14 dígitos>;` (o formato que
 * tests/front/nivel-exigido-do-porteiro-igual-ao-json.test.ts importa e que a regex de
 * tests/migration_pedido_sem_item_e_recusado_test.ts lê); o resto do arquivo não é tocado. Antes de gravar QUALQUER
 * arquivo ele valida o espelho: se a linha não for achada (ou aparecer duas vezes), sai 1 sem gravar nem o JSON.
 * Saída: 0 ok; 1 JSON desatualizado/ilegível ou cálculo impossível; 2 uso errado.
 */
import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");

/** A mesma de scripts/frota/publicar-release.mjs (RE_MIGRATION): se uma mudar, a outra muda junto. */
export const RE_MIGRATION = /^(\d{13,14})_[^/]+\.sql$/;
const RE_VERSAO = /^\d{13,14}$/;

const USO = [
  "Uso:",
  "  node scripts/frota/nivel-exigido.mjs              imprime o nível exigido",
  "  node scripts/frota/nivel-exigido.mjs --escrever   grava src/hospedagem/nivel-exigido.json e nivel-exigido.ts",
  "  node scripts/frota/nivel-exigido.mjs --conferir   sai 1 se o JSON ou o espelho .ts não bate com supabase/migrations",
].join("\n");

/** As versões de migrationsForaDaRelease: aceita texto ("2026…") ou o objeto de politica.json ({ versao }). */
function versoesForaDaRelease(foraDaRelease) {
  if (foraDaRelease === undefined || foraDaRelease === null) return new Set();
  if (!Array.isArray(foraDaRelease))
    throw new Error("foraDaRelease precisa ser uma lista");
  const versoes = new Set();
  for (const item of foraDaRelease) {
    const versao = typeof item === "string" ? item : item?.versao;
    // Entrada ilegível NÃO é ignorada: ela deixaria de excluir, e o nível exigido subiria sem aviso.
    if (typeof versao !== "string" || !RE_VERSAO.test(versao))
      throw new Error(
        `foraDaRelease: versão inválida ${JSON.stringify(versao)} (esperado 13 ou 14 dígitos)`,
      );
    versoes.add(versao);
  }
  return versoes;
}

/**
 * Função PURA. `arquivos`: os nomes (só o nome, como readdir devolve) do que há em supabase/migrations,
 * pastas e rollbacks inclusos. `foraDaRelease`: as versões que ficam fora (texto ou { versao }).
 * Devolve o MAIOR número de migration que conta, como Number (14 dígitos cabem com folga em 2^53).
 * LANÇA se nada conta: nunca devolve 0.
 */
export function calcularNivelExigido({ arquivos, foraDaRelease } = {}) {
  if (!Array.isArray(arquivos))
    throw new Error("arquivos precisa ser uma lista de nomes");
  const fora = versoesForaDaRelease(foraDaRelease);
  let maior = null;
  for (const nome of arquivos) {
    if (typeof nome !== "string") continue;
    const m = RE_MIGRATION.exec(nome);
    if (!m || fora.has(m[1])) continue;
    const valor = BigInt(m[1]);
    if (maior === null || valor > maior) maior = valor;
  }
  if (maior === null)
    throw new Error(
      "nenhuma migration conta (pasta vazia, só rollback/_arquivadas ou tudo em migrationsForaDaRelease): não existe nível exigido",
    );
  if (maior <= 0n)
    throw new Error(`nível exigido ${maior} inválido: precisa ser maior que 0`);
  return Number(maior);
}

/** O texto exato do arquivo (formato do biome: 2 espaços, newline final). Mínimo de bytes: o porteiro vai importá-lo. */
export function serializarNivel(nivel) {
  if (!Number.isSafeInteger(nivel) || nivel <= 0)
    throw new Error(`nível inválido: ${nivel}`);
  return `${JSON.stringify({ nivel }, null, 2)}\n`;
}

/** Lê o `nivel` de um texto de JSON. LANÇA se não for objeto com `nivel` inteiro positivo. */
export function lerNivelDoJson(texto) {
  let j;
  try {
    j = JSON.parse(texto);
  } catch (e) {
    throw new Error(`JSON ilegível (${e.message})`);
  }
  if (
    j === null ||
    typeof j !== "object" ||
    !Number.isSafeInteger(j.nivel) ||
    j.nivel <= 0
  )
    throw new Error('o JSON não tem "nivel" inteiro maior que 0');
  return j.nivel;
}

/** A declaração do espelho, uma por arquivo: o formato que os testes do porteiro exigem (14 dígitos, `export const`). */
const RE_ESPELHO = /^(export const NIVEL_EXIGIDO = )(\d{14})(;[ \t\r]*)$/gm;

function declaracaoDoEspelho(texto) {
  if (typeof texto !== "string")
    throw new Error("o espelho precisa ser um texto");
  const achadas = [...texto.matchAll(RE_ESPELHO)];
  if (achadas.length !== 1)
    throw new Error(
      `esperava UMA linha "export const NIVEL_EXIGIDO = <14 dígitos>;" no espelho e achei ${achadas.length}`,
    );
  return achadas[0];
}

/** Lê o número do espelho TS. LANÇA se a declaração não existir, vier duas vezes ou fugir do formato. */
export function lerNivelDoEspelho(texto) {
  return Number(declaracaoDoEspelho(texto)[2]);
}

/**
 * Devolve o texto do espelho com o número trocado por `nivel`; o resto (comentário, fim de linha) fica intacto.
 * LANÇA, sem adivinhar, se a declaração não for achada ou se `nivel` não for de 14 dígitos (o que o teste do porteiro exige).
 */
export function atualizarEspelho(texto, nivel) {
  if (!Number.isSafeInteger(nivel) || nivel <= 0)
    throw new Error(`nível inválido: ${nivel}`);
  if (!/^\d{14}$/.test(String(nivel)))
    throw new Error(
      `o espelho exige nível de 14 dígitos (formato de versão de migration) e o calculado é ${nivel}`,
    );
  declaracaoDoEspelho(texto);
  return texto.replace(
    RE_ESPELHO,
    (_m, antes, _n, depois) => `${antes}${nivel}${depois}`,
  );
}

/** Conferência do espelho, no mesmo molde de conferirNivel. `texto` null = arquivo inexistente. Nunca lança. */
export function conferirEspelho({ calculado, texto }) {
  if (texto === null || texto === undefined)
    return {
      ok: false,
      calculado,
      motivo: "o espelho nivel-exigido.ts não existe",
    };
  let gravado;
  try {
    gravado = lerNivelDoEspelho(texto);
  } catch (e) {
    return { ok: false, calculado, motivo: e.message };
  }
  if (gravado !== calculado)
    return {
      ok: false,
      calculado,
      gravado,
      motivo: `o espelho nivel-exigido.ts diz ${gravado} e supabase/migrations diz ${calculado}`,
    };
  return { ok: true, calculado, gravado };
}

/**
 * Conferência: o JSON gravado é o cálculo de agora? Devolve { ok, calculado, gravado?, motivo? }.
 * `texto` = conteúdo do JSON, ou null se o arquivo não existe. Nunca lança por JSON ruim: JSON ruim = não ok.
 */
export function conferirNivel({ calculado, texto }) {
  if (texto === null || texto === undefined)
    return { ok: false, calculado, motivo: "o arquivo do nível não existe" };
  let gravado;
  try {
    gravado = lerNivelDoJson(texto);
  } catch (e) {
    return { ok: false, calculado, motivo: e.message };
  }
  if (gravado !== calculado)
    return {
      ok: false,
      calculado,
      gravado,
      motivo: `o JSON diz ${gravado} e supabase/migrations diz ${calculado}`,
    };
  return { ok: true, calculado, gravado };
}

export function lerArgumentos(argv) {
  const modos = argv.filter((a) => a === "--escrever" || a === "--conferir");
  const resto = argv.filter((a) => a !== "--escrever" && a !== "--conferir");
  if (resto.length) throw new Error(`argumento desconhecido: ${resto[0]}`);
  if (modos.length > 1)
    throw new Error("--escrever e --conferir não andam juntos");
  return { modo: modos[0]?.slice(2) ?? "imprimir" };
}

/**
 * O comando, sem tocar o disco: `deps` = { listarMigrations(), lerPolitica(), lerJson() → texto|null, escreverJson(texto),
 * lerEspelho() → texto|null, escreverEspelho(texto) }.
 * Devolve { codigo, saida[], erros[] }.
 */
export function executar(argv, deps) {
  let a;
  try {
    a = lerArgumentos(argv);
  } catch (e) {
    return { codigo: 2, saida: [], erros: [e.message, USO] };
  }
  let calculado;
  try {
    calculado = calcularNivelExigido({
      arquivos: deps.listarMigrations(),
      foraDaRelease: deps.lerPolitica()?.migrationsForaDaRelease,
    });
  } catch (e) {
    return {
      codigo: 1,
      saida: [],
      erros: [`nível exigido não calculado: ${e.message}`],
    };
  }
  if (a.modo === "escrever") {
    // TUDO é preparado e validado ANTES de gravar qualquer arquivo: espelho ausente/irreconhecível não deixa o JSON sozinho.
    let textoJson;
    let textoEspelho;
    try {
      textoJson = serializarNivel(calculado);
      const atual = deps.lerEspelho();
      if (atual === null || atual === undefined)
        throw new Error("o espelho nivel-exigido.ts não existe");
      textoEspelho = atualizarEspelho(atual, calculado);
    } catch (e) {
      return {
        codigo: 1,
        saida: [],
        erros: [
          `espelho do nível não atualizado: ${e.message}.`,
          "Nada foi gravado (nem o JSON).",
        ],
      };
    }
    deps.escreverJson(textoJson);
    deps.escreverEspelho(textoEspelho);
    return {
      codigo: 0,
      saida: [`nível exigido gravado (JSON e espelho .ts): ${calculado}`],
      erros: [],
    };
  }
  if (a.modo === "conferir") {
    let texto;
    try {
      texto = deps.lerJson();
    } catch (e) {
      return {
        codigo: 1,
        saida: [],
        erros: [`nível exigido: JSON não lido (${e.message})`],
      };
    }
    let textoEspelho;
    try {
      textoEspelho = deps.lerEspelho();
    } catch (e) {
      return {
        codigo: 1,
        saida: [],
        erros: [`nível exigido: espelho .ts não lido (${e.message})`],
      };
    }
    const problemas = [
      conferirNivel({ calculado, texto }),
      conferirEspelho({ calculado, texto: textoEspelho }),
    ].filter((r) => !r.ok);
    if (problemas.length === 0)
      return {
        codigo: 0,
        saida: [`nível exigido em dia: ${calculado}`],
        erros: [],
      };
    return {
      codigo: 1,
      saida: [],
      erros: [
        ...problemas.map((r) => `nível exigido DESATUALIZADO: ${r.motivo}.`),
        "Rode: node scripts/frota/nivel-exigido.mjs --escrever (e commite src/hospedagem/nivel-exigido.json e src/hospedagem/nivel-exigido.ts).",
      ],
    };
  }
  return { codigo: 0, saida: [String(calculado)], erros: [] };
}

/**
 * As dependências reais: o disco. Só arquivos (não pastas) de supabase/migrations, sem descer em subpasta.
 * `raiz` existe para o teste apontar para uma pasta temporária; o comando usa sempre a raiz do repositório.
 */
export function dependenciasReais(raiz = RAIZ) {
  const pastaMigrations = path.join(raiz, "supabase", "migrations");
  const arquivoPolitica = path.join(raiz, "scripts", "frota", "politica.json");
  const arquivoJson = path.join(
    raiz,
    "src",
    "hospedagem",
    "nivel-exigido.json",
  );
  const arquivoEspelho = path.join(
    raiz,
    "src",
    "hospedagem",
    "nivel-exigido.ts",
  );
  const lerOuNull = (arquivo) => {
    try {
      return readFileSync(arquivo, "utf8");
    } catch (e) {
      if (e?.code === "ENOENT") return null;
      throw e;
    }
  };
  // Grava num temporário e renomeia: um processo morto no meio nunca deixa o arquivo pela metade.
  const gravar = (arquivo, texto) => {
    const tmp = `${arquivo}.${process.pid}.tmp`;
    writeFileSync(tmp, texto);
    renameSync(tmp, arquivo);
  };
  return {
    listarMigrations: () =>
      readdirSync(pastaMigrations, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name),
    lerPolitica: () => JSON.parse(readFileSync(arquivoPolitica, "utf8")),
    lerJson: () => lerOuNull(arquivoJson),
    escreverJson: (texto) => gravar(arquivoJson, texto),
    lerEspelho: () => lerOuNull(arquivoEspelho),
    escreverEspelho: (texto) => gravar(arquivoEspelho, texto),
  };
}

export function main(argv = process.argv.slice(2), deps = undefined) {
  let r;
  try {
    r = executar(argv, deps ?? dependenciasReais());
  } catch (e) {
    console.error(`nível exigido: erro inesperado: ${e?.message ?? e}`);
    return 1;
  }
  for (const l of r.erros) console.error(l);
  for (const l of r.saida) console.log(l);
  return r.codigo;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  process.exitCode = main();
}
