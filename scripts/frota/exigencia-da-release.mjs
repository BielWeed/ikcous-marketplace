/* eslint-disable security/detect-object-injection -- as chaves vêm de canais-de-backend.json/politica.json versionados e de listas fechadas de functions e arquivos do próprio repositório; nenhuma vem de entrada externa não validada. */
/**
 * exigencia-da-release.mjs — classifica se uma release exige algo novo do
 * backend (banco ou edge functions) em relação ao SHA `base` que a frota já
 * serve (C7 Bloco B: B1 `exigenciaDaRelease` + B2 `baseUnicaDaFrota`).
 *
 * FALHA FECHADA: qualquer entrada ausente/inválida (`base` null ou torta,
 * `sha` inválido, `canais`/`deps` tortos, erro de leitura ou arquivo ausente)
 * devolve `{ vazia: false, itens: [...] }` em `exigenciaDaRelease` e `null` em
 * `baseUnicaDaFrota`. Módulo 100% puro e sem estado global: não depende de
 * `publicar-release.mjs` para evitar ciclo quando o portão o importar.
 */

import path from "node:path";

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_MIGRATION = /^(\d{13,14})_[^/]+\.sql$/;
const RE_FUNCAO = /^[a-z0-9][a-z0-9_-]*$/;

const ehObjetoSimples = (valor) =>
  valor !== null && typeof valor === "object" && !Array.isArray(valor);

const normalizar = (texto) =>
  texto === null || texto === undefined
    ? null
    : String(texto).replace(/\r\n/g, "\n");

/**
 * Versões de migration exigidas pela release (mesma régua de
 * `migrationsDaRelease` em `publicar-release.mjs`).
 */
export function migrationsDaRelease(nomesDeArquivo, politica = {}) {
  if (!Array.isArray(nomesDeArquivo))
    throw new Error("nomesDeArquivo precisa ser uma lista");
  const fora = new Set();
  const listaFora = politica?.migrationsForaDaRelease ?? [];
  if (!Array.isArray(listaFora))
    throw new Error("migrationsForaDaRelease precisa ser uma lista");
  for (const item of listaFora) {
    const versao = typeof item === "string" ? item : item?.versao;
    if (typeof versao !== "string" || !/^\d{13,14}$/.test(versao))
      throw new Error("migrationsForaDaRelease contém versão inválida");
    fora.add(versao);
  }
  const versoes = [];
  for (const nome of nomesDeArquivo) {
    if (typeof nome !== "string") throw new Error("nome de migration inválido");
    const m = RE_MIGRATION.exec(nome);
    if (m && !fora.has(m[1])) versoes.push(m[1]);
  }
  return [...new Set(versoes)].sort();
}

/**
 * `verify_jwt` esperado por function, lido do `supabase/config.toml` de um
 * SHA (padrão do Supabase: `true`; mesma régua de `verifyJwtDoConfig` em
 * `publicar-release.mjs`).
 */
