#!/usr/bin/env node
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- as chaves indexadas são o slug e o ref já validados por RE_PROJETO/RE_REF (lojas.cjs) e passam por `Object.hasOwn`; os caminhos são os arquivos fixos deste repositório (scripts/frota e .github/workflows), nunca entrada de rede. */
/**
 * cadastro-da-loja.mjs — põe UMA loja assinante nova em todos os arquivos do
 * repositório que listam as lojas (plano nova-loja, B5, 26/11/2026):
 *
 *   1. scripts/frota/lojas.json — a entrada da loja (classe assinante, o
 *      segredo da ORG CENTRAL, o `segredoDoGitHub` de org-central.json, o
 *      mesmo para toda loja nova (A9 do plano da org central, 01/12/2026; o
 *      SUPABASE_ACCESS_TOKEN_<SLUG> de antes estourava o teto de 100 segredos
 *      do repositório), functionsNomeadas true: decisão S2 do L4b);
 *   2. .github/workflows/*.yml — os blocos LOJAS-SEGREDO*, LOJAS-OPCOES* e
 *      LOJAS-GRUPO-DO-BANCO, regravados pelo GERADOR
 *      (scripts/frota/lojas-nos-workflows.cjs), nunca à mão;
 *   3. scripts/frota/canais-de-backend.json — o canal da loja, com a MESMA
 *      lista de functionsPublicaveis das assinantes de hoje (copiada delas:
 *      se elas divergirem entre si, recusa, porque aí a escolha é de gente);
 *   4. o ENDEREÇO DE RESERVA da loja (A10, 01/12/2026), nos dois lugares que o
 *      tests/frota_reserva_test.ts exige que concordem: o `enderecoDeReserva`
 *      do canal (3) e a lista `enderecosDeReserva` de
 *      scripts/frota/politica.json (a que o CI sem --vercel confere). É
 *      <slug>.vercel.app, o alias que o passo `endereco` do nova-loja.mjs
 *      reserva na Vercel (dominioDaLoja), seja qual for o --dominio público;
 *   5. o SQL da linha em public.frota_lojas (a caderneta) — só IMPRESSO, nunca
 *      executado: quem roda é a sessão, pelo MCP, como em
 *      scripts/frota/estado-da-loja.mjs. Domínio padrão <slug>.vercel.app
 *      (decisão S3 do L4b), ou o --dominio. A loja NASCE EM PREPARO (decisão de
 *      02/12/2026): o script é UMA transação (BEGIN; INSERT sem ON CONFLICT;
 *      frota_mudar_estado ativa -> adormecida com o --sha e o motivo "loja nova em
 *      preparo"; COMMIT), porque o gatilho do banco recusa loja que já NASCE
 *      adormecida e o portão de publicação trava toda a frota por uma loja ATIVA
 *      ainda não pronta. Adormecida, a loja conta como vista e não trava nada; a
 *      única saída para ativa é `estado-da-loja.mjs --acordar` (confere a
 *      prontidão), nunca este comando. SEM `ON CONFLICT`: repetir o script de uma
 *      loja que já existe estoura 23505 e desfaz tudo (a loja que já estava no
 *      ar NÃO é posta para dormir). Sem --sha ou sem --chave-publica o SQL fica
 *      PENDENTE: nunca sai só o INSERT, que deixaria a loja ativa.
 *
 * Uso:
 *   node scripts/frota/cadastro-da-loja.mjs --loja <slug> --projeto <ref> --nome "<apelido>"
 *        [--dominio https://<host>] [--chave-publica sb_publishable_...] [--sha <40hex>]
 *        [--ensaio] [--aplicar]
 *   node scripts/frota/cadastro-da-loja.mjs --lote <arquivo.json> [--sha <40hex>] [--aplicar]
 *
 * --sha é a release que a produção serve AGORA (o codeSha do version.json; o mesmo
 * valor que `estado-da-loja.mjs --adormecer` confere): vira a base para acordar a
 * loja depois. Uma só para o lote inteiro. 40 hex minúsculos.
 *
 * Sem --aplicar é ENSAIO: mostra o diff de cada arquivo e o SQL, e não grava
 * nenhum byte. Com --aplicar grava, nesta ordem: lojas.json, workflows,
 * canais, politica. A ordem é a do lado seguro: até o canal existir, o portão de
 * publicação (publicar-release.mjs) BLOQUEIA a loja pelo nome; um canal sem a
 * loja no lojas.json, ao contrário, quebraria a concordância dos dois cadastros.
 *
 * O QUE ELE GARANTE:
 *   - nunca toca uma loja que já existe: a entrada nova é INSERIDA no texto
 *     (no fim do objeto, com o recuo e o fim de linha do arquivo), e o resto
 *     do arquivo fica byte a byte igual; os workflows mudam só nas linhas que o
 *     gerador escreve para a loja nova;
 *   - tudo é calculado e conferido ANTES da primeira escrita (validarCadastro
 *     de lojas.cjs no cadastro novo, a concordância dos dois cadastros, os
 *     workflows em sincronia); cada arquivo é gravado inteiro (temporário +
 *     rename);
 *   - rodar de novo não muda nada; se uma rodada parar no meio, a seguinte
 *     completa o que falta (cada peça é conferida sozinha);
 *   - recusa (saída 1, nada gravado): o slug já cadastrado com OUTRO ref, ou
 *     com outros campos (este comando não altera loja existente); o ref já de
 *     outra loja (o segredo da org é de todas: a 2ª loja nova não é recusada
 *     por ele); o ref do banco da IKCOUS ou da Savy (a lista fixa
 *     REFS_PROTEGIDOS do nova-loja.mjs, mesmo com o lojas.json sem a loja);
 *     um canal do ref com outro conteúdo; workflows
 *     já fora de sincronia com o lojas.json (o diff não seria só desta loja);
 *     o endereço de reserva que já é de outro canal, é um endereço esperado da
 *     política ou está numa política sem a lista `enderecosDeReserva`;
 *   - uso errado (saída 2, nada gravado): argumento desconhecido, repetido ou
 *     sem valor; slug, ref, nome, domínio ou chave fora do formato; slug cujo
 *     endereço de reserva sairia fora do formato de host.
 *
 * LOJA DE ENSAIO (--ensaio, T13, 01/12/2026): as sentinelas `ikcous-sentinela-N`
 * (1 a 99) são lojas só do ensaio da frota: o job da frota as atualiza, mas elas
 * NÃO podem travar a publicação da IKCOUS e da Savy. Com --ensaio, além de tudo
 * acima, o comando grava `{ ref, nome }` (o nome é o slug) em politica.json
 * `lojasSemBackendGerenciado`, a regra "loja de teste" do portão
 * (publicar-release.mjs): a loja listada ali não passa pela conferência de
 * banco e functions do portão, e o orquestrador da frota (que não lê a lista)
 * a mantém no inventário. Com --ensaio ele RECUSA, sem gravar nada: slug fora de
 * `ikcous-sentinela-N` (uso errado, saída 2); slug de sentinela SEM --ensaio
 * (uso errado, saída 2: ela entraria no portão e o travaria); o ref de
 * REFS_PROTEGIDOS ou de lojasQueNuncaDormem (saída 1); a lista já com esse ref
 * sob outro nome, ou esse nome sob outro ref, ou torta (saída 1). Rodar de novo
 * não muda nem duplica nada. Loja comum (sem --ensaio) nunca toca a lista.
 *
 * EM LOTE (--lote <arquivo.json>, frota/escala 150-300 lojas, 01/12/2026): várias
 * lojas de uma vez, num diff só e num PR só (um PR por loja custa ~100 min de CI
 * cada e conflita nos mesmos arquivos). O arquivo é uma LISTA de até
 * LIMITE_DO_LOTE (50) objetos `{ loja, projeto, nome, dominio?, chavePublica?,
 * ensaio? }` (os mesmos argumentos do modo de uma loja só), JSON estrito: sem chave
 * repetida, sem campo desconhecido, sem NENHUM campo ou valor com cara de segredo
 * (token, senha, chave secreta). As MESMAS garantias do modo de uma loja só, pela
 * MESMA função (planejarEntrada): cada entrada é planejada sobre o texto que a
 * anterior deixou, então o resultado é, byte a byte, o de N execuções unitárias
 * em sequência. Nada grava até TUDO ser calculado e conferido; cada arquivo é
 * gravado inteiro e UMA vez para o lote, na mesma ordem (lojas.json, workflows,
 * canais, politica). Sem --aplicar é ensaio (diff completo + o SQL da caderneta de
 * TODAS as lojas, nenhum byte gravado). Recusa o LOTE INTEIRO (saída 1, nada
 * gravado), com a lista de TODOS os motivos por entrada: entrada inválida,
 * slug repetido no lote, ref repetido com outro slug, domínio repetido (a
 * caderneta o tem UNIQUE), ref protegido (REFS_PROTEGIDOS, lojasQueNuncaDormem),
 * entrada já cadastrada com outros campos, workflows fora de sincronia. Entrada já
 * cadastrada IDÊNTICA é pulada (rodar o mesmo lote de novo não muda um byte). Uso
 * errado (saída 2): arquivo ilegível, que não é JSON, de chave repetida, que não é
 * lista, vazio, ou com mais de LIMITE_DO_LOTE lojas; --lote junto de --loja,
 * --projeto, --nome, --dominio, --chave-publica ou --ensaio (o --sha é do lote
 * inteiro e vale junto). O SQL da caderneta sai por loja, UMA TRANSAÇÃO por loja
 * (N lojas = N INSERT + N portas, cada par num BEGIN/COMMIT próprio): uma loja
 * que já existe falha sozinha (23505) sem desfazer as outras. Parou no meio da
 * gravação: a rodada seguinte converge (os workflows aceitam o cadastro de hoje, o
 * de antes e o de depois do lote). Desfazer = reverter o commit.
 *
 * O QUE ELE NÃO FAZ: criar o segredo da org no GitHub (é do dono, uma vez só,
 * com o NOME impresso), abrir PR, falar com rede ou banco.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
// A lista FIXA dos bancos das lojas que já vendem (IKCOUS e Savy): a mesma
// constante do nova-loja.mjs, nunca uma cópia. O nova-loja não importa este
// arquivo (sem ciclo); o import carrega o módulo, não fala com rede.
import { REFS_PROTEGIDOS } from "./nova-loja.mjs";

const require = createRequire(import.meta.url);
const { RE_PROJETO, RE_REF, RE_SEGREDO, validarCadastro, lojaDoProjeto } =
  require("./lojas.cjs");
const {
  sincronizar,
  workflowsComBlocos,
} = require("./lojas-nos-workflows.cjs");
const { carregarOrgCentral } = require("./org-central.cjs");

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");
const REL_LOJAS = "scripts/frota/lojas.json";
const REL_CANAIS = "scripts/frota/canais-de-backend.json";
const REL_POLITICA = "scripts/frota/politica.json";
const DIR_WORKFLOWS = path.join(RAIZ, ".github", "workflows");

/** O sha da release: o CHECK de public.frota_estado_historico.sha (40 hex minúsculos). */
const RE_SHA = /^[0-9a-f]{40}$/;
/** O motivo da porta de toda loja que nasce em preparo (a 20261470 só exige texto de 1 a 200 caracteres). */
export const MOTIVO_EM_PREPARO = "por cadastro-da-loja: loja nova em preparo";

/** O mesmo CHECK de public.frota_lojas.dominio_publico (migration 20261141000000). */
const RE_DOMINIO =
  // eslint-disable-next-line security/detect-unsafe-regex -- é o CHECK da tabela, ancorado; só lê o host de um argumento de linha de comando, já limitado pelo parser de URL.
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** A chave PÚBLICA nova do Supabase (src/lib/publicSupabaseKey.ts); nunca sb_secret_. */
const RE_CHAVE_PUBLICA = /^sb_publishable_[A-Za-z0-9_-]+$/;
/**
 * O slug de uma loja de ENSAIO da frota (T13): `ikcous-sentinela-1` a `-99`, sem
 * zero à esquerda. É o único slug que entra em lojasSemBackendGerenciado.
 */
export const RE_SENTINELA = /^ikcous-sentinela-[1-9]\d?$/;
/** Largura de linha do biome (biome.json), para o JSON inserido sair formatado. */
const LARGURA = 80;

const OPCOES = new Set([
  "--loja",
  "--projeto",
  "--nome",
  "--dominio",
  "--chave-publica",
  "--sha",
  "--lote",
]);
const EXIGIDAS = ["loja", "projeto", "nome"];
/** As opções de UMA loja: com --lote elas vêm no arquivo, nunca na linha de comando. */
const POR_LOJA = ["loja", "projeto", "nome", "dominio", "chave-publica"];

export class UsoErrado extends Error {}
export class Recusa extends Error {}

/** Lê a FORMA dos argumentos. Erro aqui é uso errado (saída 2). */
export function lerArgumentos(argv) {
  const v = {};
  let aplicar = false;
  let ensaio = false;
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--aplicar") {
      if (aplicar) throw new UsoErrado("--aplicar repetido");
      aplicar = true;
    } else if (x === "--ensaio") {
      if (ensaio) throw new UsoErrado("--ensaio repetido");
      ensaio = true;
    } else if (OPCOES.has(x)) {
      const valor = argv[++i];
      if (valor === undefined || valor.startsWith("--"))
        throw new UsoErrado(`${x} exige um valor`);
      const nome = x.slice(2);
      if (Object.hasOwn(v, nome)) throw new UsoErrado(`${x} repetido`);
      v[nome] = valor;
    } else throw new UsoErrado(`argumento desconhecido: ${x}`);
  }
  if (Object.hasOwn(v, "sha") && !RE_SHA.test(v.sha))
    throw new UsoErrado(
      "--sha: 40 caracteres hexadecimais minúsculos (a release que a produção serve agora)",
    );
  if (Object.hasOwn(v, "lote")) {
    const misturado = [
      ...POR_LOJA.filter((k) => Object.hasOwn(v, k)).map((k) => `--${k}`),
      ...(ensaio ? ["--ensaio"] : []),
    ];
    if (misturado.length > 0)
      throw new UsoErrado(
        `--lote traz as lojas no arquivo (loja, projeto, nome, dominio, chavePublica, ensaio por entrada): não misture com ${misturado.join(", ")}`,
      );
    return { ...v, aplicar, ensaio };
  }
  for (const k of EXIGIDAS)
    if (!Object.hasOwn(v, k)) throw new UsoErrado(`falta --${k}`);
  return { ...v, aplicar, ensaio };
}