export function verifyJwtDoConfig(toml) {
  const mapa = {};
  let atual = null;
  for (const linha of String(toml ?? "").split(/\r?\n/)) {
    const cab = /^\s*\[functions\."?([a-z0-9_-]+)"?\]\s*$/.exec(linha);
    if (cab) {
      atual = cab[1];
      continue;
    }
    if (/^\s*\[/.test(linha)) {
      atual = null;
      continue;
    }
    const v = /^\s*verify_jwt\s*=\s*(true|false)\s*$/.exec(linha);
    if (atual && v) mapa[atual] = v[1] === "true";
  }
  return mapa;
}

/** Especificadores relativos importados/reexportados por um arquivo TS/JS. */
export function importsRelativos(fonte) {
  const especs = new Set();
  const re =
    // eslint-disable-next-line security/detect-unsafe-regex -- roda só sobre o código das functions do próprio repositório no SHA da release (texto versionado e limitado), nunca sobre entrada externa.
    /(?:\bimport\s+(?:[^'"`;]*?\s+from\s+)?|\bexport\s+[^'"`;]*?\s+from\s+|\bimport\s*\(\s*)["']([^"']+)["']/g;
  for (const m of String(fonte ?? "").matchAll(re)) {
    if (m[1].startsWith("./") || m[1].startsWith("../")) especs.add(m[1]);
  }
  return [...especs];
}

/**
 * Conjunto de arquivos que o pacote de uma function deve ter num SHA:
 * `supabase/functions/<nome>/index.ts` e tudo o que ele importa por caminho
 * relativo, transitivo (`_shared/` inclusive). `Map` caminho -> conteúdo
 * (`null` = importado ou entrada ausente).
 */
export function arquivosEsperados(nome, ler) {
  const raiz = `supabase/functions/${nome}/index.ts`;
  const vistos = new Map();
  const fila = [raiz];
  while (fila.length) {
    const atual = fila.shift();
    if (vistos.has(atual)) continue;
    const bruto = ler(atual);
    const conteudo = bruto === undefined ? null : bruto;
    if (conteudo !== null && typeof conteudo !== "string")
      throw new Error(`conteúdo inválido ao ler ${atual}`);
    vistos.set(atual, conteudo);
    if (conteudo === null || !/\.(ts|tsx|js|mjs)$/.test(atual)) continue;
    for (const espec of importsRelativos(conteudo)) {
      const destino = path.posix.normalize(
        path.posix.join(path.posix.dirname(atual), espec),
      );
      if (destino.startsWith("supabase/functions/")) fila.push(destino);
    }
  }
  return vistos;
}

async function arquivosEsperadosAsync(nome, ler) {
  const raiz = `supabase/functions/${nome}/index.ts`;
  const vistos = new Map();
  const fila = [raiz];
  while (fila.length) {
    const atual = fila.shift();
    if (vistos.has(atual)) continue;
    const bruto = await ler(atual);
    const conteudo = bruto === undefined ? null : bruto;
    if (conteudo !== null && typeof conteudo !== "string")
      throw new Error(`conteúdo inválido ao ler ${atual}`);
    vistos.set(atual, conteudo);
    if (conteudo === null || !/\.(ts|tsx|js|mjs)$/.test(atual)) continue;
    for (const espec of importsRelativos(conteudo)) {
      const destino = path.posix.normalize(
        path.posix.join(path.posix.dirname(atual), espec),
      );
      if (destino.startsWith("supabase/functions/")) fila.push(destino);
    }
  }
  return vistos;
}

function validarListaDeStrings(valor, nome) {
  if (!Array.isArray(valor) || valor.some((x) => typeof x !== "string"))
    return `${nome} inválido`;
  return null;
}

function compararPacoteDaFuncao(nome, espSha, espBase) {
  if (!(espSha instanceof Map) || !(espBase instanceof Map))
    return [`function ${nome}: mapa de arquivos inválido`];
  if (espSha.size === 0 || espBase.size === 0)
    return [`function ${nome}: pacote vazio`];
  const itens = [];
  const caminhos = [...new Set([...espSha.keys(), ...espBase.keys()])].sort();
  for (const c of caminhos) {
    const brutoSha = espSha.has(c) ? espSha.get(c) : undefined;
    const brutoBase = espBase.has(c) ? espBase.get(c) : undefined;
    if (brutoSha === null) {
      itens.push(`function ${nome}: arquivo ausente no sha (${c})`);
      continue;
    }
    if (brutoBase === null) {
      itens.push(`function ${nome}: arquivo ausente na base (${c})`);
      continue;
    }
    const vSha = brutoSha === undefined ? null : normalizar(brutoSha);
    const vBase = brutoBase === undefined ? null : normalizar(brutoBase);
    if (vSha !== vBase) itens.push(`function ${nome}: ${c} alterado`);
  }
  return itens;
}

/**
 * Classificação pura (síncrona) a partir das estruturas já lidas do `sha` e da
 * `base`. Falha fechada (`{ vazia: false, itens }`) se `base` ou qualquer
 * campo estiver ausente/inválido.
 */
export function classificarExigencia(entrada) {
  if (!ehObjetoSimples(entrada))
    return { vazia: false, itens: ["entrada inválida"] };
  const {
    base,
    sha,
    migrationsDaVersao,
    migrationsDaBase,
    funcoesDaVersao,
    funcoesDaBase,
    verifyJwtDaVersao,
    verifyJwtDaBase,
  } = entrada;
  if (typeof base !== "string" || !RE_SHA.test(base))
    return { vazia: false, itens: ["base ausente ou inválida"] };
  if (typeof sha !== "string" || !RE_SHA.test(sha))
    return { vazia: false, itens: ["sha ausente ou inválido"] };
  const errMigV = validarListaDeStrings(
    migrationsDaVersao,
    "migrationsDaVersao",
  );
  if (errMigV) return { vazia: false, itens: [errMigV] };
  const errMigB = validarListaDeStrings(migrationsDaBase, "migrationsDaBase");
  if (errMigB) return { vazia: false, itens: [errMigB] };
  if (!(funcoesDaVersao instanceof Map) || !(funcoesDaBase instanceof Map))
    return { vazia: false, itens: ["mapa de functions inválido"] };
  if (!ehObjetoSimples(verifyJwtDaVersao) || !ehObjetoSimples(verifyJwtDaBase))
    return { vazia: false, itens: ["verify_jwt inválido"] };

  const itens = [];
  const setBase = new Set(migrationsDaBase);
  const setVersao = new Set(migrationsDaVersao);
  for (const v of [...setVersao].sort()) {
    if (!setBase.has(v)) itens.push(`migration nova: ${v}`);
  }
  for (const v of [...setBase].sort()) {
    if (!setVersao.has(v)) itens.push(`migration removida: ${v}`);
  }

  const nomes = [
    ...new Set([...funcoesDaVersao.keys(), ...funcoesDaBase.keys()]),
  ].sort();
  for (const nome of nomes) {
    if (!funcoesDaBase.has(nome)) {
      itens.push(`function nova: ${nome}`);
      continue;
    }
    if (!funcoesDaVersao.has(nome)) {
      itens.push(`function removida: ${nome}`);
      continue;
    }
    itens.push(
      ...compararPacoteDaFuncao(
        nome,
        funcoesDaVersao.get(nome),
        funcoesDaBase.get(nome),
      ),
    );
    const rawSha = Object.hasOwn(verifyJwtDaVersao, nome)
      ? verifyJwtDaVersao[nome]
      : undefined;
    const rawBase = Object.hasOwn(verifyJwtDaBase, nome)
      ? verifyJwtDaBase[nome]
      : undefined;
    if (
      (rawSha !== undefined && typeof rawSha !== "boolean") ||
      (rawBase !== undefined && typeof rawBase !== "boolean")
    ) {
      itens.push(`verify_jwt de ${nome}: valor inválido`);
      continue;
    }
    const jwtSha = rawSha ?? true;
    const jwtBase = rawBase ?? true;
    if (jwtSha !== jwtBase)
      itens.push(`verify_jwt de ${nome}: ${jwtBase} -> ${jwtSha}`);
  }

  return { vazia: itens.length === 0, itens };
}

function validarEntradaExigencia(entrada) {
  if (!ehObjetoSimples(entrada)) return "entrada inválida";
  const { base, sha, canais, politica, deps } = entrada;
  if (typeof base !== "string" || !RE_SHA.test(base))
    return "base ausente ou inválida (esperado SHA-1 de 40 hex)";
  if (typeof sha !== "string" || !RE_SHA.test(sha))
    return "sha da release ausente ou inválido (esperado SHA-1 de 40 hex)";
  if (!ehObjetoSimples(canais)) return "canais inválidos";
  if (canais.funcoesNaoPublicadas !== undefined) {
    const errNao = validarListaDeStrings(
      canais.funcoesNaoPublicadas,
      "canais.funcoesNaoPublicadas",
    );
    if (errNao) return errNao;
  }
  if (canais.canais !== undefined && !ehObjetoSimples(canais.canais))
    return "canais.canais inválido";
  if (politica !== undefined && !ehObjetoSimples(politica))
    return "politica inválida";
  if (
    !ehObjetoSimples(deps) ||
    typeof deps.listarMigrationsNoSha !== "function" ||
    typeof deps.listarFuncoesNoSha !== "function" ||
    typeof deps.lerArquivoNoSha !== "function"
  )
    return "deps incompleto (exige listarMigrationsNoSha, listarFuncoesNoSha, lerArquivoNoSha)";
  return null;
}

/**
 * Compara o SHA `base` (o que toda a frota ativa já serve) com o `sha` alvo e
 * decide se a release tem exigência vazia (`{ vazia: true, itens: [] }`) ou
 * não (`{ vazia: false, itens: [...] }`). Falha fechada em qualquer dúvida,
 * entrada torta ou erro de leitura em `deps`.
 */
export async function exigenciaDaRelease(entrada) {
  const erroEntrada = validarEntradaExigencia(entrada);
  if (erroEntrada) return { vazia: false, itens: [erroEntrada] };

  const { base, sha, canais, politica = {}, deps } = entrada;
  try {
    const [listaMigSha, listaMigBase, listaFnSha, listaFnBase] =
      await Promise.all([
        deps.listarMigrationsNoSha(sha),
        deps.listarMigrationsNoSha(base),
        deps.listarFuncoesNoSha(sha),
        deps.listarFuncoesNoSha(base),
      ]);
    const migrationsDaVersao = migrationsDaRelease(listaMigSha, politica);
    const migrationsDaBase = migrationsDaRelease(listaMigBase, politica);

    const errFnSha = validarListaDeStrings(
      listaFnSha,
      "listarFuncoesNoSha(sha)",
    );
    if (errFnSha) return { vazia: false, itens: [errFnSha] };
    const errFnBase = validarListaDeStrings(
      listaFnBase,
      "listarFuncoesNoSha(base)",
    );
    if (errFnBase) return { vazia: false, itens: [errFnBase] };

    const tomlSha = await deps.lerArquivoNoSha(sha, "supabase/config.toml");
    if (typeof tomlSha !== "string")
      return { vazia: false, itens: ["supabase/config.toml não lido no sha"] };
    const tomlBase = await deps.lerArquivoNoSha(base, "supabase/config.toml");
    if (typeof tomlBase !== "string")
      return {
        vazia: false,
        itens: ["supabase/config.toml não lido na base"],
      };

    const naoPublicadas = new Set(canais.funcoesNaoPublicadas ?? []);
    const filtrarFuncoes = (lista) =>
      [
        ...new Set(
          lista.filter(
            (n) =>
              RE_FUNCAO.test(n) && n !== "_shared" && !naoPublicadas.has(n),
          ),
        ),
      ].sort();
    const fnSha = filtrarFuncoes(listaFnSha);
    const fnBase = filtrarFuncoes(listaFnBase);

    const funcoesDaVersao = new Map();
    for (const nome of fnSha) {
      funcoesDaVersao.set(
        nome,
        await arquivosEsperadosAsync(nome, (c) => deps.lerArquivoNoSha(sha, c)),
      );
    }
    const funcoesDaBase = new Map();
    for (const nome of fnBase) {
      funcoesDaBase.set(
        nome,
        await arquivosEsperadosAsync(nome, (c) =>
          deps.lerArquivoNoSha(base, c),
        ),
      );
    }

    return classificarExigencia({
      base,
      sha,
      migrationsDaVersao,
      migrationsDaBase,
      funcoesDaVersao,
      funcoesDaBase,
      verifyJwtDaVersao: verifyJwtDoConfig(tomlSha),
      verifyJwtDaBase: verifyJwtDoConfig(tomlBase),
    });
  } catch (e) {
    return {
      vazia: false,
      itens: [`erro ao calcular exigência: ${e?.message ?? String(e)}`],
    };
  }
}

/**
 * Devolve o SHA único servido por todas as lojas ativas (`lojas` do
 * inventário, cada uma com `shasServidos: string[]`). Retorna `null` (falha
 * fechada) se a lista for vazia/inválida, qualquer loja não tiver exatamente 1
 * SHA válido, ou houver divergência entre lojas.
 */
export function baseUnicaDaFrota(lojas) {
  if (!Array.isArray(lojas) || lojas.length === 0) return null;
  let unico = null;
  for (const loja of lojas) {
    if (!ehObjetoSimples(loja) || !Array.isArray(loja.shasServidos))
      return null;
    if (loja.shasServidos.length !== 1) return null;
    const sha = loja.shasServidos[0];
    if (typeof sha !== "string" || !RE_SHA.test(sha)) return null;
    if (unico === null) unico = sha;
    else if (unico !== sha) return null;
  }
  return unico;
}