/** `https://Host.com/` → `host.com`; o que não for só um host https é uso errado. */
export function hostDoDominio(texto) {
  let u;
  try {
    u = new URL(texto);
  } catch {
    throw new UsoErrado("--dominio: não é um endereço (https://<host>)");
  }
  if (
    u.protocol !== "https:" ||
    u.username !== "" ||
    u.password !== "" ||
    u.port !== "" ||
    u.pathname !== "/" ||
    u.search !== "" ||
    u.hash !== "" ||
    !/^https:\/\/[^/?#]+\/?$/i.test(texto)
  )
    throw new UsoErrado(
      "--dominio: só https://<host>, sem porta, caminho, ?, # nem usuário",
    );
  const host = u.hostname.toLowerCase();
  if (!RE_DOMINIO.test(host))
    throw new UsoErrado(
      `--dominio: o host ${host} não passa no CHECK de frota_lojas.dominio_publico`,
    );
  return host;
}

/**
 * O segredo PRÓPRIO que o nome da loja daria: SUPABASE_ACCESS_TOKEN_<SLUG em
 * maiúsculas, - vira _>. Modelo antigo (um segredo por loja, que estoura o teto
 * de 100 segredos do repositório por volta da loja nº 90): a loja nova NÃO o
 * recebe mais (A9 do plano da org central). Ele só segue como régua do NOME da
 * loja, a mesma da ficha (nova-loja.mjs, slugQueNaoCabe): cabe em RE_SEGREDO e
 * não é o nome do segredo da org.
 */
export const segredoDaLoja = (slug) =>
  `SUPABASE_ACCESS_TOKEN_${slug.toUpperCase().replaceAll("-", "_")}`;

/**
 * O endereço de reserva da loja: o alias <slug>.vercel.app no projeto da Vercel,
 * o mesmo que o passo `endereco` do nova-loja.mjs reserva (dominioDaLoja) e que
 * o passo `dominio` grava na ficha. É o que o CI sem --vercel confere
 * (politica.json enderecosDeReserva) e o que o canal declara
 * (enderecoDeReserva); o --dominio público da caderneta não o muda.
 */
export const enderecoDeReservaDaLoja = (slug) => `${slug}.vercel.app`;

/**
 * Confere o FORMATO da loja pedida e devolve a entrada de lojas.json. A régua do
 * apelido é a do validarCadastro de verdade (num cadastro só com ela); o que
 * depende das outras lojas fica para planejarCadastro.
 */
export function lojaPedida({
  loja,
  projeto,
  nome,
  dominio,
  chavePublica,
  ensaio = false,
}) {
  if (!RE_PROJETO.test(loja ?? ""))
    throw new UsoErrado(`--loja fora do formato ${RE_PROJETO}`);
  // Loja de ensaio: o slug e a flag andam juntos. Sentinela sem --ensaio entraria
  // no portão e o travaria; --ensaio com outro slug tiraria uma loja comum (talvez
  // real) da conferência do portão.
  if (ensaio && !RE_SENTINELA.test(loja))
    throw new UsoErrado(
      `--ensaio só vale para uma sentinela (${RE_SENTINELA}); --loja ${loja} não é: a lista de ensaio do portão nunca recebe loja comum`,
    );
  if (!ensaio && RE_SENTINELA.test(loja))
    throw new UsoErrado(
      `--loja ${loja} é uma sentinela do ensaio da frota: falta --ensaio (sem ele ela entraria no portão de publicação e o travaria)`,
    );
  const enderecoDeReserva = enderecoDeReservaDaLoja(loja);
  if (!RE_DOMINIO.test(enderecoDeReserva))
    throw new UsoErrado(
      `--loja ${loja}: o endereço de reserva ${enderecoDeReserva} (<slug>.vercel.app) sairia fora do formato de host; escolha outro nome`,
    );
  if (!RE_REF.test(projeto ?? ""))
    throw new UsoErrado(`--projeto (ref) fora do formato ${RE_REF}`);
  const org = carregarOrgCentral();
  // Modelo da org central (01/12/2026, A9): toda loja nova usa o MESMO segredo
  // do GitHub, o da org (org-central.json, segredoDoGitHub; o único que o
  // lojas.cjs aceita repetido). A mesma entrada que a ficha gera
  // (nova-loja.mjs, cadastroGerado), campo a campo e na mesma ordem.
  const entrada = {
    ref: projeto,
    classe: "assinante",
    apelido: nome,
    segredoDoToken: org.segredoDoGitHub,
    functionsNomeadas: true,
  };
  // a loja com o nome da chave do cofre da org leria e gravaria a
  // autorização da org inteira como se fosse a dela
  if (loja === org.chaveDoCofre)
    throw new UsoErrado(
      `--loja ${loja}: é o nome da chave do cofre da org central (scripts/frota/org-central.json); a loja leria e gravaria a autorização da org inteira. Escolha outro nome`,
    );
  // A loja cujo segredo PRÓPRIO (o derivado do nome) é o nome do segredo da
  // org central (a loja `lojas` → SUPABASE_ACCESS_TOKEN_LOJAS): se um dia ela
  // saísse da org, o passo a passo mandaria o dono gravar o token dela POR
  // CIMA do da org e derrubaria todas as lojas da org. Mesma régua da ficha.
  if (segredoDaLoja(loja) === org.segredoDoGitHub)
    throw new UsoErrado(
      `--loja ${loja}: o segredo próprio dela seria ${org.segredoDoGitHub}, que é o NOME do segredo da org central (scripts/frota/org-central.json); gravar o token desta loja nele derrubaria todas as lojas da org. Escolha outro nome`,
    );
  // o nome cabe no segredo próprio (sufixo de até 24): a mesma régua da ficha
  if (!RE_SEGREDO.test(segredoDaLoja(loja)))
    throw new UsoErrado(
      `--loja ${loja}: o nome tem ${loja.length} caracteres e o limite é 24 (o segredo próprio dela, ${segredoDaLoja(loja)}, precisaria casar ${RE_SEGREDO})`,
    );
  try {
    validarCadastro({ lojas: { [loja]: entrada } });
  } catch (e) {
    throw new UsoErrado(e.message);
  }
  if (chavePublica !== undefined && !RE_CHAVE_PUBLICA.test(chavePublica))
    throw new UsoErrado(
      "--chave-publica: só a chave pública nova do projeto (sb_publishable_…); nunca a secreta",
    );
  return {
    slug: loja,
    ref: projeto,
    nome,
    dominio:
      dominio === undefined ? `${loja}.vercel.app` : hostDoDominio(dominio),
    chavePublica,
    enderecoDeReserva,
    entrada,
    ensaio,
  };
}

// ---------------------------------------------------------------------------
// JSON: inserir um membro no fim de um objeto, sem tocar o resto do texto
// ---------------------------------------------------------------------------

/**
 * Onde abre e fecha o objeto (ou, com abertura "[", a lista) que é o valor de
 * `chave` na RAIZ do JSON (um leitor de JSON mínimo, que entende string com
 * escape). Chave ausente, repetida ou que não é do tipo pedido = erro.
 */
function objetoDaRaiz(texto, chave, abertura = "{") {
  let profundidade = 0;
  let ultimaString = null;
  let chaveAtual = null;
  let achado = null;
  let abre = -1;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"') {
      let j = i + 1;
      while (j < texto.length && texto[j] !== '"')
        j += texto[j] === "\\" ? 2 : 1;
      if (j >= texto.length) throw new Recusa("string sem fim no JSON");
      ultimaString = JSON.parse(texto.slice(i, j + 1));
      i = j;
    } else if (c === ":" && profundidade === 1) {
      chaveAtual = ultimaString;
    } else if (c === "," && profundidade === 1) {
      chaveAtual = null;
    } else if (c === "{" || c === "[") {
      if (profundidade === 1 && chaveAtual === chave) {
        if (abre >= 0 || c !== abertura)
          throw new Recusa(
            `${abertura === "{" ? "o objeto" : "a lista"} "${chave}" aparece torta ou repetida`,
          );
        abre = i;
      }
      profundidade++;
    } else if (c === "}" || c === "]") {
      profundidade--;
      if (profundidade === 1 && abre >= 0 && achado === null)
        achado = { abre, fecha: i };
    }
  }
  if (!achado)
    throw new Recusa(
      `não achei ${abertura === "{" ? "o objeto" : "a lista"} "${chave}" na raiz`,
    );
  return achado;
}

/** Um valor JSON no estilo do biome: objeto sempre aberto; lista numa linha se couber. */
function emJson(valor, recuo, larguraAntes, eol) {
  if (Array.isArray(valor)) {
    const itens = valor.map((x) => JSON.stringify(x));
    const numaLinha = `[${itens.join(", ")}]`;
    // + 1: a vírgula que segue o valor
    if (larguraAntes + numaLinha.length + 1 <= LARGURA) return numaLinha;
    const dentro = `${recuo}  `;
    return `[${eol}${itens.map((x) => dentro + x).join(`,${eol}`)}${eol}${recuo}]`;
  }
  if (valor !== null && typeof valor === "object") {
    const dentro = `${recuo}  `;
    const membros = Object.entries(valor).map(([k, v]) => {
      const cabeca = `${dentro}${JSON.stringify(k)}: `;
      return cabeca + emJson(v, dentro, cabeca.length, eol);
    });
    return `{${eol}${membros.join(`,${eol}`)}${eol}${recuo}}`;
  }
  return JSON.stringify(valor);
}

/** O texto com `"chave": valor` acrescentado no fim do objeto `raiz`. */
export function inserirMembro(texto, raiz, chave, valor) {
  const eol = texto.includes("\r\n") ? "\r\n" : "\n";
  const { abre, fecha } = objetoDaRaiz(texto, raiz);
  const inicioDaLinha = texto.lastIndexOf("\n", fecha) + 1;
  const recuoDoFecha = /^[ \t]*/.exec(texto.slice(inicioDaLinha, fecha))[0];
  const recuo = `${recuoDoFecha}  `;
  const cabeca = `${recuo}${JSON.stringify(chave)}: `;
  const membro = cabeca + emJson(valor, recuo, cabeca.length, eol);
  let fim = fecha - 1;
  while (/\s/.test(texto[fim])) fim--;
  if (fim === abre)
    // objeto vazio: o membro entra sozinho
    return `${texto.slice(0, abre + 1)}${eol}${membro}${eol}${recuoDoFecha}${texto.slice(fecha)}`;
  return `${texto.slice(0, fim + 1)},${eol}${membro}${texto.slice(fim + 1)}`;
}

/**
 * O texto com `item` acrescentado ao fim da lista de textos `chave` da RAIZ,
 * regravada no estilo do biome (numa linha se couber em 80 colunas, senão uma
 * por linha); o resto do arquivo fica byte a byte igual. Chave ausente, que não
 * é lista, ou lista com algo que não é texto = recusa.
 */
export function inserirItemNaLista(texto, chave, item) {
  const eol = texto.includes("\r\n") ? "\r\n" : "\n";
  const { abre, fecha } = objetoDaRaiz(texto, chave, "[");
  const itens = JSON.parse(texto.slice(abre, fecha + 1));
  if (!itens.every((x) => typeof x === "string"))
    throw new Recusa(`a lista "${chave}" tem algo que não é texto`);
  const inicioDaLinha = texto.lastIndexOf("\n", abre) + 1;
  const linha = texto.slice(inicioDaLinha, abre);
  const recuo = /^[ \t]*/.exec(linha)[0];
  const cabeca = `${JSON.stringify(chave)}:`;
  if (
    !linha.slice(recuo.length).startsWith(cabeca) ||
    linha.slice(recuo.length + cabeca.length).trim() !== ""
  )
    throw new Recusa(`a lista "${chave}" não começa na linha da chave`);
  // a vírgula que segue a lista conta na largura (a última chave não tem)
  const virgula = /^\s*,/.test(texto.slice(fecha + 1));
  const lista = emJson(
    [...itens, item],
    recuo,
    linha.length - (virgula ? 0 : 1),
    eol,
  );
  return `${texto.slice(0, abre)}${lista}${texto.slice(fecha + 1)}`;
}

/** Um objeto simples em UMA linha, no estilo do biome: `{ "ref": "a", "nome": "b" }`. */
const objetoEmUmaLinha = (o) =>
  `{ ${Object.entries(o)
    .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(", ")} }`;

/**
 * A lista de OBJETOS como o biome a escreve: vazia `[]`; um objeto que cabe em 80
 * colunas fica na linha da chave; do contrário (ou com 2+) um objeto por linha.
 * `larguraAntes` é o que já ocupa a linha antes do `[` (com a vírgula que segue).
 */
function listaDeObjetos(itens, recuo, larguraAntes, eol) {
  if (itens.length === 0) return "[]";
  const linhas = itens.map(objetoEmUmaLinha);
  if (linhas.length === 1) {
    const numaLinha = `[${linhas[0]}]`;
    if (larguraAntes + numaLinha.length <= LARGURA) return numaLinha;
  }
  const dentro = `${recuo}  `;
  return `[${eol}${linhas.map((x) => dentro + x).join(`,${eol}`)}${eol}${recuo}]`;
}

/**
 * O texto com o objeto `entrada` acrescentado ao fim da lista de OBJETOS `chave`
 * da RAIZ, no estilo do biome; o resto do arquivo fica byte a byte igual. Chave
 * ausente, repetida, que não é lista, com item que não é objeto, ou lista que o
 * biome não escreveria assim (ela seria reformatada, não só acrescida) = recusa.
 */
export function inserirEntradaNaLista(texto, chave, entrada) {
  const eol = texto.includes("\r\n") ? "\r\n" : "\n";
  const { abre, fecha } = objetoDaRaiz(texto, chave, "[");
  const atual = texto.slice(abre, fecha + 1);
  const itens = JSON.parse(atual);
  if (
    !itens.every(
      (x) => x !== null && typeof x === "object" && !Array.isArray(x),
    )
  )
    throw new Recusa(`a lista "${chave}" tem algo que não é objeto`);
  const inicioDaLinha = texto.lastIndexOf("\n", abre) + 1;
  const linha = texto.slice(inicioDaLinha, abre);
  const recuo = /^[ \t]*/.exec(linha)[0];
  const cabeca = `${JSON.stringify(chave)}:`;
  if (
    !linha.slice(recuo.length).startsWith(cabeca) ||
    linha.slice(recuo.length + cabeca.length).trim() !== ""
  )
    throw new Recusa(`a lista "${chave}" não começa na linha da chave`);
  // a vírgula que segue a lista conta na largura (a última chave não tem)
  const virgula = /^\s*,/.test(texto.slice(fecha + 1));
  const larguraAntes = linha.length + (virgula ? 1 : 0);
  if (atual !== listaDeObjetos(itens, recuo, larguraAntes, eol))
    throw new Recusa(
      `a lista "${chave}" não está escrita no estilo do biome (um objeto por linha, cada um numa linha): este comando só acrescenta, não reformata; arrume a lista e rode de novo`,
    );
  const nova = listaDeObjetos([...itens, entrada], recuo, larguraAntes, eol);
  return `${texto.slice(0, abre)}${nova}${texto.slice(fecha + 1)}`;
}

// ---------------------------------------------------------------------------
// O plano: tudo calculado e conferido antes da primeira escrita
// ---------------------------------------------------------------------------

const mesmoJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function lerTexto(raiz, rel) {
  return fs.readFileSync(path.join(raiz, rel), "utf8");
}

function lerJson(texto, rel) {
  try {
    return JSON.parse(texto);
  } catch {
    throw new Recusa(`${rel} não é JSON`);
  }
}

function validado(bruto, quando) {
  try {
    return validarCadastro(bruto);
  } catch (e) {
    throw new Recusa(`${quando}: ${e.message}`);
  }
}

/** A lista de functionsPublicaveis das assinantes de hoje (todas iguais, ou recusa). */
function functionsDasAssinantes(canais, cadastro, refNovo) {
  const listas = [];
  for (const [ref, c] of Object.entries(canais)) {
    if (ref === refNovo) continue;
    const l = lojaDoProjeto(c.functions, cadastro);
    if (l?.classe === "assinante" && l.functionsNomeadas === true)
      listas.push([l.projeto, c.functionsPublicaveis]);
  }
  if (listas.length === 0)
    throw new Recusa(
      "nenhuma loja assinante com functionsNomeadas tem canal para servir de modelo",
    );
  const [, modelo] = listas[0];
  const divergentes = listas.filter(([, x]) => !mesmoJson(x, modelo));
  if (!Array.isArray(modelo) || divergentes.length > 0)
    throw new Recusa(
      `as lojas assinantes não têm a mesma lista de functionsPublicaveis (${listas.map(([p]) => p).join(", ")}): qual vale para a loja nova é decisão, não cópia`,
    );
  return [...modelo];
}

const CHAVE_ENSAIO = "lojasSemBackendGerenciado";

/** Esta sentinela (mesmo ref E mesmo nome) já está na lista de ensaio da política. */
function jaEstaNaListaDeEnsaio(politica, { ref, slug }) {
  return politica[CHAVE_ENSAIO].some((l) => l.ref === ref && l.nome === slug);
}

/**
 * As recusas da loja de ENSAIO que dependem da política (todas antes de gravar):
 * o ref é de loja que nunca dorme (IKCOUS, Savy...: nunca sai do portão); a lista
 * de ensaio ou a de lojas que nunca dormem está torta (sem prova, sem gravar); o
 * ref já está na lista de ensaio sob outro nome, ou o nome sob outro ref (a
 * lista é de quem a escreveu: este comando não a altera).
 */
function conferirEnsaio(politica, { ref, slug }) {
  const nuncaDormem = politica.lojasQueNuncaDormem;
  if (
    !Array.isArray(nuncaDormem) ||
    !nuncaDormem.every((l) => typeof l?.ref === "string")
  )
    throw new Recusa(
      `${REL_POLITICA} não tem a lista lojasQueNuncaDormem (objetos com ref): sem ela não dá para provar que o ref ${ref} não é de loja real, e a sentinela não entra`,
    );
  if (nuncaDormem.some((l) => l.ref === ref))
    throw new Recusa(
      `o ref ${ref} é de uma loja de lojasQueNuncaDormem (${REL_POLITICA}): loja real nunca entra na lista de ensaio do portão`,
    );
  const lista = politica[CHAVE_ENSAIO];
  if (
    !Array.isArray(lista) ||
    !lista.every(
      (l) =>
        l !== null &&
        typeof l === "object" &&
        typeof l.ref === "string" &&
        typeof l.nome === "string",
    )
  )
    throw new Recusa(
      `${REL_POLITICA} não tem a lista ${CHAVE_ENSAIO} (objetos com ref e nome): sem ela a sentinela não tem onde entrar`,
    );
  const doRef = lista.filter((l) => l.ref === ref);
  if (doRef.some((l) => l.nome !== slug))
    throw new Recusa(
      `o ref ${ref} já está em ${CHAVE_ENSAIO} com outro nome (${doRef.map((l) => l.nome).join(", ")}); este comando não altera a lista`,
    );
  if (lista.some((l) => l.nome === slug && l.ref !== ref))
    throw new Recusa(
      `o nome ${slug} já está em ${CHAVE_ENSAIO} com outro ref; este comando não altera a lista`,
    );
}

/**
 * O texto de hoje dos arquivos que o cadastro toca (lojas.json, canais, política
 * e os workflows com blocos). O plano (de uma loja ou de um lote) trabalha só
 * sobre este retrato em memória: o disco não é lido nem escrito de novo até a
 * gravação.
 */
function lerEstado(raiz) {
  const dirWorkflows =
    raiz === RAIZ ? DIR_WORKFLOWS : path.join(raiz, ".github", "workflows");
  return {
    lojas: lerTexto(raiz, REL_LOJAS),
    canais: lerTexto(raiz, REL_CANAIS),
    politica: lerTexto(raiz, REL_POLITICA),
    workflows: workflowsComBlocos(dirWorkflows).map((arquivo) => ({
      rel: path.relative(raiz, arquivo).split(path.sep).join("/"),
      antes: fs.readFileSync(arquivo, "utf8"),
    })),
  };
}

/**
 * Os workflows regravados pelo gerador com o cadastro `cadFinal`. Um arquivo que
 * não está em sincronia com NENHUM dos cadastros aceitos (nem já com o final) é
 * recusa: o diff não seria só do que foi pedido. Devolve só os que mudam.
 */
function planejarWorkflows(workflows, cadsAceitos, cadFinal) {
  const mudancas = [];
  for (const { rel, antes } of workflows) {
    const depois = sincronizar(antes, cadFinal);
    if (
      depois !== antes &&
      !cadsAceitos.some((cad) => sincronizar(antes, cad) === antes)
    )
      throw new Recusa(
        `${path.basename(rel)} já está fora de sincronia com o lojas.json: o diff não seria só da loja nova (rode node scripts/frota/lojas-nos-workflows.cjs --conferir e resolva antes)`,
      );
    if (depois !== antes) mudancas.push({ rel, antes, depois });
  }
  return mudancas;
}

/**
 * O plano de UMA loja sobre o texto `estado` ({ lojas, canais, politica }):
 * devolve o texto depois (os três) e os cadastros validados antes e depois.
 * `conferirWorkflows(cadAntes, cadNovo)` é chamado no ponto em que a conferência
 * dos workflows cabe (o modo unitário a faz aqui; o lote a faz uma vez, no fim).
 * Lança Recusa sem ter gravado nada. É a MESMA função do modo unitário e do lote.
 */
function planejarEntrada(pedido, estado, conferirWorkflows) {
  const { slug, ref, nome, entrada, enderecoDeReserva } = pedido;

  // 1. lojas.json
  const lojasTexto = estado.lojas;
  const lojasBruto = lerJson(lojasTexto, REL_LOJAS);
  validado(lojasBruto, "o lojas.json de hoje já é inválido");
  const lojas = lojasBruto.lojas;
  let lojasDepois = lojasTexto;
  if (Object.hasOwn(lojas, slug)) {
    const existente = lojas[slug];
    if (existente?.ref !== ref)
      throw new Recusa(
        `a loja ${slug} já está cadastrada com outro ref (${existente?.ref}); um slug, um banco`,
      );
    if (!mesmoJson(existente, entrada))
      throw new Recusa(
        `a loja ${slug} já está cadastrada com campos diferentes (${JSON.stringify(existente)}); este comando não altera loja existente`,
      );
  } else {
    const doRef = Object.keys(lojas).filter((p) => lojas[p]?.ref === ref);
    if (doRef.length > 0)
      throw new Recusa(
        `o ref ${ref} já é da loja ${doRef.join(" e ")} (um banco, uma loja)`,
      );
    // Um segredo por loja — salvo o da ORG CENTRAL, que por desenho é de toda
    // loja nova (a mesma exceção do validarCadastro de lojas.cjs).
    const doSegredo =
      entrada.segredoDoToken === carregarOrgCentral().segredoDoGitHub
        ? []
        : Object.keys(lojas).filter(
            (p) => lojas[p]?.segredoDoToken === entrada.segredoDoToken,
          );
    if (doSegredo.length > 0)
      throw new Recusa(
        `o segredo ${entrada.segredoDoToken} já é da loja ${doSegredo.join(" e ")} (um segredo por loja): escolha outro slug`,
      );
    lojasDepois = inserirMembro(lojasTexto, "lojas", slug, entrada);
  }
  // Depois das recusas pelo lojas.json (que nomeiam a loja dona do ref), a
  // lista fixa: um lojas.json adulterado sem a IKCOUS ou a Savy não tira a
  // proteção do banco delas.
  if (REFS_PROTEGIDOS.includes(ref))
    throw new Recusa(
      `o ref ${ref} é do banco de uma loja que já vende (IKCOUS ou Savy; lista fixa REFS_PROTEGIDOS do nova-loja.mjs): este comando não cadastra loja nova nele, nem com o lojas.json sem ela`,
    );
  const lojasNovo = lerJson(lojasDepois, REL_LOJAS);
  const cadNovo = validado(lojasNovo, "o lojas.json com a loja nova");
  const semANova = { ...lojasNovo, lojas: { ...lojasNovo.lojas } };
  delete semANova.lojas[slug];
  const cadAntes = validado(semANova, "o lojas.json sem a loja nova");
  // o que foi inserido é exatamente a entrada, e o resto continua igual
  if (
    !mesmoJson(lojasNovo.lojas[slug], entrada) ||
    !mesmoJson(semANova, { ...lojasBruto, lojas: omitir(lojas, slug) }) ||
    Object.keys(lojasNovo.lojas).at(-1) !==
      (Object.hasOwn(lojas, slug) ? Object.keys(lojas).at(-1) : slug)
  )
    throw new Recusa("a inserção em lojas.json não saiu como planejada");

  // 2. canais-de-backend.json
  const canaisTexto = estado.canais;
  const canaisBruto = lerJson(canaisTexto, REL_CANAIS);
  const canais = canaisBruto.canais ?? {};
  const outrosDaLoja = Object.entries(canais).filter(
    ([r, c]) => r !== ref && (c?.migrations === slug || c?.functions === slug),
  );
  if (outrosDaLoja.length > 0)
    throw new Recusa(
      `a loja ${slug} já é alvo do canal ${outrosDaLoja.map(([r]) => r).join(" e ")}`,
    );
  // um endereço, uma loja: o de reserva não pode ser o de outro canal (o
  // frota_reserva_test reprova endereço declarado por dois canais)
  const doEndereco = Object.entries(canais).filter(
    ([r, c]) => r !== ref && c?.enderecoDeReserva === enderecoDeReserva,
  );
  if (doEndereco.length > 0)
    throw new Recusa(
      `o endereço ${enderecoDeReserva} já é de outra loja (o canal ${doEndereco.map(([r]) => r).join(" e ")} o declara). Escolha outro nome`,
    );
  const canal = {
    nome,
    migrations: slug,
    functions: slug,
    enderecoDeReserva,
    projetosNoMesmoBanco: [],
    functionsPublicaveis: functionsDasAssinantes(canais, cadAntes, ref),
  };
  let canaisDepois = canaisTexto;
  if (Object.hasOwn(canais, ref)) {
    if (!mesmoJson(canais[ref], canal))
      throw new Recusa(
        `o canal ${ref} já existe com outro conteúdo (${canais[ref]?.nome}); este comando não altera canal existente`,
      );
  } else {
    canaisDepois = inserirMembro(canaisTexto, "canais", ref, canal);
    const novo = lerJson(canaisDepois, REL_CANAIS);
    if (
      !mesmoJson(novo.canais[ref], canal) ||
      !mesmoJson(
        { ...novo, canais: omitir(novo.canais, ref) },
        { ...canaisBruto, canais },
      )
    )
      throw new Recusa(
        "a inserção em canais-de-backend.json não saiu como planejada",
      );
  }
  // a concordância dos dois cadastros (tests/frota_lojas_test.ts), já com a nova
  for (const [r, c] of Object.entries(lerJson(canaisDepois, REL_CANAIS).canais))
    for (const alvo of [c.migrations, c.functions]) {
      const l = lojaDoProjeto(alvo, cadNovo);
      if (l?.classe !== "assinante" || l.ref !== r || l.refDasFunctions !== r)
        throw new Recusa(
          `o canal ${r} aponta para ${alvo}, que não é a loja assinante desse ref no lojas.json`,
        );
    }

  // 3. workflows, pelo gerador (a conferência de sincronia)
  conferirWorkflows(cadAntes, cadNovo);

  // 4. a reserva em politica.json (o CI sem --vercel confere esta lista)
  const politicaTexto = estado.politica;
  const politicaBruta = lerJson(politicaTexto, REL_POLITICA);
  const reserva = politicaBruta.enderecosDeReserva;
  if (!Array.isArray(reserva) || !reserva.every((x) => typeof x === "string"))
    throw new Recusa(
      `${REL_POLITICA} não tem a lista de textos enderecosDeReserva: sem ela o endereço da loja nova não tem onde entrar`,
    );
  const esperados = (politicaBruta.enderecosEsperados ?? []).flatMap((x) => [
    x?.dominio,
    x?.para,
  ]);
  if (esperados.includes(enderecoDeReserva))
    throw new Recusa(
      `o endereço ${enderecoDeReserva} já é de outra loja (é um endereço esperado em enderecosEsperados de ${REL_POLITICA}). Escolha outro nome`,
    );
  const ensaio = pedido.ensaio === true;
  if (ensaio) conferirEnsaio(politicaBruta, { ref, slug });
  let politicaDepois = politicaTexto;
  if (!reserva.includes(enderecoDeReserva)) {
    politicaDepois = inserirItemNaLista(
      politicaTexto,
      "enderecosDeReserva",
      enderecoDeReserva,
    );
    const nova = lerJson(politicaDepois, REL_POLITICA);
    if (
      !mesmoJson(nova.enderecosDeReserva, [...reserva, enderecoDeReserva]) ||
      !mesmoJson(
        { ...nova, enderecosDeReserva: reserva },
        { ...politicaBruta, enderecosDeReserva: reserva },
      )
    )
      throw new Recusa("a inserção em politica.json não saiu como planejada");
  }
  if (ensaio && !jaEstaNaListaDeEnsaio(politicaBruta, { ref, slug })) {
    const anterior = lerJson(politicaDepois, REL_POLITICA);
    politicaDepois = inserirEntradaNaLista(politicaDepois, CHAVE_ENSAIO, {
      ref,
      nome: slug,
    });
    const nova = lerJson(politicaDepois, REL_POLITICA);
    if (
      !mesmoJson(nova[CHAVE_ENSAIO], [
        ...politicaBruta[CHAVE_ENSAIO],
        { ref, nome: slug },
      ]) ||
      !mesmoJson(
        { ...nova, [CHAVE_ENSAIO]: [] },
        { ...anterior, [CHAVE_ENSAIO]: [] },
      )
    )
      throw new Recusa("a inserção em politica.json não saiu como planejada");
  }

  return {
    lojas: lojasDepois,
    canais: canaisDepois,
    politica: politicaDepois,
    cadAntes,
    cadNovo,
  };
}

/** As mudanças (só as que mudam) na ordem de gravação segura: lojas.json, workflows, canais, politica. */
function mudancasDoPlano(antes, depois, workflows) {
  return [
    { rel: REL_LOJAS, antes: antes.lojas, depois: depois.lojas },
    ...workflows,
    { rel: REL_CANAIS, antes: antes.canais, depois: depois.canais },
    { rel: REL_POLITICA, antes: antes.politica, depois: depois.politica },
  ].filter((m) => m.antes !== m.depois);
}

/**
 * Devolve { mudancas: [{rel, antes, depois}], pedido } — mudancas na ordem de
 * gravação (lojas.json, workflows, canais, politica). Vazio = a loja já está
 * cadastrada igual em todos os lugares. Lança Recusa sem ter gravado nada.
 */
export function planejarCadastro(pedido, raiz = RAIZ) {
  const estado = lerEstado(raiz);
  let workflows = [];
  const depois = planejarEntrada(pedido, estado, (cadAntes, cadNovo) => {
    workflows = planejarWorkflows(estado.workflows, [cadAntes], cadNovo);
  });
  return { mudancas: mudancasDoPlano(estado, depois, workflows), pedido };
}

// ---------------------------------------------------------------------------
// O LOTE: várias lojas, um diff coerente, as mesmas garantias da loja só
// ---------------------------------------------------------------------------

/** Lojas por lote: acima disto, recusa (o diff e a revisão têm de caber numa leitura). */
export const LIMITE_DO_LOTE = 50;
/** O arquivo de um lote de 50 lojas tem poucos KB; muito maior que isto não é um lote. */
const LIMITE_BYTES_DO_LOTE = 256 * 1024;
/** Os únicos campos de uma entrada do lote (os mesmos argumentos do modo de uma loja só). */
const CAMPOS_DO_LOTE = [
  "loja",
  "projeto",
  "nome",
  "dominio",
  "chavePublica",
  "ensaio",
];
/** Nome de campo com cara de segredo: o arquivo do lote é versionado, nunca leva isto. */
const RE_CAMPO_DE_SEGREDO =
  /token|secret|segredo|senha|passw|credencia|authoriz|bearer|private|privad|service[-_]?role|jwt|cookie|key|chave/i;
/** Valor com a cara de um segredo conhecido (token do Supabase, chave secreta, JWT, token do GitHub, chave privada). */
const RES_VALOR_DE_SEGREDO = [
  /\bsbp_[A-Za-z0-9]{16,}/,
  /sb_secret_/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/,
  /github_pat_/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const temCaraDeSegredo = (texto) =>
  RES_VALOR_DE_SEGREDO.some((re) => re.test(texto));

/**
 * A primeira chave repetida dentro de um mesmo objeto do JSON (o JSON.parse
 * guarda a última em silêncio, e o lote não pode ter duas versões da mesma
 * entrada). Só roda sobre texto que o JSON.parse já aceitou. Devolve null se não há.
 */
function haChaveRepetida(texto) {
  const pilha = [];
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"') {
      let j = i + 1;
      while (j < texto.length && texto[j] !== '"')
        j += texto[j] === "\\" ? 2 : 1;
      const topo = pilha.at(-1);
      if (topo?.objeto && topo.esperaChave) {
        const chave = JSON.parse(texto.slice(i, j + 1));
        if (topo.chaves.has(chave)) return true;
        topo.chaves.add(chave);
        topo.esperaChave = false;
      }
      i = j;
    } else if (c === "{")
      pilha.push({ objeto: true, chaves: new Set(), esperaChave: true });
    else if (c === "[") pilha.push({ objeto: false });
    else if (c === "}" || c === "]") pilha.pop();
    else if (c === "," && pilha.at(-1)?.objeto) pilha.at(-1).esperaChave = true;
  }
  return false;
}

/**
 * Lê o arquivo do lote: JSON estrito (uma LISTA de objetos, sem chave repetida),
 * não vazio e de no máximo LIMITE_DO_LOTE lojas. Erro aqui é uso errado (saída 2):
 * o arquivo em si não é um lote. O conteúdo de cada entrada é conferido adiante.
 */
export function lerLote(arquivo) {
  const caminho = path.resolve(arquivo);
  let texto;
  try {
    if (fs.statSync(caminho).size > LIMITE_BYTES_DO_LOTE)
      throw new UsoErrado(
        `--lote: ${arquivo} passa de ${LIMITE_BYTES_DO_LOTE / 1024} KB; não é um lote de até ${LIMITE_DO_LOTE} lojas`,
      );
    texto = fs.readFileSync(caminho, "utf8");
  } catch (e) {
    if (e instanceof UsoErrado) throw e;
    throw new UsoErrado(
      `--lote: não consegui ler ${arquivo} (${e.code ?? e.message})`,
    );
  }
  // o BOM que o PowerShell 5.1 põe ao gravar "utf8" não é parte do JSON
  if (texto.startsWith("﻿")) texto = texto.slice(1);
  let lista;
  try {
    lista = JSON.parse(texto);
  } catch {
    throw new UsoErrado(`--lote: ${arquivo} não é JSON`);
  }
  if (haChaveRepetida(texto))
    throw new UsoErrado(
      `--lote: ${arquivo} tem uma chave repetida num mesmo objeto (JSON estrito: cada campo uma vez só)`,
    );
  if (!Array.isArray(lista))
    throw new UsoErrado(
      `--lote: ${arquivo} deve ser uma LISTA de lojas ([ {"loja": ..., "projeto": ..., "nome": ...}, ... ])`,
    );
  if (lista.length === 0)
    throw new UsoErrado(`--lote: ${arquivo} é um lote vazio (nenhuma loja)`);
  if (lista.length > LIMITE_DO_LOTE)
    throw new UsoErrado(
      `--lote: ${arquivo} tem ${lista.length} lojas e o limite é ${LIMITE_DO_LOTE} por lote; divida em lotes de até ${LIMITE_DO_LOTE} e rode um de cada vez`,
    );
  return lista;
}

/**
 * Um nome de campo que cabe numa mensagem sem repetir um segredo: nome que casa com
 * RE_CAMPO_DE_SEGREDO (ou é ele mesmo um segredo) nunca é impresso, nem a parte "inocente".
 */
const campoSeguro = (campo) =>
  /^[A-Za-z0-9_-]{1,40}$/.test(campo) &&
  !RE_CAMPO_DE_SEGREDO.test(campo) &&
  !temCaraDeSegredo(campo)
    ? `"${campo}"`
    : "(nome omitido)";

/**
 * Confere UMA entrada do lote (a forma e o formato, com a mesma régua do modo de
 * uma loja só: lojaPedida). Devolve { rotulo, motivos[], pedido|null }. Entrada com
 * cara de segredo não é conferida adiante nem repetida na saída.
 */
function validarEntradaDoLote(bruta, indice) {
  const numero = indice + 1;
  if (bruta === null || typeof bruta !== "object" || Array.isArray(bruta))
    return {
      numero,
      rotulo: `entrada ${numero}`,
      motivos: [
        'não é um objeto {"loja": ..., "projeto": ..., "nome": ...} (as outras entradas seguem conferidas)',
      ],
      pedido: null,
    };
  const motivos = [];
  let comSegredo = false;
  for (const [campo, valor] of Object.entries(bruta)) {
    if (!CAMPOS_DO_LOTE.includes(campo)) {
      if (RE_CAMPO_DE_SEGREDO.test(campo) || temCaraDeSegredo(campo)) {
        comSegredo = true;
        motivos.push(
          `o campo ${campoSeguro(campo)} tem cara de segredo: o arquivo do lote nunca leva token, senha nem chave secreta (o valor não é repetido aqui)`,
        );
      } else
        motivos.push(
          `campo desconhecido ${campoSeguro(campo)} (aceitos: ${CAMPOS_DO_LOTE.join(", ")})`,
        );
    } else if (typeof valor === "string" && temCaraDeSegredo(valor)) {
      comSegredo = true;
      motivos.push(
        `o valor do campo "${campo}" tem cara de segredo: o arquivo do lote nunca leva token, senha nem chave secreta (o valor não é repetido aqui)`,
      );
    }
  }
  const textos = ["loja", "projeto", "nome", "dominio", "chavePublica"];
  for (const campo of textos) {
    const valor = Object.hasOwn(bruta, campo) ? bruta[campo] : undefined;
    if (valor === undefined) {
      if (["loja", "projeto", "nome"].includes(campo))
        motivos.push(`falta o campo "${campo}"`);
    } else if (typeof valor !== "string")
      motivos.push(`o campo "${campo}" tem de ser texto`);
  }
  if (Object.hasOwn(bruta, "ensaio") && typeof bruta.ensaio !== "boolean")
    motivos.push('o campo "ensaio" tem de ser true ou false');
  const rotulo =
    !comSegredo && typeof bruta.loja === "string" && RE_PROJETO.test(bruta.loja)
      ? `entrada ${numero} (${bruta.loja})`
      : `entrada ${numero}`;
  if (motivos.length > 0 || comSegredo)
    return { numero, rotulo, motivos, pedido: null };
  try {
    return {
      numero,
      rotulo,
      motivos,
      pedido: lojaPedida({
        loja: bruta.loja,
        projeto: bruta.projeto,
        nome: bruta.nome,
        dominio: bruta.dominio,
        chavePublica: bruta.chavePublica,
        ensaio: bruta.ensaio === true,
      }),
    };
  } catch (e) {
    if (!(e instanceof UsoErrado)) throw e;
    // a mensagem fala em --loja, --projeto...: no arquivo o nome é o do campo
    const mensagem = e.message.replace(
      /--(chave-publica|loja|projeto|nome|dominio|ensaio)/g,
      (_, c) => `"${c === "chave-publica" ? "chavePublica" : c}"`,
    );
    return { numero, rotulo, motivos: [mensagem], pedido: null };
  }
}

/**
 * O que NÃO pode se repetir dentro de um lote (cada entrada com o problema ganha
 * o motivo, nomeando as outras): o slug; o ref (um banco, uma loja); o domínio
 * público (public.frota_lojas.dominio_publico é UNIQUE).
 */
function marcarRepetidos(entradas) {
  const comPedido = entradas.filter((e) => e.pedido && e.motivos.length === 0);
  const agrupar = (chave, texto, soComSlugsDiferentes) => {
    const grupos = new Map();
    for (const e of comPedido) {
      const k = chave(e.pedido);
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(e);
    }
    for (const [k, grupo] of grupos) {
      if (grupo.length < 2) continue;
      if (
        soComSlugsDiferentes &&
        new Set(grupo.map((e) => e.pedido.slug)).size < 2
      )
        continue;
      for (const e of grupo)
        e.motivos.push(
          `${texto(k)} (também na ${grupo
            .filter((o) => o !== e)
            .map((o) => `entrada ${o.numero}`)
            .join(", ")})`,
        );
    }
  };
  agrupar(
    (p) => p.slug,
    (k) => `slug repetido no lote: ${k}`,
    false,
  );
  agrupar(
    (p) => p.ref,
    (k) => `ref repetido com outro slug no lote: ${k} (um banco, uma loja)`,
    true,
  );
  agrupar(
    (p) => p.dominio,
    (k) =>
      `domínio repetido no lote: ${k} (public.frota_lojas.dominio_publico é único)`,
    true,
  );
}

/**
 * O plano do LOTE, em memória, sem gravar nada: cada entrada passa pela MESMA
 * função do modo de uma loja só (planejarEntrada), uma depois da outra, cada uma
 * sobre o texto que a anterior deixou; por isso o resultado é, byte a byte, o de
 * N execuções unitárias em sequência. As recusas de cada entrada são juntas (uma
 * entrada recusada não avança o texto; as outras seguem conferidas, para a lista
 * de motivos ser completa). Os workflows são conferidos UMA vez, no fim, contra o
 * cadastro de hoje, o de antes do lote e o de depois (um lote interrompido deixa
 * workflows de qualquer um dos dois lados).
 *
 * Devolve { entradas: [{ numero, rotulo, pedido, motivos, estado }], motivos[],
 * mudancas[] }. `estado`: "entra" (muda algum arquivo) ou "pulada" (já cadastrada
 * igual). `mudancas` só vem preenchida quando NÃO há motivo nenhum.
 */
export function planejarLote(brutas, raiz = RAIZ) {
  const entradas = brutas.map((b, i) => ({
    ...validarEntradaDoLote(b, i),
    estado: "recusada",
  }));
  marcarRepetidos(entradas);
  const motivos = [];
  const hoje = lerEstado(raiz);
  let atual = hoje;
  for (const e of entradas) {
    if (e.motivos.length > 0) continue;
    try {
      const depois = planejarEntrada(e.pedido, atual, () => {});
      e.estado =
        depois.lojas === atual.lojas &&
        depois.canais === atual.canais &&
        depois.politica === atual.politica
          ? "pulada"
          : "entra";
      atual = {
        ...atual,
        lojas: depois.lojas,
        canais: depois.canais,
        politica: depois.politica,
      };
    } catch (erro) {
      if (!(erro instanceof Recusa)) throw erro;
      e.motivos.push(erro.message);
    }
  }
  let workflows = [];
  try {
    const bruto = lerJson(hoje.lojas, REL_LOJAS);
    const cadHoje = validado(bruto, "o lojas.json de hoje já é inválido");
    const semOLote = { ...bruto, lojas: { ...bruto.lojas } };
    for (const e of entradas)
      if (e.motivos.length === 0) delete semOLote.lojas[e.pedido.slug];
    const cadAntes = validado(semOLote, "o lojas.json sem as lojas do lote");
    const cadDepois = validado(
      lerJson(atual.lojas, REL_LOJAS),
      "o lojas.json com as lojas do lote",
    );
    workflows = planejarWorkflows(
      hoje.workflows,
      [cadHoje, cadAntes],
      cadDepois,
    );
  } catch (erro) {
    if (!(erro instanceof Recusa)) throw erro;
    motivos.push(erro.message);
  }
  const recusado = motivos.length > 0 || entradas.some((e) => e.motivos.length);
  return {
    entradas,
    motivos,
    mudancas: recusado ? [] : mudancasDoPlano(hoje, atual, workflows),
  };
}

function omitir(objeto, chave) {
  const copia = { ...objeto };
  delete copia[chave];
  return copia;
}

/** Grava cada arquivo inteiro (temporário + rename), na ordem do plano. */
export function gravar(mudancas, raiz = RAIZ) {
  const gravados = [];
  for (const m of mudancas) {
    const destino = path.join(raiz, m.rel);
    const temporario = `${destino}.cadastro-${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporario, m.depois);
      fs.renameSync(temporario, destino);
    } catch (e) {
      fs.rmSync(temporario, { force: true });
      throw new Error(
        `falhou ao gravar ${m.rel} (${e.message}); já gravados: ${gravados.join(", ") || "nenhum"}. Rodar de novo completa o que falta.`,
      );
    }
    gravados.push(m.rel);
  }
  return gravados;
}

// ---------------------------------------------------------------------------
// Saída: diff por linhas e o SQL da caderneta
// ---------------------------------------------------------------------------

/** Diff de linhas (prefixo/sufixo comuns + LCS no miolo), em trechos com 2 linhas de contexto. */
export function diffDeLinhas(antes, depois) {
  const a = antes.split(/\r?\n/);
  const b = depois.split(/\r?\n/);
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fa = a.length;
  let fb = b.length;
  while (fa > ini && fb > ini && a[fa - 1] === b[fb - 1]) {
    fa--;
    fb--;
  }
  const ma = a.slice(ini, fa);
  const mb = b.slice(ini, fb);
  const ops = a.slice(0, ini).map((l) => [" ", l]);
  if (ma.length * mb.length > 4_000_000) {
    for (const l of ma) ops.push(["-", l]);
    for (const l of mb) ops.push(["+", l]);
  } else {
    const lcs = Array.from({ length: ma.length + 1 }, () =>
      new Array(mb.length + 1).fill(0),
    );
    for (let i = ma.length - 1; i >= 0; i--)
      for (let j = mb.length - 1; j >= 0; j--)
        lcs[i][j] =
          ma[i] === mb[j]
            ? lcs[i + 1][j + 1] + 1
            : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < ma.length || j < mb.length) {
      if (i < ma.length && j < mb.length && ma[i] === mb[j]) {
        ops.push([" ", ma[i++]]);
        j++;
      } else if (
        i < ma.length &&
        (j === mb.length || lcs[i + 1][j] >= lcs[i][j + 1])
      )
        ops.push(["-", ma[i++]]);
      else ops.push(["+", mb[j++]]);
    }
  }
  for (const l of a.slice(fa)) ops.push([" ", l]);
  // trechos: cada mudança com 2 linhas de contexto; trechos próximos se juntam
  const CONTEXTO = 2;
  const mudou = ops.map(([s]) => s !== " ");
  const linhas = [];
  let k = 0;
  while (k < ops.length) {
    if (!mudou[k]) {
      k++;
      continue;
    }
    let inicio = Math.max(0, k - CONTEXTO);
    let fim = k;
    while (fim < ops.length) {
      let prox = fim + 1;
      while (prox < ops.length && !mudou[prox]) prox++;
      if (prox < ops.length && prox - fim <= 2 * CONTEXTO + 1) fim = prox;
      else break;
    }
    const ate = Math.min(ops.length, fim + CONTEXTO + 1);
    const linhaAntes =
      ops.slice(0, inicio).filter(([s]) => s !== "+").length + 1;
    linhas.push(`@@ linha ${linhaAntes} @@`);
    for (; inicio < ate; inicio++)
      linhas.push(`${ops[inicio][0]}${ops[inicio][1]}`);
    k = ate;
  }
  return linhas;
}

const literal = (s) => `'${String(s).replaceAll("'", "''")}'`;

/**
 * O SQL da loja nova na caderneta: ela NASCE EM PREPARO (estado adormecida). Só texto: nunca executado aqui.
 * Devolve { script, insert, adormecer, conferir }; `script` é o que a sessão roda, UMA transação:
 *   BEGIN; INSERT (sem ON CONFLICT: loja que já existe estoura 23505 e nada muda); a porta ativa -> adormecida; COMMIT;
 * O gatilho do banco recusa loja que nasce fora de ativa (20261470), então o INSERT é ativa e a porta a adormece na
 * mesma transação: ninguém de fora enxerga o meio do caminho. `sha` é obrigatório (40 hex): sem ele o script não existe,
 * porque só o INSERT deixaria a loja ATIVA e o portão a cobraria pronta.
 */
export function sqlDaCaderneta({
  slug,
  nome,
  dominio,
  ref,
  chavePublica,
  sha,
}) {
  if (typeof sha !== "string" || !RE_SHA.test(sha))
    throw new UsoErrado(
      "sha: 40 caracteres hexadecimais minúsculos (a release que a produção serve agora); sem ele a loja não pode nascer em preparo",
    );
  const valores = [
    slug,
    nome,
    dominio,
    ref,
    `https://${ref}.supabase.co`,
    chavePublica,
  ].map(literal);
  const insert = [
    "INSERT INTO public.frota_lojas (id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa)",
    `VALUES (${valores.join(", ")}, true);`,
  ].join("\n");
  const adormecer = `SELECT * FROM public.frota_mudar_estado(p_id => ${literal(slug)}, p_ref => ${literal(ref)}, p_de => 'ativa', p_para => 'adormecida', p_sha => ${literal(sha)}, p_base => NULL, p_motivo => ${literal(MOTIVO_EM_PREPARO)}, p_confirmacao => NULL, p_valido_ate => clock_timestamp() + interval '30 minutes');`;
  const script = ["BEGIN;", insert, adormecer, "COMMIT;"].join("\n");
  const conferir = `SELECT id, nome, dominio_publico, project_ref, supabase_url, estado, estado_sha FROM public.frota_lojas WHERE id = ${literal(slug)} OR project_ref = ${literal(ref)} OR dominio_publico = ${literal(dominio)};`;
  return { script, insert, adormecer, conferir };
}

function textoDoSql(pedido, sha) {
  const falta = [
    ...(pedido.chavePublica === undefined
      ? [
          "--chave-publica (a chave pública sb_publishable_… do projeto da loja, coluna publishable_key NOT NULL)",
        ]
      : []),
    ...(sha === undefined
      ? [
          "--sha (a release que a produção serve agora, 40 hex: a porta grava essa base para acordar a loja)",
        ]
      : []),
  ];
  if (falta.length > 0)
    return [
      "",
      `SQL da caderneta (public.frota_lojas): PENDENTE — falta ${falta.join(" e ")}. Rode de novo com ${falta.length > 1 ? "eles" : "ele"} para imprimir o script. (Nunca sai só o INSERT: a loja nasceria ativa e o portão a cobraria pronta.)`,
    ];
  const { script, conferir } = sqlDaCaderneta({ ...pedido, sha });
  return [
    "",
    "SQL da caderneta (public.frota_lojas, no banco da caderneta, pelo MCP; este comando NÃO o executa).",
    "A loja nasce EM PREPARO (estado adormecida): o INSERT é ativa (o gatilho recusa outro estado no INSERT) e a porta frota_mudar_estado a adormece NA MESMA transação. Rode TUDO numa chamada só, do BEGIN ao COMMIT:",
    "",
    script,
    "",
    "Se o erro for 23505 (chave repetida), a loja, o ref ou o domínio JÁ existem na caderneta: NADA foi gravado e a linha que já estava lá NÃO mudou (o INSERT não engole o conflito de propósito). PARE e confira com a consulta abaixo. Qualquer outro erro também desfaz tudo.",
    "Conferência depois (só leitura; esperado: UMA linha, com estes valores, estado adormecida e estado_sha = o --sha; outra linha = id, ref ou domínio já usados por outra loja, PARE):",
    "",
    conferir,
    "",
    "Fica assim: a loja NÃO está no portão. A única saída de em preparo é `node scripts/frota/estado-da-loja.mjs --acordar` (confere a prontidão da loja contra a release no ar e só então imprime a ordem), nunca este comando.",
  ];
}

const USO = [
  "Uso:",
  '  node scripts/frota/cadastro-da-loja.mjs --loja <slug> --projeto <ref> --nome "<apelido>"',
  "       [--dominio https://<host>] [--chave-publica sb_publishable_...] [--sha <40hex>] [--ensaio] [--aplicar]",
  "  node scripts/frota/cadastro-da-loja.mjs --lote <arquivo.json> [--sha <40hex>] [--aplicar]",
  `       (várias lojas de uma vez: uma lista de até ${LIMITE_DO_LOTE} {loja, projeto, nome, dominio?, chavePublica?, ensaio?})`,
].join("\n");

/** Roda o LOTE (--lote). Mesmo retorno de `executar`. */
function executarLote(args, raiz) {
  const saida = [];
  let brutas;
  try {
    brutas = lerLote(args.lote);
  } catch (e) {
    if (e instanceof UsoErrado)
      return { codigo: 2, saida, erros: [`USO ERRADO: ${e.message}`, USO] };
    throw e;
  }
  const plano = planejarLote(brutas, raiz);
  const comMotivo = plano.entradas.filter((e) => e.motivos.length > 0);
  const total =
    plano.motivos.length + comMotivo.reduce((s, e) => s + e.motivos.length, 0);
  if (total > 0)
    return {
      codigo: 1,
      saida,
      erros: [
        `RECUSADO: o lote inteiro (${total} motivo(s): ${comMotivo.length} entrada(s) com problema${plano.motivos.length > 0 ? ", mais problema no conjunto" : ""}). Nenhuma loja foi cadastrada; nada foi gravado.`,
        ...comMotivo.flatMap((e) =>
          e.motivos.map((m) => `  - ${e.rotulo}: ${m}`),
        ),
        ...plano.motivos.map((m) => `  - lote: ${m}`),
      ],
    };
  const novas = plano.entradas.filter((e) => e.estado === "entra").length;
  saida.push(
    `cadastro-da-loja (lote): ${plano.entradas.length} loja(s): ${novas} a cadastrar, ${plano.entradas.length - novas} já cadastrada(s) igual(is), pulada(s)`,
  );
  for (const e of plano.entradas) {
    const p = e.pedido;
    saida.push(
      `  ${e.numero}. ${p.slug} (ref ${p.ref}, "${p.nome}"), domínio ${p.dominio}, reserva ${p.enderecoDeReserva}${p.ensaio ? ", loja de ensaio (sentinela: fora da conferência de banco e functions do portão)" : ""}: ${e.estado === "entra" ? "entra" : "pulada (já cadastrada igual)"}`,
    );
  }
  if (plano.mudancas.length === 0) {
    saida.push(
      `nada a fazer: as ${plano.entradas.length} loja(s) do lote já estão cadastradas iguais em lojas.json, canais-de-backend.json, politica.json e nos workflows.`,
    );
  } else {
    for (const m of plano.mudancas)
      saida.push(
        "",
        `--- ${m.rel}`,
        `+++ ${m.rel}`,
        ...diffDeLinhas(m.antes, m.depois),
      );
    saida.push("");
    if (args.aplicar) {
      for (const rel of gravar(plano.mudancas, raiz))
        saida.push(`gravado: ${rel}`);
    } else {
      saida.push(
        `ENSAIO: nada foi gravado (${plano.mudancas.length} arquivo(s) mudariam, as ${plano.entradas.length} loja(s) de uma vez). Para gravar, o mesmo comando com --aplicar.`,
      );
    }
  }
  for (const e of plano.entradas)
    saida.push(
      "",
      `=== SQL da caderneta: ${e.pedido.slug}`,
      ...textoDoSql(e.pedido, args.sha),
    );
  saida.push(
    "",
    `Depois: nenhum segredo novo por loja no GitHub: as lojas usam o da org central, ${plano.entradas[0].pedido.entrada.segredoDoToken}, o mesmo de toda loja nova (o valor nunca passa por aqui; receita "O token dos workflows e a prova do escopo" de docs/runbooks/org-central-supabase.md). O SQL da caderneta de cada loja é rodado pela sessão, pelo MCP, depois. Um PR só, com revisão Opus (mexe em credencial e no portão de publicação); desfazer = reverter o commit.`,
  );
  return { codigo: 0, saida, erros: [] };
}

/** Roda o comando. Devolve { codigo, saida[], erros[] }; nunca chama process.exit. */
export function executar(argv, raiz = RAIZ) {
  const saida = [];
  let args;
  let pedido;
  try {
    args = lerArgumentos(argv);
    if (Object.hasOwn(args, "lote")) return executarLote(args, raiz);
    pedido = lojaPedida({
      loja: args.loja,
      projeto: args.projeto,
      nome: args.nome,
      dominio: args.dominio,
      chavePublica: args["chave-publica"],
      ensaio: args.ensaio,
    });
  } catch (e) {
    if (e instanceof UsoErrado)
      return { codigo: 2, saida, erros: [`USO ERRADO: ${e.message}`, USO] };
    throw e;
  }
  let plano;
  try {
    plano = planejarCadastro(pedido, raiz);
  } catch (e) {
    if (e instanceof Recusa)
      return {
        codigo: 1,
        saida,
        erros: [`RECUSADO: ${e.message}. Nada foi gravado.`],
      };
    throw e;
  }
  saida.push(
    `cadastro-da-loja: ${pedido.slug} (ref ${pedido.ref}, "${pedido.nome}"), domínio ${pedido.dominio}, segredo ${pedido.entrada.segredoDoToken}, functionsNomeadas true, reserva ${pedido.enderecoDeReserva}${pedido.ensaio ? ", loja de ENSAIO (fora da conferência de banco e functions do portão; dentro do job da frota)" : ""}`,
  );
  if (plano.mudancas.length === 0) {
    saida.push(
      `nada a fazer: a loja ${pedido.slug} já está cadastrada igual em lojas.json, canais-de-backend.json, politica.json e nos workflows.`,
    );
  } else {
    for (const m of plano.mudancas)
      saida.push(
        "",
        `--- ${m.rel}`,
        `+++ ${m.rel}`,
        ...diffDeLinhas(m.antes, m.depois),
      );
    saida.push("");
    if (args.aplicar) {
      for (const rel of gravar(plano.mudancas, raiz))
        saida.push(`gravado: ${rel}`);
    } else {
      saida.push(
        `ENSAIO: nada foi gravado (${plano.mudancas.length} arquivo(s) mudariam). Para gravar, o mesmo comando com --aplicar.`,
      );
    }
  }
  saida.push(...textoDoSql(pedido, args.sha));
  saida.push(
    "",
    `Depois: nenhum segredo novo por loja no GitHub: a loja usa o da org central, ${pedido.entrada.segredoDoToken}, o mesmo de toda loja nova (o dono o cria uma vez só, com o token de gestão da org; o valor nunca passa por aqui); se ainda não existe, crie agora: receita "O token dos workflows e a prova do escopo" de docs/runbooks/org-central-supabase.md; sem ele, a loja não recebe versão e o workflow para com erro claro. PR com revisão Opus (mexe em credencial e no portão de publicação).`,
  );
  return { codigo: 0, saida, erros: [] };
}

export function main(argv = process.argv.slice(2)) {
  let r;
  try {
    r = executar(argv);
  } catch (e) {
    console.error(`RECUSADO: erro inesperado: ${e?.message ?? e}`);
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
