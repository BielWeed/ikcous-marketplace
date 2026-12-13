#!/usr/bin/env node
/* eslint-disable security/detect-object-injection -- as chaves vêm de canais-de-backend.json/politica.json versionados, do inventário montado aqui e de mapas fechados; nenhuma vem de quem chama. */
/* eslint-disable security/detect-non-literal-fs-filename -- lê arquivos ao lado do script, pastas temporárias criadas aqui (mkdtemp) e o --json que o dono passa; não há entrada remota. */
/**
 * publicar-release.mjs — UMA publicação para a frota inteira (06/10/2026).
 *
 * POR QUE EXISTE: em 05/10 a release 1.5.18 foi ao ar só na loja principal e
 * 9 endereços (Savy, lojas de teste, endereços auxiliares) ficaram na 1.5.17.
 * A publicação parcial foi deliberada, por coordenação manual: a Savy ainda
 * não tinha o backend que o site novo exige. Causa de ter de ser assim: o
 * front é UM projeto Vercel para todas as lojas, mas banco e functions são um
 * projeto Supabase por loja, não havia caminho central para levar o backend à
 * Savy, e a saída foi publicar endereço por endereço (`alias set`). Este
 * comando troca a manutenção por cliente por um portão único:
 *
 *   1. CANDIDATO: o deployment parado (`vercel --prod --skip-domain`) é deste
 *      projeto, é produção, está READY e serve o version.json da release
 *      (contrato de scripts/buildStore.mjs, via problemasDoContrato).
 *   2. INVENTÁRIO OFICIAL: todos os aliases do projeto Vercel (o que um
 *      `promote` vai tocar) e, em cada um, a ficha servida pelo porteiro
 *      (cadastro `frota_lojas`): loja = ref Supabase da ficha. Loja nova entra
 *      sozinha; nenhuma lista de clientes por release. Antes de promover, a
 *      conferência da frota roda sobre ESTE inventário e qualquer problema de
 *      identidade, isolamento ou destino canônico bloqueia — versão antiga
 *      (ENDERECO_ANTIGO) é o esperado antes do promote e passa.
 *      Loja fora do ar POR DECISÃO (L8: adormecida = 503, encerrada = 410, com
 *      o contrato de cabeçalhos do porteiro; ver conferir-frota.mjs) conta como
 *      sondada, não bloqueia e NÃO passa pela prontidão: não recebe esta
 *      release e, ao acordar, recebe tudo. Se for uma de politica.json
 *      lojasQueNuncaDormem (IKCOUS, Savy), BLOQUEIA.
 *   3. PRONTIDÃO de cada loja ASSINANTE ATIVA (todas, menos as de teste
 *      declaradas em politica.json e as fora do ar por decisão):
 *      - migrations: toda versão da release no ledger da loja
 *        (`supabase migration list`) E, para cada migration NOVA em relação ao
 *        SHA que a loja serve, evidência FRESCA de objetos/corpos: o último run
 *        de `conferir-banco-da-loja.yml` com a consulta de prova declarada em
 *        canais-de-backend.json (provasDeObjetos), daquela loja (ref impresso
 *        pelo próprio script), de um commit com as mesmas migrations e a mesma
 *        consulta do SHA, dentro da validade, com N>0 linhas e nenhuma
 *        ok=false, e sem apply naquela loja depois dele;
 *      - functions: para cada function, o CONJUNTO de arquivos esperado no SHA
 *        (index.ts + tudo o que ele importa por caminho relativo, inclusive
 *        _shared, transitivo) contra o pacote baixado do ar
 *        (`supabase functions download`): arquivo que falta, que sobra ou que
 *        difere conta; verify_jwt igual ao config.toml do SHA.
 *      Loja assinante sem canal de backend cadastrado (canais-de-backend.json)
 *      também BLOQUEIA, pelo nome.
 *   4. Qualquer falha das etapas 1–3 IMPEDE o promote e diz o alvo e o comando
 *      que resolve. Sem `--promover`, para aqui (ensaio).
 *   4b. RESERVA DA CADERNETA (politica.json reservaDaCaderneta; `passoDaReserva`):
 *      sem bloqueio, o ensaio só lê a reserva na Global Config e mostra a
 *      diferença; o `--promover` grava ANTES do promote se a lista de lojas
 *      mudou, espera a propagação e só então promove. Gravação que falha (cota
 *      inclusive) ou endereço indeterminado IMPEDE o promote. Com a reserva
 *      configurada, o "/" do candidato também tem de dizer
 *      `x-ikcous-reserva: ligada`. `globalConfigId` null = só avisa.
 *   5. `--promover`: `vercel promote <deployment>` — leva TODOS os domínios de
 *      produção de uma vez, sem rebuild — e roda a conferência da frota com o
 *      SHA: versão, isolamento e destino canônico de cada endereço, e a
 *      produção oficial = o deployment promovido. Falha aqui imprime o
 *      rollback exato (`vercel rollback <produção anterior>`). Loja que estava
 *      fora do ar no inventário e responde ativa depois do promote (acordou no
 *      meio da publicação, sem a prontidão desta release) também reprova, com o
 *      `estado-da-loja.mjs --depois-de-acordar` pronto.
 *
 * QUEM RODA: o dono, no PowerShell, de uma worktree limpa do ramo da release
 * com os CLIs do Supabase, da Vercel e do GitHub (gh) logados. As permissões
 * do projeto negam ao agente `vercel promote`/`rollback`; o ensaio (sem
 * --promover) só lê.
 *
 * Uso:
 *   node scripts/frota/publicar-release.mjs --sha <40hex> --deployment <dpl_…> [--promover] [--json <arquivo>]
 * Saída: 0 = pronto (ensaio) ou publicado e conferido; 1 = bloqueado ou
 * conferência pós-promote falhou; 2 = uso errado; 3 = publicado, mas a
 * conferência pós-promote ficou INCERTA: o único problema foi version.json que
 * tropeçou (rede, tempo esgotado, 5xx) nem depois das novas tentativas da
 * sonda, em endereço cuja página respondeu e que a Vercel diz apontar para o
 * deployment promovido (sem "FALHOU." e sem o rollback: conferir de novo; ver
 * soEnderecosSemResposta). 404, não-JSON, página ou loja sem resposta = 1.
 * Também é 3 quando o que sobra é BANCO DE LOJA FORA DO AR (o porteiro respondeu
 * 503 banco-indisponivel; ver incertezaDepoisDoPromote) E a sonda DIRETA ao banco
 * daquela loja (sondarBancoDaLoja, sem o porteiro) confirma: rede, 5xx ou 540
 * (projeto pausado). Banco que responde à sonda = o defeito é do front novo
 * (FALHOU, rollback); sonda que não roda = FALHOU. Antes do promote, o banco fora
 * BLOQUEIA (a loja não é pulada: voltaria com o front novo sobre o banco velho),
 * salvo com quarentena ligada, exigência vazia e loja comum validada (C7 B6:
 * vira aviso, preserva a reserva atual sem sobrescrever e, depois do promote,
 * cai em INCERTO código 3 sem rollback se continuar 503).
 * Depois do promote, CADERNETA NA RESERVA (com ou sem o banco da loja fora,
 * provado pela mesma sonda direta) e nada mais = 1, mas SEM o rollback, só se a
 * caderneta, perguntada de novo pelo endereço próprio do deployment promovido
 * (sondarCadernetaDoDeployment), também não responder: o candidato só provou o
 * caminho miss do porteiro novo, e caderneta respondendo (ou sonda que não
 * roda) = a reserva pode ser do front novo, FALHOU com o rollback (ver
 * cadernetaForaDepoisDoPromote).
 */

import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CABECALHOS_DE_PRIMEIRA_ABERTURA,
  CLASSES_SEM_FALHA,
  ESPERAS_DA_NOVA_TENTATIVA_MS,
  bancoIndisponivel,
  conferirFrota,
  criarExecutorVercel,
  inventariar,
  lerPolitica,
  lojaForaDoAr,
  normalizarQuarentena,
  problemasDoContrato,
  problemasLojasNaoSondadas,
  refDaLojaSondada,
  resolverCliVercel,
  validarVersao,
} from "./conferir-frota.mjs";
import {
  arquivosEsperados,
  baseUnicaDaFrota,
  exigenciaDaRelease,
  importsRelativos,
  migrationsDaRelease,
  verifyJwtDoConfig,
} from "./exigencia-da-release.mjs";
import {
  refsProtegidosDe,
  tetoDeParadas,
} from "./orquestrador/disjuntor-geral.mjs";
import { REPO_DA_FROTA } from "./orquestrador/esperar.mjs";
import {
  configDaReserva,
  criarVercelApi,
  descreverDiferenca,
  diferenca,
  enderecosIndeterminados,
  gravarReserva,
  lerReservaAtual,
  mesmaListaDeLojas,
  montarReserva,
  problemasDaReserva,
  problemasDosIndeterminados,
} from "./reserva-da-caderneta.mjs";

export {
  arquivosEsperados,
  importsRelativos,
  migrationsDaRelease,
  verifyJwtDoConfig,
};

const require = createRequire(import.meta.url);
const {
  sincronizar: blocosDoCadastroNoWorkflow,
} = require("./lojas-nos-workflows.cjs");
const { validarCadastro } = require("./lojas.cjs");

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_DEPLOYMENT = /^dpl_[A-Za-z0-9]+$/;
const RE_REF = /^[a-z]{20}$/;
const RE_MIGRATION = /^(\d{13,14})_[^/]+\.sql$/;
const RE_FUNCAO = /^[a-z0-9][a-z0-9_-]*$/;
const RE_CONSULTA = /^[0-9a-z][0-9a-z-]*$/;
/** Classes da conferência da frota que podem existir ANTES do promote. */
const CLASSES_ACEITAS_ANTES = new Set([
  "OK",
  "ENDERECO_ANTIGO",
  "ADORMECIDA",
  "ENCERRADA",
]);
/** Achados de loja fora do ar por decisão (L8): não bloqueiam a publicação. */
const CLASSES_FORA_DO_AR = new Set(["ADORMECIDA", "ENCERRADA"]);
/** Saída quando o pós-promote só não sabe (endereço sem resposta): nem 0 nem 1. */
export const CODIGO_INCERTO = 3;

/**
 * Lojas de TESTE (Almeida Store, Brand Meliz, Space Loja dos Kit): saíram do
 * caminho de atualização em 16/10/2026 (politica.json) e nenhuma ferramenta da
 * frota as toca, nunca. Os refs vêm do politica.json de antes do commit
 * c5eb0197a (um ref por loja). A decisão é por REF, a única identidade que não
 * se confunde: até 02/12/2026 ela era por NOME (/almeida/, /brand meliz/,
 * /space/), e uma cliente real com "Almeida" ou "Space" no nome ("Almeida
 * Modas", "Pet Space") fazia lerCanais lançar e travava a release da frota
 * inteira, ou era recusada pelo job e exigida pelo portão. O nome não decide
 * mais nada aqui. REFS_NUNCA_TOCADAS (transporte-local.mjs) é esta lista mais
 * a IKCOUS e a Savy: uma fonte só para os três refs.
 */
export const REFS_DE_LOJA_DE_TESTE = Object.freeze({
  cuemaffjmhkebhmghbap: "Almeida Store",
  htblgvlosaihdgckokld: "Brand Meliz",
  bgwpxpcbffxazrxjduns: "Space Loja dos Kit",
});
/** `hasOwn` recusa `__proto__`, `constructor` e afins (a lista é um objeto). */
const refDeTeste = (ref) =>
  typeof ref === "string" && Object.hasOwn(REFS_DE_LOJA_DE_TESTE, ref);
/**
 * A loja é de teste? A UMA função que todos os usos chamam: `{ ref,
 * refDasFunctions? }`, onde qualquer um dos dois ser de uma loja de teste basta
 * (o ref das functions é onde o deploy cai, e vale o mesmo que o ref do banco).
 * Sem ref (ou ref torto) não é de teste POR REF: quem recusa loja sem ref é a
 * regra própria dela (SEM_REF). Falha FECHADA no formato: passar texto (o uso
 * antigo, `ehLojaDeTeste("Almeida Store")`) ou nada LANÇA, em vez de devolver
 * `false` calado e deixar uma chamada esquecida na regra velha liberar tudo.
 */
export const ehLojaDeTeste = (loja) => {
  if (loja === null || typeof loja !== "object" || Array.isArray(loja))
    throw new TypeError(
      "ehLojaDeTeste: a decisão é por ref; passe { ref, refDasFunctions? }, nunca o nome da loja",
    );
  return refDeTeste(loja.ref) || refDeTeste(loja.refDasFunctions);
};

/**
 * A trava de texto do apply automático (D-2 do sócio, 26/11/2026; endurecida
 * em 01/12/2026, achado do revisor de risco). Um lote marcado `aplicarSozinho`
 * vai ao banco de TODAS as lojas sem um humano disparar: ela só libera o que é
 * claramente ADITIVO. Recusa falsa vira apply manual (aceitável); liberação
 * falsa apaga ou abre dado de cliente em todas as lojas (nunca). Não é a
 * revisão do SQL (essa é Opus, no PR que marca o lote): é o piso que a marca
 * não fura. Três camadas:
 *
 *  1. NORMALIZA o texto como o Postgres o lê (normalizarSqlDaTrava): comentário
 *     `--` e de bloco (aninhado, como no Postgres) vira espaço; o miolo de
 *     literal `'…'` (E'…' com barra inclusive) e de dollar-quote `$tag$…$tag$`
 *     vira branco, para `;` e palavra lá dentro não contarem como comando;
 *     identificador entre aspas vira palavra (`DROP"cpf"` é `DROP cpf`). Mesmo
 *     comprimento e mesmas quebras de linha: a linha do achado é a do arquivo.
 *     Comentário, literal ou aspas sem fim, e `$1` solto, recusam.
 *  2. LISTA DO QUE PODE PASSAR, comando a comando (separados pelo `;` já
 *     normalizado; motivoDaRecusa): SET LOCAL de lock_timeout,
 *     statement_timeout e search_path; CREATE TABLE (sem AS, PARTITION OF nem
 *     INHERITS; em public, com ENABLE ROW LEVEL SECURITY depois no mesmo
 *     arquivo), INDEX, FUNCTION, TYPE, SCHEMA (sem elemento embutido, dono só
 *     postgres); TRIGGER só em tabela que o lote criou antes; CREATE VIEW só
 *     com security_invoker; CREATE POLICY restritiva (fora do esquema auth)
 *     ou, TO authenticated/service_role, em tabela que o lote criou; ALTER
 *     TABLE só com ADD COLUMN (sem chamada de função do banco no DEFAULT,
 *     CHECK ou GENERATED) e ENABLE/FORCE ROW LEVEL SECURITY; COMMENT ON;
 *     GRANT para authenticated e service_role só em objeto que o lote criou
 *     (nunca ON ALL … IN SCHEMA nem no esquema auth); REVOKE de PUBLIC e anon,
 *     ou em objeto do lote; DROP FUNCTION só da função que o lote recria
 *     DEPOIS. SECURITY DEFINER exige SET search_path no próprio comando (só
 *     pg_catalog, public, pg_temp — nunca antes do public — ou esquema do
 *     lote) e, se a função é nova, REVOKE … FROM PUBLIC, anon depois, no
 *     mesmo arquivo — nova inclui o CREATE OR REPLACE sem DROP antes cuja
 *     assinatura nenhuma migration de versão menor no disco deixou viva, e o
 *     que troca INVOKER por DEFINER numa que estava viva (01/12/2026; a
 *     ausência no disco só exige o REVOKE, nunca libera GRANT; no
 *     orquestrador, o disco é o do SHA do topo, nunca a pasta local).
 *     "Criado pelo lote" é CREATE sem IF NOT EXISTS nem OR
 *     REPLACE (função: ou derrubada antes por DROP FUNCTION da mesma
 *     assinatura), num comando anterior. Função de PAPEL (FUNCOES_DE_PAPEL:
 *     is_admin, is_admin_atual, handle_new_user, os gatilhos de profiles e as
 *     que guardam o cargo) não se cria, troca nem derruba. Todo o resto
 *     RECUSA — BEGIN/COMMIT,
 *     DROP POLICY, DISABLE e NO FORCE ROW LEVEL SECURITY,
 *     GRANT para anon ou PUBLIC, RENAME, MERGE, INSERT, SELECT f(), CALL, DO
 *     com EXECUTE montado, DROP de outra coisa.
 *  3. Os TERMOS do D-2 (TERMOS_DA_TRAVA) sobre o texto normalizado: fora de
 *     comentário e literal, `ON DELETE CASCADE` e `BEFORE UPDATE` ainda
 *     recusam — falso positivo vira apply manual, nunca apply errado. Pedaço
 *     de identificador (`updated_at`, `on_delete_x`) não é o termo.
 *
 * O que ela NÃO julga (a guarda disso é a revisão Opus do PR que marca o
 * lote): o CORPO de função (fora das de papel, CREATE OR REPLACE pode trocar
 * uma função de segurança, e SECURITY DEFINER pode devolver dado de cliente),
 * política RESTRICTIVE e ENABLE ROW LEVEL SECURITY em tabela que já
 * existe (podem fechar o que hoje funciona), o USING de política para
 * authenticated, expressão de índice e operador ou cast do banco dentro de
 * um DEFAULT.
 */
/* eslint-disable security/detect-unsafe-regex, security/detect-non-literal-regexp -- a trava roda só sobre os arquivos de migration do próprio repositório (texto versionado, poucos KB, lido no SHA do topo), nunca sobre entrada externa; os RegExp montados juntam constantes deste arquivo (NOME), nada de quem chama. */
// As duas regras de ALTER TABLE olham só até o fim do comando (`[^;]*?`, sobre
// o texto normalizado: `;` de literal não corta): o grupo 1 é o começo do
// ALTER TABLE, e o achado é a palavra depois dele.
export const TERMOS_DA_TRAVA = [
  ["DROP TABLE", /\bDROP\s+TABLE\b/gi],
  ["DROP COLUMN", /\bDROP\s+COLUMN\b/gi],
  [
    "DROP COLUMN",
    /(\bALTER\s+TABLE\b[^;]*?)\bDROP\s+(?!CONSTRAINT\b|DEFAULT\b|NOT\s+NULL\b|EXPRESSION\b|IDENTITY\b)/gi,
  ],
  ["DROP SCHEMA", /\bDROP\s+SCHEMA\b/gi],
  ["CASCADE", /\bCASCADE\b/gi],
  ["DELETE", /\bDELETE\b/gi],
  ["TRUNCATE", /\bTRUNCATE\b/gi],
  ["UPDATE", /\bUPDATE\b/gi],
  [
    "TIPO DE COLUNA",
    /(\bALTER\s+TABLE\b[^;]*?)\bALTER\s+(?:COLUMN\s+)?[a-z0-9_$]+\s+(?:SET\s+DATA\s+)?TYPE\b/gi,
  ],
];

// O lexer do Postgres: nome começa em letra, `_` ou não ASCII e continua com
// dígito e `$` também — o nome inteiro é UMA palavra, então `$` e E' dentro
// dele não abrem nada. Número (dígito no começo) para antes do `$`: `1$a$` é
// o número 1 e um dollar-quote. Depois de literal, dollar-quote ou
// pontuação começa palavra nova: `$a$x$a$$b$` são dois dollar-quotes e
// `$a$x$a$E'…'` é dollar-quote e E'…'.
const RE_COMECA_NOME = /[A-Za-z_\u0080-\u{10FFFF}]/u;
const RE_CONTINUA_NOME = /[A-Za-z0-9_$\u0080-\u{10FFFF}]/u;
const RE_DOLLAR_TAG =
  /\$(?:[A-Za-z_\u0080-\u{10FFFF}][A-Za-z0-9_\u0080-\u{10FFFF}]*)?\$/uy;

/**
 * Camada 1: o SQL como o Postgres o lê. Devolve { texto } (mesmo comprimento,
 * mesmas quebras de linha) ou { erro, i } quando algo abre e não fecha.
 */
export function normalizarSqlDaTrava(sql) {
  const s = String(sql ?? "");
  const n = s.length;
  const branco = (t) => t.replace(/[^\n]/g, " ");
  let out = "";
  let i = 0;
  while (i < n) {
    const c = s[i];
    if (c === "-" && s[i + 1] === "-") {
      let j = i;
      while (j < n && s[j] !== "\n" && s[j] !== "\r") j++;
      out += branco(s.slice(i, j));
      i = j;
      continue;
    }
    if (c === "/" && s[i + 1] === "*") {
      // o Postgres aninha: só o */ do nível de fora fecha
      let prof = 0;
      let j = i;
      while (j < n) {
        if (s[j] === "/" && s[j + 1] === "*") {
          prof++;
          j += 2;
        } else if (s[j] === "*" && s[j + 1] === "/") {
          prof--;
          j += 2;
          if (prof === 0) break;
        } else j++;
      }
      if (prof !== 0) return { erro: "COMENTÁRIO SEM FIM", i };
      out += branco(s.slice(i, j));
      i = j;
      continue;
    }
    // E'…' só no começo de palavra (nome inteiro já foi consumido abaixo)
    const ehE = (c === "e" || c === "E") && s[i + 1] === "'";
    if (ehE) {
      out += c;
      i++;
    }
    if (ehE || c === "'") {
      // E'…' aceita barra: \' não fecha
      const comBarra = ehE;
      let j = i + 1;
      for (;;) {
        if (j >= n) return { erro: "LITERAL SEM FIM", i };
        if (comBarra && s[j] === "\\") {
          j += 2;
          continue;
        }
        if (s[j] === "'") {
          if (s[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out += `'${branco(s.slice(i + 1, j))}'`;
      i = j + 1;
      continue;
    }
    if (RE_COMECA_NOME.test(c) || /\d/.test(c)) {
      // a palavra inteira: nome (com `$`) ou número (sem `$`)
      const re = RE_COMECA_NOME.test(c) ? RE_CONTINUA_NOME : /[0-9A-Za-z_.]/;
      let j = i + 1;
      while (j < n && re.test(s[j])) j++;
      out += s.slice(i, j);
      i = j;
      continue;
    }
    if (c === "$") {
      // $1 fora de função não existe em migration; e depois dele o Postgres
      // abre dollar-quote num `$` que aqui pareceria continuação de nome
      if (/\d/.test(s[i + 1] ?? "")) return { erro: "PARÂMETRO $n SOLTO", i };
      RE_DOLLAR_TAG.lastIndex = i;
      const tag = RE_DOLLAR_TAG.exec(s)?.[0];
      if (tag) {
        const fim = s.indexOf(tag, i + tag.length);
        if (fim < 0) return { erro: "DOLLAR-QUOTE SEM FIM", i };
        const ate = fim + tag.length;
        out += `'${branco(s.slice(i + 1, ate - 1))}'`;
        i = ate;
        continue;
      }
    }
    if (c === '"') {
      let j = i + 1;
      let nome = "";
      for (;;) {
        if (j >= n) return { erro: "ASPAS SEM FIM", i };
        if (s[j] === '"') {
          if (s[j + 1] === '"') {
            nome += '"';
            j += 2;
            continue;
          }
          break;
        }
        nome += s[j];
        j++;
      }
      const cru = s.slice(i + 1, j);
      // nome simples em minúscula = a mesma palavra sem aspas; o resto vira
      // palavra opaca de zeros (nome sem aspas nunca começa com dígito)
      const palavra = /^[a-z_][a-z0-9_$]*$/.test(nome)
        ? nome
        : cru.replace(/[^\n]/g, "0");
      out += ` ${palavra} `;
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return { texto: out };
}

/**
 * Os comandos do texto normalizado, separados por `;`: [{ cmd, ini, fim }].
 * `cmd` em maiúscula ASCII, um espaço entre palavras, `a . b` como `a.b`.
 */
function comandosDoTexto(texto) {
  const lista = [];
  let ini = 0;
  for (let k = 0; k <= texto.length; k++) {
    if (k < texto.length && texto[k] !== ";") continue;
    const bruto = texto.slice(ini, k);
    const cmd = bruto
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[a-z]+/g, (p) => p.toUpperCase())
      .replace(/ ?\. ?/g, ".");
    if (cmd) lista.push({ cmd, ini: ini + bruto.search(/\S/), fim: k });
    ini = k + 1;
  }
  return lista;
}

/** O texto com o miolo de cada parêntese apagado (`f(a, b)` → `f()`), ou null. */
function foraDosParenteses(cmd) {
  let prof = 0;
  let out = "";
  for (const c of cmd) {
    if (c === "(") {
      if (prof === 0) out += c;
      prof++;
    } else if (c === ")") {
      prof--;
      if (prof < 0) return null;
      if (prof === 0) out += c;
    } else if (prof === 0) out += c;
  }
  return prof === 0 ? out.replace(/ +/g, " ") : null;
}

/** Partes separadas por vírgula fora de () e [], ou null. */
function partesNoNivelDeFora(texto) {
  const partes = [];
  let prof = 0;
  let atual = "";
  for (const c of texto) {
    if (c === "(" || c === "[") prof++;
    else if (c === ")" || c === "]") prof--;
    if (prof < 0) return null;
    if (c === "," && prof === 0) {
      partes.push(atual.trim());
      atual = "";
      continue;
    }
    atual += c;
  }
  partes.push(atual.trim());
  return prof === 0 ? partes : null;
}

const NOME = String.raw`[^\s.(),'\[\]]+(?:\.[^\s.(),'\[\]]+)*`;
const PAPEIS_FECHADOS = new Set(["AUTHENTICATED", "SERVICE_ROLE"]);
const soPapeisFechados = (lista) =>
  lista.split(",").every((p) => PAPEIS_FECHADOS.has(p.trim()));

/**
 * `public.f` canônico, ou null se o nome é opaco. Sem esquema vale `padrao`
 * (public; null depois de um SET LOCAL search_path que não começa em public:
 * aí o nome sem esquema não se sabe onde cai).
 */
function nomeCanonico(nome, padrao = "PUBLIC") {
  const partes = nome.split(".");
  if (partes.some((p) => !/^[A-Z_][A-Z0-9_$]*$/.test(p))) return null;
  if (partes.length > 1) return partes.join(".");
  return padrao ? `${padrao}.${partes[0]}` : null;
}

const RE_CRIA_FUNCAO = new RegExp(
  String.raw`^CREATE (?:OR REPLACE )?FUNCTION (${NOME}) ?\(`,
);

/** O miolo do parêntese que abre em `i` (sem os parênteses), ou null. */
function dentroDoParentese(cmd, i) {
  let prof = 0;
  for (let k = i; k < cmd.length; k++) {
    if (cmd[k] === "(") prof++;
    else if (cmd[k] === ")" && --prof === 0) return cmd.slice(i + 1, k);
  }
  return null;
}

/** Os tipos de uma assinatura (sem modo, sem DEFAULT, sem OUT), ou null. */
function argumentosDaAssinatura(miolo) {
  if (miolo.trim() === "") return [];
  const partes = partesNoNivelDeFora(miolo);
  if (!partes) return null;
  const args = [];
  for (const parte of partes) {
    const p = parte.replace(/ ?(?:\bDEFAULT\b|=).*$/, "").trim();
    const modo = /^(IN|OUT|INOUT|VARIADIC) (.+)$/.exec(p);
    if (modo?.[1] === "OUT") continue;
    args.push(modo ? modo[2] : p);
  }
  return args;
}

/**
 * A assinatura `alvo` (de GRANT, REVOKE ou DROP; null = só o nome) aponta a
 * função criada com `criada`? Cada tipo do alvo é o argumento inteiro ou o
 * fim dele depois do nome (`p_id uuid` ↔ `uuid`). Sinônimo de tipo (`int` ↔
 * `integer`) não confere: recusa falsa, nunca liberação falsa.
 */
const confere = (criada, alvo) =>
  alvo === null ||
  (criada !== null &&
    criada.length === alvo.length &&
    criada.every((c, i) => c === alvo[i] || c.endsWith(` ${alvo[i]}`)));

/** `nome` ou `nome(args)` → { cru, nome canônico, args (null = sem parêntese) }, ou null. */
function objetoComAssinatura(texto, padrao) {
  const m = new RegExp(String.raw`^(${NOME})(?: ?(\(.*\)))?$`).exec(texto);
  if (!m) return null;
  const args =
    m[2] === undefined ? null : argumentosDaAssinatura(m[2].slice(1, -1));
  if (m[2] !== undefined && args === null) return null;
  return { cru: m[1], nome: nomeCanonico(m[1], padrao), args };
}

/** Onde ` PALAVRA ` aparece no nível de fora dos parênteses. */
function palavraForaDosParenteses(cmd, palavra) {
  const achadas = [];
  let prof = 0;
  for (let k = 0; k < cmd.length; k++) {
    if (cmd[k] === "(") prof++;
    else if (cmd[k] === ")") prof--;
    else if (prof === 0 && cmd.startsWith(` ${palavra} `, k)) achadas.push(k);
  }
  return achadas;
}

const RE_TIPO_DO_ALVO =
  /^(?:(TABLE|SEQUENCE|FUNCTION|PROCEDURE|ROUTINE|SCHEMA|TYPE|DOMAIN|DATABASE|LANGUAGE|LARGE OBJECT|FOREIGN DATA WRAPPER|FOREIGN SERVER|TABLESPACE|PARAMETER) )?(.+)$/;

/**
 * GRANT/REVOKE de privilégio de OBJETO: { verbo, privs, opcao, todos, tipo,
 * objetos, papeis }, ou null (papel inteiro, sem ON, ou fora da forma).
 */
function privilegioDoComando(cmd, padrao) {
  const verbo = /^(GRANT|REVOKE) /.exec(cmd)?.[1];
  if (!verbo) return null;
  const para = verbo === "GRANT" ? "TO" : "FROM";
  const on = palavraForaDosParenteses(cmd, "ON")[0];
  const ate = palavraForaDosParenteses(cmd, para).at(-1);
  if (on === undefined || ate === undefined || ate < on) return null;
  let privs = cmd.slice(verbo.length + 1, on);
  const opcao = privs.startsWith("GRANT OPTION FOR ");
  if (opcao) privs = privs.slice("GRANT OPTION FOR ".length);
  const papeis = cmd
    .slice(ate + para.length + 2)
    .replace(/ (?:RESTRICT|CASCADE)$/, "")
    .replace(/ GRANTED BY \S+$/, "")
    .replace(/ WITH GRANT OPTION$/, "")
    .split(",")
    .map((p) => p.trim());
  const alvo = cmd.slice(on + 4, ate);
  const base = { verbo, privs, opcao, papeis };
  if (
    /^ALL (?:TABLES|SEQUENCES|FUNCTIONS|PROCEDURES|ROUTINES) IN SCHEMA /.test(
      alvo,
    )
  )
    return { ...base, todos: true };
  const t = RE_TIPO_DO_ALVO.exec(alvo);
  const partes = t ? partesNoNivelDeFora(t[2]) : null;
  if (!partes) return null;
  const tipo = t[1] ?? "TABLE";
  const objetos = partes.map((p) =>
    tipo === "SCHEMA"
      ? { cru: p, nome: /^[A-Z_][A-Z0-9_$]*$/.test(p) ? p : null, args: null }
      : objetoComAssinatura(p, padrao),
  );
  return objetos.includes(null)
    ? null
    : { ...base, todos: false, tipo, objetos };
}

const noEsquemaAuth = (tipo, o) =>
  tipo === "SCHEMA" ? o.cru === "AUTH" : o.cru.split(".")[0] === "AUTH";

/**
 * O que o comando cria, liga ou revoga, para as regras que olham o lote
 * inteiro. Criada = sem IF NOT EXISTS e sem OR REPLACE (com eles o objeto
 * pode ser o que já existe); a função de CREATE OR REPLACE é nova quando o
 * lote a derrubou antes (veja `funcaoNova` em travaDeTextoDoLote).
 */
function fatosDoComando(cmd, padrao) {
  const fatos = { padrao };
  let m = new RegExp(
    String.raw`^CREATE (?:UNLOGGED )?TABLE (IF NOT EXISTS )?(${NOME})`,
  ).exec(cmd);
  if (m) fatos.tabela = { nome: nomeCanonico(m[2], padrao), nova: !m[1] };
  m = new RegExp(String.raw`^CREATE (OR REPLACE )?FUNCTION (${NOME}) ?\(`).exec(
    cmd,
  );
  if (m) {
    const miolo = dentroDoParentese(cmd, m[0].length - 1);
    fatos.funcao = {
      nome: nomeCanonico(m[2], padrao),
      args: miolo === null ? null : argumentosDaAssinatura(miolo),
      substitui: m[1] !== undefined,
    };
  }
  m =
    /^CREATE SCHEMA (?!IF NOT EXISTS )([A-Z_][A-Z0-9_$]*)(?: AUTHORIZATION |$)/.exec(
      cmd,
    );
  if (m) fatos.esquemaNovo = m[1];
  m = new RegExp(String.raw`^CREATE VIEW (${NOME})`).exec(cmd);
  if (m) fatos.viewNova = nomeCanonico(m[1], padrao);
  m = new RegExp(String.raw`^CREATE TYPE (${NOME})`).exec(cmd);
  if (m) fatos.tipoNovo = nomeCanonico(m[1], padrao);
  m = new RegExp(
    String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?(${NOME}) (.+)$`,
  ).exec(cmd);
  if (m && partesNoNivelDeFora(m[2])?.includes("ENABLE ROW LEVEL SECURITY"))
    fatos.rls = nomeCanonico(m[1], padrao);
  m = /^DROP FUNCTION (?:IF EXISTS )?(.+?)(?: RESTRICT)?$/.exec(cmd);
  if (m)
    fatos.quedas = (partesNoNivelDeFora(m[1]) ?? [null]).map((p) =>
      p === null ? null : objetoComAssinatura(p, padrao),
    );
  if (/^(?:GRANT|REVOKE) /.test(cmd))
    fatos.privilegio = privilegioDoComando(cmd, padrao);
  return fatos;
}

/**
 * As listas de cada `search_path` do trecho [ini, fim) do arquivo, como o
 * Postgres resolve: nome solto em minúscula, literal como está (o miolo vem
 * do original). null quando algum valor não se lê (FROM CURRENT, E'…',
 * dollar-quote, nome entre aspas que não é simples).
 */
function listasDeSearchPath(f, ini, fim) {
  const t = f.texto;
  const listas = [];
  for (const m of t.slice(ini, fim).matchAll(/\bsearch_path\b/gi)) {
    let k = ini + m.index + m[0].length;
    const pula = () => {
      while (k < fim && /\s/.test(t[k])) k++;
    };
    pula();
    if (t[k] === "=") k++;
    else if (/^to\b/i.test(t.slice(k, k + 3))) k += 2;
    else return null;
    const lista = [];
    for (;;) {
      pula();
      if (t[k] === "'") {
        const fecha = t.indexOf("'", k + 1);
        if (fecha < 0 || fecha >= fim || f.original[k] !== "'") return null;
        if (/[A-Za-z0-9_$&]/.test(t[k - 1] ?? "")) return null;
        const valor = f.original.slice(k + 1, fecha);
        if (/['\\]/.test(valor)) return null;
        lista.push(valor);
        k = fecha + 1;
      } else {
        const w = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(t.slice(k, fim))?.[0];
        if (!w) return null;
        lista.push(w.toLowerCase());
        k += w.length;
      }
      pula();
      if (t[k] !== ",") break;
      k++;
    }
    listas.push(lista);
  }
  return listas;
}

/**
 * SECURITY DEFINER roda com o dono: o search_path dela tem de estar no
 * próprio comando e só ter esquema que ninguém de fora escreve. pg_temp é do
 * chamador — nunca antes do public.
 */
function motivoDoSearchPathDaDefiner(listas, esquemasDoLote) {
  if (listas === null)
    return "SECURITY DEFINER com SET search_path que não se lê (FROM CURRENT, E'…', nome entre aspas)";
  if (listas.length === 0)
    return "SECURITY DEFINER sem SET search_path no próprio comando";
  for (const lista of listas) {
    for (const e of lista)
      if (
        !["pg_catalog", "public", "pg_temp", ""].includes(e) &&
        !esquemasDoLote.has(e)
      )
        return `SECURITY DEFINER com search_path em esquema que o lote não criou (${e})`;
    const pub = lista.indexOf("public");
    if (pub >= 0 && lista.slice(0, pub).includes("pg_temp"))
      return "SECURITY DEFINER com pg_temp antes do public no search_path";
  }
  return null;
}

// Função do pg_catalog que um ADD COLUMN pode chamar (DEFAULT, CHECK): não
// escreve. O lote não pode criar função com um destes nomes — uma sobrecarga
// mais específica no public ganharia da do pg_catalog.
const FUNCOES_DO_CATALOGO = new Set([
  "NOW",
  "GEN_RANDOM_UUID",
  "CLOCK_TIMESTAMP",
  "STATEMENT_TIMESTAMP",
  "TRANSACTION_TIMESTAMP",
  "TIMEZONE",
  "JSONB_BUILD_OBJECT",
  "JSONB_BUILD_ARRAY",
  "JSON_BUILD_OBJECT",
  "JSON_BUILD_ARRAY",
  "LENGTH",
  "CHAR_LENGTH",
  "LOWER",
  "UPPER",
  "BTRIM",
  "CARDINALITY",
  "ARRAY_LENGTH",
]);
// O resto do que pode vir antes de um parêntese num ADD COLUMN: modificador
// de tipo e palavra-chave da gramática (não se sombreiam). Qualquer outra
// chamada é função do banco, e o DEFAULT ou o CHECK dela roda uma vez por
// linha que já existe.
const CHAMADAS_DO_ADD_COLUMN = new Set([
  ...FUNCOES_DO_CATALOGO,
  "NUMERIC",
  "DECIMAL",
  "VARCHAR",
  "CHAR",
  "CHARACTER",
  "VARYING",
  "BIT",
  "TIME",
  "TIMESTAMP",
  "INTERVAL",
  "FLOAT",
  "COALESCE",
  "NULLIF",
  "GREATEST",
  "LEAST",
  "DEFAULT",
  "CHECK",
  "AS",
  "IDENTITY",
  "AND",
  "OR",
  "NOT",
  "IN",
]);

// As funções que decidem PAPEL — que LEEM ou GRAVAM o papel (role/cargo) para
// todo mundo, inclusive no INSERT do cadastro. O RLS, as RPCs de dinheiro e as
// portas do painel perguntam a elas, e os gatilhos de auth.users e profiles
// rodam em TODO cadastro e toda edição de perfil: um CREATE OR REPLACE que
// troca o corpo (`SELECT true`, `role = 'admin'` no INSERT, `NEW.role :=`)
// abre o painel de todas as lojas sem mudar linha nenhuma — as travas de
// cargo são todas BEFORE UPDATE, nada confere o INSERT. Uma sobrecarga nova
// muda a função que a chamada resolve, e um DROP derruba as políticas que a
// chamam. O apply automático nunca as cria, troca nem derruba (vai à mão, com
// revisão). Lista FECHADA, medida em 01/12/2026 sobre supabase/migrations:
// (1) toda função ligada a gatilho em auth.users ou public.profiles; (2) toda
// SECURITY DEFINER com `role`/`cargo` no corpo cujo PAPEL é responder quem é
// admin, devolver o papel à sessão, gravá-lo ou guardá-lo. As RPCs que só
// consultam o papel como porta antes de outro trabalho (get_admin_*,
// answer_question_atomic, cancelar_pedido_com_cobranca…) ficam de fora: são o
// CORPO de função, que é da revisão Opus. Não há tem_papel, e_dono nem
// is_owner (dono_da_loja é tabela). Comparada pelo nome sem esquema: o nome
// sem esquema depois de um search_path que não é o public pode cair no public.
const FUNCOES_DE_PAPEL = new Set([
  // respondem "é admin?" (baseline; 20261197000000)
  "IS_ADMIN",
  "IS_ADMIN_ATUAL",
  "RLS_ADMIN_ATUAL",
  "CHECK_IS_ADMIN",
  // devolve o papel à sessão (baseline)
  "GET_MY_COMPLETE_PROFILE",
  // mudam o cargo (20261383000000)
  "DEFINIR_CARGO",
  // gatilhos de auth.users: AFTER INSERT, grava profiles.role no cadastro
  "HANDLE_NEW_USER",
  // gatilhos de public.profiles (baseline; 20261199000000; 20261218000000;
  // 20261383000000): BEFORE UPDATE que guardam o cargo, AFTER INSERT/UPDATE
  // que copia o role para o auth.users, e os demais (um BEFORE INSERT muda o
  // NEW.role; um AFTER SECURITY DEFINER pode gravar profiles)
  "PAPEL_SO_PELO_DEFINIR_CARGO",
  "PREVENT_ROLE_CHANGE",
  "TR_PREVENT_ROLE_CHANGE",
  "ENSURE_ROLE_PROTECTION",
  "HANDLE_PROFILE_ROLE_SYNC_TO_AUTH",
  "HANDLE_PUBLIC_PROFILE_SYNC",
  "PERFIL_RECUSA_IMAGEM_GRANDE",
]);
const ehFuncaoDePapel = (nomeCru) =>
  FUNCOES_DE_PAPEL.has(String(nomeCru).split(".").at(-1));

function chamadaDoBanco(definicao) {
  for (const m of definicao.matchAll(/([^\s(),'[\]]+) ?\(/g)) {
    // REFERENCES tabela(coluna) não é chamada
    if (/\bREFERENCES $/.test(definicao.slice(0, m.index))) continue;
    if (!CHAMADAS_DO_ADD_COLUMN.has(m[1].replace(/^PG_CATALOG\./, "")))
      return m[1];
  }
  return null;
}

function motivoDoAlterTable(cmd) {
  const m = new RegExp(
    String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${NOME} (.+)$`,
  ).exec(cmd);
  const acoes = m ? partesNoNivelDeFora(m[1]) : null;
  if (!acoes) return "ALTER TABLE fora da forma";
  for (const acao of acoes) {
    if (/^(?:ENABLE|FORCE) ROW LEVEL SECURITY$/.test(acao)) continue;
    const col = new RegExp(
      String.raw`^ADD COLUMN (?:IF NOT EXISTS )?${NOME} (.+)$`,
    ).exec(acao);
    if (!col)
      return `ALTER TABLE … ${acao.split(" ").slice(0, 3).join(" ")} (só ADD COLUMN e ENABLE/FORCE ROW LEVEL SECURITY passam)`;
    const chamada = chamadaDoBanco(col[1]);
    if (chamada) return `ADD COLUMN chama ${chamada}()`;
  }
  return null;
}

function viewComInvoker(cmd) {
  const m = new RegExp(
    String.raw`^CREATE (?:OR REPLACE )?VIEW ${NOME}(?: ?\([^()]*\))? WITH ?\(([^()]*)\) AS `,
  ).exec(cmd);
  if (!m) return false;
  const opcoes = m[1].split(",").map((o) => o.trim());
  const invoker = opcoes.filter((o) => /^SECURITY_INVOKER\b/.test(o));
  return (
    invoker.length > 0 &&
    invoker.every((o) => /^SECURITY_INVOKER(?: ?= ?(?:TRUE|ON))?$/.test(o))
  );
}

function motivoDaPolitica(fora, k, lote) {
  const m = new RegExp(
    String.raw`^CREATE POLICY ${NOME} ON (${NOME})(?: AS (PERMISSIVE|RESTRICTIVE))?(?: FOR (?:ALL|SELECT|INSERT|UPDATE|DELETE))?(?: TO (.+?))?(?: USING ?\(\))?(?: WITH CHECK ?\(\))?$`,
  ).exec(fora);
  if (!m) return "CREATE POLICY fora da forma";
  if (m[1].split(".")[0] === "AUTH") return "CREATE POLICY no esquema auth";
  // restritiva só estreita; permissiva sem TO vale para PUBLIC
  if (m[2] === "RESTRICTIVE") return null;
  if (m[3] === undefined || !soPapeisFechados(m[3]))
    return "CREATE POLICY permissiva fora de TO authenticated/service_role";
  const tabela = { nome: nomeCanonico(m[1], lote.fatos[k].padrao) };
  return lote.doLoteAntes("TABELA", tabela, k)
    ? null
    : "CREATE POLICY permissiva em tabela que o lote não criou (abre linha que já existe; ali só AS RESTRICTIVE passa)";
}

function motivoDoGrant(k, lote) {
  // sem ON é virar membro de um papel, não privilégio de objeto
  const g = lote.fatos[k].privilegio;
  if (!g || !g.papeis.every((p) => PAPEIS_FECHADOS.has(p)))
    return "GRANT fora de privilégio de objeto para authenticated/service_role";
  if (g.todos) return "GRANT … ON ALL … IN SCHEMA (abre o que já existe)";
  if (g.objetos.some((o) => noEsquemaAuth(g.tipo, o)))
    return "GRANT no esquema auth";
  if (g.objetos.every((o) => lote.doLoteAntes(g.tipo, o, k))) return null;
  return g.privs.includes("(")
    ? "GRANT por coluna em tabela que o lote não criou"
    : "GRANT em objeto que o lote não criou (abre o que já existe)";
}

// O que um REVOKE pode tirar sem ser do lote: só de PUBLIC e anon, e só de
// objeto comum (CONNECT do banco, linguagem e afins ficam de fora).
const TIPOS_DO_REVOKE = new Set([
  "TABLE",
  "SEQUENCE",
  "FUNCTION",
  "PROCEDURE",
  "ROUTINE",
  "SCHEMA",
  "TYPE",
  "DOMAIN",
]);

function motivoDoRevoke(k, lote) {
  const r = lote.fatos[k].privilegio;
  if (!r) return "REVOKE fora de privilégio de objeto";
  if (r.todos)
    return "REVOKE … ON ALL … IN SCHEMA (tira acesso do que já existe)";
  if (!TIPOS_DO_REVOKE.has(r.tipo)) return `REVOKE … ON ${r.tipo}`;
  if (r.objetos.some((o) => noEsquemaAuth(r.tipo, o)))
    return "REVOKE no esquema auth";
  if (r.papeis.every((p) => p === "PUBLIC" || p === "ANON")) return null;
  return r.objetos.every((o) => lote.doLoteAntes(r.tipo, o, k))
    ? null
    : "REVOKE de authenticated/service_role em objeto que o lote não criou (tira acesso do que já existe)";
}

function searchPathSeguro(cmd) {
  // pg_catalog depois de outro esquema deixa uma função do lote sombrear now()
  const m = /^SET LOCAL SEARCH_PATH(?: TO | ?= ?)(.+)$/.exec(cmd);
  if (!m) return false;
  const esquemas = m[1].split(",").map((e) => e.trim());
  const k = esquemas.indexOf("PG_CATALOG");
  return k <= 0;
}

/**
 * Camada 2: null quando o comando `k` do lote está na lista do que pode
 * passar; senão o motivo. `lote` (montado em travaDeTextoDoLote) responde o
 * que o lote criou antes e o que o mesmo arquivo faz depois.
 */
function motivoDaRecusa(cmd, k, lote) {
  const fora = foraDosParenteses(cmd);
  if (fora === null) return "parêntese sem par";
  // o apply já abre a transação do arquivo: COMMIT no meio grava metade, e a
  // prova (BEGIN … ROLLBACK) deixaria gravado o que vem antes dele
  if (
    /^(?:BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE TRANSACTION)\b/.test(
      cmd,
    )
  )
    return "controle de transação no arquivo (migration aqui não leva BEGIN/COMMIT)";
  if (/^SET LOCAL (?:LOCK_TIMEOUT|STATEMENT_TIMEOUT)(?: TO | ?= ?)/.test(cmd))
    return null;
  if (/^SET LOCAL SEARCH_PATH\b/.test(cmd))
    return searchPathSeguro(cmd)
      ? null
      : "SET LOCAL search_path com pg_catalog depois de outro esquema";
  if (/^COMMENT ON /.test(cmd))
    // literais em linhas seguidas se juntam num só
    return /^COMMENT ON [^']+ IS (?:(?:E|N|U&)?' *'(?: ' *')*|NULL)$/.test(cmd)
      ? null
      : "COMMENT ON fora da forma";
  if (/^CREATE (?:UNLOGGED )?TABLE /.test(cmd)) {
    if (/\b(?:AS|PARTITION|INHERITS)\b/.test(fora))
      return "CREATE TABLE que copia, particiona ou herda (só tabela nova vazia passa)";
    // o default privilege do Supabase dá a tabela nova a anon e authenticated
    const nome = lote.fatos[k].tabela?.nome ?? null;
    return (nome === null || nome.startsWith("PUBLIC.")) && !lote.rlsDepois(k)
      ? "CREATE TABLE em public sem ALTER TABLE … ENABLE ROW LEVEL SECURITY depois, no mesmo arquivo"
      : null;
  }
  if (/^CREATE (?:UNIQUE )?INDEX /.test(cmd)) return null;
  if (/^CREATE (?:OR REPLACE )?FUNCTION /.test(cmd)) {
    const nome = RE_CRIA_FUNCAO.exec(cmd)?.[1];
    if (!nome || FUNCOES_DO_CATALOGO.has(nome.split(".").at(-1)))
      return "CREATE FUNCTION com nome de função do pg_catalog (sombreia o DEFAULT)";
    if (ehFuncaoDePapel(nome))
      return `CREATE FUNCTION de função de papel (${nome}): quem é admin não se troca no apply automático`;
    if (!/\bSECURITY DEFINER\b/.test(fora)) return null;
    const motivo = motivoDoSearchPathDaDefiner(
      lote.searchPaths(k),
      lote.esquemasAntes(k),
    );
    if (motivo) return motivo;
    // função nova nasce com EXECUTE para PUBLIC, anon e authenticated; a que
    // já existia (CREATE OR REPLACE sem DROP antes, de assinatura que uma
    // migration anterior cria) guarda a ACL dela — que, numa INVOKER, podia
    // ser de PUBLIC e anon sem abrir nada, e passa a rodar como o dono. O
    // REVOKE vem primeiro: com ele, o disco nem é lido.
    if (lote.revogadaDepois(k)) return null;
    const origem = lote.origemDaFuncao(k);
    if (origem === "DEFINER") return null;
    const semRevoke =
      "função nova SECURITY DEFINER sem REVOKE … ON FUNCTION … FROM PUBLIC, anon depois, no mesmo arquivo";
    if (origem === "LOTE") return semRevoke;
    return origem === "INVOKER"
      ? "SECURITY DEFINER sem REVOKE … ON FUNCTION … FROM PUBLIC, anon depois, no mesmo arquivo (o CREATE OR REPLACE troca INVOKER por DEFINER: a ACL antiga passa a rodar como o dono)"
      : `${semRevoke} (CREATE OR REPLACE, mas nenhuma migration anterior no disco cria esta assinatura)`;
  }
  if (/^CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER /.test(cmd)) {
    // o gatilho roda o corpo da função em cada linha que chega: só em tabela
    // que o lote criou (vazia, sem cliente)
    const m = new RegExp(
      String.raw`^CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER ${NOME} (?:BEFORE|AFTER|INSTEAD OF) .+? ON (${NOME})(?: |$)`,
    ).exec(fora);
    const tabela = m
      ? { nome: nomeCanonico(m[1], lote.fatos[k].padrao) }
      : null;
    return tabela && lote.doLoteAntes("TABELA", tabela, k)
      ? null
      : "CREATE TRIGGER em tabela que o lote não criou (roda em linha de cliente)";
  }
  if (/^CREATE TYPE /.test(cmd)) return null;
  if (/^CREATE SCHEMA /.test(cmd)) {
    const m = new RegExp(
      String.raw`^CREATE SCHEMA (?:IF NOT EXISTS )?${NOME}(?: AUTHORIZATION (${NOME}))?$`,
    ).exec(cmd);
    if (!m) return "CREATE SCHEMA com elemento embutido";
    return m[1] === undefined || m[1] === "POSTGRES"
      ? null
      : "CREATE SCHEMA com AUTHORIZATION de papel que não é postgres";
  }
  if (/^CREATE (?:OR REPLACE )?VIEW /.test(cmd))
    return viewComInvoker(cmd)
      ? null
      : "CREATE VIEW sem WITH (security_invoker = true)";
  if (/^CREATE POLICY /.test(cmd)) return motivoDaPolitica(fora, k, lote);
  if (/^ALTER TABLE /.test(cmd)) return motivoDoAlterTable(cmd);
  if (/^GRANT /.test(cmd)) return motivoDoGrant(k, lote);
  if (/^REVOKE /.test(cmd)) return motivoDoRevoke(k, lote);
  if (/^DROP FUNCTION /.test(cmd)) {
    const quedas = lote.fatos[k].quedas ?? [];
    const papel = quedas.find((q) => q && ehFuncaoDePapel(q.cru));
    if (papel)
      return `DROP FUNCTION de função de papel (${papel.cru}): quem é admin não se derruba no apply automático`;
    const voltam =
      quedas.length > 0 &&
      quedas.every((q) => q?.nome != null && lote.recriadaDepois(q.nome, k));
    return voltam
      ? null
      : "DROP FUNCTION de função que o lote não recria depois";
  }
  return `${cmd.split(" ").slice(0, 2).join(" ")} (fora da lista do que pode passar)`;
}

/** A versão do nome de arquivo de migration (`<versao>_*.sql`), ou null. */
const versaoDoArquivo = (arquivo) =>
  RE_MIGRATION.exec(String(arquivo ?? ""))?.[1] ?? null;

/**
 * As duas listas de tipos são a mesma assinatura? Como `confere`, mas dos dois
 * lados (`p_id uuid` ↔ `uuid`, nas duas direções). Nome de argumento
 * diferente dos dois lados, ou sinônimo de tipo, não confere: recusa falsa,
 * nunca liberação falsa (e o Postgres nem deixa o OR REPLACE renomear).
 */
const mesmaAssinatura = (a, b) =>
  a !== null &&
  b !== null &&
  a.length === b.length &&
  a.every(
    (x, i) => x === b[i] || x.endsWith(` ${b[i]}`) || b[i].endsWith(` ${x}`),
  );

/**
 * Como a `funcao` ({ nome canônico, args }) está depois das migrations do
 * `disco` ([{ arquivo, sql }]) de versão MENOR que `versao`: "AUSENTE",
 * "INVOKER" ou "DEFINER" (a última definição viva). Elas rodam na ordem da
 * versão (texto, como a release ordena), comando a comando: CREATE [OR
 * REPLACE] da mesma assinatura a deixa viva, DEFINER se o comando diz
 * SECURITY DEFINER; ALTER … SECURITY INVOKER que cita o nome a deixa INVOKER
 * (o ALTER … SECURITY DEFINER não promove: liberaria por um nome parecido);
 * DROP FUNCTION/ROUTINE/PROCEDURE e ALTER … RENAME TO/SET SCHEMA que a
 * alcançam (ou que citam o nome e não se leem) a matam. Arquivo que cita o
 * nome e não se lê (literal sem fim) a deixa AUSENTE: não se sabe. Nome sem
 * esquema depois de um search_path que não começa no public (ou de
 * set_config) não é dela. Sem versão, sem disco ou sem assinatura lida:
 * "AUSENTE".
 */
function assinaturaNoDisco(disco, versao, funcao) {
  if (!disco || versao === null || !funcao) return "AUSENTE";
  const { nome, args } = funcao;
  if (nome === null || args === null) return "AUSENTE";
  const curto = nome.split(".").at(-1);
  const anteriores = disco
    .map((m) => ({ ...m, versao: versaoDoArquivo(m.arquivo) }))
    .filter((m) => m.versao !== null && m.versao < versao)
    .sort((x, y) => {
      const [a, b] =
        x.versao === y.versao ? [x.arquivo, y.arquivo] : [x.versao, y.versao];
      return a < b ? -1 : a > b ? 1 : 0;
    });
  const alcanca = (q, cmd) =>
    q === null || q.nome === null
      ? cmd.includes(curto)
      : q.nome === nome && (q.args === null || mesmaAssinatura(q.args, args));
  let estado = "AUSENTE";
  for (const m of anteriores) {
    const sql = String(m.sql ?? "");
    if (!sql.toUpperCase().includes(curto)) continue;
    const lido = normalizarSqlDaTrava(sql);
    if (lido.erro) {
      estado = "AUSENTE";
      continue;
    }
    const f = { original: sql, texto: lido.texto };
    let padrao = "PUBLIC";
    for (const c of comandosDoTexto(lido.texto)) {
      if (/^SET (?:LOCAL |SESSION )?SEARCH_PATH\b/.test(c.cmd)) {
        const listas = listasDeSearchPath(f, c.ini, c.fim);
        padrao =
          listas?.length === 1 && listas[0][0] === "public" ? "PUBLIC" : null;
        continue;
      }
      if (/^RESET SEARCH_PATH\b|\bSET_CONFIG\b/.test(c.cmd)) {
        padrao = null;
        continue;
      }
      const g = fatosDoComando(c.cmd, padrao);
      const alter =
        /^ALTER (?:FUNCTION|ROUTINE|PROCEDURE) /.test(c.cmd) &&
        c.cmd.includes(curto);
      if (g.funcao?.nome === nome && mesmaAssinatura(g.funcao.args, args))
        estado = /\bSECURITY DEFINER\b/.test(foraDosParenteses(c.cmd) ?? "")
          ? "DEFINER"
          : "INVOKER";
      else if (g.quedas?.some((q) => alcanca(q, c.cmd))) estado = "AUSENTE";
      else if (
        (/^DROP (?:ROUTINE|PROCEDURE) /.test(c.cmd) && c.cmd.includes(curto)) ||
        (alter && / (?:RENAME TO|SET SCHEMA) /.test(c.cmd))
      )
        estado = "AUSENTE";
      else if (
        alter &&
        estado === "DEFINER" &&
        / SECURITY INVOKER\b/.test(c.cmd)
      )
        estado = "INVOKER";
    }
  }
  return estado;
}

/**
 * O que as regras do lote perguntam, sobre `comandos` (todos os arquivos, em
 * ordem). "Antes" é em qualquer arquivo anterior do lote (já aplicado quando
 * este roda); "depois" é só no MESMO arquivo: o apply é uma transação por
 * arquivo, e o REVOKE ou a RLS de um arquivo seguinte que falhar não chega.
 */
function regrasDoLote(arquivos, comandos, lerMigrationsDoDisco) {
  const fatos = [];
  let arquivo = -1;
  let padrao = "PUBLIC";
  for (const c of comandos) {
    // SET LOCAL dura até o fim da transação: do arquivo
    if (c.a !== arquivo) {
      arquivo = c.a;
      padrao = "PUBLIC";
    }
    if (/^SET LOCAL SEARCH_PATH\b/.test(c.cmd)) {
      const listas = listasDeSearchPath(arquivos[c.a], c.ini, c.fim);
      padrao =
        listas?.length === 1 && listas[0][0] === "public" ? "PUBLIC" : null;
    }
    fatos.push(fatosDoComando(c.cmd, padrao));
  }
  const funcaoNova = fatos.map(
    (f, k) =>
      f.funcao !== undefined &&
      (!f.funcao.substitui ||
        (f.funcao.nome !== null &&
          fatos
            .slice(0, k)
            .some((g) =>
              g.quedas?.some(
                (q) =>
                  q?.nome === f.funcao.nome && confere(f.funcao.args, q.args),
              ),
            ))),
  );
  const depoisNoArquivo = (k) =>
    fatos
      .map((f, j) => ({ f, j }))
      .filter(({ j }) => j > k && comandos[j].a === comandos[k].a)
      .map(({ f }) => f);
  const doLoteAntes = (tipo, o, k) => {
    if (o.nome === null) return false;
    const antes = fatos.slice(0, k);
    switch (tipo) {
      case "TABELA":
        return antes.some((f) => f.tabela?.nova && f.tabela.nome === o.nome);
      case "TABLE":
        return antes.some(
          (f) =>
            (f.tabela?.nova && f.tabela.nome === o.nome) ||
            f.viewNova === o.nome,
        );
      case "FUNCTION":
      case "ROUTINE":
      case "PROCEDURE":
        return antes.some(
          (f, j) =>
            funcaoNova[j] &&
            f.funcao.nome === o.nome &&
            confere(f.funcao.args, o.args),
        );
      case "SCHEMA":
        return antes.some((f) => f.esquemaNovo === o.nome);
      case "TYPE":
      case "DOMAIN":
        return antes.some((f) => f.tipoNovo === o.nome);
      default:
        return false;
    }
  };
  // o disco é lido uma vez, e só se alguma SECURITY DEFINER de CREATE OR
  // REPLACE sem REVOKE depois perguntar; não ler é não saber (null)
  let disco;
  const doDisco = () => {
    if (disco === undefined) {
      try {
        const lidas = lerMigrationsDoDisco();
        disco = Array.isArray(lidas) ? lidas : null;
      } catch {
        disco = null;
      }
    }
    return disco;
  };
  return {
    fatos,
    funcaoNova,
    // Para a ACL, de onde vem a função deste comando? "LOTE" (funcaoNova:
    // nasce aqui) ou, para o CREATE OR REPLACE sem DROP antes, como as
    // migrations anteriores no disco a deixaram: "AUSENTE", "INVOKER" ou
    // "DEFINER". Só EXIGE (o REVOKE da definer): o disco diz o que o
    // repositório criou, não o que o banco tem (função feita à mão no banco
    // não aparece), então a ausência nunca libera GRANT nem política como se
    // o objeto fosse do lote — isso continua em doLoteAntes, com funcaoNova.
    origemDaFuncao: (k) =>
      funcaoNova[k]
        ? "LOTE"
        : assinaturaNoDisco(
            doDisco(),
            versaoDoArquivo(arquivos[comandos[k].a].arquivo),
            fatos[k].funcao,
          ),
    doLoteAntes,
    recriadaDepois: (nome, k) =>
      fatos.some((f, j) => j > k && f.funcao?.nome === nome),
    rlsDepois: (k) => {
      const nome = fatos[k].tabela?.nome ?? null;
      return nome !== null && depoisNoArquivo(k).some((f) => f.rls === nome);
    },
    revogadaDepois: (k) => {
      const { nome, args } = fatos[k].funcao;
      if (nome === null) return false;
      const de = new Set();
      for (const f of depoisNoArquivo(k)) {
        const r = f.privilegio;
        if (r?.verbo !== "REVOKE" || r.todos || r.opcao) continue;
        if (!["FUNCTION", "ROUTINE"].includes(r.tipo)) continue;
        if (!/^(?:ALL(?: PRIVILEGES)?|EXECUTE) ?$/.test(r.privs)) continue;
        if (!r.objetos.some((o) => o.nome === nome && confere(args, o.args)))
          continue;
        for (const p of r.papeis) de.add(p);
      }
      return de.has("PUBLIC") && de.has("ANON");
    },
    searchPaths: (k) =>
      listasDeSearchPath(
        arquivos[comandos[k].a],
        comandos[k].ini,
        comandos[k].fim,
      ),
    esquemasAntes: (k) =>
      new Set(
        fatos
          .slice(0, k)
          .filter((f) => f.esquemaNovo)
          .map((f) => f.esquemaNovo.toLowerCase()),
      ),
  };
}

/**
 * `textos` = [{ arquivo, sql }] (os arquivos de migration do lote, na ordem).
 * Devolve { ok, achados: [{ arquivo, termo, linha }] }, na ordem do texto.
 * Achado repetido (mesmo arquivo, termo e linha) sai uma vez; comando que já
 * caiu num termo do D-2 não sai de novo pela lista do que pode passar.
 * `lerMigrationsDoDisco()` → [{ arquivo, sql }] das migrations do repositório
 * (padrão: supabase/migrations): só é chamado se uma SECURITY DEFINER de
 * CREATE OR REPLACE sem REVOKE depois perguntar se a assinatura já existia.
 */
export function travaDeTextoDoLote(
  textos,
  { lerMigrationsDoDisco = migrationsNoDisco } = {},
) {
  const arquivos = (textos ?? []).map(({ arquivo, sql }) => {
    const original = String(sql ?? "");
    return { arquivo, original, ...normalizarSqlDaTrava(original) };
  });
  // todos os comandos do lote, em ordem (DROP FUNCTION olha os de depois)
  const comandos = [];
  for (const [a, f] of arquivos.entries())
    if (f.texto !== undefined)
      for (const c of comandosDoTexto(f.texto)) comandos.push({ a, ...c });
  const lote = regrasDoLote(arquivos, comandos, lerMigrationsDoDisco);

  const achados = [];
  const vistos = new Set();
  for (const [a, f] of arquivos.entries()) {
    const doArquivo = [];
    const anotar = (i, termo) => {
      const linha = f.original.slice(0, i).split("\n").length;
      const chave = `${f.arquivo}\n${termo}\n${linha}`;
      if (vistos.has(chave)) return;
      vistos.add(chave);
      doArquivo.push({ i, achado: { arquivo: f.arquivo, termo, linha } });
    };
    if (f.erro) {
      anotar(f.i, f.erro);
      achados.push(...doArquivo.map((x) => x.achado));
      continue;
    }
    const porTermo = [];
    for (const [termo, re] of TERMOS_DA_TRAVA) {
      for (const m of f.texto.matchAll(re)) {
        // o grupo 1 (quando existe) é o começo do ALTER TABLE: o achado é a
        // palavra depois dele, e a linha é a dela
        const i = m.index + (m[1]?.length ?? 0);
        porTermo.push(i);
        anotar(i, termo);
      }
    }
    for (const [k, c] of comandos.entries()) {
      if (c.a !== a) continue;
      if (porTermo.some((i) => i >= c.ini && i < c.fim)) continue;
      const motivo = motivoDaRecusa(c.cmd, k, lote);
      if (motivo) anotar(c.ini, motivo);
    }
    doArquivo.sort((x, y) => x.i - y.i);
    achados.push(...doArquivo.map((x) => x.achado));
  }
  return { ok: achados.length === 0, achados };
}
/* eslint-enable security/detect-unsafe-regex, security/detect-non-literal-regexp */

/** O lote pode ir ao banco sem um humano disparar? Só com `aplicarSozinho: true`. */
export const loteAplicaSozinho = (lote) =>
  lote?.aplicarSozinho === true && lote?.nuncaAplicar !== true;

/** O ref do canal canário (recebe a release primeiro e sozinho), ou null. */
export const canarioDosCanais = (c) =>
  Object.entries(c?.canais ?? {}).find(([, x]) => x?.canario === true)?.[0] ??
  null;

/** Os arquivos `<versao>_*.sql` de supabase/migrations: [{ arquivo, sql }]. */
function sqlDaVersaoNoDisco(versao) {
  if (!/^\d{13,14}$/.test(String(versao)))
    throw new Error(`canais-de-backend.json: versão inválida ${versao}`);
  const pasta = path.join(RAIZ, "supabase", "migrations");
  return readdirSync(pasta)
    .filter((n) => RE_MIGRATION.exec(n)?.[1] === versao)
    .map((arquivo) => ({
      arquivo,
      sql: readFileSync(path.join(pasta, arquivo), "utf8"),
    }));
}

/** Todas as migrations `<versao>_*.sql` de supabase/migrations: [{ arquivo, sql }]. */
function migrationsNoDisco() {
  const pasta = path.join(RAIZ, "supabase", "migrations");
  return readdirSync(pasta)
    .filter((n) => RE_MIGRATION.test(n))
    .sort()
    .map((arquivo) => ({
      arquivo,
      sql: readFileSync(path.join(pasta, arquivo), "utf8"),
    }));
}

/**
 * Lê e valida canais-de-backend.json. `lerSqlDaVersao(versao)` → [{ arquivo,
 * sql }] só é chamado para lote marcado `aplicarSozinho` (padrão: o disco);
 * `lerMigrationsDoDisco` vai para a trava de texto (travaDeTextoDoLote).
 */
export function lerCanais(
  caminho = path.join(AQUI, "canais-de-backend.json"),
  {
    lerSqlDaVersao = sqlDaVersaoNoDisco,
    lerMigrationsDoDisco = migrationsNoDisco,
  } = {},
) {
  const c = JSON.parse(readFileSync(caminho, "utf8"));
  for (const ref of Object.keys(c.canais ?? {})) {
    if (!RE_REF.test(ref))
      throw new Error(`canais-de-backend.json: ref inválido ${ref}`);
  }
  const canarios = [];
  for (const [ref, canal] of Object.entries(c.canais ?? {})) {
    if (ehLojaDeTeste({ ref }))
      throw new Error(
        `canais-de-backend.json: o canal ${ref} (${canal?.nome}) é de uma loja de teste (Almeida, Brand Meliz, Space): elas saíram do caminho de atualização em 16/10/2026 e não entram em nada automático`,
      );
    if (canal?.canario !== undefined && typeof canal.canario !== "boolean")
      throw new Error(
        `canais-de-backend.json: canario do canal ${ref} precisa ser booleano`,
      );
    if (canal?.canario === true) canarios.push(ref);
  }
  if (canarios.length > 1)
    throw new Error(
      `canais-de-backend.json: mais de um canário (${canarios.join(", ")}): a release vai primeiro para um canário só`,
    );
  for (const p of c.provasDeObjetos ?? []) {
    for (const consulta of [
      p.consulta,
      p.ausenciaConfirmadaPor,
      ...(p.conferenciasAntesDoApply ?? []),
    ]) {
      if (consulta !== undefined && !RE_CONSULTA.test(consulta ?? ""))
        throw new Error(
          `canais-de-backend.json: consulta inválida ${consulta}`,
        );
    }
    if (p.consulta === undefined)
      throw new Error("canais-de-backend.json: lote sem consulta de prova");
    if (p.backfillLedger !== undefined && !/^\d+-\d+$/.test(p.backfillLedger))
      throw new Error(
        `canais-de-backend.json: backfillLedger inválido ${p.backfillLedger}`,
      );
    if (p.nuncaAplicar !== undefined && typeof p.nuncaAplicar !== "boolean")
      throw new Error(
        `canais-de-backend.json: nuncaAplicar do lote ${p.consulta} precisa ser booleano`,
      );
    // Lote que NUNCA se aplica não carrega o caminho que leva ao apply: a
    // consulta de ausência e as conferências de antes do apply não têm o que
    // fazer ali, e declará-las seria deixar a porta entreaberta.
    if (
      p.nuncaAplicar === true &&
      (p.ausenciaConfirmadaPor !== undefined ||
        (p.conferenciasAntesDoApply ?? []).length > 0)
    )
      throw new Error(
        `canais-de-backend.json: o lote ${p.consulta} é nuncaAplicar e não pode declarar ausenciaConfirmadaPor nem conferenciasAntesDoApply`,
      );
    // D-2: a marca de apply automático é por lote, padrão false, nunca junto
    // de nuncaAplicar, e a trava de texto recusa a MARCA (o arquivo não
    // carrega) quando o SQL do lote apaga ou reescreve dado.
    if (p.aplicarSozinho !== undefined) {
      if (typeof p.aplicarSozinho !== "boolean")
        throw new Error(
          `canais-de-backend.json: aplicarSozinho do lote ${p.consulta} precisa ser booleano`,
        );
      if (p.aplicarSozinho && p.nuncaAplicar === true)
        throw new Error(
          `canais-de-backend.json: o lote ${p.consulta} é nuncaAplicar e não pode ser aplicarSozinho`,
        );
    }
    if (p.aplicarSozinho === true) {
      if (!Array.isArray(p.versoes) || p.versoes.length === 0)
        throw new Error(
          `canais-de-backend.json: o lote ${p.consulta} é aplicarSozinho e não lista versões`,
        );
      const textos = [];
      for (const versao of p.versoes) {
        const achados = lerSqlDaVersao(versao);
        if (!Array.isArray(achados) || achados.length === 0)
          throw new Error(
            `canais-de-backend.json: o lote ${p.consulta} é aplicarSozinho e a versão ${versao} está sem arquivo de migration`,
          );
        if (achados.length > 1)
          throw new Error(
            `canais-de-backend.json: o lote ${p.consulta} é aplicarSozinho e a versão ${versao} tem mais de um arquivo de migration`,
          );
        textos.push(...achados);
      }
      const t = travaDeTextoDoLote(textos, { lerMigrationsDoDisco });
      if (!t.ok)
        throw new Error(
          `canais-de-backend.json: o lote ${p.consulta} está marcado aplicarSozinho, mas a trava de texto recusa: ${t.achados.map((a) => `${a.arquivo} linha ${a.linha} (${a.termo})`).join("; ")}. Tire a marca: esse lote se aplica à mão`,
        );
    }
    if (p.soNosRefs !== undefined) {
      if (!Array.isArray(p.soNosRefs) || p.soNosRefs.length === 0)
        throw new Error(
          `canais-de-backend.json: soNosRefs do lote ${p.consulta} precisa ser uma lista não vazia`,
        );
      for (const ref of p.soNosRefs) {
        if (!RE_REF.test(ref) || !Object.hasOwn(c.canais ?? {}, ref))
          throw new Error(
            `canais-de-backend.json: soNosRefs do lote ${p.consulta} cita um ref que não é um canal: ${ref}`,
          );
      }
    }
  }
  return c;
}

/** Texto seguro numa célula de tabela markdown (o título de loja tem "|"). */
const celula = (texto) =>
  String(texto ?? "")
    .replaceAll("|", "\\|")
    .replace(/\r?\n/g, " ");

const normalizar = (texto) =>
  texto === null || texto === undefined
    ? null
    : String(texto).replace(/\r\n/g, "\n");

// ------------------------------------------------------------------ etapa 1

/**
 * Confere o deployment candidato. Devolve { ok, deployment, problemas[] }.
 * `exigirReserva` (a reserva da caderneta configurada em politica.json): o
 * "/" do candidato também tem de dizer `x-ikcous-reserva: ligada`.
 */
export async function conferirCandidato({
  sha,
  deploymentId,
  politica,
  vercelApi,
  fetchImpl,
  exigirReserva = false,
}) {
  const problemas = [];
  let d;
  try {
    const bruto = await vercelApi(
      `/v13/deployments/${encodeURIComponent(deploymentId)}?teamId=${encodeURIComponent(politica.projetoVercel.time)}`,
    );
    // SÓ estes campos saem daqui (o JSON do deployment tem configuração).
    d = {
      id: bruto?.id ?? null,
      url: bruto?.url ?? null,
      target: bruto?.target ?? null,
      readyState: bruto?.readyState ?? null,
      projectId: bruto?.projectId ?? null,
    };
  } catch (e) {
    return {
      ok: false,
      deployment: null,
      problemas: [`deployment ${deploymentId} não lido: ${e.message}`],
    };
  }
  if (d.id !== deploymentId)
    problemas.push(`a Vercel devolveu outro deployment (${d.id})`);
  if (d.projectId !== politica.projetoVercel.id)
    problemas.push(`deployment de outro projeto (${d.projectId})`);
  if (d.target !== "production")
    problemas.push(
      `deployment não é de produção (target=${d.target}); use vercel --prod --skip-domain`,
    );
  if (d.readyState !== "READY")
    problemas.push(`deployment não está READY (${d.readyState})`);
  if (typeof d.url !== "string" || !/^[a-z0-9.-]+\.vercel\.app$/.test(d.url)) {
    problemas.push("deployment sem URL própria .vercel.app");
  } else {
    try {
      const res = await fetchImpl(
        `https://${d.url}/version.json?t=${Date.now()}`,
        {
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(15000),
        },
      );
      if (res.status !== 200)
        problemas.push(
          `version.json do candidato respondeu HTTP ${res.status}`,
        );
      else {
        const v = validarVersao(await res.text());
        const contrato = v.erro ? [v.erro] : problemasDoContrato(v.versao);
        if (contrato.length)
          problemas.push(
            `version.json do candidato fora do contrato: ${contrato.join("; ")}`,
          );
        else if (v.versao.codeSha !== sha)
          problemas.push(
            `candidato serve codeSha ${v.versao.codeSha}, release é ${sha}`,
          );
        else d.codeVersion = v.versao.codeVersion;
      }
    } catch (e) {
      problemas.push(`version.json do candidato não lido: ${e.message}`);
    }
    // O middleware (porteiro) carrega na borda do candidato? Um GET "/" como o
    // do navegador na 1a abertura tem de voltar com `x-ikcous-porteiro`
    // (qualquer valor: o endereço do candidato nao e uma loja). Sem o
    // cabecalho o middleware nao rodou -- e uma release com o porteiro
    // quebrado derrubaria TODAS as lojas depois da promocao.
    // O selo sozinho nao basta: o 503 `banco-indisponivel` tambem o traz. A
    // caderneta da frota tem de ter RESPONDIDO ao candidato -- `miss` (o
    // endereco do candidato nao e loja, o caso normal) ou `hit`. `erro`
    // (caderneta fora do ar, chave errada), `ausente` (variaveis
    // IKCOUS_FROTA_* faltando) ou sem o cabecalho: promover este deploy
    // derrubaria todas as lojas, que nascem sem ficha no deploy novo.
    try {
      const res = await fetchImpl(`https://${d.url}/?t=${Date.now()}`, {
        cache: "no-store",
        redirect: "manual",
        headers: CABECALHOS_DE_PRIMEIRA_ABERTURA,
        signal: AbortSignal.timeout(15000),
      });
      await res.text();
      const porteiro = res.headers.get("x-ikcous-porteiro");
      const caderneta = res.headers.get("x-ikcous-caderneta");
      const reserva = res.headers.get("x-ikcous-reserva");
      if (!porteiro)
        problemas.push(
          `candidato respondeu a "/" (HTTP ${res.status}) sem x-ikcous-porteiro: o middleware (porteiro) não carregou na borda`,
        );
      else if (caderneta !== "miss" && caderneta !== "hit")
        problemas.push(
          `candidato respondeu a "/" (HTTP ${res.status}, x-ikcous-porteiro ${celula(porteiro)}) ${caderneta === null ? "sem x-ikcous-caderneta" : `com x-ikcous-caderneta=${celula(caderneta)}`}, esperado miss ou hit: a caderneta da frota não respondeu ao candidato (variáveis IKCOUS_FROTA_* erradas ou faltando, ou o banco da caderneta fora do ar); promover este deploy derrubaria todas as lojas`,
        );
      // Reserva configurada: o "não achei" do porteiro diz se o deploy novo
      // enxerga a Global Config (`ligada`). Sem o cabeçalho, ou com outro
      // valor, as lojas ficariam sem a reserva quando a caderneta cair.
      else if (exigirReserva && reserva !== "ligada")
        problemas.push(
          `candidato respondeu a "/" (HTTP ${res.status}, x-ikcous-caderneta ${celula(caderneta)}) ${reserva === null ? "sem x-ikcous-reserva" : `com x-ikcous-reserva=${celula(reserva)}`}, esperado ligada: o deploy novo não enxerga a reserva da caderneta (variável GLOBAL_CONFIG ausente neste deploy, ou a Global Config não conectada em Production); promover este deploy deixaria as lojas sem a reserva se a caderneta cair`,
        );
    } catch (e) {
      problemas.push(`"/" do candidato não lida: ${e.message}`);
    }
  }
  return { ok: problemas.length === 0, deployment: d, problemas };
}

/**
 * A lojista precisa saber o que mudou antes de receber a atualização. Lemos
 * só o arquivo versionado no SHA: uma nota local ainda sem commit não pode
 * liberar a publicação, e o ensaio não cria nem corrige notas por conta própria.
 */
function conferirNotasDaVersao(versao, sha, lerArquivoNoSha) {
  const arquivo = "src/novidades/notas-das-versoes.json";
  const resultado = {
    ok: true,
    versao: versao ?? null,
    arquivo,
    problemas: [],
  };
  const exemplo = JSON.stringify({
    [versao ?? "x.y.z"]: {
      titulo: "Atualização do app",
      novidades: [],
      correcoes: ["Correções de estabilidade."],
      melhorias: [],
    },
  });
  const bloquear = (motivo) => ({
    ...resultado,
    ok: false,
    problemas: [
      `Nota da versão ${versao ?? "não identificada"} em ${arquivo}: ${motivo}. Exemplo mínimo aceito: ${exemplo}`,
    ],
  });
  // codeVersion já passou pelo contrato do candidato: é o núcleo x.y.z,
  // sem os sufixos de SHA e identidade da versão completa do build.
  if (!versao)
    return bloquear("a versão não pôde ser identificada no candidato validado");
  let fonte;
  try {
    fonte = lerArquivoNoSha(sha, arquivo);
  } catch {
    return bloquear("arquivo não pôde ser lido no SHA da release");
  }
  if (fonte === null || fonte === undefined)
    return bloquear("arquivo ausente ou não pôde ser lido no SHA da release");
  let notas;
  try {
    notas = JSON.parse(fonte);
  } catch {
    return bloquear("JSON inválido");
  }
  if (!notas || typeof notas !== "object" || Array.isArray(notas))
    return bloquear("o JSON precisa ser um objeto com as notas por versão");
  if (!Object.hasOwn(notas, versao))
    return bloquear("entrada ausente para esta versão");
  const nota = notas[versao];
  if (!nota || typeof nota !== "object" || Array.isArray(nota))
    return bloquear("a entrada da versão precisa ser um objeto");
  const textoPreenchido = (texto) =>
    typeof texto === "string" && texto.trim().length > 0;
  if (!textoPreenchido(nota.titulo))
    return bloquear("falta titulo com texto não vazio");
  let itens = 0;
  for (const campo of ["novidades", "correcoes", "melhorias"]) {
    if (!Array.isArray(nota[campo]) || !nota[campo].every(textoPreenchido))
      return bloquear(`${campo} precisa ser uma lista de textos não vazios`);
    itens += nota[campo].length;
  }
  if (!itens)
    return bloquear(
      "falta ao menos um item em novidades, correcoes ou melhorias",
    );
  return resultado;
}

// ------------------------------------------------------------------ etapa 2

/**
 * Agrupa o inventário em lojas pelo ref Supabase da ficha servida pelo
 * porteiro. Endereço esperado sem loja (manutenção/redirecionamento) fica fora.
 * Loja fora do ar por decisão (contrato provado por `lojaForaDoAr`) vai para
 * `foraDoAr` [{ref, estado, dominios}] e não para `lojas`. Endereço com o banco
 * da loja fora do ar (503 banco-indisponivel do porteiro, `bancoIndisponivel`)
 * vai para `bancoFora` [dominio]: o 503 não diz de qual loja ele é, e quem
 * publica o BLOQUEIA com o motivo certo. Endereço que não é esperado e não tem
 * ficha de loja legível é problema, e a mesma loja ativa num endereço e fora do
 * ar em outro (ou com dois estados) também.
 */
export function lojasDoInventario(inventario, politica) {
  const esperados = new Set(politica.enderecosEsperados.map((e) => e.dominio));
  const lojas = new Map();
  const paradas = new Map();
  const bancoFora = [];
  // ref -> chave publicável que a ficha serve a todo visitante (só para a sonda
  // direta ao banco depois do promote). Fora de `lojas` de propósito: `lojas`
  // vai para o relatório e para o --json, e a chave não sai em nenhum dos dois.
  const chavesPorRef = new Map();
  const problemas = [];
  if (!inventario.vercel?.ok)
    problemas.push(
      `lista oficial de aliases da Vercel não lida: ${inventario.vercel?.erro ?? "sem --vercel"}`,
    );
  if (!inventario.completo)
    problemas.push(
      `inventário PARCIAL: ${inventario.motivoParcial ?? "motivo não informado"}`,
    );
  for (const sonda of inventario.sondas) {
    if (esperados.has(sonda.dominio)) continue;
    const f = sonda.ficha;
    const fora = lojaForaDoAr(sonda);
    if (fora) {
      if (!paradas.has(fora.ref))
        paradas.set(fora.ref, {
          ref: fora.ref,
          estados: new Set(),
          dominios: [],
        });
      const parada = paradas.get(fora.ref);
      parada.estados.add(fora.estado);
      parada.dominios.push(sonda.dominio);
      continue;
    }
    if (bancoIndisponivel(sonda)) {
      bancoFora.push(sonda.dominio);
      continue;
    }
    const ref = refDaLojaSondada(f);
    if (ref === null) {
      problemas.push(
        `${sonda.dominio}: não é loja legível (status ${f?.status ?? "-"}, caderneta ${f?.caderneta ?? "-"}, refs ${(f?.refs ?? []).join(",") || "-"}${f?.estavel === false ? ", amostras divergentes" : ""})`,
      );
      continue;
    }
    if (!lojas.has(ref))
      lojas.set(ref, {
        ref,
        titulos: new Set(),
        dominios: [],
        shasServidos: new Set(),
      });
    const loja = lojas.get(ref);
    loja.dominios.push(sonda.dominio);
    if (typeof sonda.chavePublica === "string" && !chavesPorRef.has(ref))
      chavesPorRef.set(ref, sonda.chavePublica);
    if (f.titulo) loja.titulos.add(f.titulo);
    if (sonda.versao?.codeSha) loja.shasServidos.add(sonda.versao.codeSha);
  }
  for (const p of paradas.values()) {
    p.dominios.sort();
    if (p.estados.size > 1)
      problemas.push(
        `a loja ${p.ref} responde ${[...p.estados].sort().join(" e ")} em endereços diferentes (${p.dominios.join(", ")}): repetir a conferência; persistindo, conferir frota_lojas.estado`,
      );
    if (lojas.has(p.ref))
      problemas.push(
        `a loja ${p.ref} está ativa em ${lojas.get(p.ref).dominios.sort().join(", ")} e ${[...p.estados].join("/")} em ${p.dominios.join(", ")}: repetir a conferência; persistindo, conferir frota_lojas.estado`,
      );
  }
  return {
    lojas: [...lojas.values()].map((l) => ({
      ref: l.ref,
      titulo: [...l.titulos].join(" / "),
      dominios: l.dominios.sort(),
      shasServidos: [...l.shasServidos],
    })),
    foraDoAr: [...paradas.values()]
      .filter((p) => p.estados.size === 1 && !lojas.has(p.ref))
      .map((p) => ({
        ref: p.ref,
        estado: [...p.estados][0],
        dominios: p.dominios,
      })),
    bancoFora: bancoFora.sort(),
    chavesPorRef,
    problemas,
  };
}

/** HTTP que o gateway do Supabase devolve para projeto PAUSADO (medido em 26/11/2026). */
export const HTTP_PROJETO_PAUSADO = 540;
const RE_URL_DO_BANCO = /^https:\/\/[a-z]{20}\.supabase\.co$/;

/**
 * Pergunta ao banco da loja, DIRETO (sem o porteiro), se ele está no ar: GET
 * `<supabaseUrl>/rest/v1/v_store_config?select=dominio_publico&id=eq.1` com a
 * chave publicável (a mesma que a ficha serve a todo visitante; só leitura).
 * Devolve { estado, detalhe }:
 *  - "fora": erro de rede/tempo esgotado ou HTTP 5xx — 540 (projeto pausado) e
 *    503 inclusive — também na nova tentativa (no máximo 1);
 *  - "no-ar": qualquer outra resposta (200, 4xx): o banco respondeu;
 *  - "nao-rodou": sem supabaseUrl https://<ref>.supabase.co ou sem chave.
 * O `detalhe` nunca leva a chave nem a mensagem do erro (só o status ou o tipo).
 * Chave nova (sb_publishable_...) vai só em apikey; a anon antiga (JWT), também
 * em Authorization, como em conferir-frota.mjs (lerTituloNoBanco).
 */
export async function sondarBancoDaLoja(
  supabaseUrl,
  chave,
  { fetchImpl = fetch, timeoutMs = 5000, novasTentativas = 1 } = {},
) {
  if (
    typeof supabaseUrl !== "string" ||
    !RE_URL_DO_BANCO.test(supabaseUrl) ||
    typeof chave !== "string" ||
    !chave
  )
    return {
      estado: "nao-rodou",
      detalhe:
        "sem o endereço do banco ou sem a chave publicável na ficha de antes do promote",
    };
  const url = `${supabaseUrl}/rest/v1/v_store_config?select=dominio_publico&id=eq.1`;
  const headers = { apikey: chave, accept: "application/json" };
  if (!chave.startsWith("sb_publishable_"))
    headers.authorization = `Bearer ${chave}`;
  let ultimo = null;
  for (let n = 0; n <= Math.min(1, Math.max(0, novasTentativas)); n++) {
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.text().catch(() => "");
      if (res.status < 500 || res.status > 599)
        return { estado: "no-ar", detalhe: `HTTP ${res.status}` };
      ultimo = {
        estado: "fora",
        detalhe:
          res.status === HTTP_PROJETO_PAUSADO
            ? `HTTP ${res.status} (projeto pausado)`
            : `HTTP ${res.status}`,
      };
    } catch (e) {
      ultimo = {
        estado: "fora",
        detalhe:
          e?.name === "TimeoutError" || e?.name === "AbortError"
            ? "tempo esgotado"
            : "erro de rede",
      };
    }
  }
  return ultimo;
}

/**
 * Depois do promote, para cada endereço com 503 banco-indisponivel, a sonda
 * DIRETA ao banco da loja dele (a loja e a chave vêm do inventário de ANTES do
 * promote; uma sonda por banco). Devolve [{ dominio, loja, ref, estado, detalhe }].
 * Endereço sem loja conhecida antes, ou sem a dependência, = "nao-rodou".
 */
export async function provarBancosFora(
  bancoFora,
  lojasAntes,
  chavesPorRef,
  sondarBanco,
) {
  const porRef = new Map();
  const provas = [];
  for (const dominio of bancoFora) {
    const loja = lojasAntes.find((l) => l.dominios.includes(dominio)) ?? null;
    if (!loja || typeof sondarBanco !== "function") {
      provas.push({
        dominio,
        loja: loja?.titulo ?? null,
        ref: loja?.ref ?? null,
        estado: "nao-rodou",
        detalhe: loja
          ? "a sonda do banco não está disponível"
          : "o endereço não era de nenhuma loja antes do promote",
      });
      continue;
    }
    if (!porRef.has(loja.ref))
      porRef.set(
        loja.ref,
        Promise.resolve()
          .then(() =>
            sondarBanco(
              `https://${loja.ref}.supabase.co`,
              chavesPorRef?.get(loja.ref) ?? null,
            ),
          )
          .catch(() => ({
            estado: "nao-rodou",
            detalhe: "a sonda do banco falhou ao rodar",
          })),
      );
    const r = await porRef.get(loja.ref);
    provas.push({
      dominio,
      loja: loja.titulo || loja.ref,
      ref: loja.ref,
      estado: r?.estado ?? "nao-rodou",
      detalhe: String(r?.detalhe ?? "sem resposta da sonda"),
    });
  }
  return provas;
}

const RE_URL_DO_DEPLOYMENT = /^[a-z0-9.-]+\.vercel\.app$/;

/**
 * Pergunta à caderneta central se ela responde, DEPOIS do promote, pelo
 * endereço próprio do deployment promovido (`<url>.vercel.app`, que não é
 * loja): GET "/" como a 1a abertura, e o porteiro diz em `x-ikcous-caderneta`
 * o que a caderneta respondeu. É o caminho `miss` que `conferirCandidato` já
 * provou ANTES do promote, com o mesmo código e as mesmas variáveis
 * IKCOUS_FROTA_* deste deployment (a sonda não precisa saber onde a caderneta
 * mora nem a chave dela). Devolve { estado, detalhe }:
 *  - "no-ar": miss ou hit em alguma tentativa — a caderneta respondeu;
 *  - "fora": `erro` em TODAS as tentativas (1 + no máximo 1 nova);
 *  - "nao-rodou": endereço fora de `<x>.vercel.app`, rede, resposta sem
 *    `x-ikcous-porteiro` ou qualquer outro valor (ausente, reserva): o que não
 *    prova a caderneta fora. O `detalhe` nunca leva a mensagem do erro.
 */
export async function sondarCadernetaDoDeployment(
  url,
  { fetchImpl = fetch, timeoutMs = 15000, novasTentativas = 1 } = {},
) {
  if (typeof url !== "string" || !RE_URL_DO_DEPLOYMENT.test(url))
    return {
      estado: "nao-rodou",
      detalhe: "sem o endereço próprio (.vercel.app) do deployment promovido",
    };
  let ultimo = null;
  let todasErro = true;
  for (let n = 0; n <= Math.min(1, Math.max(0, novasTentativas)); n++) {
    try {
      const res = await fetchImpl(`https://${url}/?t=${Date.now()}`, {
        cache: "no-store",
        redirect: "manual",
        headers: CABECALHOS_DE_PRIMEIRA_ABERTURA,
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.text().catch(() => "");
      const porteiro = res.headers.get("x-ikcous-porteiro");
      const caderneta = res.headers.get("x-ikcous-caderneta");
      if (porteiro && (caderneta === "miss" || caderneta === "hit"))
        return {
          estado: "no-ar",
          detalhe: `${url} respondeu HTTP ${res.status} com x-ikcous-caderneta: ${caderneta}`,
        };
      if (porteiro && caderneta === "erro") {
        ultimo = `${url} respondeu HTTP ${res.status} com x-ikcous-caderneta: erro`;
        continue;
      }
      todasErro = false;
      ultimo = porteiro
        ? `${url} respondeu HTTP ${res.status} com x-ikcous-caderneta: ${celula(caderneta ?? "(ausente)")}`
        : `${url} respondeu HTTP ${res.status} sem x-ikcous-porteiro`;
    } catch (e) {
      todasErro = false;
      ultimo = `${url} não respondeu (${e?.name === "TimeoutError" || e?.name === "AbortError" ? "tempo esgotado" : "erro de rede"})`;
    }
  }
  return { estado: todasErro ? "fora" : "nao-rodou", detalhe: ultimo };
}

/**
 * A prova de que a caderneta caiu, para a reserva depois do promote:
 * `sondar(url)` (a dependência `sondarCaderneta`) protegida — dependência
 * ausente, que lança ou que devolve algo fora do contrato = "nao-rodou", o
 * lado seguro (o rollback fica).
 */
export async function provarCadernetaFora(url, sondar) {
  if (typeof sondar !== "function")
    return {
      estado: "nao-rodou",
      detalhe: "a sonda da caderneta não está disponível",
    };
  try {
    const r = await sondar(url);
    if (r?.estado === "fora" || r?.estado === "no-ar")
      return { estado: r.estado, detalhe: String(r.detalhe ?? "") };
    return {
      estado: "nao-rodou",
      detalhe: String(r?.detalhe ?? "sem resposta da sonda"),
    };
  } catch {
    return {
      estado: "nao-rodou",
      detalhe: "a sonda da caderneta falhou ao rodar",
    };
  }
}

/**
 * O motivo (bloqueio ou aviso de quarentena) de UM endereço com o banco da
 * loja fora do ar, antes do promote (C7 Bloco B, B6).
 * - Padrão (`pulada` false, sem `motivoDaRecusa`): texto original, usado com
 *   exigência não vazia ou quarentena desligada.
 * - `pulada: true`: quarentena ligada + exigência vazia + loja comum validada.
 * - `motivoDaRecusa` (texto): quarentena ligada + exigência vazia, mas a loja
 *   não pôde ser pulada (protegida, domínio sem dono provado, SHA ≠ base, etc.).
 */
export function motivoDoBancoForaAntes(dominio, opcoes = {}) {
  const pulada = opcoes?.pulada === true;
  const motivoDaRecusa =
    typeof opcoes?.motivoDaRecusa === "string" && opcoes.motivoDaRecusa.trim()
      ? opcoes.motivoDaRecusa.trim()
      : null;
  if (pulada) {
    return `o banco da loja em ${dominio} está fora do ar (pausado pelo Supabase ou incidente): o porteiro respondeu 503 banco-indisponivel. Loja pulada nesta versão (quarentena ligada e a release não exige nada novo do banco nem das funções): quando o banco voltar, o site novo não pede nada que ela não tenha. Restaurar o projeto ("Restore project" no painel do Supabase; para loja OAuth, \`node scripts/frota/acordar-projeto.mjs\`) depois.`;
  }
  const regra = motivoDaRecusa
    ? `A loja NÃO é pulada (${motivoDaRecusa}).`
    : "A loja NÃO é pulada: ela voltaria com o front novo sobre o banco velho.";
  return `o banco da loja em ${dominio} está fora do ar (pausado pelo Supabase ou incidente): o porteiro respondeu 503 banco-indisponivel. ${regra} Saídas: (1) restaurar o projeto ("Restore project" no painel do Supabase; para loja OAuth, \`node scripts/frota/acordar-projeto.mjs\`) e rodar o ensaio de novo; (2) só se a loja NÃO for a IKCOUS nem a Savy, adormecê-la pela caderneta (\`node scripts/frota/estado-da-loja.mjs --adormecer ...\`, decisão do sócio) e rodar o ensaio de novo.`;
}

/**
 * Problemas de identidade/isolamento/canônico/estado ANTES do promote. Decide
 * por ACHADO, nunca pela `classe` resumida: antes do promote quase todo
 * endereço tem ENDERECO_ANTIGO, que é mais grave que CANONICO_INVALIDO,
 * BUILD_DIVERGENTE e ESTADO_INESPERADO na ordem de GRAVIDADE e os esconderia
 * (achado da revisão final, 06/10). Passam só:
 *   - ENDERECO_ANTIGO (o promote existe para isso);
 *   - ADORMECIDA/ENCERRADA (loja fora do ar por decisão, L8);
 *   - BANCO_INDISPONIVEL somente nos domínios explicitamente listados em
 *     `opcoes.aceitarBancoForaEm` (C7 Bloco B, B6: quarentena ligada, exigência
 *     vazia e loja comum identificada; qualquer outro achado no mesmo domínio
 *     continua bloqueando);
 *   - BUILD_DIVERGENTE de um endereço que NÃO serve o SHA da release — é o
 *     build velho que o promote substitui; no build da release, bloqueia.
 * Roteamento, ficha, isolamento, redirecionamento e estado esperado não mudam
 * com o promote: bloqueiam sempre.
 */
export function problemasAntesDoPromote(conferencia, sha, opcoes = {}) {
  const aceitarBancoForaEm = opcoes?.aceitarBancoForaEm ?? null;
  const permitidosBancoFora = new Set();
  if (aceitarBancoForaEm instanceof Set || Array.isArray(aceitarBancoForaEm)) {
    for (const d of aceitarBancoForaEm)
      if (typeof d === "string" && d) permitidosBancoFora.add(d);
  }
  const saida = [];
  for (const r of conferencia?.resultados ?? []) {
    const achados = Array.isArray(r.achados) ? r.achados : [];
    // "build velho" só com PROVA: um codeSha válido e diferente do da release.
    // Versão ausente ou ilegível não é velha por presunção — bloqueia.
    const codeSha = r.versao?.codeSha;
    const serveARelease = !(
      typeof codeSha === "string" &&
      RE_SHA.test(codeSha) &&
      codeSha !== sha
    );
    const aceitaBancoFora = permitidosBancoFora.has(r.dominio);
    const bloqueiam = achados.filter((a) => {
      const classe = a?.classe ?? r.classe;
      if (classe === "ENDERECO_ANTIGO") return false;
      // Loja fora do ar por decisão (L8): não recebe a release, não bloqueia.
      if (CLASSES_FORA_DO_AR.has(classe)) return false;
      // C7 Bloco B (B6): BANCO_INDISPONIVEL só passa no conjunto fechado de
      // domínios já provados como loja comum elegível à quarentena.
      if (classe === "BANCO_INDISPONIVEL" && aceitaBancoFora) return false;
      if (classe === "BUILD_DIVERGENTE" && !serveARelease) return false;
      return true;
    });
    if (
      !achados.length &&
      !CLASSES_ACEITAS_ANTES.has(r.classe) &&
      !(r.classe === "BANCO_INDISPONIVEL" && aceitaBancoFora)
    )
      bloqueiam.push({ classe: r.classe, motivo: "sem detalhe" });
    if (bloqueiam.length)
      saida.push(
        `${r.dominio}: ${bloqueiam.map((a) => `${a?.classe ?? r.classe} — ${a?.motivo ?? String(a)}`).join("; ")}`,
      );
  }
  return saida;
}

/**
 * Domínios conhecidos de uma loja antes do promote: tanto os sondados ativos
 * (`lojasAntes`) quanto os endereços com banco fora já pulados na quarentena
 * (`bancoForaAntes`, cada entrada `{ ref, dominios }` ou `{ ref, dominio }`).
 */
function dominiosAntesDaLoja(ref, lojasAntes, bancoForaAntes) {
  if (typeof ref !== "string" || !ref) return [];
  const dominios = [];
  if (Array.isArray(lojasAntes)) {
    for (const l of lojasAntes) {
      if (l?.ref !== ref || !Array.isArray(l.dominios)) continue;
      for (const d of l.dominios)
        if (typeof d === "string" && d) dominios.push(d);
    }
  }
  if (Array.isArray(bancoForaAntes)) {
    for (const b of bancoForaAntes) {
      if (b?.ref !== ref) continue;
      if (Array.isArray(b.dominios)) {
        for (const d of b.dominios)
          if (typeof d === "string" && d) dominios.push(d);
      } else if (typeof b.dominio === "string" && b.dominio) {
        dominios.push(b.dominio);
      }
    }
  }
  return dominios;
}

function donaDoDominioAntes(dominio, lojasAntes, bancoForaAntes) {
  if (typeof dominio !== "string" || !dominio) return null;
  if (Array.isArray(lojasAntes)) {
    const ativa = lojasAntes.find(
      (l) => Array.isArray(l?.dominios) && l.dominios.includes(dominio),
    );
    if (ativa && typeof ativa.ref === "string") return ativa;
  }
  if (Array.isArray(bancoForaAntes)) {
    const fora = bancoForaAntes.find(
      (b) =>
        (Array.isArray(b?.dominios) && b.dominios.includes(dominio)) ||
        b?.dominio === dominio,
    );
    if (fora && typeof fora.ref === "string") return fora;
  }
  return null;
}

/**
 * DEPOIS do promote: o ÚNICO problema da conferência é endereço cujo
 * version.json TROPEÇOU (rede, tempo esgotado, 5xx) em todas as novas
 * tentativas da sonda? Devolve esses endereços, em ordem, ou null quando há
 * QUALQUER outro problema ou quando a conferência não traz o que é preciso
 * para provar isso: na dúvida é FALHOU, nunca "incerto" no escuro. Decide por
 * ACHADO, nunca pela `classe` (INALCANCAVEL é mais grave que ENDERECO_ANTIGO e
 * esconderia a versão velha) e pela MARCA de tropeço que a sonda pôs no
 * achado (`tropecouEm`), nunca pelo texto do motivo. Viram FALHOU:
 * - resposta que contradiz (404, index.html no lugar do JSON): `classificar`
 *   também a põe em INALCANCAVEL, mas é release sem version.json ou vitrine
 *   servindo a SPA no caminho — errado, não "não sei";
 * - tropeço da página "/" (o isolamento — LOJA_TROCADA — daquele endereço não
 *   foi conferido) ou da sonda de redirecionamento (o canônico não foi);
 * - loja cadastrada que não foi sondada em NENHUM endereço;
 * - endereço sem resposta que a Vercel não diz apontar para `deploymentId`:
 *   sem version.json, essa é a única prova de que ele serve a release.
 */
export function soEnderecosSemResposta(pos, deploymentId) {
  const incerteza = incertezaDepoisDoPromote(pos, deploymentId);
  return incerteza && !incerteza.bancoFora.length
    ? incerteza.semResposta
    : null;
}

/**
 * DEPOIS do promote: o que reprova a conferência é SÓ "não sei", nunca "errado"?
 * Devolve { semResposta, bancoFora } (domínios, em ordem) ou null — e null é
 * FALHOU com o rollback. Cada endereço que reprova tem de apontar (Vercel) para
 * `deploymentId` e ter UMA destas espécies de achado, e nenhuma outra:
 *  - semResposta: só INALCANCAVEL marcado como tropeço do version.json (ver
 *    soEnderecosSemResposta);
 *  - bancoFora: só BANCO_INDISPONIVEL — o porteiro respondeu 503
 *    banco-indisponivel (o banco DA LOJA caiu: projeto pausado ou incidente).
 *    O version.json dele é o da release (senão haveria ENDERECO_ANTIGO), e uma
 *    página 503 sem marca nem ref não mostra loja de ninguém. Voltar a frota não
 *    traz o banco de volta.
 * Loja cadastrada que não apareceu só passa se, ANTES do promote (`lojasAntes`,
 * as lojas ativas do inventário, ou `bancoForaAntes`, as lojas já puladas por
 * banco fora na quarentena com exigência vazia — C7 B6), um endereço dela está
 * agora em `bancoFora`: o 503 não traz ref, e essa é a única prova de quem ele
 * é. Sem `lojasAntes` nem `bancoForaAntes`, loja sumida é FALHOU. Endereço que
 * sumiu do inventário é FALHOU.
 */
export function incertezaDepoisDoPromote(
  pos,
  deploymentId,
  lojasAntes = [],
  bancoForaAntes = [],
) {
  if (pos?.ok === true || !Array.isArray(pos?.resultados)) return null;
  if (typeof deploymentId !== "string" || !deploymentId) return null;
  if (pos.vercel?.ok !== true || pos.inventario?.completo !== true) return null;
  const cobertura = pos.cobertura;
  if (
    !Array.isArray(cobertura?.lojasNaoSondadas) ||
    !Array.isArray(cobertura?.dominiosNaoSondados) ||
    cobertura.dominiosNaoSondados.length
  )
    return null;
  const semResposta = new Set();
  const bancoFora = new Set();
  for (const r of pos.resultados) {
    if (CLASSES_SEM_FALHA.has(r?.classe)) continue;
    const achados = Array.isArray(r?.achados) ? r.achados : [];
    if (!achados.length || r.deploymentId !== deploymentId) return null;
    if (
      r.classe === "INALCANCAVEL" &&
      achados.every(
        (a) => a?.classe === "INALCANCAVEL" && a.tropecouEm === "version.json",
      )
    )
      semResposta.add(r.dominio);
    else if (
      r.classe === "BANCO_INDISPONIVEL" &&
      achados.every((a) => a?.classe === "BANCO_INDISPONIVEL")
    )
      bancoFora.add(r.dominio);
    else return null;
  }
  const antes = Array.isArray(lojasAntes) ? lojasAntes : [];
  const jaForaAntes = Array.isArray(bancoForaAntes) ? bancoForaAntes : [];
  for (const loja of cobertura.lojasNaoSondadas) {
    const dominiosDela = dominiosAntesDaLoja(loja?.ref, antes, jaForaAntes);
    if (!dominiosDela.some((d) => bancoFora.has(d))) return null;
  }
  if (!semResposta.size && !bancoFora.size) return null;
  return {
    semResposta: [...semResposta].sort(),
    bancoFora: [...bancoFora].sort(),
  };
}

/** Achados que, sozinhos, dizem "a caderneta e/ou o banco caiu", nunca "front errado". */
const CLASSES_SEM_ROLLBACK = new Set([
  "CADERNETA_NA_RESERVA",
  "BANCO_INDISPONIVEL",
]);

/**
 * DEPOIS do promote: o que reprova a conferência é SÓ a caderneta central na
 * reserva (CADERNETA_NA_RESERVA), com ou sem o banco da loja fora
 * (BANCO_INDISPONIVEL)? Devolve { naReserva, bancoFora } (domínios, em ordem)
 * ou null. É CANDIDATO a FALHOU (código 1) sem o rollback, e só isso: o
 * candidato `.vercel.app` não é loja e só exercitou o caminho `miss` do
 * porteiro novo (`conferirCandidato`), nunca o `hit`, então a reserva nas
 * lojas pode ser um porteiro novo que não lê o hit, com a caderneta no ar.
 * Quem chama ainda tem de provar a caderneta fora (`provarCadernetaFora`,
 * pelo endereço próprio do deployment promovido); respondendo ela, ou sem
 * prova, é o FALHOU com o rollback. Mesmas provas
 * de `incertezaDepoisDoPromote`: Vercel lida, inventário completo, cada
 * endereço que reprova aponta para `deploymentId` e só tem estes achados,
 * nenhum endereço sumiu, endereço na reserva COM página serve a ficha
 * (`ficha.refs`) exatamente da loja dona dele em `lojasAntes` (ou em
 * `bancoForaAntes` — C7 B6) (sem ficha, sem dona ou com outro ref = null: a
 * reserva abrindo a loja errada pede o rollback), e loja cadastrada que não
 * apareceu tinha, antes do promote, um endereço agora na reserva (com a página
 * dela) ou com o banco fora. Sem NENHUM endereço na reserva é null: só banco é
 * o INCERTO de antes. O banco fora daqui ainda tem de ser provado pela sonda
 * direta (quem chama), salvo os já pulados por banco fora antes do promote.
 */
export function cadernetaForaDepoisDoPromote(
  pos,
  deploymentId,
  lojasAntes = [],
  bancoForaAntes = [],
) {
  if (pos?.ok === true || !Array.isArray(pos?.resultados)) return null;
  if (typeof deploymentId !== "string" || !deploymentId) return null;
  if (pos.vercel?.ok !== true || pos.inventario?.completo !== true) return null;
  const cobertura = pos.cobertura;
  if (
    !Array.isArray(cobertura?.lojasNaoSondadas) ||
    !Array.isArray(cobertura?.dominiosNaoSondados) ||
    cobertura.dominiosNaoSondados.length
  )
    return null;
  const naReserva = new Set();
  const bancoFora = new Set();
  const antes = Array.isArray(lojasAntes) ? lojasAntes : [];
  const jaForaAntes = Array.isArray(bancoForaAntes) ? bancoForaAntes : [];
  for (const r of pos.resultados) {
    if (CLASSES_SEM_FALHA.has(r?.classe)) continue;
    const achados = Array.isArray(r?.achados) ? r.achados : [];
    if (!achados.length || r.deploymentId !== deploymentId) return null;
    if (!achados.every((a) => CLASSES_SEM_ROLLBACK.has(a?.classe))) return null;
    const reserva = achados.some((a) => a.classe === "CADERNETA_NA_RESERVA");
    const semBanco = achados.some((a) => a.classe === "BANCO_INDISPONIVEL");
    // Na reserva COM página (sem o banco fora), a página tem de ser da loja
    // DONA do endereço antes do promote: a reserva abrindo outra loja é
    // isolamento quebrado, e pode ser do front novo. Só o 503 do banco fora
    // não traz ref; esse passa pela sonda direta ao banco (quem chama).
    if (reserva && !semBanco) {
      const dona = donaDoDominioAntes(r.dominio, antes, jaForaAntes);
      const refs = r.ficha?.refs;
      if (
        typeof dona?.ref !== "string" ||
        !Array.isArray(refs) ||
        refs.length !== 1 ||
        refs[0] !== dona.ref
      )
        return null;
    }
    if (reserva) naReserva.add(r.dominio);
    if (semBanco) bancoFora.add(r.dominio);
  }
  if (!naReserva.size) return null;
  // Loja sumida: um endereço dela está agora na reserva (com a página DELA,
  // conferida acima) ou com o banco fora (503 sem ref).
  for (const loja of cobertura.lojasNaoSondadas) {
    const dominiosDela = dominiosAntesDaLoja(loja?.ref, antes, jaForaAntes);
    if (!dominiosDela.some((d) => naReserva.has(d) || bancoFora.has(d)))
      return null;
  }
  return {
    naReserva: [...naReserva].sort(),
    bancoFora: [...bancoFora].sort(),
  };
}

// ------------------------------------------------------------------ etapa 3: migrations
// (`migrationsDaRelease` vem de `./exigencia-da-release.mjs` e é re-exportada no topo.)

/**
 * Devolve as versões REMOTAS (ledger) da saída de `supabase migration list`.
 * O CLI 2.118 IGNORA `-o json` neste subcomando e imprime a tabela
 * `Local | Remote | Time (UTC)` (medido em 06/10/2026 contra a CAF); o JSON
 * fica aceito para quando o CLI passar a respeitá-lo. Formato desconhecido ou
 * ledger sem nenhuma versão remota LANÇA: ledger não lido nunca vira "nada falta".
 */
export function versoesAplicadas(saida) {
  const texto = String(saida);
  const ini = texto.indexOf("{");
  const fim = texto.lastIndexOf("}");
  let versoes;
  if (ini >= 0 && fim > ini) {
    const j = JSON.parse(texto.slice(ini, fim + 1));
    if (!Array.isArray(j.migrations))
      throw new Error("migration list sem o campo migrations");
    versoes = j.migrations
      .map((m) => String(m.remote ?? "").trim())
      .filter(Boolean);
  } else {
    const linhas = texto.split(/\r?\n/);
    const cab = linhas.findIndex((l) => /^\s*Local\s*\|\s*Remote\s*\|/.test(l));
    if (cab < 0)
      throw new Error(
        "migration list em formato desconhecido (nem JSON nem a tabela Local | Remote)",
      );
    versoes = [];
    for (const l of linhas.slice(cab + 1)) {
      const celulas = l.split("|");
      if (celulas.length < 3) continue;
      const remota = celulas[1].replaceAll("`", "").trim();
      if (/^\d{13,14}$/.test(remota)) versoes.push(remota);
    }
  }
  if (!versoes.length)
    throw new Error(
      "migration list sem nenhuma versão remota (ledger vazio ou não lido)",
    );
  return new Set(versoes);
}

/**
 * As consultas de ROL FECHADO (a mesma lista que `ROL_FECHADO_POR_CONSULTA` de
 * scripts/publicacao/conferir-banco.cjs; tests/ci_conferir_banco_test.ts prova
 * que as duas listas são iguais). Para elas o veredito só vale como evidência
 * com ` rol=ok`: a resposta foi EXATAMENTE o rol, sem faltar, repetir nem sobrar.
 */
export const CONSULTAS_DE_ROL_FECHADO = new Set([
  "9a-conferir-60-a-66-aplicado",
  "8e-conferir-92-a-202-aplicado",
  "8k-subtotal-divergente-ou-vazia-provada",
  "10a-conferir-cupons-desligados-aplicado",
  "10b-antes-cupons-desligados-gatilho-e-corpo",
  "11a-conferir-anular-venda-presencial-aplicado",
  "11b-antes-anular-venda-presencial-funcao-ausente",
  "12a-conferir-cupom-preso-aplicado",
  "12b-antes-cupom-preso-funcoes-ausentes",
  "14a-conferir-contador-duplicado-apagado",
  "14b-antes-contador-duplicado-coluna-presente-e-zerada",
  "15a-conferir-cupons-do-checkout-aplicado",
  "15b-antes-cupons-do-checkout-pecas-ausentes",
  "16a-conferir-pix-anulado-aplicado",
  "16b-antes-pix-anulado-foto-ausente",
  "17a-conferir-estoque-do-painel-aplicado",
  "17b-antes-estoque-do-painel-corpos-vigentes",
  "19a-conferir-politica-devolucao-aplicado",
  "19b-antes-politica-devolucao-grant-de-tabela",
  "20a-conferir-fotos-da-devolucao-aplicado",
  "20b-antes-fotos-da-devolucao-sem-delete",
  "21a-conferir-teto-de-email-aplicado",
  "21b-antes-teto-de-email-corpos-vigentes",
  "22a-conferir-portas-do-banco-aplicado",
  "22b-antes-portas-do-banco-estado-vigente",
  "23a-conferir-consulta-antiga-de-pedido-fechada",
  "23b-antes-consulta-antiga-de-pedido-aberta",
  "24a-conferir-avaliacoes-fechadas-ao-visitante",
  "24b-antes-avaliacoes-abertas-ao-visitante",
  "25a-conferir-media-de-avaliacoes-so-admin",
  "25b-antes-media-de-avaliacoes-sem-guarda",
  "26a-conferir-voto-util-so-em-avaliacao-publica",
  "26b-antes-voto-util-sem-guarda-de-status",
  "27a-conferir-avaliacao-nasce-sem-resposta-da-loja",
  "27b-antes-avaliacao-aceita-resposta-forjada",
  "30a-conferir-numeros-do-painel-aplicado",
  "30b-antes-numeros-do-painel-corpos-vigentes",
  "33a-conferir-grade-do-crm-aplicado",
  "33b-antes-grade-do-crm-corpo-vigente",
  "31a-conferir-endereco-da-compra-fica-no-pedido",
  "31b-antes-endereco-da-compra-so-no-ponteiro",
  "28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro",
  "28b-antes-reembolso-da-devolucao-avisa-liberado-na-conclusao",
  "29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes",
  "29b-antes-reemissao-do-reembolso-base-conhecida",
  "32a-conferir-busca-de-clientes-aplicado",
  "32b-antes-busca-de-clientes-corpos-vigentes",
  "34a-conferir-sino-da-retirada-aplicado",
  "34b-antes-sino-da-retirada-corpo-vigente",
  "35a-conferir-lucro-so-com-custo-aplicado",
  "35b-antes-lucro-so-com-custo-corpo-vigente",
  "36a-conferir-venda-repetida-do-balcao-aplicado",
  "36b-antes-venda-repetida-do-balcao-corpo-vigente",
  "37a-conferir-compra-de-zero-reais-nao-se-paga-pelo-app-aplicado",
  "37b-antes-compra-de-zero-reais-nao-se-paga-pelo-app-corpo-vigente",
  "38a-conferir-gestao-de-categorias-aplicado",
  "38b-antes-gestao-de-categorias-funcoes-ausentes",
  "39a-conferir-pedidos-de-privacidade-aplicado",
  "39b-antes-pedidos-de-privacidade-objetos-ausentes",
  "40a-conferir-identidade-legal-da-loja-aplicado",
  "40b-antes-identidade-legal-da-loja-base-vigente",
  "41a-conferir-pergunta-respondida-avisa-a-cliente-aplicado",
  "41b-antes-pergunta-respondida-corpos-vigentes",
  "43a-conferir-reembolso-em-duvida-aplicado",
  "43b-antes-reembolso-em-duvida-base-vigente",
  "45a-conferir-custo-do-dia-aplicado",
  "45b-antes-custo-do-dia-base-vigente",
  "46a-conferir-desfazer-recebimento-aplicado",
  "46b-antes-desfazer-recebimento-base-vigente",
  "47a-conferir-a-loja-escolhe-como-entrega-aplicado",
  "47b-antes-a-loja-escolhe-como-entrega-base-vigente",
  "48a-conferir-lucro-com-desconto-aplicado",
  "48b-antes-lucro-com-desconto-base-vigente",
  "49a-conferir-lancamento-idempotente-aplicado",
  "49b-antes-lancamento-idempotente-base-vigente",
  "50a-conferir-nota-interna-do-pedido-aplicado",
  "50b-antes-nota-interna-do-pedido-base-vigente",
  "51a-conferir-notes-do-pedido-fechada-aplicado",
  "51b-antes-notes-do-pedido-base-vigente",
  "52a-conferir-motivo-do-balcao-privado-aplicado",
  "52b-antes-motivo-do-balcao-base-vigente",
  "53a-conferir-faturamento-potencial-aplicado",
  "53b-antes-faturamento-potencial-base-vigente",
  "54a-conferir-lucro-do-estoque-aplicado",
  "54b-antes-lucro-do-estoque-base-vigente",
  "55a-conferir-intencao-do-caixa-aplicado",
  "55b-antes-intencao-do-caixa-base-vigente",
  "56a-conferir-motivo-da-recusa-do-cartao-aplicado",
  "56b-antes-motivo-da-recusa-do-cartao-base-vigente",
  "57a-conferir-pagamento-adiantado-e-estorno-aplicado",
  "57b-antes-pagamento-adiantado-e-estorno-base-vigente",
  "58a-conferir-total-do-balcao-aplicado",
  "58b-antes-total-do-balcao-base-vigente",
  "59a-conferir-online-sem-forma-aplicado",
  "59b-antes-online-sem-forma-base-vigente",
  "60a-conferir-estilo-card-frete-aplicado",
  "60b-antes-estilo-card-frete-base-vigente",
  "68a-conferir-avanco-status-esperado-aplicado",
  "68b-antes-avanco-status-esperado",
  "67a-conferir-reembolso-manual-reserva-aplicado",
  "67b-antes-reembolso-manual-reserva",
  "61a-conferir-icones-das-categorias-aplicado",
  "61b-antes-icones-das-categorias",
  "62a-conferir-mototaxi-aplicado",
  "62b-antes-mototaxi-ausente",
  "64a-conferir-politicas-de-perfil-e-endereco-aplicado",
  "64b-antes-politicas-de-perfil-e-endereco-is-admin",
  "65a-conferir-codigo-do-convidado-trava-a-linha-aplicado",
  "65b-antes-codigo-do-convidado-corpo-da-1217",
  "66a-conferir-rastreio-do-convidado-sem-nota-aplicado",
  "66b-antes-rastreio-do-convidado-corpo-da-1341",
  "74a-conferir-codigo-de-barras-entre-tabelas-aplicado",
  "74b-antes-codigo-de-barras-entre-tabelas-ausente",
  "63a-conferir-forma-do-icone-aplicado",
  "63b-antes-forma-do-icone-ausente",
  "80a-conferir-pedido-entregue-na-reconciliacao-aplicado",
  "80b-antes-pedido-entregue-na-reconciliacao-base-vigente",
  "81a-conferir-compra-online-trava-preco-e-chave-aplicado",
  "81b-antes-compra-online-trava-preco-e-chave-base-vigente",
  "82a-conferir-ex-admin-sem-acesso-nas-demais-tabelas",
  "82b-antes-ex-admin-nas-demais-tabelas",
  "83a-conferir-caixa-so-na-conta-da-loja-aplicado",
  "83b-antes-caixa-so-na-conta-da-loja-base-vigente",
  "84a-conferir-produto-com-grade-aplicado",
  "84b-antes-produto-com-grade-ausente",
  "85a-conferir-aviso-de-cancelados-antigos-aplicado",
  "85b-antes-aviso-de-cancelados-antigos-base-vigente",
  "86a-conferir-ex-admin-no-resto-do-painel-aplicado",
  "86b-antes-ex-admin-no-resto-do-painel-base-vigente",
  "87a-conferir-resultado-mostra-tarifa-juro-e-quebra-como-despesa-aplicado",
  "87b-antes-resultado-mostra-tarifa-juro-e-quebra-como-despesa-base-vigente",
  "88a-conferir-so-o-dono-define-cargo-aplicado",
  "88b-antes-so-o-dono-define-cargo-ausente",
  "89a-conferir-o-pedido-pelo-app-exige-conta-aplicado",
  "89b-antes-o-pedido-pelo-app-exige-conta-base-vigente",
  "90a-conferir-busca-do-painel-por-codigo-aplicado",
  "90b-antes-busca-do-painel-por-codigo-base-vigente",
  "91a-conferir-o-preco-do-produto-deixa-historico-aplicado",
  "91b-antes-o-preco-do-produto-deixa-historico-ausente",
  "92a-conferir-a-busca-de-pedido-pelo-numero-aplicado",
  "92b-antes-a-busca-de-pedido-pelo-numero-base-vigente",
  "95a-conferir-o-frete-tem-limite-de-cotacoes-aplicado",
  "95b-antes-o-frete-tem-limite-de-cotacoes-ausente",
  "96a-conferir-o-estoque-que-volta-tranca-na-mesma-ordem-aplicado",
  "96b-antes-o-estoque-que-volta-tranca-na-mesma-ordem-base-vigente",
  "97a-conferir-o-lucro-do-inicio-conta-o-mes-inteiro-aplicado",
  "97b-antes-o-lucro-do-inicio-conta-o-mes-inteiro-base-vigente",
  "98a-conferir-a-foto-da-devolucao-e-a-pergunta-tem-teto-aplicado",
  "98b-antes-a-foto-da-devolucao-e-a-pergunta-tem-teto-base-vigente",
  // 99 reservada para a migration de analytics_events, guardada no ramo fix-199-abuso-do-banco ate o dono aprovar.
  "100a-conferir-o-financeiro-descreve-a-venda-do-balcao-aplicado",
  "100b-antes-o-financeiro-descreve-a-venda-do-balcao-base-vigente",
  "101a-conferir-a-lista-de-clientes-nao-repete-ninguem-aplicado",
  "101b-antes-a-lista-de-clientes-nao-repete-ninguem-base-vigente",
  "102a-conferir-a-busca-do-crm-acha-o-numero-com-mais-55-aplicado",
  "102b-antes-a-busca-do-crm-acha-o-numero-com-mais-55-base-vigente",
  "103a-conferir-o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-aplicado",
  "103b-antes-o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-base-vigente",
  "104a-conferir-o-balcao-diz-inativo-para-a-variacao-desligada-aplicado",
  "104b-antes-o-balcao-diz-inativo-para-a-variacao-desligada-base-vigente",
  "106a-conferir-o-pedido-de-visitante-na-entrega-tem-freio-aplicado",
  "106b-antes-o-pedido-de-visitante-na-entrega-tem-freio-base-vigente",
  "107a-conferir-a-lista-de-recomendacoes-do-produto-tem-teto-aplicado",
  "107b-antes-a-lista-de-recomendacoes-do-produto-tem-teto-base-vigente",
  "108a-conferir-a-busca-de-devolucao-acha-o-numero-do-pedido-aplicado",
  "108b-antes-a-busca-de-devolucao-acha-o-numero-do-pedido-base-vigente",
  "109a-conferir-a-grade-antiga-nao-ressuscita-variacao-excluida-aplicado",
  "109b-antes-a-grade-antiga-nao-ressuscita-variacao-excluida-base-vigente",
  "110a-conferir-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-aplicado",
  "110b-antes-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-base-vigente",
  "111a-conferir-a-v23-recusa-o-pagamento-pelo-app-aplicado",
  "111b-antes-a-v23-recusa-o-pagamento-pelo-app-base-vigente",
  "112a-conferir-cada-conta-tem-no-maximo-10-aparelhos-com-aviso-aplicado",
  "112b-antes-cada-conta-tem-no-maximo-10-aparelhos-com-aviso-ausente",
  "113a-conferir-a-pergunta-nasce-com-a-data-de-agora-aplicado",
  "113b-antes-a-pergunta-nasce-com-a-data-de-agora-ausente",
  "114a-conferir-o-texto-da-avaliacao-tem-teto-no-banco-aplicado",
  "114b-antes-o-texto-da-avaliacao-tem-teto-no-banco-ausente",
  "115a-conferir-o-desconto-do-cupom-e-arredondado-ao-centavo-aplicado",
  "115b-antes-o-desconto-do-cupom-e-arredondado-ao-centavo-base-vigente",
  "116a-conferir-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-aplicado",
  "116b-antes-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-base-vigente",
  "117a-conferir-as-visitas-da-loja-contam-pelo-porteiro-aplicado",
  "117b-antes-as-visitas-da-loja-contam-pelo-porteiro-ausente",
  "118a-conferir-o-nome-do-perfil-tem-teto-no-banco-aplicado",
  "118b-antes-o-nome-do-perfil-tem-teto-no-banco-ausente",
  "119a-conferir-a-busca-por-palavras-e-o-estorno-fora-do-vencido-aplicado",
  "119b-antes-a-busca-por-palavras-e-o-estorno-fora-do-vencido-base-vigente",
  "120a-conferir-a-cliente-e-avisada-quando-a-loja-responde-a-avaliacao-aplicado",
  "120b-antes-a-cliente-e-avisada-quando-a-loja-responde-a-avaliacao-base-vigente",
  "121a-conferir-as-estrelas-do-produto-aparecem-na-vitrine-aplicado",
  "121b-antes-as-estrelas-do-produto-aparecem-na-vitrine-ausente",
  "122a-conferir-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-aplicado",
  "122b-antes-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-base-vigente",
  "123a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-aplicado",
  "123b-antes-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-base-vigente",
  "124a-conferir-as-recomendacoes-do-produto-contam-o-estoque-das-variacoes-aplicado",
  "124b-antes-as-recomendacoes-do-produto-contam-o-estoque-das-variacoes-base-vigente",
  "125a-conferir-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-aplicado",
  "125b-antes-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-base-vigente",
  "126a-conferir-a-busca-de-devolucao-ignora-o-acento-aplicado",
  "126b-antes-a-busca-de-devolucao-ignora-o-acento-base-vigente",
  "127a-conferir-o-sino-do-pedido-vencido-fala-do-vencimento-aplicado",
  "127b-antes-o-sino-do-pedido-vencido-fala-do-vencimento-base-vigente",
  "128a-conferir-o-caixa-e-a-conta-recusam-valor-que-nao-e-numero-aplicado",
  "128b-antes-o-caixa-e-a-conta-recusam-valor-que-nao-e-numero-base-vigente",
  "149a-conferir-o-cadastro-cria-o-perfil-em-toda-loja-aplicado",
  "149b-antes-o-cadastro-cria-o-perfil-em-toda-loja-ausente",
  "150a-conferir-o-pedido-guarda-quem-vai-receber-aplicado",
  "150b-antes-o-pedido-guarda-quem-vai-receber-base-vigente",
  "150c-conferir-a-loja-recebe-o-plano-por-porta-unica-aplicado",
  "150d-antes-a-loja-recebe-o-plano-por-porta-unica-ausente",
  "135a-conferir-o-ranking-de-lucro-desconta-a-devolucao-aplicado",
  "135b-antes-o-ranking-de-lucro-desconta-a-devolucao-base-vigente",
  "140a-conferir-as-listas-do-painel-nao-repetem-ninguem-aplicado",
  "140b-antes-as-listas-do-painel-nao-repetem-ninguem-base-vigente",
  "141a-conferir-o-grafico-do-financeiro-soma-so-as-contas-ativas-aplicado",
  "141b-antes-o-grafico-do-financeiro-soma-so-as-contas-ativas-base-vigente",
  "142a-conferir-o-crm-nao-duplica-o-comprador-com-e-sem-55-aplicado",
  "142b-antes-o-crm-nao-duplica-o-comprador-com-e-sem-55-base-vigente",
  "143a-conferir-repetir-a-devolucao-que-falhou-nao-paga-duas-vezes-aplicado",
  "143b-antes-repetir-a-devolucao-que-falhou-nao-paga-duas-vezes-ausente",
  "146a-conferir-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-aplicado",
  "146b-antes-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-base-vigente",
  "147a-conferir-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-aplicado",
  "147b-antes-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-base-vigente",
  "148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado",
  "148b-antes-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-base-vigente",
  "145a-conferir-o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-aplicado",
  "145b-antes-o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-base-vigente",
  "144a-conferir-o-item-que-nao-veio-pode-ser-devolvido-de-novo-aplicado",
  "144b-antes-o-item-que-nao-veio-pode-ser-devolvido-de-novo-base-vigente",
  "129b-antes-o-cancelamento-e-o-avanco-conferem-base-vigente",
  "151a-conferir-o-banner-tem-imagem-propria-no-computador-aplicado",
  "151b-antes-o-banner-tem-imagem-propria-no-computador-ausente",
  "154a-conferir-o-inicio-mostra-o-dinheiro-a-devolver-aplicado",
  "154b-antes-o-inicio-mostra-o-dinheiro-a-devolver-base-vigente",
  "155a-conferir-o-total-comprado-do-cliente-e-o-mesmo-no-crm-na-lista-e-na-ficha-aplicado",
  "155b-antes-o-total-comprado-do-cliente-e-o-mesmo-no-crm-na-lista-e-na-ficha-base-vigente",
  "156a-conferir-a-observacao-da-inspecao-so-a-loja-ve-aplicado",
  "156b-antes-a-observacao-da-inspecao-so-a-loja-ve-base-vigente",
  "157a-conferir-a-devolucao-integral-nao-perde-o-centavo-do-cupom-aplicado",
  "157b-antes-a-devolucao-integral-nao-perde-o-centavo-do-cupom-base-vigente",
  "158a-conferir-cancelar-retirada-pronta-aplicado",
  "158b-antes-cancelar-retirada-pronta-base-vigente",
  "159a-conferir-cancelar-pedido-do-painel-confere-a-etapa-aplicado",
  "159b-antes-cancelar-pedido-do-painel-confere-a-etapa-base-vigente",
  "160a-conferir-o-cupom-que-nao-da-desconto-aplicado",
  "160b-antes-o-cupom-que-nao-da-desconto-base-vigente",
  "161a-conferir-o-custo-do-cancelamento-fica-no-mes-da-volta-aplicado",
  "161b-antes-o-custo-do-cancelamento-fica-no-mes-da-volta-base-vigente",
  "162a-conferir-o-pedido-guarda-o-nome-antigo-da-opcao-aplicado",
  "162b-antes-o-pedido-guarda-o-nome-antigo-da-opcao-base-vigente",
  "163a-conferir-chaves-de-frete-so-o-servidor-aplicado",
  "163b-antes-chaves-de-frete-so-o-servidor-base-vigente",
  "164a-conferir-o-relatorio-de-categorias-sem-produto-aplicado",
  "164b-antes-o-relatorio-de-categorias-sem-produto-base-vigente",
  "165a-conferir-o-nome-publico-da-vitrine-aplicado",
  "165b-antes-o-nome-publico-da-vitrine-base-vigente",
  "166a-conferir-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-aplicado",
  "166b-antes-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-base-vigente",
  "167a-antes-o-cupom-nao-repete-o-codigo-base-vigente",
  "167b-conferir-o-cupom-nao-repete-o-codigo-aplicado",
  "168a-conferir-o-crm-ignora-reembolso-integral-aplicado",
  "168b-antes-o-crm-ignora-reembolso-integral-base-vigente",
  "180a-conferir-o-cadastro-fiscal-aplicado",
  "180b-antes-o-cadastro-fiscal-ausente",
  "181a-conferir-os-fornecedores-aplicado",
  "181b-antes-os-fornecedores-ausentes",
  "182a-conferir-o-estado-de-vida-da-loja-aplicado",
  "182b-antes-o-estado-de-vida-da-loja-ausente",
  "183a-conferir-a-loja-muda-de-estado-so-pela-porta-aplicado",
  "183b-antes-a-loja-muda-de-estado-so-pela-porta-ausente",
  "184a-conferir-a-caderneta-fecha-para-o-service-role-aplicado",
  "184b-antes-a-caderneta-fecha-para-o-service-role-ausente",
  "186a-conferir-a-caderneta-confere-a-chave-sem-bcrypt-aplicado",
  "186b-antes-a-caderneta-confere-a-chave-sem-bcrypt-ausente",
  "187a-conferir-a-saude-da-reconciliacao-aplicado",
  "187b-antes-a-saude-da-reconciliacao-ausente",
  "188a-conferir-o-livro-de-registro-aplicado",
  "188b-antes-o-livro-de-registro-ausente",
  "191a-conferir-a-loja-nova-nasce-com-a-ficha-aplicado",
  "191b-antes-a-loja-nova-nasce-com-a-ficha-ausente",
  "190a-conferir-a-loja-grande-nao-trava-o-balcao-aplicado",
  "190b-antes-a-loja-grande-nao-trava-o-balcao-ausente",
  "192a-conferir-o-admin-copia-e-apaga-as-fotos-aplicado",
  "192b-antes-o-admin-copia-e-apaga-as-fotos-ausente",
  "193a-conferir-o-infinito-nao-entra-no-banco-aplicado",
  "193b-antes-o-infinito-nao-entra-no-banco-ausente",
  "193m-medir-infinitos-guardados",
  "194a-conferir-o-endereco-antigo-encaminha-aplicado",
  "194b-antes-o-endereco-antigo-encaminha-ausente",
  "195a-conferir-a-loja-guarda-o-dia-da-pausa-do-teste-aplicado",
  "195b-antes-a-loja-guarda-o-dia-da-pausa-do-teste-ausente",
  "196a-conferir-a-loja-pausa-o-pedido-novo-aplicado",
  "196b-antes-a-loja-pausa-o-pedido-novo-ausente",
  "197a-conferir-o-catalogo-chega-ao-vivo-aplicado",
  "197b-antes-o-catalogo-chega-ao-vivo-ausente",
  "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado",
  "198b-antes-a-soma-das-categorias-fecha-no-centavo-base-vigente",
  "199a-conferir-a-loja-ja-suspensa-tambem-pausa-aplicado",
  "199b-antes-a-loja-ja-suspensa-tambem-pausa-base-vigente",
  "200a-conferir-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-aplicado",
  "200b-antes-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-ausente",
  "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado",
  "201b-antes-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-base-vigente",
  "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado",
  "202b-antes-a-peca-que-volta-sem-tamanho-base-vigente",
  "203a-conferir-as-listas-dos-ajustes-nao-somem-entre-aparelhos-aplicado",
  "203b-antes-as-listas-dos-ajustes-nao-somem-entre-aparelhos-base-vigente",
  "205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado",
  "205b-antes-o-aviso-do-vale-troca-diz-que-a-loja-combina-base-vigente",
  "206a-conferir-a-categoria-so-com-produto-excluido-pode-sair-aplicado",
  "206b-antes-a-categoria-so-com-produto-excluido-pode-sair-base-vigente",
  "207a-conferir-a-ordem-dos-banners-numa-trava-so-aplicado",
  "207b-antes-a-ordem-dos-banners-numa-trava-so-base-vigente",
  "208a-conferir-a-loja-nova-confirma-entrega-e-pagamento-aplicado",
  "208b-antes-a-loja-nova-confirma-entrega-e-pagamento-base-vigente",
  "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
  "209b-antes-a-peca-da-variacao-desligada-espera-a-lojista-base-vigente",
  "210a-conferir-o-caixa-pertence-ao-dia-em-que-abriu-aplicado",
  "210b-antes-o-caixa-pertence-ao-dia-em-que-abriu-base-vigente",
  "211a-conferir-a-loja-nova-so-vende-o-que-confirmou-aplicado",
  "211b-antes-a-loja-nova-so-vende-o-que-confirmou-base-vigente",
  "212a-conferir-a-visitante-deixa-o-email-aplicado",
  "212b-antes-a-visitante-deixa-o-email-ausente",
  "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado",
  "213b-antes-o-produto-todo-desligado-nao-volta-a-venda-base-vigente",
  "214a-conferir-o-frete-de-ida-so-volta-com-reembolso-aplicado",
  "214b-antes-o-frete-de-ida-so-volta-com-reembolso-base-vigente",
  "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado",
  "215b-antes-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-base-vigente",
  "216a-conferir-o-caixa-de-ontem-aberto-nao-some-do-saldo-aplicado",
  "216b-antes-o-caixa-de-ontem-aberto-nao-some-do-saldo-base-vigente",
  "217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado",
  "217b-antes-a-loja-que-saiu-pausa-o-pedido-novo-base-vigente",
  "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado",
  "218b-antes-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-base-vigente",
  "219a-conferir-a-despesa-nao-entra-no-caixa-fechado-aplicado",
  "219b-antes-a-despesa-nao-entra-no-caixa-fechado-base-vigente",
  "220a-conferir-desistencia-por-contato",
  "220b-antes-desistencia-por-contato",
  "221a-conferir-o-codigo-do-pedido-vale-nos-dois-celulares-aplicado",
  "221b-antes-o-codigo-do-pedido-vale-nos-dois-celulares-base-vigente",
  "223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado",
  "223b-antes-a-resposta-nao-apaga-a-mais-nova-base-vigente",
  "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado",
  "225b-antes-o-comprovante-nao-gasta-a-cota-do-codigo-base-vigente",
  "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado",
  "226b-antes-cada-pedido-tem-um-codigo-por-dia-garantido-base-vigente",
  "227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado",
  "227b-antes-a-devolucao-confere-o-que-a-pessoa-viu-base-vigente",
  "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
  "228b-antes-a-devolucao-por-fora-guarda-a-origem-base-vigente",
  "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado",
  "229b-antes-o-prazo-de-troca-vale-o-da-compra-base-vigente",
  "230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado",
  "230b-antes-o-estorno-concluido-avisa-a-cliente-base-vigente",
  "231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado",
  "231b-antes-o-lucro-desconta-as-saidas-distintas-base-vigente",
  "232a-conferir-o-estorno-vinculado-fica-no-mes-da-saida-aplicado",
  "232b-antes-o-estorno-vinculado-fica-no-mes-da-saida-base-vigente",
  "233a-conferir-o-pedido-de-visitante-tem-dois-codigos-por-dia-aplicado",
  "233b-antes-o-pedido-de-visitante-tem-dois-codigos-por-dia-base-vigente",
  "234a-conferir-visitante-sem-confirmacao-vence-aplicado",
  "234b-antes-visitante-sem-confirmacao-vence-base-vigente",
  "235a-conferir-so-avalia-quem-recebeu-aplicado",
  "235b-antes-so-avalia-quem-recebeu-base-vigente",
  "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado",
  "236b-antes-a-troca-baixa-do-estoque-a-peca-entregue-base-vigente",
  "237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado",
  "237b-antes-a-categoria-sem-troca-vale-a-da-compra-base-vigente",
  "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado",
  "239b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente",
  "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado",
  "241b-antes-o-inicio-desconta-o-que-pode-ja-ter-saido-base-vigente",
  "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado",
  "242b-antes-a-devolucao-em-duas-partes-fecha-o-pedido-base-vigente",
  "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado",
  "243b-antes-o-lucro-tira-o-dinheiro-do-pedido-cancelado-base-vigente",
  "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado",
  "244b-antes-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-base-vigente",
  "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado",
  "245b-antes-os-avisos-da-cliente-nao-afirmam-base-vigente",
  "246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado",
  "246b-antes-o-aviso-em-massa-nao-conta-a-equipe-base-vigente",
  "247a-conferir-o-banco-diz-o-seu-nivel-aplicado",
  "247b-antes-o-banco-diz-o-seu-nivel-ausente",
  "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado",
  "248b-antes-a-saude-da-loja-conta-os-aparelhos-do-aviso-base-vigente",
  "249a-conferir-o-pedido-sem-item-e-recusado-aplicado",
  "249b-antes-o-pedido-sem-item-e-recusado-base-vigente",
  "250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado",
  "250b-antes-a-devolucao-inteira-devolve-o-que-foi-pago-base-vigente",
  "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado",
  "251b-antes-o-comprovante-aguenta-o-dia-forte-base-vigente",
  "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado",
  "252b-antes-o-dinheiro-sem-registro-fica-anotado-ausente",
  "256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado",
  "256b-antes-o-pedido-de-conta-sem-aceite-vence-em-7-dias-base-vigente",
  "257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado",
  "257b-antes-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-base-vigente",
  "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado",
  "254b-antes-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-ausente",
  "258a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado",
  "258b-antes-analise-por-categoria-filtra-pedidos-antes",
  "260a-conferir-indices-banco-grande-aplicado",
  "260b-antes-indices-banco-grande-ausente",
  "261a-conferir-indices-banco-grande-fase2-aplicado",
  "261b-antes-indices-banco-grande-fase2-ausente",
  "262a-conferir-order-refunds-rls-initplan-aplicado",
  "262b-antes-order-refunds-rls-initplan-base-vigente",
  "263a-conferir-rpcs-paginadas-painel-escala-aplicado",
  "263b-antes-rpcs-paginadas-painel-escala-base-vigente",
  "264a-conferir-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-aplicado",
  "264b-antes-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-base-vigente",
  "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado",
  "265b-antes-desfazer-recebimento-de-caixa-fechado-base-vigente",
  "266a-conferir-a-desistencia-continua-visivel-aplicado",
  "266b-antes-a-desistencia-continua-visivel-ausente",
  "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado",
  "267b-antes-a-devolucao-aguenta-nao-ter-dono-base-vigente",
  "268a-conferir-a-loja-registra-a-devolucao-aplicado",
  "268b-antes-a-loja-registra-a-devolucao-base-vigente",
  "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado",
  "269b-antes-o-aviso-do-pago-fora-do-prazo-base-vigente",
  "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado",
  "270b-antes-a-loja-desfaz-o-registro-de-devolucao-ausente",
]);

/** Lê a linha VEREDITO-CONSULTA que scripts/publicacao/conferir-banco.cjs imprime. */
export function lerVeredicto(log, consulta) {
  const re =
    /VEREDITO-CONSULTA consulta=(\S+) ref=([a-z]{20}) sha=([0-9a-f]{40}|local) linhas=(\d+) ok_false=(\d+) ok_nao_booleano=(\d+)(?: rol=(ok|invalido))?/g;
  const achados = [];
  for (const m of String(log).matchAll(re)) {
    if (m[1] === consulta) {
      achados.push({
        ref: m[2],
        sha: m[3],
        linhas: Number(m[4]),
        okFalse: Number(m[5]),
        naoBooleano: Number(m[6]),
        ...(m[7] ? { rol: m[7] } : {}),
      });
    }
  }
  return achados.length === 1 ? achados[0] : null; // zero ou ambíguo = sem evidência
}

const FERRAMENTA_DE_CONFERENCIA = "scripts/publicacao/conferir-banco.cjs";
// conferir-banco.cjs faz require("../frota/lojas.cjs"): o leitor do cadastro é
// parte da ferramenta que imprime o veredicto e tem de ser o do topo também.
const LEITOR_DO_CADASTRO = "scripts/frota/lojas.cjs";
const WORKFLOW_DE_CONFERENCIA = ".github/workflows/conferir-banco-da-loja.yml";
const CADASTRO_DE_LOJAS = "scripts/frota/lojas.json";

/**
 * O workflow de conferência do commit do run "é o do topo" mesmo quando o topo
 * só GANHOU lojas no cadastro? Cada loja cadastrada regrava os blocos LOJAS-*
 * do workflow (scripts/frota/lojas-nos-workflows.cjs --escrever), e comparar o
 * arquivo inteiro derrubava a prova de banco de TODAS as lojas a cada loja nova
 * (C6 da caça da frota de 300, 26/11/2026).
 *
 * Em vez de reconhecer o diff por padrão de texto, REFAZ o que o gerador faz e
 * compara bytes, como um build reproduzível: aceita só se
 *   1. toda loja do cadastro do run existe no do topo, IDÊNTICA (loja removida
 *      ou alterada invalida; só acréscimo passa) — com as entradas de cada loja
 *      iguais, toda expressão dos blocos avaliada com `inputs.projeto` de uma
 *      loja antiga dá o mesmo valor nos dois commits;
 *   2. o workflow do topo, com os blocos regerados do cadastro do RUN, é
 *      byte a byte o workflow do run (a diferença mora só dentro dos blocos, e
 *      os blocos do run são exatamente a saída do gerador);
 *   3. o workflow do topo é a saída do gerador para o cadastro do TOPO (nada
 *      escrito à mão dentro de um bloco: sem esta, um passo novo dentro de um
 *      bloco sumiria no item 2).
 * Arquivo ausente, cadastro inválido ou bloco malformado: { ok: false }.
 */
export function workflowSoGanhouLojas({
  ymlDoRun,
  ymlDoTopo,
  lojasDoRun,
  lojasDoTopo,
}) {
  const nao = (motivo) => ({ ok: false, motivo });
  if (typeof ymlDoRun !== "string" || typeof ymlDoTopo !== "string")
    return nao("workflow de conferência ausente num dos commits");
  if (typeof lojasDoRun !== "string" || typeof lojasDoTopo !== "string")
    return nao(`${CADASTRO_DE_LOJAS} ausente num dos commits`);
  let cadRun;
  let cadTopo;
  try {
    cadRun = validarCadastro(JSON.parse(lojasDoRun));
    cadTopo = validarCadastro(JSON.parse(lojasDoTopo));
  } catch (e) {
    return nao(`cadastro de lojas ilegível: ${e.message}`);
  }
  for (const [nome, loja] of Object.entries(cadRun.lojas)) {
    if (!Object.hasOwn(cadTopo.lojas, nome))
      return nao(`loja ${nome} removida do cadastro depois do run`);
    if (JSON.stringify(cadTopo.lojas[nome]) !== JSON.stringify(loja))
      return nao(`loja ${nome} alterada no cadastro depois do run`);
  }
  try {
    if (blocosDoCadastroNoWorkflow(ymlDoTopo, cadRun) !== ymlDoRun)
      return nao("o workflow mudou fora dos blocos gerados do cadastro");
    if (blocosDoCadastroNoWorkflow(ymlDoTopo, cadTopo) !== ymlDoTopo)
      return nao(
        "um bloco gerado do workflow do topo não é o que o gerador escreve para o cadastro",
      );
  } catch (e) {
    return nao(`blocos gerados ilegíveis: ${e.message}`);
  }
  return { ok: true, motivo: null };
}

/** Lê os dois workflows e os dois cadastros (commit do run e topo) e aplica
 * workflowSoGanhouLojas. Qualquer falha de leitura é "não equivale". */
async function workflowDeConferenciaEquivale(deps, shaDoRun, topo) {
  if (typeof deps.lerArquivoNoSha !== "function")
    return { ok: false, motivo: "sem leitor de arquivo no commit" };
  // `git show <sha>:<caminho>`: só SHA completo, nunca texto vindo do GitHub cru
  if (!RE_SHA.test(String(shaDoRun)) || !RE_SHA.test(String(topo)))
    return { ok: false, motivo: "commit do run ou topo sem SHA de 40 hex" };
  try {
    const [ymlDoRun, ymlDoTopo, lojasDoRun, lojasDoTopo] = await Promise.all([
      deps.lerArquivoNoSha(shaDoRun, WORKFLOW_DE_CONFERENCIA),
      deps.lerArquivoNoSha(topo, WORKFLOW_DE_CONFERENCIA),
      deps.lerArquivoNoSha(shaDoRun, CADASTRO_DE_LOJAS),
      deps.lerArquivoNoSha(topo, CADASTRO_DE_LOJAS),
    ]);
    return workflowSoGanhouLojas({
      ymlDoRun,
      ymlDoTopo,
      lojasDoRun,
      lojasDoTopo,
    });
  } catch (e) {
    return { ok: false, motivo: `leitura dos arquivos falhou: ${e.message}` };
  }
}

/**
 * Procura a evidência fresca de UMA consulta numa loja. Devolve
 * { ok, estado, motivo, run }, com estado:
 *   POSITIVA      — todas as linhas ok=true (ok = true);
 *   NEGATIVA      — evidência válida que DIZ ok=false (o banco não está como a
 *                   consulta espera) — é um resultado, não falta de prova;
 *   SEM_EVIDENCIA — qualquer outro caso (sem run, vencido, em execução,
 *                   falhou, outra loja, outro commit, veredicto ausente,
 *                   ambíguo, sem linhas ou com ok não booleano);
 *   JANELA_ESTOUROU — a lista de runs do GitHub não pôde ser lida INTEIRA
 *                   (lerRunsEmFaixas): sem ela nada se afirma, e o lote PARA.
 * Regras na ordem: o run MAIS NOVO com o título da loja decide; dentro da
 * validade; terminado com sucesso; sem apply depois dele naquela loja; commit
 * com migrations e consulta iguais às do SHA; veredicto único da consulta, ref
 * da loja, sha = commit do run, linhas > 0.
 */
export async function evidenciaDaProva({
  consulta,
  projeto,
  projetosNoMesmoBanco = [],
  ref,
  sha,
  topo,
  validadeHoras,
  agora,
  deps,
}) {
  const titulo = `conferir ${consulta} em ${projeto}`;
  const limite = agora - validadeHoras * 3600 * 1000;
  const sem = (motivo, run) => ({
    ok: false,
    estado: "SEM_EVIDENCIA",
    motivo,
    ...(run ? { run } : {}),
  });
  // A janela de runs que a decisão precisa (lerRunsEmFaixas): conferências da
  // validade para cá; applies desde a vida máxima de um run antes dela (um
  // apply criado antes disso não pode ter terminado depois da prova), mais os
  // que ainda não terminaram, de qualquer idade. A folga cobre o relógio daqui
  // diferente do relógio do GitHub.
  const ate = agora + FOLGA_DO_RELOGIO_MS;
  // Os projetos cujos runs decidem ESTA prova: o leitor só descarta a lista em
  // cache quando o robô dispara ou termina um run de um deles (invalidarRuns).
  const projetosDaPergunta = [projeto, ...projetosNoMesmoBanco];
  let estouro = null;
  const lerRuns = (workflow, opcoes) =>
    Promise.resolve(
      deps.listarRuns(workflow, {
        ...opcoes,
        ate,
        projetos: projetosDaPergunta,
      }),
    ).catch((e) => {
      // comUmaRetentativa embrulha a falha da 2ª tentativa num Error novo:
      // o estouro chega como `cause` (rede caiu na 1ª, a 2ª estourou).
      if (e?.code !== "JANELA_ESTOUROU" && e?.cause?.code !== "JANELA_ESTOUROU")
        throw e;
      estouro = e;
      return null;
    });
  const estourou = () => ({
    ok: false,
    estado: "JANELA_ESTOUROU",
    motivo: estouro.message,
  });
  // A MAIS NOVA conferência pertinente decide, em qualquer estado: um run
  // antigo verde nunca esconde um mais novo vermelho, cancelado ou em execução.
  const conferencias = await lerRuns("conferir-banco-da-loja.yml", {
    desde: limite - FOLGA_DO_RELOGIO_MS,
  });
  if (!conferencias) return estourou();
  const pertinentes = conferencias
    .filter(
      (r) =>
        r.displayTitle === titulo && Number.isFinite(Date.parse(r.createdAt)),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (!pertinentes.length) return sem(`sem run "${titulo}"`);
  const run = pertinentes[0];
  if (Date.parse(run.createdAt) < limite) {
    return sem(
      `sem run "${titulo}" nas últimas ${validadeHoras} h (o mais novo é de ${run.createdAt})`,
      run,
    );
  }
  if (run.status !== "completed") {
    return sem(
      `o run mais novo "${titulo}" (${run.databaseId}) ainda não terminou (${run.status})`,
      run,
    );
  }
  if (run.conclusion !== "success") {
    return sem(
      `o run mais novo "${titulo}" (${run.databaseId}) terminou ${run.conclusion ?? "sem conclusão"}`,
      run,
    );
  }
  // Vence a evidência qualquer apply que POSSA ter tocado este banco depois do
  // início dela: o alvo da loja ou outro alvo do MESMO banco (a CAF também é
  // `loja`), apply ainda em execução, ou terminado depois do início dela, e
  // run sem o título padrão (ramo antigo: alvo desconhecido = conta).
  const projetos = new Set([projeto, ...projetosNoMesmoBanco]);
  const inicio = Date.parse(run.createdAt);
  const tocaEsteBanco = (r) => {
    const m = /^aplicar em ([a-z0-9-]+):/.exec(String(r.displayTitle ?? ""));
    return m ? projetos.has(m[1]) : true;
  };
  const depois = (t) =>
    !Number.isFinite(Date.parse(t)) || Date.parse(t) > inicio;
  const applies = await lerRuns("aplicar-migrations.yml", {
    desde: limite - VIDA_MAXIMA_DE_UM_RUN_MS - FOLGA_DO_RELOGIO_MS,
    emAndamento: true,
  });
  if (!applies) return estourou();
  const vencedores = applies.filter(
    (r) =>
      tocaEsteBanco(r) &&
      (r.status !== "completed" ||
        depois(r.createdAt) ||
        depois(r.updatedAt ?? r.createdAt)),
  );
  if (vencedores.length) {
    return sem(
      `evidência vencida: apply ${vencedores.map((r) => r.databaseId).join(", ")} neste banco em execução ou terminado depois do run ${run.databaseId}`,
      run,
    );
  }
  if (
    !(await deps.arvoreIgual(run.headSha, sha, [
      "supabase/migrations",
      `scripts/publicacao/consultas/${consulta}.sql`,
    ]))
  ) {
    return sem(
      `run ${run.databaseId} é de um commit (${String(run.headSha).slice(0, 8)}) com migrations ou consulta diferentes do SHA`,
      run,
    );
  }
  // A ferramenta que imprime o veredicto também tem de ser a do topo do ramo
  // (um ramo com conferir-banco.cjs alterado poderia imprimir qualquer VEREDITO).
  // O workflow pode diferir SÓ pelo que o gerador escreve quando uma loja é
  // cadastrada (workflowDeConferenciaEquivale): loja nova não derruba a prova
  // das que já existiam (C6 da caça da frota de 300, 26/11/2026).
  const ferramentaDifere = (detalhe) =>
    sem(
      `run ${run.databaseId}: a ferramenta de conferência daquele commit difere da do topo do ramo (ou o topo não foi lido)${detalhe ? ` — ${detalhe}` : ""}`,
      run,
    );
  if (!topo) return ferramentaDifere();
  if (
    !(await deps.arvoreIgual(run.headSha, topo, [
      FERRAMENTA_DE_CONFERENCIA,
      LEITOR_DO_CADASTRO,
      WORKFLOW_DE_CONFERENCIA,
    ]))
  ) {
    if (
      !(await deps.arvoreIgual(run.headSha, topo, [
        FERRAMENTA_DE_CONFERENCIA,
        LEITOR_DO_CADASTRO,
      ]))
    )
      return ferramentaDifere();
    const wf = await workflowDeConferenciaEquivale(deps, run.headSha, topo);
    if (!wf.ok) return ferramentaDifere(wf.motivo);
  }
  const v = lerVeredicto(await deps.logDoRun(run.databaseId), consulta);
  if (!v)
    return sem(
      `run ${run.databaseId} sem um VEREDITO-CONSULTA único de ${consulta}`,
      run,
    );
  if (v.ref !== ref)
    return sem(
      `run ${run.databaseId} conferiu o ref ${v.ref}, não ${ref}`,
      run,
    );
  if (v.sha !== run.headSha)
    return sem(`run ${run.databaseId}: sha do veredicto ≠ commit do run`, run);
  if (v.linhas === 0)
    return sem(
      `run ${run.databaseId}: consulta sem linhas (nada conferido)`,
      run,
    );
  // Consulta de ROL FECHADO: sem o rol exato declarado no veredito, a resposta
  // pode ter sido PARCIAL (os presentes ok=true), repetida, com item
  // desconhecido, coluna errada ou ok não booleano. Formato desconhecido não é
  // evidência: nem POSITIVA nem NEGATIVA, só SEM_EVIDENCIA.
  if (CONSULTAS_DE_ROL_FECHADO.has(consulta) && v.rol !== "ok") {
    return sem(
      `run ${run.databaseId}: ${consulta} é de rol fechado e o veredito não confirma o rol exato (rol=${v.rol ?? "ausente"}) — formato desconhecido não é evidência`,
      run,
    );
  }
  if (v.naoBooleano > 0)
    return sem(
      `run ${run.databaseId}: ${v.okFalse} linha(s) ok=false, ${v.naoBooleano} sem ok booleano`,
      run,
    );
  if (v.okFalse > 0) {
    return {
      ok: false,
      estado: "NEGATIVA",
      motivo: `run ${run.databaseId}: ${v.okFalse} linha(s) ok=false de ${v.linhas}`,
      run,
    };
  }
  return {
    ok: true,
    estado: "POSITIVA",
    motivo: `run ${run.databaseId}: ${v.linhas} linhas, todas ok=true`,
    run,
  };
}

/**
 * Decide o próximo passo SEGURO de UM lote de migrations (uma entrada de
 * provasDeObjetos) numa loja. Nunca reaplica o que já está no banco:
 *   - ledger completo: só exige a prova quando o lote é novo para a loja;
 *   - ledger com lacuna: PRIMEIRO a prova de objetos/corpos. Positiva = os
 *     objetos já estão lá e falta só o REGISTRO → só o backfill protegido do
 *     ledger, nenhum apply. Sem evidência → só a prova.
 *   - prova negativa: diagnóstico antes de qualquer apply. Apply só quando a
 *     consulta de ausência (8a) PROVA o lote inteiro ausente, as conferências
 *     de antes (8b, 8k) estão ok e o ledger não registra nenhuma versão dele.
 *     Qualquer ok=false do diagnóstico, ou contradição, PARA e vai ao dono.
 *   - prova ou diagnóstico JANELA_ESTOUROU: PARA, sem comando.
 * Devolve { acao: NADA|CONFERIR|BACKFILL|APLICAR|PARAR, motivo, consultas?, versoes? }.
 */
export function decidirLote({
  lote,
  faltam,
  exigeProva,
  prova,
  diagnostico = new Map(),
}) {
  const consulta = lote.consulta;
  // Lista de runs que não coube inteira: nem a prova nem o diagnóstico valem, e
  // pedir conferência nova só engordaria a lista. PARA, sem comando.
  const estouro = [prova, ...diagnostico.values()].find(
    (e) => e?.estado === "JANELA_ESTOUROU",
  );
  if (estouro) {
    return {
      acao: "PARAR",
      motivo: `${estouro.motivo} — o portão não leu todos os runs do GitHub e não decide este lote; conferir de novo não resolve (diagnóstico da leitura com o dono)`,
    };
  }
  if (!faltam.length) {
    if (!exigeProva)
      return {
        acao: "NADA",
        motivo: "lote inteiro no ledger e já presente no SHA que a loja serve",
      };
    if (prova.estado === "POSITIVA")
      return {
        acao: "NADA",
        motivo: `objetos/corpos provados (${prova.motivo})`,
      };
    if (prova.estado === "NEGATIVA") {
      return {
        acao: "PARAR",
        motivo: `o ledger registra o lote, mas a prova ${consulta} diz que objetos/corpos divergem (${prova.motivo}): diagnóstico com o dono; nenhum apply`,
      };
    }
    return {
      acao: "CONFERIR",
      consultas: [consulta],
      motivo: `prova ${consulta}: ${prova.motivo}`,
    };
  }
  const lista = faltam.join(", ");
  if (prova.estado === "POSITIVA") {
    if (!lote.backfillLedger) {
      return {
        acao: "PARAR",
        motivo: `ledger sem ${lista}, objetos já no banco (${prova.motivo}), mas o lote não declara backfillLedger: registrar à mão é decisão do dono; nenhum apply`,
      };
    }
    return {
      acao: "BACKFILL",
      motivo: `ledger sem ${lista}, mas os objetos/corpos já estão no banco (${prova.motivo}): só o backfill do REGISTRO; nada se reaplica`,
    };
  }
  if (prova.estado !== "NEGATIVA") {
    return {
      acao: "CONFERIR",
      consultas: [consulta],
      motivo: `ledger sem ${lista}; primeiro a prova ${consulta} (${prova.motivo})`,
    };
  }
  // NUNCA APLICAR: prova negativa num lote histórico PARA, mesmo que haja
  // diagnóstico que "prove ausência". Esta é a ÚNICA porta que leva ao APLICAR.
  if (lote.nuncaAplicar) {
    return {
      acao: "PARAR",
      motivo: `ledger sem ${lista} e prova ${consulta} negativa (${prova.motivo}): o lote é histórico e NUNCA se aplica (reaplicar é regressivo); o que faltar vira migration nova para a frente, com o dono`,
    };
  }
  const ausencia = lote.ausenciaConfirmadaPor;
  if (!ausencia) {
    return {
      acao: "PARAR",
      motivo: `ledger sem ${lista} e prova ${consulta} negativa (${prova.motivo}), mas o lote não declara a consulta de ausência: diagnóstico com o dono; nenhum apply`,
    };
  }
  const necessarias = [
    ...new Set([ausencia, ...(lote.conferenciasAntesDoApply ?? [])]),
  ];
  // Diagnóstico só vale se for da MESMA janela ou mais novo que a prova
  // negativa: uma 8a "tudo ausente" mais velha que uma 8e que já vê parte do
  // lote no banco não autoriza apply (achado da revisão final, 06/10).
  const inicioProva = Date.parse(prova.run?.createdAt ?? "");
  for (const c of necessarias) {
    const e = diagnostico.get(c);
    if (
      e &&
      e.estado !== "SEM_EVIDENCIA" &&
      !(
        Number.isFinite(inicioProva) &&
        Date.parse(e.run?.createdAt ?? "") >= inicioProva
      )
    ) {
      diagnostico.set(c, {
        ...e,
        ok: false,
        estado: "SEM_EVIDENCIA",
        motivo: `mais antiga que a prova ${consulta} (${e.motivo}): rodar de novo`,
      });
    }
  }
  const negativas = necessarias.filter(
    (c) => diagnostico.get(c)?.estado === "NEGATIVA",
  );
  if (negativas.length) {
    return {
      acao: "PARAR",
      motivo: `ledger sem ${lista}, prova ${consulta} negativa (${prova.motivo}) e ok=false em ${negativas.join(", ")}: estado parcial ou dado a decidir — diagnóstico com o dono antes de qualquer apply`,
    };
  }
  const semEvidencia = necessarias.filter(
    (c) => diagnostico.get(c)?.estado !== "POSITIVA",
  );
  if (semEvidencia.length) {
    return {
      acao: "CONFERIR",
      consultas: semEvidencia,
      motivo: `ledger sem ${lista} e prova ${consulta} negativa (${prova.motivo}): diagnóstico antes do apply — ${semEvidencia.map((c) => `${c}: ${diagnostico.get(c)?.motivo ?? "não lida"}`).join("; ")}`,
    };
  }
  if (faltam.length !== lote.versoes.length) {
    return {
      acao: "PARAR",
      motivo: `${ausencia} confirma o lote AUSENTE, mas o ledger já registra parte dele (faltam só ${lista}): contradição — diagnóstico com o dono`,
    };
  }
  return {
    acao: "APLICAR",
    versoes: faltam,
    motivo: `lote ausente confirmado (${necessarias.join(", ")} todas ok=true): aplicar ${lista} na ordem`,
  };
}

// ------------------------------------------------------------------ etapa 3: functions
// (`verifyJwtDoConfig`, `importsRelativos` e `arquivosEsperados` vêm de
// `./exigencia-da-release.mjs` e são re-exportados no topo.)

/**
 * Compara o pacote baixado do ar com o conjunto esperado no SHA e na base.
 *   EM_DIA        — mesmos caminhos e mesmo conteúdo do SHA.
 *   NAO_PRONTA    — caminho que falta, sobra ou difere E que a release mudou
 *                   (o conjunto/conteúdo na base é outro), ou base desconhecida.
 *   DERIVA_ANTIGA — diferenças só no que a release não mudou.
 * `baixados`: Map caminho → conteúdo. `esperadosSha`/`esperadosBase`: Map de
 * arquivosEsperados (base null = desconhecida).
 */
export function classificarFuncao(baixados, esperadosSha, esperadosBase) {
  if (baixados.size === 0)
    return { estado: "NAO_PRONTA", divergentes: ["(download vazio)"] };
  const caminhos = new Set([...baixados.keys(), ...esperadosSha.keys()]);
  const divergentes = [];
  let mudouNaRelease = false;
  for (const c of [...caminhos].sort()) {
    const noAr = baixados.has(c) ? normalizar(baixados.get(c)) : null;
    const noSha = esperadosSha.has(c) ? normalizar(esperadosSha.get(c)) : null;
    if (noAr !== null && noAr === noSha) continue;
    const tipo =
      noAr === null ? "falta no ar" : noSha === null ? "sobra no ar" : "difere";
    divergentes.push(`${c} (${tipo})`);
    if (esperadosBase === null) {
      mudouNaRelease = true;
      continue;
    }
    const naBase = esperadosBase.has(c)
      ? normalizar(esperadosBase.get(c))
      : null;
    if (naBase !== noSha) mudouNaRelease = true;
  }
  if (!divergentes.length) return { estado: "EM_DIA", divergentes };
  return {
    estado: mudouNaRelease ? "NAO_PRONTA" : "DERIVA_ANTIGA",
    divergentes,
  };
}

const CACHE_ARQUIVOS_ESPERADOS = new WeakMap();

/**
 * Calcula `arquivosEsperados(nome, ...)` com cache no escopo da referência
 * `lerArquivoNoSha` (`WeakMap`: isola 100% entre rodadas/testes com leitores
 * distintos e sem estado global vazando). Devolve sempre uma cópia rasa do
 * `Map` para que nenhuma mutação externa corrompa a entrada em cache.
 * Em erro de leitura, nada é gravado no cache.
 */
export function arquivosEsperadosNoSha(
  lerArquivoNoSha,
  sha,
  nome,
  { onde } = {},
) {
  if (typeof lerArquivoNoSha !== "function")
    throw new TypeError(
      "arquivosEsperadosNoSha: lerArquivoNoSha precisa ser função",
    );
  let porChave = CACHE_ARQUIVOS_ESPERADOS.get(lerArquivoNoSha);
  if (!porChave) {
    porChave = new Map();
    CACHE_ARQUIVOS_ESPERADOS.set(lerArquivoNoSha, porChave);
  }
  const estrito = typeof onde === "string" && onde.length > 0;
  const chave = `${estrito ? "1" : "0"}\0${sha}\0${nome}`;
  const guardado = porChave.get(chave);
  if (guardado) return new Map(guardado);
  const ler = estrito
    ? (c) => {
        const v = lerArquivoNoSha(sha, c);
        if (v !== null && typeof v !== "string")
          throw new Error(
            `${onde}: lerArquivoNoSha devolveu ${typeof v} para ${c} (precisa ser texto ou null, na hora)`,
          );
        return v;
      }
    : (c) => lerArquivoNoSha(sha, c);
  const resultado = arquivosEsperados(nome, ler);
  porChave.set(chave, resultado);
  return new Map(resultado);
}

// ------------------------------------------------------------------ etapa 3: paralelo e nova tentativa

/**
 * Quantas lojas a etapa 3 lê ao mesmo tempo. Cada loja custa ~17 comandos
 * (link, migration list, functions list e um download por function), e em
 * série 60 lojas levavam 1 a 2 horas de ensaio (auditoria de escala, 25/11/2026,
 * item B6; com 300 lojas, 75 a 150 min em 4 por vez, medido em 01/12/2026).
 *
 * 8 (era 4 até 01/12/2026). A base: o limite da Management API do Supabase
 * (120 requisições/min) vale POR USUÁRIO, POR PROJETO e POR ENDPOINT, e cada
 * loja é um projeto; então ler 8 lojas juntas não divide o limite de nenhuma
 * delas (https://supabase.com/docs/guides/platform/management-api). O único
 * limite compartilhado é o do GitHub (5.000 requisições/h por usuário, 100
 * simultâneas; 1 `gh run view --log` por loja por migration nova), e 8 está
 * longe dele. É um PASSO MEDIDO, não um chute: a próxima subida (12?) só vem
 * depois de medir um ensaio real (as linhas de progresso mostram o tempo de
 * cada loja) sem nenhum HTTP 429. `deps.lojasEmParalelo` só pode DIMINUIR este
 * número (os testes usam 1 para comparar com o serial).
 */
export const PRONTIDAO_LOJAS_EM_PARALELO = 8;

/**
 * Quantas Edge Functions são baixadas/verificadas ao mesmo tempo dentro de
 * UMA loja (`prontidaoDaLoja` e `functionsNoAr`). Nunca pula `baixarFuncao`
 * de functions "inalteradas": todas seguem sendo baixadas e comparadas contra
 * o código no ar (detecta drift manual, issue CLI #6247 e `DERIVA_ANTIGA`).
 */
export const DOWNLOADS_EM_PARALELO_POR_LOJA = 4;

/**
 * A linha de progresso de UMA loja da prontidão, para o STDERR (nunca o
 * stdout nem o JSON, que outros scripts leem): `prontidão <n>/<total> <ref>
 * ok|BLOQUEIO em <s>s`. O identificador é só o ref do projeto (o mesmo que o
 * relatório já mostra) e qualquer caractere fora de [A-Za-z0-9_-] vira `?`:
 * o ref vem do inventário, e nada dele pode dobrar a linha nem mandar
 * controle de terminal. `ok|BLOQUEIO` repete o critério do laço do relatório
 * (problema ou function NAO_PRONTA; sem canal = bloqueio); a linha só INFORMA,
 * quem bloqueia de verdade é aquele laço. `indice` conta de 0.
 */
export function linhaDeProgressoDaProntidao({ indice, total, ref, pront, ms }) {
  const bloqueia =
    !pront ||
    pront.problemas.length > 0 ||
    pront.funcoes.some((f) => f.estado === "NAO_PRONTA");
  const id = String(ref ?? "").replace(/[^A-Za-z0-9_-]/g, "?");
  const segundos = (Number.isFinite(ms) && ms > 0 ? ms / 1000 : 0).toFixed(1);
  return `prontidão ${indice + 1}/${total} ${id} ${bloqueia ? "BLOQUEIO" : "ok"} em ${segundos}s`;
}

/** Espera antes da única nova tentativa: o tempo de a rede/API respirar. */
const ESPERA_DA_NOVA_TENTATIVA_MS = 2000;

/** Teto seguro para a espera de retentativa (inclusive com Retry-After). */
export const TETO_ESPERA_RETENTATIVA_MS = 30_000;

/** A data HTTP do `Retry-After` (IMF-fixdate RFC 9110); o Date.parse do V8 é leniente demais. */
const RE_DATA_HTTP_RETRY_AFTER =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** `Retry-After` em segundos ou data HTTP encontrado em stderr/mensagem de CLI. */
const RE_RETRY_AFTER_DATA_NO_TEXTO =
  /\bretry-after[ \t]*[:=][ \t]*((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT)/i;
const RE_RETRY_AFTER_TOKEN_NO_TEXTO =
  /\bretry-after[ \t]*[:=][ \t]*([^\s,;]{1,32})/i;

/** Converte um valor de `Retry-After` (segundos ou IMF-fixdate) em ms >= 0, ou null. */
function interpretarRetryAfterMs(valor, agora = Date.now) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "number")
    return Number.isFinite(valor) && valor >= 0
      ? Math.round(valor * 1000)
      : null;
  if (typeof valor !== "string") return null;
  const texto = valor.trim();
  if (texto === "") return null;
  const partes = texto.split(".");
  if (
    partes.length <= 2 &&
    partes.every((p) => p.length > 0 && /^\d+$/.test(p))
  ) {
    const segundos = Number(texto);
    return Number.isFinite(segundos) && segundos >= 0
      ? Math.round(segundos * 1000)
      : null;
  }
  if (!RE_DATA_HTTP_RETRY_AFTER.test(texto)) return null;
  const alvoMs = Date.parse(texto);
  const agoraMs = typeof agora === "function" ? agora() : Date.now();
  if (
    !Number.isFinite(alvoMs) ||
    !Number.isFinite(agoraMs) ||
    alvoMs <= agoraMs
  )
    return null;
  return Math.round(alvoMs - agoraMs);
}

/** Extrai `Retry-After` de um texto (stderr/mensagem) em ms >= 0, ou null. */
export function extrairRetryAfterDeTexto(texto, agora = Date.now) {
  if (typeof texto !== "string" || texto === "") return null;
  const mData = RE_RETRY_AFTER_DATA_NO_TEXTO.exec(texto);
  if (mData) return interpretarRetryAfterMs(mData[1], agora);
  const mTok = RE_RETRY_AFTER_TOKEN_NO_TEXTO.exec(texto);
  if (mTok) return interpretarRetryAfterMs(mTok[1], agora);
  return null;
}

/** Lê `Retry-After` de um erro (`retryAfterMs`, `retryAfter`, `headers` ou `message`). */
export function lerRetryAfterMsDeErro(erro, agora = Date.now) {
  if (!erro || typeof erro !== "object") return null;
  if (
    typeof erro.retryAfterMs === "number" &&
    Number.isFinite(erro.retryAfterMs) &&
    erro.retryAfterMs >= 0
  )
    return Math.round(erro.retryAfterMs);
  if (erro.retryAfter !== undefined && erro.retryAfter !== null)
    return interpretarRetryAfterMs(erro.retryAfter, agora);
  const h = erro.headers;
  if (h && typeof h === "object") {
    const bruto =
      typeof h.get === "function"
        ? h.get("retry-after")
        : Object.entries(h).find(
            ([k]) => k.toLowerCase() === "retry-after",
          )?.[1];
    if (bruto !== undefined && bruto !== null)
      return interpretarRetryAfterMs(bruto, agora);
  }
  return extrairRetryAfterDeTexto(erro.message, agora);
}

/**
 * Roda `fn(item, indice)` sobre a lista com no máximo `limite` ao mesmo tempo e
 * devolve os resultados NA ORDEM DA ENTRADA (nunca na ordem em que terminam).
 * Falha FECHADA: se algum item lançar, espera os que já começaram terminarem
 * (nada fica lendo no escuro), não começa os que faltam e relança a PRIMEIRA
 * falha na ordem da entrada — o mesmo erro que o laço em série teria dado.
 */
export async function mapearEmParalelo(itens, limite, fn) {
  const total = itens.length;
  const resultados = new Array(total);
  const falhou = new Array(total).fill(false);
  const erros = new Array(total);
  let proximo = 0;
  let parar = false;
  const trabalhador = async () => {
    while (!parar && proximo < total) {
      const i = proximo++;
      try {
        resultados[i] = await fn(itens[i], i);
      } catch (e) {
        falhou[i] = true;
        erros[i] = e;
        parar = true;
      }
    }
  };
  const quantos = Math.min(Math.max(1, Math.floor(limite) || 1), total);
  await Promise.all(Array.from({ length: quantos }, trabalhador));
  const primeira = falhou.indexOf(true);
  if (primeira >= 0) throw erros[primeira];
  return resultados;
}

// Falha de rede/API que passa sozinha. Conservador de propósito: só entra o que
// é inequivocamente transitório; 401/403/404, "token inválido", projeto sem
// acesso e qualquer erro que não reconheço ficam FORA (repetir não resolve e
// só atrasa o bloqueio).
// Regex LITERAL de propósito (a forma `new RegExp([...].join("|"))` acende
// `security/detect-non-literal-regexp` e a catraca de lint reprova). Quatro grupos:
// códigos de socket, mensagens de rede, tempo esgotado e HTTP 429/502/503/504.
const RE_FALHA_DE_REDE =
  /\b(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPIPE)\b|\b(?:socket hang up|connection reset|unexpected EOF|no such host|temporary failure in name resolution|TLS handshake timeout|deadline exceeded)\b|\b(?:timed out|timeout)\b|\b(?:HTTP|status)(?: code)?:?\s+(?:429|50[234])\b/i;

/**
 * O comando que falhou foi por TEMPO ESGOTADO ou por rede/API passageira?
 * `erro` é o do `execFile`: estourar o limite mata o processo com SIGTERM
 * (`killed` e sem `code`); estourar o buffer também mata, mas traz `code`
 * ("ERR_CHILD_PROCESS_STDIO_MAXBUFFER") e NÃO é transitório. `stderr` é o texto
 * que o CLI imprimiu.
 */
export function falhaDeComandoEhTransitoria(erro, stderr) {
  if (!erro) return false;
  if (erro.killed === true && (erro.code === null || erro.code === undefined))
    return true;
  return RE_FALHA_DE_REDE.test(String(stderr ?? ""));
}

/**
 * Roda `fn` e, SÓ se ela falhar com a marca `transitorio === true` (posta por
 * `rodar` quando a falha foi de rede/tempo), repete UMA vez. Respeita
 * `Retry-After` quando presente, limitado a `tetoEsperaMs` (30 s por padrão).
 * A segunda falha sobe com o aviso de que já houve nova tentativa (e sem a
 * marca: ninguém acima repete de novo). Erro sem a marca sobe na hora, sem
 * repetir. Só envolve LEITURAS: repetir uma delas não muda nada em lugar nenhum.
 */
export async function comUmaRetentativa(
  fn,
  {
    esperaMs = ESPERA_DA_NOVA_TENTATIVA_MS,
    tetoEsperaMs = TETO_ESPERA_RETENTATIVA_MS,
    dormir,
    agora = Date.now,
  } = {},
) {
  try {
    return await fn();
  } catch (e) {
    if (e?.transitorio !== true) throw e;
    const teto =
      Number.isFinite(tetoEsperaMs) && tetoEsperaMs >= 0
        ? tetoEsperaMs
        : TETO_ESPERA_RETENTATIVA_MS;
    const base =
      Number.isFinite(esperaMs) && esperaMs >= 0
        ? Math.min(esperaMs, teto)
        : Math.min(ESPERA_DA_NOVA_TENTATIVA_MS, teto);
    const retryAfterMs = lerRetryAfterMsDeErro(e, agora);
    const quantoEsperar =
      retryAfterMs === null
        ? base
        : Math.min(teto, Math.max(base, retryAfterMs));
    if (quantoEsperar > 0) {
      if (typeof dormir === "function") await dormir(quantoEsperar);
      else await new Promise((r) => setTimeout(r, quantoEsperar));
    }
    try {
      return await fn();
    } catch (e2) {
      throw new Error(
        `${e2?.message ?? String(e2)} (falhou também na nova tentativa)`,
        { cause: e2 },
      );
    }
  }
}

/** Marca de função já embrulhada por retentativa (evita retentativa dupla 2×2). */
const JA_COM_RETENTATIVA = Symbol("comRetentativa");

/** As 4 leituras idempotentes do CLI do Supabase que admitem retentativa. */
const LEITURAS_CLI_IDEMPOTENTES = Object.freeze([
  "migrationList",
  "listarFuncoes",
  "baixarFuncao",
  "listarSegredos",
]);

function envolverComRetentativa(f, contexto, opcoes) {
  if (typeof f !== "function" || f[JA_COM_RETENTATIVA] === true) return f;
  const embrulhada = (...args) =>
    comUmaRetentativa(() => f.apply(contexto, args), opcoes);
  embrulhada[JA_COM_RETENTATIVA] = true;
  return embrulhada;
}

/**
 * Envolve SOMENTE as leituras CLI idempotentes (`migrationList`,
 * `listarFuncoes`, `baixarFuncao`, `listarSegredos`) presentes como funções em
 * `deps`. Idempotente (não embrulha duas vezes) e devolve o próprio `deps` se
 * nenhuma dessas chaves for função a embrulhar.
 */
export function comRetentativaNasLeiturasCli(deps, opcoes = {}) {
  if (!deps || typeof deps !== "object") return deps;
  const esperaMs = opcoes.esperaMs ?? deps.esperaDeRetentativaMs;
  const cfg = {
    ...(esperaMs === undefined ? {} : { esperaMs }),
    ...(opcoes.tetoEsperaMs === undefined
      ? {}
      : { tetoEsperaMs: opcoes.tetoEsperaMs }),
    ...(opcoes.dormir === undefined ? {} : { dormir: opcoes.dormir }),
    ...(opcoes.agora === undefined ? {} : { agora: opcoes.agora }),
  };
  let mudou = false;
  const trocas = {};
  for (const chave of LEITURAS_CLI_IDEMPOTENTES) {
    const original = deps[chave];
    const embrulhada = envolverComRetentativa(original, deps, cfg);
    if (embrulhada !== original) {
      trocas[chave] = embrulhada;
      mudou = true;
    }
  }
  return mudou ? { ...deps, ...trocas } : deps;
}

/** As leituras por loja (CLI do Supabase e do GitHub) ganham a nova tentativa. */
function comRetentativaNasLeituras(deps) {
  const cfg = {
    ...(deps.esperaDeRetentativaMs === undefined
      ? {}
      : { esperaMs: deps.esperaDeRetentativaMs }),
  };
  const envolver = (f) => envolverComRetentativa(f, deps, cfg);
  return {
    ...deps,
    migrationList: envolver(deps.migrationList),
    listarFuncoes: envolver(deps.listarFuncoes),
    baixarFuncao: envolver(deps.baixarFuncao),
    listarRuns: envolver(deps.listarRuns),
    logDoRun: envolver(deps.logDoRun),
  };
}

// ------------------------------------------------------------------ etapa 3: por loja

/** As partes que a prontidão de uma loja lê, na ordem da release (banco → functions). */
export const PARTES_DA_PRONTIDAO = ["banco", "functions"];

/**
 * `ctx.partes` validado: undefined = as duas (a resposta de sempre, sem o
 * campo `partes`); senão uma lista sem repetição de PARTES_DA_PRONTIDAO,
 * sempre com o banco (as functions só sobem com o banco pronto).
 */
function partesDaProntidao(partes) {
  if (partes === undefined) return null;
  if (
    !Array.isArray(partes) ||
    !partes.length ||
    new Set(partes).size !== partes.length ||
    partes.some((p) => !PARTES_DA_PRONTIDAO.includes(p)) ||
    !partes.includes("banco")
  )
    throw new Error(
      `prontidaoDaLoja: partes inválida ${JSON.stringify(partes)} — uma lista sem repetição de ${PARTES_DA_PRONTIDAO.join(", ")}, sempre com o banco`,
    );
  return PARTES_DA_PRONTIDAO.filter((p) => partes.includes(p));
}

/**
 * A prontidão de UMA loja para a release: o banco (ledger, lotes e a decisão
 * de cada um) e as functions. `ctx.partes: ["banco"]` lê SÓ o banco (o
 * orquestrador da frota anda o banco de cada loja antes das functions):
 * nenhuma leitura de function, `funcoes` vazio, nenhum problema de functions,
 * e o campo `partes` na resposta diz o que foi lido. O banco sai igual ao do
 * padrão. Sem `partes`, a resposta é a de sempre.
 */
export async function prontidaoDaLoja(loja, canal, ctx) {
  const {
    sha,
    deps,
    requeridas,
    funcoesDoSha,
    verifyJwt,
    canais,
    agora,
    topo,
  } = ctx;
  const partes = partesDaProntidao(ctx.partes);
  const r = {
    ref: loja.ref,
    ledgerLido: false,
    faltamMigrations: [],
    lotes: [],
    funcoes: [],
    problemas: [],
    falhasDeLeitura: [],
    bancoPronto: false,
  };
  if (partes) r.partes = partes;
  const base = loja.shasServidos.length === 1 ? loja.shasServidos[0] : null;
  if (!base)
    r.problemas.push(
      `base indefinida (a loja serve ${loja.shasServidos.length} SHAs): toda diferença conta como da release`,
    );
  const problemasAntesDoBanco = r.problemas.length;

  // Migrations — 1/2: o que o ledger da loja registra.
  try {
    const aplicadas = versoesAplicadas(await deps.migrationList(loja.ref));
    r.faltamMigrations = requeridas.filter((v) => !aplicadas.has(v));
    r.ledgerLido = true;
  } catch (e) {
    const msg = `ledger não lido: ${e.message}`;
    r.problemas.push(msg);
    r.falhasDeLeitura.push(msg);
  }
  // As NOVAS (ausentes do SHA que a loja serve) exigem prova de objetos fresca.
  let novas = requeridas;
  if (base) {
    try {
      const naBase = new Set(
        migrationsDaRelease(await deps.listarMigrationsNoSha(base), {
          migrationsForaDaRelease: [],
        }),
      );
      novas = requeridas.filter((v) => !naBase.has(v));
    } catch (e) {
      const msg = `migrations da base ${base.slice(0, 8)} não lidas: ${e.message}`;
      r.problemas.push(msg);
      r.falhasDeLeitura.push(msg);
    }
  }
  // Lote com `soNosRefs` só existe para esses refs (o 60-66 é só da CAF: a Savy
  // nunca exige a 9a nem cai em PARAR por ela).
  const lotes = (canais.provasDeObjetos ?? []).filter(
    (p) => p.soNosRefs === undefined || p.soNosRefs.includes(loja.ref),
  );
  const noLote = (v) => lotes.some((p) => (p.versoes ?? []).includes(v));
  for (const v of novas) {
    if (!noLote(v))
      r.problemas.push(
        `migration nova ${v} sem prova de objetos declarada (canais-de-backend.json provasDeObjetos)`,
      );
  }
  for (const v of r.faltamMigrations) {
    if (!noLote(v))
      r.problemas.push(
        `migration ${v} ausente do ledger e fora de qualquer lote declarado: diagnóstico antes de qualquer apply (nenhum comando automático)`,
      );
  }

  // Migrations — 2/2: cada lote decide o próximo passo seguro (decidirLote).
  const evidencia = async (consulta) => {
    try {
      return await evidenciaDaProva({
        consulta,
        projeto: canal.migrations,
        projetosNoMesmoBanco: canal.projetosNoMesmoBanco ?? [],
        ref: loja.ref,
        sha,
        topo,
        validadeHoras: canais.validadeDaEvidenciaHoras ?? 6,
        agora,
        deps,
      });
    } catch (e) {
      return {
        ok: false,
        estado: "SEM_EVIDENCIA",
        motivo: `não lida: ${e.message}`,
      };
    }
  };
  if (r.ledgerLido) {
    for (const p of lotes) {
      const versoes = (p.versoes ?? []).filter((v) => requeridas.includes(v));
      const faltam = r.faltamMigrations.filter((v) => versoes.includes(v));
      const exigeProva = novas.some((v) => versoes.includes(v));
      if (!versoes.length || (!faltam.length && !exigeProva)) continue;
      const prova = await evidencia(p.consulta);
      const diagnostico = new Map();
      if (faltam.length && prova.estado === "NEGATIVA") {
        for (const c of new Set(
          [
            p.ausenciaConfirmadaPor,
            ...(p.conferenciasAntesDoApply ?? []),
          ].filter(Boolean),
        )) {
          diagnostico.set(c, await evidencia(c));
        }
      }
      const lote = { ...p, versoes };
      const decisao = decidirLote({
        lote,
        faltam,
        exigeProva,
        prova,
        diagnostico,
      });
      r.lotes.push({ consulta: p.consulta, lote, faltam, prova, decisao });
      if (decisao.acao !== "NADA")
        r.problemas.push(
          `lote ${p.consulta} → ${decisao.acao}: ${decisao.motivo}`,
        );
    }
  }
  r.bancoPronto = r.ledgerLido && r.problemas.length === problemasAntesDoBanco;
  if (partes && !partes.includes("functions")) return r;

  // Functions.
  let noAr;
  try {
    noAr = await deps.listarFuncoes(loja.ref);
  } catch (e) {
    const msg = `functions não listadas: ${e.message}`;
    r.problemas.push(msg);
    r.falhasDeLeitura.push(msg);
    return r;
  }
  const porNome = new Map(noAr.map((f) => [f.slug, f]));
  const resultadosFuncoes = await mapearEmParalelo(
    funcoesDoSha,
    DOWNLOADS_EM_PARALELO_POR_LOJA,
    async (nome) => {
      const esperadosSha = arquivosEsperadosNoSha(
        deps.lerArquivoNoSha,
        sha,
        nome,
      );
      const esperadosBase = base
        ? arquivosEsperadosNoSha(deps.lerArquivoNoSha, base, nome)
        : null;
      const viva = porNome.get(nome);
      if (!viva) {
        const mudou =
          esperadosBase === null ||
          [...esperadosSha].some(
            ([c, v]) =>
              normalizar(esperadosBase.get(c) ?? null) !== normalizar(v),
          ) ||
          esperadosBase.size !== esperadosSha.size;
        // `ausente` separa a function que FALTA na loja da deriva de uma function
        // presente com conteúdo velho: só a que falta ganha comando de publicar
        // mesmo sem bloquear (loja nova; ver comandosDeConserto).
        return {
          funcao: {
            nome,
            estado: mudou ? "NAO_PRONTA" : "DERIVA_ANTIGA",
            motivo: "não publicada nesta loja",
            ausente: true,
          },
          falhaDeLeitura: null,
        };
      }
      const esperado = verifyJwt[nome] ?? true;
      if (viva.verify_jwt !== esperado) {
        return {
          funcao: {
            nome,
            estado: "NAO_PRONTA",
            motivo: `verify_jwt ${viva.verify_jwt} no ar, config.toml do SHA diz ${esperado}`,
          },
          falhaDeLeitura: null,
        };
      }
      let baixados;
      try {
        baixados = new Map(
          (await deps.baixarFuncao(loja.ref, nome)).map((a) => [
            a.caminho,
            a.conteudo,
          ]),
        );
      } catch (e) {
        const motivo = `download falhou: ${e.message}`;
        return {
          funcao: {
            nome,
            estado: "NAO_PRONTA",
            motivo,
            falhaDeLeitura: true,
          },
          falhaDeLeitura: `function ${nome}: ${motivo}`,
        };
      }
      const c = classificarFuncao(baixados, esperadosSha, esperadosBase);
      return {
        funcao: {
          nome,
          estado: c.estado,
          motivo: c.divergentes.length ? c.divergentes.join(", ") : "",
        },
        falhaDeLeitura: null,
      };
    },
  );
  for (const item of resultadosFuncoes) {
    r.funcoes.push(item.funcao);
    if (item.falhaDeLeitura !== null)
      r.falhasDeLeitura.push(item.falhaDeLeitura);
  }
  return r;
}

/**
 * As etapas de um passo de conserto. Com disparo: `conferir` (prova SÓ
 * LEITURA), `backfill` (grava só o registro do ledger), `aplicar` (o apply do
 * lote ausente) e `publicar-functions`. Sem disparo: `parado` (decisão do dono
 * ou diagnóstico antes de qualquer comando), `esperar-banco` (functions só
 * depois do banco pronto) e `sem-comando` (function que falta na loja e o
 * canal não publica; não bloqueia).
 */
export const ETAPAS_DE_CONSERTO = [
  "conferir",
  "backfill",
  "aplicar",
  "publicar-functions",
  "parado",
  "esperar-banco",
  "sem-comando",
];

/**
 * O PRÓXIMO passo seguro de uma loja, como DADO, na ordem em que o portão o
 * imprime: [{ loja (ref), parte ("banco", "functions" ou null = a loja
 * inteira), etapa (ETAPAS_DE_CONSERTO), consulta (a do lote, no banco; senão
 * null), nota (o comentário, sem o "# "), disparos: [{ workflow, ref, inputs }]
 * }]. O SHA efetivo do topo do ramo (o `expected_sha` que os workflows exigem
 * igual ao commit do run) e os nomes COMPLETOS dos arquivos de migration,
 * nunca marcador. Só um passo por vez: depois de cada run terminar, o ensaio
 * roda de novo e devolve o seguinte — apply e prova nunca saem juntos, porque
 * a prova antes do fim do apply mediria o banco errado. `comandosDeConserto` é
 * esta lista em texto; o orquestrador da frota dispara daqui, sem reler texto.
 * `inputs` vai na ordem dos `-f` (nenhuma chave é número, então a ordem de
 * inserção vale).
 *
 * ctx: { ramo, topo (40 hex ou null), topoBancoIgual, topoFunctionsIgual, nomesPorVersao }
 */
export function passosDeConserto(loja, pront, canal, ctx) {
  const { ramo, topo, topoBancoIgual, topoFunctionsIgual, nomesPorVersao } =
    ctx;
  const quem = `${loja.titulo} (${loja.ref})`;
  const passo = (
    parte,
    etapa,
    nota,
    { consulta = null, disparos = [] } = {},
  ) => ({
    loja: loja.ref,
    parte,
    etapa,
    consulta,
    nota,
    disparos,
  });
  if (!topo)
    return [
      passo(
        null,
        "parado",
        `${quem}: sem comandos — o topo de origin/${ramo} não foi lido`,
      ),
    ];
  const passos = [];
  const disparo = (workflow, inputs) => ({ workflow, ref: ramo, inputs });
  const conferir = (c, extra = {}) =>
    disparo("conferir-banco-da-loja.yml", {
      consulta: c,
      projeto: canal.migrations,
      expected_sha: topo,
      ...extra,
    });
  const pendentes = pront.lotes.filter((l) => l.decisao.acao !== "NADA");
  if (pendentes.length && !topoBancoIgual) {
    passos.push(
      passo(
        "banco",
        "parado",
        `${quem}: o topo ${topo} tem migrations ou consultas diferentes da release — nenhum comando de banco; publicar a partir de um ramo cujo topo bata com a release`,
      ),
    );
  } else {
    for (const l of pendentes) {
      const d = l.decisao;
      const doLote = (etapa, nota, disparos = []) =>
        passo("banco", etapa, nota, { consulta: l.consulta, disparos });
      if (d.acao === "CONFERIR") {
        passos.push(
          doLote(
            "conferir",
            `${quem} — ${l.consulta}: conferência SÓ LEITURA (${d.consultas.join(", ")}); qualquer ok=false PARA e vai ao dono`,
            d.consultas.map((c) => conferir(c)),
          ),
        );
      } else if (d.acao === "BACKFILL") {
        passos.push(
          doLote(
            "backfill",
            `${quem} — grava SÓ o registro do ledger (${l.faltam.join(", ")}): a pré-checagem da ${l.consulta} roda antes de gravar; nenhuma migration é reaplicada`,
            [
              conferir(l.consulta, {
                gravar_ledger: l.lote.backfillLedger,
                confirmar: "GRAVAR",
              }),
            ],
          ),
        );
      } else if (d.acao === "APLICAR" && l.lote.nuncaAplicar) {
        // Defesa em profundidade: decidirLote já não devolve APLICAR para lote
        // histórico, mas nenhum comando de apply sai dele em hipótese alguma.
        passos.push(
          doLote(
            "parado",
            `${quem} — ${l.consulta}: lote histórico, NUNCA se aplica — sem comando de apply`,
          ),
        );
      } else if (d.acao === "APLICAR") {
        const nomes = d.versoes.map((v) => nomesPorVersao.get(v));
        if (nomes.some((n) => !n)) {
          passos.push(
            doLote(
              "parado",
              `${quem}: arquivo de migration não achado no SHA para ${d.versoes.filter((_, i) => !nomes[i]).join(", ")} — nenhum apply`,
            ),
          );
        } else {
          passos.push(
            doLote(
              "aplicar",
              `${quem} — aplicar o lote AUSENTE (${d.motivo}); o apply grava o ledger na mesma transação. Depois que ele terminar verde, o ensaio pede a prova ${l.consulta}`,
              [
                disparo("aplicar-migrations.yml", {
                  projeto: canal.migrations,
                  expected_sha: topo,
                  migracoes: nomes.join(","),
                }),
              ],
            ),
          );
        }
      } else {
        passos.push(
          doLote("parado", `${quem} — PARADO, sem comando: ${d.motivo}`),
        );
      }
    }
  }
  const naoProntas = pront.funcoes
    .filter((x) => x.estado === "NAO_PRONTA")
    .map((x) => x.nome);
  // O workflow só publica, por este canal, as functions declaradas nele (loja
  // cliente: as cinco financeiras). As outras não ganham comando — o workflow
  // recusaria —, ficam PARADAS pelo nome.
  const publicaveis = new Set(canal.functionsPublicaveis ?? []);
  const fora = naoProntas.filter((n) => !publicaveis.has(n));
  if (fora.length) {
    passos.push(
      passo(
        "functions",
        "parado",
        `${quem} — PARADO, sem comando: functions ${fora.join(", ")} mudaram na release, mas o canal ${canal.functions} só publica ${[...publicaveis].join(", ") || "(nenhuma declarada)"} — decisão do dono antes de publicar`,
      ),
    );
  }
  // A function que FALTA na loja e que a release não mudou (DERIVA_ANTIGA com
  // `ausente`) não bloqueia, mas também ganha o comando: sem ele a loja nova
  // nunca recebia as functions. Mesmas travas das não prontas (canal que
  // publica, banco antes, topo igual). A deriva de function PRESENTE continua
  // sem comando.
  const ausentes = pront.funcoes
    .filter((x) => x.estado === "DERIVA_ANTIGA" && x.ausente === true)
    .map((x) => x.nome);
  const ausentesFora = ausentes.filter((n) => !publicaveis.has(n));
  if (ausentesFora.length) {
    passos.push(
      passo(
        "functions",
        "sem-comando",
        `${quem} — sem comando: functions ${ausentesFora.join(", ")} faltam nesta loja (a release não as mudou; não bloqueiam), mas o canal ${canal.functions} só publica ${[...publicaveis].join(", ") || "(nenhuma declarada)"} — decisão do dono antes de publicar`,
      ),
    );
  }
  // Na ordem de pront.funcoes (a do SHA): sem ausentes, a lista é a de antes.
  const aPublicar = new Set([...naoProntas, ...ausentes]);
  const funcoes = pront.funcoes
    .map((x) => x.nome)
    .filter((n) => aPublicar.has(n) && publicaveis.has(n));
  if (funcoes.length) {
    if (!pront.bancoPronto) {
      passos.push(
        passo(
          "functions",
          "esperar-banco",
          `${quem}: functions ${funcoes.join(", ")} SÓ depois do banco pronto (banco → functions → front); o ensaio seguinte imprime o comando`,
        ),
      );
    } else if (!topoFunctionsIgual) {
      passos.push(
        passo(
          "functions",
          "parado",
          `${quem}: o topo ${topo} tem functions ou config.toml diferentes da release — nenhum comando de functions`,
        ),
      );
    } else {
      passos.push(
        passo(
          "functions",
          "publicar-functions",
          `${quem} — functions da release (banco já pronto)`,
          {
            disparos: [
              disparo("publicar-functions.yml", {
                projeto: canal.functions,
                functions: funcoes.join(","),
                expected_sha: topo,
              }),
            ],
          },
        ),
      );
    }
  }
  return passos;
}

/** Um disparo como comando para colar (valores entre aspas: no PowerShell, vírgula solta vira lista). */
const linhaDoDisparo = (d) =>
  [
    `gh workflow run ${d.workflow} --ref "${d.ref}"`,
    ...Object.entries(d.inputs).map(([k, v]) => `-f "${k}=${v}"`),
  ].join(" ");

/**
 * Os comandos do PRÓXIMO passo seguro de uma loja, prontos para colar: cada
 * passo de `passosDeConserto` vira o comentário (`# nota`) seguido dos seus
 * comandos `gh workflow run`, na mesma ordem.
 *
 * ctx: { ramo, topo (40 hex ou null), topoBancoIgual, topoFunctionsIgual, nomesPorVersao }
 */
export function comandosDeConserto(loja, pront, canal, ctx) {
  return passosDeConserto(loja, pront, canal, ctx).flatMap((p) => [
    `# ${p.nota}`,
    ...p.disparos.map(linhaDoDisparo),
  ]);
}

/**
 * O comando SÓ LEITURA que confere o login de uma loja assinante
 * (.github/workflows/login-da-loja.yml, acao=conferir): endereços, limite de
 * e-mails e quem envia o e-mail. A loja só abre o cadastro para clientes com
 * SIM. Não é passo de conserto do banco (não entra em `comandosDeConserto`, que
 * imprime um passo por vez): sai na prontidão de cada loja, logo depois das
 * functions. `null` sem o topo do ramo — nunca expected_sha vazio.
 */
export function comandoDeConferirLogin(canal, ctx) {
  if (!RE_SHA.test(ctx.topo ?? "")) return null;
  const f = (k, v) => `-f "${k}=${v}"`;
  return [
    `gh workflow run login-da-loja.yml --ref "${ctx.ramo}"`,
    f("projeto", canal.functions),
    f("acao", "conferir"),
    f("expected_sha", ctx.topo),
  ].join(" ");
}

/**
 * O que a prontidão de QUALQUER loja precisa saber da release `sha`, lido uma
 * vez: as migrations exigidas (fora as de politica.migrationsForaDaRelease), as
 * functions publicáveis do SHA, o verify_jwt do config.toml, o nome completo de
 * cada migration por versão e o topo de `canais.ramoDaRelease` (o commit que os
 * workflows de conserto vão rodar), com as duas comparações de árvore que
 * decidem se os comandos de conserto podem sair. Extraído de `publicarRelease`
 * (L8, Lote 4) para o `scripts/frota/estado-da-loja.mjs` conferir UMA loja que
 * acorda contra a release atual com a MESMA régua do portão. Mesma ordem de
 * leituras de antes. `problemas`: o topo não lido (o chamador o trata como
 * bloqueio); qualquer outra falha de leitura sobe como exceção.
 */
export async function contextoDaRelease({
  sha,
  politica,
  canais,
  deps,
  base = null,
}) {
  const problemas = [];
  const requeridas = migrationsDaRelease(
    await deps.listarMigrationsNoSha(sha),
    politica,
  );
  const funcoesDoSha = (await deps.listarFuncoesNoSha(sha)).filter(
    (n) =>
      RE_FUNCAO.test(n) &&
      n !== "_shared" &&
      !(canais.funcoesNaoPublicadas ?? []).includes(n),
  );
  const verifyJwt = verifyJwtDoConfig(
    deps.lerArquivoNoSha(sha, "supabase/config.toml"),
  );
  const nomesPorVersao = new Map();
  for (const nome of await deps.listarMigrationsNoSha(sha)) {
    const m = RE_MIGRATION.exec(nome);
    if (m && !nomesPorVersao.has(m[1])) nomesPorVersao.set(m[1], nome);
  }
  // O topo do ramo é o commit que os workflows vão rodar (expected_sha). Os
  // comandos só saem se ele tiver as MESMAS migrations, consultas e functions
  // da release — senão o run aplicaria/publicaria outra coisa.
  const ramo = canais.ramoDaRelease;
  let topo = null;
  try {
    const t = String(await deps.topoDoRamo(ramo)).trim();
    if (!RE_SHA.test(t))
      throw new Error(`resposta inválida "${t.slice(0, 50)}"`);
    topo = t;
  } catch (e) {
    problemas.push({
      alvo: `ramo ${ramo}`,
      motivo: `topo de origin/${ramo} não lido (${e.message}): sem comandos de conserto`,
    });
  }
  const consultasDosLotes = [
    ...new Set(
      (canais.provasDeObjetos ?? [])
        .flatMap((p) => [
          p.consulta,
          p.ausenciaConfirmadaPor,
          ...(p.conferenciasAntesDoApply ?? []),
        ])
        .filter(Boolean),
    ),
  ];
  const topoBancoIgual = topo
    ? await deps.arvoreIgual(topo, sha, [
        "supabase/migrations",
        ...consultasDosLotes.map(
          (c) => `scripts/publicacao/consultas/${c}.sql`,
        ),
      ])
    : false;
  const topoFunctionsIgual = topo
    ? await deps.arvoreIgual(topo, sha, [
        "supabase/functions",
        "supabase/config.toml",
      ])
    : false;
  // C7 Bloco B (B3): calcula a exigência de backend contra a base única da
  // frota uma única vez. Sem `base`, falha fechada sem leituras extras.
  const exigencia = await exigenciaDaRelease({
    base,
    sha,
    politica,
    canais,
    deps,
  });
  const ctxConserto = {
    ramo,
    topo,
    topoBancoIgual,
    topoFunctionsIgual,
    nomesPorVersao,
  };
  return {
    requeridas,
    funcoesDoSha,
    verifyJwt,
    nomesPorVersao,
    ramo,
    topo,
    topoBancoIgual,
    topoFunctionsIgual,
    exigencia,
    ctxConserto,
    problemas,
  };
}

// ------------------------------------------------------------------ passo 4b: reserva da caderneta

/** Propagação da Global Config (até 10 s, doc da Vercel): grava, espera, promove. */
export const ESPERA_DA_RESERVA_MS = 10000;

/**
 * O passo 4b (PLANO-RESERVA-DA-CADERNETA-26-11, T9), a partir do inventário
 * que o portão JÁ leu. Só roda sem bloqueio nas etapas 1–3. Devolve
 * { linhas, bloqueios }:
 *  - desligada (politica.json globalConfigId null ou sem o bloco): só avisa;
 *  - configuração fora do formato: bloqueia;
 *  - ensaio: SÓ LÊ a store e mostra a diferença; bloqueia o que faria o
 *    --promover recusar (endereço indeterminado, reserva recusada, store não
 *    lida), para o "PRONTO" do ensaio continuar valendo para o --promover;
 *  - --promover: `gravarReserva` (grava só se a LISTA de lojas mudou, relê e
 *    confere); gravada = espera a propagação antes do promote; qualquer outro
 *    desfecho (recusa, falha, cota) bloqueia e o front NÃO é promovido;
 *  - C7 Bloco B (B6): quando há lojas puladas por banco fora (`bancoForaPulados`,
 *    cada item `{ ref, nome, dominio }`), NUNCA grava/encolhe a store; só
 *    libera se não houver outro indeterminado/recusa, a reserva atual for lida
 *    e válida, preservar cada domínio pulado apontando para o mesmo `ref` e a
 *    lista de lojas (ativas + preservadas) for idêntica à atual.
 * `lojasObrigatorias` já vem SEM as lojas fora do ar por decisão: a reserva só
 * leva loja ativa (D3), e loja adormecida não pode travar a publicação.
 */
export async function passoDaReserva({
  config,
  inventario,
  politica,
  sha,
  agora,
  lojasObrigatorias,
  promover,
  api,
  esperar,
  bancoForaPulados = [],
}) {
  const linhas = ["## 4b. Reserva da caderneta", ""];
  const bloqueios = [];
  const alvo = "reserva da caderneta";
  if (config.globalConfigId === null) {
    linhas.push(
      `AVISO: ${config.motivo ?? "a reserva da caderneta não está configurada."} A publicação segue sem a reserva.`,
      "",
    );
    return { linhas, bloqueios };
  }
  if (!config.configurada) {
    bloqueios.push({
      alvo: "scripts/frota/politica.json",
      motivo: config.motivo,
    });
    linhas.push(`BLOQUEADO: ${config.motivo}`, "");
    return { linhas, bloqueios };
  }
  const nova = montarReserva(inventario, { sha, agora, politica });
  const indeterminados = enderecosIndeterminados(inventario, politica);
  linhas.push(
    `Montada: ${Object.keys(nova.hosts).length} endereços de lojas ativas.`,
  );

  const puladosBancoFora = Array.isArray(bancoForaPulados)
    ? bancoForaPulados
    : [];
  if (puladosBancoFora.length > 0) {
    const bloquearReserva = (motivo) => {
      bloqueios.push({
        alvo,
        motivo: promover
          ? `${motivo}. O front NÃO foi promovido: sem a reserva em dia, uma loja da lista nova ficaria fora do ar se a caderneta cair`
          : `o --promover recusaria: ${motivo}`,
      });
    };
    const entradaValida = puladosBancoFora.every(
      (b) =>
        typeof b?.dominio === "string" &&
        b.dominio.length > 0 &&
        typeof b?.ref === "string" &&
        RE_REF.test(b.ref),
    );
    if (!entradaValida) {
      bloquearReserva(
        "lista de lojas puladas por banco fora inválida para conferência da reserva",
      );
      linhas.push("BLOQUEADO (entrada inválida).", "");
      return { linhas, bloqueios };
    }
    const dominiosPulados = new Set(puladosBancoFora.map((b) => b.dominio));
    const refsPulados = new Set(puladosBancoFora.map((b) => b.ref));
    const indeterminadosOutros = indeterminados.filter(
      (i) => !dominiosPulados.has(i.dominio),
    );
    const lojasObrigatoriasAtivas = lojasObrigatorias.filter(
      (l) => !refsPulados.has(l.ref),
    );
    for (const p of [
      ...problemasDosIndeterminados(indeterminadosOutros),
      ...problemasDaReserva(nova, {
        lojasObrigatorias: lojasObrigatoriasAtivas,
      }),
    ])
      bloquearReserva(p);
    let atual;
    try {
      atual = await lerReservaAtual(api, config);
    } catch (e) {
      bloquearReserva(
        `reserva atual não lida (não é possível preservar lojas com banco fora): ${e.message}`,
      );
      linhas.push("Na store: NÃO LIDA.", "");
      return { linhas, bloqueios };
    }
    if (atual === null) {
      bloquearReserva(
        `nenhuma reserva gravada ainda na store e há endereço(s) com banco fora do ar (${[...dominiosPulados].sort().join(", ")}): a reserva não pode ser gravada sem eles`,
      );
      linhas.push("Na store: nenhuma reserva gravada ainda.", "");
      return { linhas, bloqueios };
    }
    const hostsAtuais =
      atual && typeof atual.hosts === "object" && atual.hosts !== null
        ? atual.hosts
        : null;
    const preservados = {};
    let todosPreservados = true;
    for (const b of puladosBancoFora) {
      const esperadoU = `https://${b.ref}.supabase.co`;
      const entrada =
        hostsAtuais && Object.hasOwn(hostsAtuais, b.dominio)
          ? hostsAtuais[b.dominio]
          : null;
      if (!entrada || typeof entrada !== "object" || entrada.u !== esperadoU) {
        todosPreservados = false;
        bloquearReserva(
          `o endereço ${b.dominio} (${b.nome ?? b.ref}, ${b.ref}) está com o banco fora do ar e não está preservado com o mesmo ref na reserva atual da store`,
        );
      } else {
        preservados[b.dominio] = entrada;
      }
    }
    const novaPreservada = {
      ...nova,
      hosts: { ...nova.hosts, ...preservados },
    };
    const dif = diferenca(atual, novaPreservada);
    if (todosPreservados && mesmaListaDeLojas(atual, novaPreservada)) {
      linhas.push(
        "Na store: reserva lida.",
        `Preservada sem gravar: os endereços com banco fora do ar (${[...dominiosPulados].sort().join(", ")}) seguem na reserva atual, e nenhuma outra loja entra, sai ou muda.`,
        "",
        ...descreverDiferenca(dif),
        "",
      );
    } else {
      if (todosPreservados) {
        bloquearReserva(
          `a lista de lojas mudou ou a reserva atual está fora do formato enquanto há endereço(s) com banco fora do ar (${[...dominiosPulados].sort().join(", ")}): a reserva não é sobrescrita para não remover loja com banco fora`,
        );
      }
      linhas.push(
        "Na store: reserva lida (BLOQUEADO: não sobrescrita enquanto houver banco fora).",
        "",
        ...descreverDiferenca(dif),
        "",
      );
    }
    return { linhas, bloqueios };
  }

  if (!promover) {
    for (const p of [
      ...problemasDosIndeterminados(indeterminados),
      ...problemasDaReserva(nova, { lojasObrigatorias }),
    ])
      bloqueios.push({ alvo, motivo: `o --promover recusaria: ${p}` });
    let atual;
    try {
      atual = await lerReservaAtual(api, config);
    } catch (e) {
      bloqueios.push({
        alvo,
        motivo: `reserva atual não lida (o --promover também não gravaria): ${e.message}`,
      });
      linhas.push("Na store: NÃO LIDA.", "");
      return { linhas, bloqueios };
    }
    linhas.push(
      atual === null
        ? "Na store: nenhuma reserva gravada ainda."
        : "Na store: reserva lida.",
      mesmaListaDeLojas(atual, nova)
        ? "Igual à atual (só a lista de lojas conta): o --promover não gravaria nada."
        : "Diferente da atual: o --promover gravaria a reserva antes de promover.",
      "",
      ...descreverDiferenca(diferenca(atual, nova)),
      "",
    );
    return { linhas, bloqueios };
  }

  const r = await gravarReserva({
    nova,
    api,
    config,
    lojasObrigatorias,
    indeterminados,
  });
  if (r.diferenca) linhas.push("", ...descreverDiferenca(r.diferenca));
  if (r.estado === "igual")
    linhas.push(
      "",
      "Igual à atual (só a lista de lojas conta): nada gravado.",
      "",
    );
  else if (r.estado === "gravada") {
    linhas.push(
      "",
      `Gravada e conferida na releitura. Esperando ${ESPERA_DA_RESERVA_MS / 1000} s para a Global Config propagar antes de promover.`,
      "",
    );
    await esperar(ESPERA_DA_RESERVA_MS);
  } else {
    // Cota tem mensagem e alvo próprios: nada está quebrado, o plano grátis
    // só não aceita mais gravações neste mês.
    const alvoDaFalha =
      r.estado === "cota"
        ? "reserva da caderneta (cota de gravações da Vercel)"
        : alvo;
    for (const m of r.motivos)
      bloqueios.push({
        alvo: alvoDaFalha,
        motivo: `${m}. O front NÃO foi promovido: sem a reserva em dia, uma loja da lista nova ficaria fora do ar se a caderneta cair`,
      });
    linhas.push(`BLOQUEADO (${r.estado}).`, "");
  }
  return { linhas, bloqueios };
}

// ------------------------------------------------------------------ orquestração

export async function publicarRelease(opcoes, deps) {
  const { sha, deploymentId, promover } = opcoes;
  const politica = deps.politica;
  const canais = deps.canais;
  const agora = deps.agora ? deps.agora() : Date.now();
  const bloqueios = [];
  const linhas = [
    "# Publicação central da release",
    "",
    `Release: \`${sha}\` · candidato: \`${deploymentId}\` · ${new Date(agora).toISOString()}`,
    "",
  ];

  // A reserva da caderneta (passo 4b): desligada = politica.json sem a store
  // (globalConfigId null, ou sem o bloco); aí nada a exige.
  const configReserva = configDaReserva(politica);

  // 1. candidato
  const cand = await conferirCandidato({
    sha,
    deploymentId,
    politica,
    vercelApi: deps.vercelApi,
    fetchImpl: deps.fetchImpl,
    exigirReserva: configReserva.globalConfigId !== null,
  });
  linhas.push(
    "## 1. Candidato",
    cand.ok
      ? `OK: ${cand.deployment.url} (READY, produção, codeSha da release)`
      : "BLOQUEADO",
    "",
  );
  for (const p of cand.problemas)
    bloqueios.push({ alvo: `deployment ${deploymentId}`, motivo: p });

  const notasDaVersao = conferirNotasDaVersao(
    cand.deployment?.codeVersion,
    sha,
    deps.lerArquivoNoSha,
  );
  linhas.push(
    notasDaVersao.ok
      ? `- nota da versão: OK: ${notasDaVersao.versao} em ${notasDaVersao.arquivo}`
      : `- nota da versão: BLOQUEADO: ${notasDaVersao.problemas.join("; ")}`,
    "",
  );
  for (const p of notasDaVersao.problemas)
    bloqueios.push({ alvo: notasDaVersao.arquivo, motivo: p });

  // 2. inventário oficial + identidade/isolamento/canônico antes do promote
  const inventario = await deps.inventariar(politica);
  const {
    lojas,
    foraDoAr,
    bancoFora,
    chavesPorRef,
    problemas: probInv,
  } = lojasDoInventario(inventario, politica);
  const semBackend = new Set(
    (politica.lojasSemBackendGerenciado ?? []).map((l) => l.ref),
  );
  // A lista de aliases pode vir completa segundo a Vercel e ainda omitir uma loja.
  const lojasObrigatorias = Object.entries(canais.canais)
    .filter(([ref]) => !semBackend.has(ref))
    .map(([ref, canal]) => ({ ref, nome: canal.nome }));
  // Loja fora do ar por decisão FOI sondada (a resposta provou quem ela é).
  const refsSondados = new Set([
    ...lojas.map((l) => l.ref),
    ...foraDoAr.map((l) => l.ref),
  ]);
  for (const p of probInv) bloqueios.push({ alvo: "inventário", motivo: p });
  // IKCOUS e Savy nunca dormem: uma delas fora do ar é incidente, não decisão.
  // Sem a lista na política não dá para provar que a loja parada não é uma
  // delas: com loja fora do ar, bloqueia.
  const nuncaDormem = politica.lojasQueNuncaDormem;
  if (foraDoAr.length && !Array.isArray(nuncaDormem))
    bloqueios.push({
      alvo: "scripts/frota/politica.json",
      motivo:
        "há loja fora do ar e a política não tem lojasQueNuncaDormem: sem a lista não há como provar que não é a IKCOUS ou a Savy",
    });
  const refsQueNuncaDormem = new Set(
    (Array.isArray(nuncaDormem) ? nuncaDormem : []).map((l) => l?.ref),
  );
  for (const l of foraDoAr) {
    if (!refsQueNuncaDormem.has(l.ref)) continue;
    bloqueios.push({
      alvo: `${canais.canais[l.ref]?.nome ?? l.ref} (${l.ref})`,
      motivo: `loja de politica.json lojasQueNuncaDormem está ${l.estado} em ${l.dominios.join(", ")}: acordar no cadastro (frota_lojas.estado) antes de publicar`,
    });
  }
  const producaoAnterior = inventario.vercel?.producaoOficial ?? null;
  if (
    typeof producaoAnterior !== "string" ||
    !RE_DEPLOYMENT.test(producaoAnterior)
  ) {
    bloqueios.push({
      alvo: "inventário",
      motivo:
        "produção oficial do projeto não lida (sem ela não há rollback exato)",
    });
  }
  const antes = await deps.conferirFrota(politica, sha, inventario, {
    lojasObrigatorias,
  });
  linhas.push(
    "## 2. Inventário oficial (aliases do projeto + ficha do porteiro)",
    `${inventario.dominios?.length ?? 0} endereços; produção oficial antes: \`${producaoAnterior ?? "não lida"}\``,
    "",
    "| Loja | Ref | Endereços | SHA servido | Backend |",
    "|---|---|---|---|---|",
  );
  for (const l of lojas) {
    const papel = semBackend.has(l.ref)
      ? "teste: só front (política)"
      : canais.canais[l.ref]
        ? `assinante (${canais.canais[l.ref].migrations})`
        : "ASSINANTE SEM CANAL";
    linhas.push(
      `| ${celula(l.titulo)} | ${l.ref} | ${celula(l.dominios.join(", "))} | ${l.shasServidos.map((s) => s.slice(0, 8)).join(", ")} | ${papel} |`,
    );
  }
  linhas.push(
    "",
    "## Lojas adormecidas/encerradas (não recebem esta release; ao acordar recebem tudo)",
    "",
  );
  if (foraDoAr.length === 0) linhas.push("- nenhuma");
  else {
    linhas.push("| Loja | Ref | Estado | Endereços |", "|---|---|---|---|");
    for (const l of foraDoAr)
      linhas.push(
        `| ${celula(canais.canais[l.ref]?.nome ?? "(sem canal)")} | ${l.ref} | ${l.estado} | ${celula(l.dominios.join(", "))} |`,
      );
  }
  linhas.push("");

  // 3. prontidão
  const baseDaFrota = baseUnicaDaFrota(lojas);
  const {
    requeridas,
    funcoesDoSha,
    verifyJwt,
    ramo,
    topo,
    topoBancoIgual,
    topoFunctionsIgual,
    exigencia,
    ctxConserto,
    problemas: problemasDoContexto,
  } = await contextoDaRelease({
    sha,
    politica,
    canais,
    deps,
    base: baseDaFrota,
  });
  const sobreOTopo = topo
    ? ` (migrations/consultas ${topoBancoIgual ? "iguais" : "DIFERENTES"} e functions ${topoFunctionsIgual ? "iguais" : "DIFERENTES"} às da release)`
    : "";
  linhas.push(
    "## 3. Prontidão das lojas assinantes",
    "",
    `Topo de origin/${ramo}: \`${topo ?? "não lido"}\`${sobreOTopo}`,
    "",
  );
  const consertos = [];
  const avisos = [];
  const puladasPendentes = [];
  // C7 Bloco B (B5/B6): quarentena na troca do site — falha fechada se a chave
  // estiver desligada/torta, se a exigência não for vazia, ou se não der para
  // provar quem são o canário e as lojas que nunca dormem (IKCOUS/Savy).
  const quarentena = normalizarQuarentena(politica?.quarentena);
  const refsProtegidos = refsProtegidosDe(politica);
  const canaisEntries = Object.entries(canais?.canais ?? {});
  const canariosDosCanais = canaisEntries
    .filter(([, c]) => c?.canario === true)
    .map(([ref]) => ref);
  const canarioValido =
    canaisEntries.every(
      ([, c]) => c?.canario === undefined || typeof c?.canario === "boolean",
    ) &&
    canariosDosCanais.length === 1 &&
    RE_REF.test(canariosDosCanais[0]);
  const protegidas =
    refsProtegidos.length > 0 && canarioValido
      ? new Set([...refsProtegidos, canariosDosCanais[0]])
      : null;
  const quarentenaPodePular =
    quarentena.ativa === true &&
    exigencia.vazia === true &&
    protegidas !== null;

  // C7 Bloco B (B6): banco da loja fora do ar (503 banco-indisponivel) antes
  // do promote. Sem quarentena ligada + exigência vazia, bloqueia com o texto
  // de hoje. Ligada e com exigência vazia, só vira aviso quando TODAS as
  // provas fecham: todas as protegidas responderam ativas, o domínio é
  // univocamente o `enderecoDeReserva` de uma loja assinante comum não
  // sondada, serve a mesma `baseDaFrota`, e a conferência antes do promote não
  // aponta nenhum outro problema além de BANCO_INDISPONIVEL.
  const refsPorEndereco = new Map();
  for (const [ref, canal] of canaisEntries) {
    if (!RE_REF.test(ref)) continue;
    const dom = canal?.enderecoDeReserva;
    if (typeof dom !== "string" || !dom) continue;
    const lista = refsPorEndereco.get(dom) ?? [];
    lista.push(ref);
    refsPorEndereco.set(dom, lista);
  }
  const refsAtivos = new Set(lojas.map((l) => l.ref));
  const todasProtegidasAtivas =
    protegidas !== null && [...protegidas].every((ref) => refsAtivos.has(ref));
  const sondasPorDominio = new Map();
  for (const s of inventario?.sondas ?? []) {
    const lista = sondasPorDominio.get(s?.dominio) ?? [];
    lista.push(s);
    sondasPorDominio.set(s?.dominio, lista);
  }
  const antesPorDominio = new Map();
  for (const r of antes?.resultados ?? []) {
    const lista = antesPorDominio.get(r?.dominio) ?? [];
    lista.push(r);
    antesPorDominio.set(r?.dominio, lista);
  }
  const bancoForaPulados = [];
  const bancoForaBloqueando = [];
  const refsPuladosPorBancoFora = new Set();
  const dominiosBancoForaPulados = new Set();
  for (const dominio of bancoFora) {
    if (!quarentenaPodePular) {
      bloqueios.push({
        alvo: `banco da loja em ${dominio}`,
        motivo: motivoDoBancoForaAntes(dominio),
      });
      bancoForaBloqueando.push(dominio);
      continue;
    }
    const refsDoDom = refsPorEndereco.get(dominio) ?? [];
    const refDono = refsDoDom.length === 1 ? refsDoDom[0] : null;
    const sondasDom = sondasPorDominio.get(dominio) ?? [];
    const shaDom =
      sondasDom.length === 1 ? (sondasDom[0]?.versao?.codeSha ?? null) : null;
    const resAntes = antesPorDominio.get(dominio) ?? [];
    const rAntes = resAntes.length === 1 ? resAntes[0] : null;
    const achadosAntes = Array.isArray(rAntes?.achados) ? rAntes.achados : [];
    const temBancoIndisponivel =
      rAntes !== null &&
      (achadosAntes.some((a) => a?.classe === "BANCO_INDISPONIVEL") ||
        (!achadosAntes.length && rAntes.classe === "BANCO_INDISPONIVEL"));
    const outrosProblemasAntes = rAntes
      ? problemasAntesDoPromote({ resultados: [rAntes] }, sha, {
          aceitarBancoForaEm: new Set([dominio]),
        })
      : ["sem resultado na conferência antes do promote"];

    let motivoDaRecusa = null;
    if (refDono === null) {
      motivoDaRecusa =
        "o endereço não corresponde univocamente ao enderecoDeReserva de uma loja assinante cadastrada";
    } else if (protegidas.has(refDono)) {
      motivoDaRecusa = "é loja protegida (canário ou lojasQueNuncaDormem)";
    } else if (!todasProtegidasAtivas) {
      motivoDaRecusa =
        "nem todas as lojas protegidas (canário e lojasQueNuncaDormem) responderam ativas no inventário";
    } else if (semBackend.has(refDono)) {
      motivoDaRecusa = "loja fora da lista de assinantes gerenciados";
    } else if (refsSondados.has(refDono)) {
      motivoDaRecusa =
        "a loja já respondeu em outro endereço do inventário (estado contraditório)";
    } else if (refsPuladosPorBancoFora.has(refDono)) {
      motivoDaRecusa = "loja já registrada em outro endereço com banco fora";
    } else if (
      typeof shaDom !== "string" ||
      !RE_SHA.test(shaDom) ||
      shaDom !== baseDaFrota
    ) {
      motivoDaRecusa = "o endereço não serve a base única da frota";
    } else if (!temBancoIndisponivel || outrosProblemasAntes.length > 0) {
      motivoDaRecusa =
        "a conferência antes do promote apontou outro problema além de BANCO_INDISPONIVEL";
    }

    if (motivoDaRecusa !== null) {
      bloqueios.push({
        alvo: `banco da loja em ${dominio}`,
        motivo: motivoDoBancoForaAntes(dominio, {
          pulada: false,
          motivoDaRecusa,
        }),
      });
      bancoForaBloqueando.push(dominio);
      continue;
    }

    const nome = canais.canais[refDono]?.nome || refDono;
    const bloqueiosDaLoja = [
      {
        alvo: `banco da loja em ${dominio}`,
        motivo: motivoDoBancoForaAntes(dominio, {
          pulada: false,
          motivoDaRecusa: "teto de lojas puladas atingido",
        }),
      },
      ...problemasLojasNaoSondadas([{ ref: refDono, nome }], new Set(), [
        dominio,
      ]).map((p) => ({ alvo: "inventário", motivo: p })),
      ...problemasAntesDoPromote({ resultados: [rAntes] }, sha).map((p) => ({
        alvo: "frota (antes do promote)",
        motivo: p,
      })),
    ];
    avisos.push({
      ref: refDono,
      nome,
      motivo: motivoDoBancoForaAntes(dominio, { pulada: true }),
    });
    puladasPendentes.push({ bloqueiosDaLoja, consertosDaLoja: [] });
    bancoForaPulados.push({ ref: refDono, nome, dominio });
    refsPuladosPorBancoFora.add(refDono);
    dominiosBancoForaPulados.add(dominio);
  }
  const refsSondadosOuPulados = new Set([
    ...refsSondados,
    ...refsPuladosPorBancoFora,
  ]);
  for (const p of problemasLojasNaoSondadas(
    lojasObrigatorias,
    refsSondadosOuPulados,
    bancoForaBloqueando,
  ))
    bloqueios.push({ alvo: "inventário", motivo: p });
  for (const p of problemasAntesDoPromote(antes, sha, {
    aceitarBancoForaEm: dominiosBancoForaPulados,
  }))
    bloqueios.push({ alvo: "frota (antes do promote)", motivo: p });
  bloqueios.push(...problemasDoContexto);
  // Duas fases, para o resultado ser IGUAL ao do laço em série de antes:
  //  (1) as leituras de cada loja (rede, CLI) rodam em paralelo, até
  //      PRONTIDAO_LOJAS_EM_PARALELO por vez, e não mexem em nada compartilhado
  //      (`prontidaoDaLoja` só devolve o seu registro);
  //  (2) o relatório, os bloqueios e os comandos de conserto são montados
  //      depois, UMA loja por vez, na ordem do inventário.
  // Uma exceção em qualquer loja derruba o portão (fail-closed), como antes.
  const depsDaProntidao = comRetentativaNasLeituras(deps);
  const limiteDeLojas = Math.min(
    PRONTIDAO_LOJAS_EM_PARALELO,
    Number.isInteger(Number(deps.lojasEmParalelo)) &&
      Number(deps.lojasEmParalelo) >= 1
      ? Number(deps.lojasEmParalelo)
      : PRONTIDAO_LOJAS_EM_PARALELO,
  );
  // Progresso (stderr, via deps.progresso): UMA linha por loja lida, na ordem
  // em que TERMINAM (n/total sobe de 1 até o total). Só informa: o destino que
  // falhar nunca muda o que o portão decide, e a loja só-front não conta.
  const totalComProntidao = lojas.filter((l) => !semBackend.has(l.ref)).length;
  const relogioMs =
    typeof deps.relogioMs === "function" ? deps.relogioMs : Date.now;
  let terminadas = 0;
  const avisarProgresso = (loja, pront, inicio) => {
    const indice = terminadas++;
    if (typeof deps.progresso !== "function") return;
    try {
      deps.progresso(
        linhaDeProgressoDaProntidao({
          indice,
          total: totalComProntidao,
          ref: loja.ref,
          pront,
          ms: relogioMs() - inicio,
        }),
      );
    } catch {
      // a linha de progresso nunca bloqueia nem libera a release
    }
  };
  const prontidoes = await mapearEmParalelo(
    lojas,
    limiteDeLojas,
    async (loja) => {
      if (semBackend.has(loja.ref)) return null;
      const inicio = relogioMs();
      const canal = canais.canais[loja.ref];
      const pront = canal
        ? await prontidaoDaLoja(loja, canal, {
            sha,
            deps: depsDaProntidao,
            requeridas,
            funcoesDoSha,
            verifyJwt,
            canais,
            agora,
            topo,
          })
        : null;
      avisarProgresso(loja, pront, inicio);
      return pront;
    },
  );
  for (const [indice, loja] of lojas.entries()) {
    if (semBackend.has(loja.ref)) continue;
    const canal = canais.canais[loja.ref];
    if (!canal) {
      bloqueios.push({
        alvo: `${loja.titulo} (${loja.ref})`,
        motivo:
          "loja assinante sem canal de backend: cadastrar o alvo nos workflows e em canais-de-backend.json (ou, se for loja de teste, em politica.json) antes de publicar",
      });
      continue;
    }
    const pront = prontidoes[indice];
    const naoProntas = pront.funcoes.filter((f) => f.estado === "NAO_PRONTA");
    const derivas = pront.funcoes.filter((f) => f.estado === "DERIVA_ANTIGA");
    linhas.push(
      `### ${loja.titulo} (${loja.ref})`,
      `- migrations da release: ${requeridas.length}; faltam no ledger: ${!pront.ledgerLido ? "NÃO LIDO" : pront.faltamMigrations.length ? pront.faltamMigrations.join(", ") : "nenhuma"}`,
      ...pront.lotes.map(
        (l) =>
          `- lote ${l.consulta}: ${l.decisao.acao} — prova ${l.prova.estado}: ${l.prova.motivo}`,
      ),
      `- functions: ${pront.funcoes.filter((f) => f.estado === "EM_DIA").length} em dia, ${naoProntas.length} não prontas${naoProntas.length ? ` (${naoProntas.map((f) => `${f.nome}: ${f.motivo}`).join("; ")})` : ""}`,
      ...(derivas.length
        ? [
            `- deriva antiga (não bloqueia esta release): ${derivas.map((f) => `${f.nome} — ${f.motivo}`).join("; ")}`,
          ]
        : []),
      comandoDeConferirLogin(canal, ctxConserto)
        ? `- login (só leitura; a loja só abre o cadastro para clientes com SIM): \`${comandoDeConferirLogin(canal, ctxConserto)}\``
        : `- login: sem comando — o topo de origin/${ctxConserto.ramo} não foi lido`,
      ...pront.problemas.map((p) => `- problema: ${p}`),
      "",
    );
    // `origem: "prontidao"` + `ref`: o bloqueio é do banco/functions DESTA
    // loja (o que o orquestrador da frota anda); o resto bloqueia a frota toda
    const daProntidao = { ref: loja.ref, origem: "prontidao" };
    const bloqueiosDaLoja = [
      ...pront.problemas.map((p) => ({
        alvo: `${loja.titulo} (${loja.ref})`,
        motivo: p,
        ...daProntidao,
      })),
      ...naoProntas.map((f) => ({
        alvo: `${loja.titulo} (${loja.ref})`,
        motivo: `function ${f.nome}: ${f.motivo}`,
        ...daProntidao,
      })),
    ];
    const consertosDaLoja = comandosDeConserto(loja, pront, canal, ctxConserto);
    const falhasDeLeituraSet = new Set(pront.falhasDeLeitura ?? []);
    const soFalhaDeLeitura =
      bloqueiosDaLoja.length > 0 &&
      falhasDeLeituraSet.size > 0 &&
      pront.faltamMigrations.length === 0 &&
      pront.lotes.every((l) => l.decisao?.acao === "NADA") &&
      pront.problemas.every((p) => falhasDeLeituraSet.has(p)) &&
      naoProntas.every((f) => f.falhaDeLeitura === true);
    if (quarentenaPodePular && !protegidas.has(loja.ref) && soFalhaDeLeitura) {
      avisos.push({
        ref: loja.ref,
        nome: canal.nome || loja.titulo || loja.ref,
        motivo: bloqueiosDaLoja.map((b) => b.motivo).join("; "),
      });
      puladasPendentes.push({ bloqueiosDaLoja, consertosDaLoja });
      continue;
    }
    bloqueios.push(...bloqueiosDaLoja);
    if (consertosDaLoja.length) consertos.push(...consertosDaLoja, "");
  }
  // C7 Bloco B (B7): teto também na troca do site (denominador = lojas ativas
  // assinantes sondadas + puladas por banco fora, sem adormecidas nem lojas de
  // teste). Acima do teto, todos os avisos voltam a ser bloqueios + bloqueio global.
  if (avisos.length) {
    const totalAtivasParaTeto = totalComProntidao + bancoForaPulados.length;
    const teto = tetoDeParadas(quarentena, totalAtivasParaTeto);
    if (totalAtivasParaTeto < 1 || avisos.length > teto) {
      const totalPuladas = avisos.length;
      for (const p of puladasPendentes) {
        bloqueios.push(...p.bloqueiosDaLoja);
        if (p.consertosDaLoja.length) consertos.push(...p.consertosDaLoja, "");
      }
      bloqueios.push({
        alvo: "quarentena",
        motivo: `lojas puladas demais: problema da ferramenta ou da versão (${totalPuladas} de ${totalAtivasParaTeto} lojas ativas, teto ${teto})`,
      });
      avisos.length = 0;
      bancoForaPulados.length = 0;
    }
  }
  // C7 Bloco B (B8): seção nova antes da seção 4, só quando há lojas puladas.
  if (avisos.length) {
    linhas.push(
      "## Lojas puladas nesta versão (continuam como estão; consertar depois)",
      "",
      "| Loja | Ref | Motivo |",
      "|---|---|---|",
    );
    for (const a of avisos)
      linhas.push(`| ${celula(a.nome)} | ${a.ref} | ${celula(a.motivo)} |`);
    linhas.push("");
  }
  // Sem bloqueio, o único conserto possível é o de function que FALTA numa loja
  // e que a release não mudou (não bloqueia): os comandos saem aqui, porque a
  // seção 4 só os imprime quando há bloqueio. Quando o bloco só tem linhas
  // "# … sem comando" (canal que não publica, topo diferente), o título não
  // promete comando.
  if (!bloqueios.length && consertos.length) {
    linhas.push(
      `Functions que faltam em loja (NÃO bloqueiam esta release: a release não as mudou). ${consertos.some((l) => l.startsWith("gh ")) ? "Para publicá-las:" : "Nenhuma tem comando de publicar daqui; o motivo:"}`,
      "```",
      ...consertos,
      "```",
      "",
    );
  }

  // 4b. reserva da caderneta: só sem bloqueio (nunca grava para uma release
  // que não vai ao ar). Ensaio só lê; --promover grava ANTES do promote, e o
  // que ele recusar entra nos bloqueios abaixo: o front não é promovido.
  if (!bloqueios.length) {
    const foraDoArRefs = new Set(foraDoAr.map((l) => l.ref));
    const passo = await passoDaReserva({
      config: configReserva,
      inventario,
      politica,
      sha,
      agora,
      lojasObrigatorias: lojasObrigatorias.filter(
        (l) => !foraDoArRefs.has(l.ref),
      ),
      promover,
      api: deps.reservaApi,
      esperar:
        deps.esperar ?? ((ms) => new Promise((ok) => setTimeout(ok, ms))),
      bancoForaPulados,
    });
    linhas.push(...passo.linhas);
    bloqueios.push(...passo.bloqueios);
  }

  // 4. portão
  if (bloqueios.length) {
    linhas.push(
      "## 4. BLOQUEADO — o front NÃO foi promovido",
      "",
      "| Alvo | Motivo |",
      "|---|---|",
    );
    for (const b of bloqueios)
      linhas.push(`| ${celula(b.alvo)} | ${celula(b.motivo)} |`);
    if (consertos.length) {
      consertos.push(
        "# quando cada run acima terminar (gh run watch <id>), o ensaio de novo imprime o passo seguinte:",
        `node scripts/frota/publicar-release.mjs --sha ${sha} --deployment ${deploymentId}`,
      );
      linhas.push(
        "",
        "Próximo passo seguro (um por vez; nada aqui reaplica migration já no banco):",
        "```",
        ...consertos,
        "```",
      );
    }
    return {
      codigo: 1,
      relatorio: linhas.join("\n"),
      bloqueios,
      avisos,
      notasDaVersao,
      consertos,
      lojas,
      lojasForaDoAr: foraDoAr,
      producaoAnterior,
    };
  }
  if (!promover) {
    linhas.push(
      "## 4. PRONTO — nenhum alvo bloqueia",
      "",
      "Para publicar (o mesmo comando, com --promover):",
      "```",
      `node scripts/frota/publicar-release.mjs --sha ${sha} --deployment ${deploymentId} --promover`,
      "```",
    );
    return {
      codigo: 0,
      relatorio: linhas.join("\n"),
      bloqueios,
      avisos,
      notasDaVersao,
      lojas,
      lojasForaDoAr: foraDoAr,
      producaoAnterior,
    };
  }

  // 5. promover UM front e conferir a frota toda
  linhas.push("## 5. Promoção", "");
  try {
    await deps.promover(deploymentId);
    linhas.push(`vercel promote ${deploymentId}: concluído`);
  } catch (e) {
    linhas.push(
      `vercel promote FALHOU: ${e.message}`,
      "",
      `Conferir o estado com: node scripts/frota/conferir-frota.mjs --sha ${sha} --vercel`,
    );
    return {
      codigo: 1,
      relatorio: linhas.join("\n"),
      bloqueios: [{ alvo: "promote", motivo: e.message }],
      avisos,
      notasDaVersao,
      lojas,
      lojasForaDoAr: foraDoAr,
      producaoAnterior,
    };
  }
  const lojasBancoForaPuladas = bancoForaPulados.map(
    ({ ref, nome, dominio }) => ({
      ref,
      titulo: nome,
      dominios: [dominio],
    }),
  );
  const bancoForaPuladosAntes = new Set(bancoForaPulados.map((b) => b.dominio));
  const lojasConhecidasAntes = [...lojas, ...lojasBancoForaPuladas];
  const pos = await deps.conferirFrota(politica, sha, null, {
    lojasObrigatorias,
    dominiosDeLojasAntes: [...lojasConhecidasAntes, ...foraDoAr].flatMap(
      (loja) => loja.dominios,
    ),
  });
  const producaoDepois = pos.vercel?.producaoOficial ?? null;
  const ok = pos.ok === true && producaoDepois === deploymentId;
  // Endereço que só não respondeu, ou loja com o BANCO fora do ar, não é prova
  // de release errada: sem "FALHOU." e sem o rollback da frota inteira (que
  // assustava o dono à toa e não traria banco nenhum de volta).
  // O 503 banco-indisponivel SOZINHO não prova que o banco caiu: o porteiro é o
  // middleware DESTE deployment, e um defeito dele (montar a ficha, ler a
  // configuração) dá a mesma resposta. Só vira INCERTO o endereço cujo banco,
  // perguntado DIRETO, está fora (rede, 5xx, 540 = pausado) — salvo o endereço
  // que JÁ estava 503 banco-indisponivel sob o deployment anterior e foi pulado
  // na quarentena com exigência vazia (C7 B6: sem ficha/chave anterior, mas já
  // provado fora antes do promote). Banco que responde ou sonda que não roda em
  // loja que estava no ar antes = FALHOU, com o rollback.
  let incerteza =
    ok || producaoDepois !== deploymentId
      ? null
      : incertezaDepoisDoPromote(
          pos,
          deploymentId,
          lojas,
          lojasBancoForaPuladas,
        );
  const novosBancosFora = (incerteza?.bancoFora ?? []).filter(
    (d) => !bancoForaPuladosAntes.has(d),
  );
  const provasDoBanco = novosBancosFora.length
    ? await provarBancosFora(
        novosBancosFora,
        lojas,
        chavesPorRef,
        deps.sondarBanco,
      )
    : [];
  const bancoNaoProvado = provasDoBanco.filter((p) => p.estado !== "fora");
  if (bancoNaoProvado.length) incerteza = null;
  const incerto = incerteza !== null;
  // Caderneta central na reserva (com ou sem o banco da loja fora) depois do
  // promote: FALHOU, mas SEM o rollback, só com a PROVA de que a caderneta
  // caiu. O candidato (.vercel.app, que não é loja) só exercitou o caminho
  // `miss` do porteiro novo, nunca o `hit`: um porteiro novo que não lê o hit
  // também cai na reserva, com a caderneta no ar. Então a caderneta é
  // perguntada de novo pelo endereço próprio do deployment promovido
  // (sondarCadernetaDoDeployment): respondeu = o defeito é do front novo,
  // FALHOU com o rollback; sonda que não roda também. O banco fora daqui passa
  // pela sonda direta ao banco (exceto os já pulados por banco fora antes do
  // promote): banco que responde (ou sonda que não roda) = o 503 pode ser do
  // front novo, FALHOU com rollback.
  let cadernetaFora =
    ok || incerto || producaoDepois !== deploymentId
      ? null
      : cadernetaForaDepoisDoPromote(
          pos,
          deploymentId,
          lojas,
          lojasBancoForaPuladas,
        );
  const novosBancosForaNaReserva = (cadernetaFora?.bancoFora ?? []).filter(
    (d) => !bancoForaPuladosAntes.has(d),
  );
  const provasDoBancoNaReserva = novosBancosForaNaReserva.length
    ? await provarBancosFora(
        novosBancosForaNaReserva,
        lojas,
        chavesPorRef,
        deps.sondarBanco,
      )
    : [];
  const bancoSemProva = [
    ...bancoNaoProvado,
    ...provasDoBancoNaReserva.filter((p) => p.estado !== "fora"),
  ];
  if (bancoSemProva.length) cadernetaFora = null;
  const provaDaCaderneta = cadernetaFora
    ? await provarCadernetaFora(cand.deployment?.url, deps.sondarCaderneta)
    : null;
  const cadernetaSemProva =
    provaDaCaderneta && provaDaCaderneta.estado !== "fora"
      ? provaDaCaderneta
      : null;
  if (cadernetaSemProva) cadernetaFora = null;
  const acordou = lojasQueAcordaramNaPublicacao(foraDoAr, pos, inventario, sha);
  linhas.push(
    "",
    "## 6. Conferência da frota depois do promote",
    "",
    pos.relatorio ?? "(sem relatório)",
    "",
  );
  if (producaoDepois !== deploymentId)
    linhas.push(
      `Produção oficial depois: \`${producaoDepois}\` (esperado \`${deploymentId}\`).`,
    );
  if (incerto) {
    const { semResposta, bancoFora: bancoForaDepois } = incerteza;
    if (semResposta.length)
      linhas.push(
        "",
        `**INCERTO.** O version.json de ${semResposta.length} endereço(s) não respondeu (rede, tempo esgotado ou erro 5xx) nem depois de ${ESPERAS_DA_NOVA_TENTATIVA_MS.length + 1} tentativas: ${semResposta.join(", ")}. A página inicial deles respondeu (isolamento conferido), a Vercel diz que apontam para o deployment promovido, a produção oficial é ele e nenhum outro problema apareceu. Isto sozinho não pede voltar a frota; confira de novo com:`,
      );
    if (bancoForaDepois.length)
      linhas.push(
        "",
        `**INCERTO.** Publicado: o front novo está no ar (a produção oficial é o deployment promovido e o version.json de cada endereço é o da release); ${lojasComBancoFora(bancoForaDepois, lojasConhecidasAntes).join("; ")} (pausado pelo Supabase ou incidente: o porteiro respondeu 503 banco-indisponivel). Voltar a frota não traz o banco de volta: restaure o banco e rode a conferência de novo ("Restore project" no painel do Supabase; para loja OAuth, \`node scripts/frota/acordar-projeto.mjs\`):`,
      );
    linhas.push(
      "```",
      `node scripts/frota/conferir-frota.mjs --sha ${sha} --vercel`,
      "```",
    );
    if (semResposta.length)
      linhas.push(
        "Se continuarem sem responder, vira falha da conferência: siga a Saida 3 em docs/runbooks/producao-unica-fonte.md.",
      );
    if (bancoForaDepois.length) {
      const jaForaAntes = bancoForaDepois.filter((d) =>
        bancoForaPuladosAntes.has(d),
      );
      const partesDaProva = [];
      if (provasDoBanco.length)
        partesDaProva.push(
          `A sonda direta ao banco (sem o porteiro) confirmou o banco fora: ${resumoDasProvas(provasDoBanco)}.`,
        );
      if (jaForaAntes.length)
        partesDaProva.push(
          `Já estava(m) com o banco fora antes do promote (pulada(s) na quarentena com exigência vazia; sem ficha anterior para sonda direta): ${jaForaAntes.join(", ")}.`,
        );
      linhas.push(
        `${partesDaProva.join(" ")} Se depois de restaurado o banco a loja continuar com o 503 banco-indisponivel, rode este portão de novo: com o banco respondendo, ele diz FALHOU e o rollback.`,
      );
    }
  } else if (cadernetaFora) {
    const { naReserva, bancoFora: bancoForaNaReserva } = cadernetaFora;
    linhas.push(
      "",
      `**FALHOU.** A caderneta central está fora: o porteiro abriu a loja pela reserva da caderneta (x-ikcous-caderneta: reserva) em ${naReserva.join(", ")}, e a caderneta, perguntada de novo pelo endereço próprio do deployment promovido (o caminho que o candidato provou antes do promote), também não respondeu: ${provaDaCaderneta.detalhe}. Voltar a frota não conserta a caderneta: NÃO é caso de rollback. Consertar a caderneta (IKCOUS_FROTA_URL/chave da caderneta, banco da caderneta no ar) e conferir de novo até os endereços voltarem a responder hit.`,
    );
    if (bancoForaNaReserva.length) {
      const jaForaNaReserva = bancoForaNaReserva.filter((d) =>
        bancoForaPuladosAntes.has(d),
      );
      const detalhes = [];
      if (provasDoBancoNaReserva.length)
        detalhes.push(
          `a sonda direta ao banco confirmou: ${resumoDasProvas(provasDoBancoNaReserva)}`,
        );
      if (jaForaNaReserva.length)
        detalhes.push(
          `já estava(m) com o banco fora antes do promote: ${jaForaNaReserva.join(", ")}`,
        );
      linhas.push(
        "",
        `Além disso, ${lojasComBancoFora(bancoForaNaReserva, lojasConhecidasAntes).join("; ")} (o porteiro respondeu 503 banco-indisponivel e ${detalhes.join("; ")}). Voltar a frota também não traz o banco de volta: restaure o banco ("Restore project" no painel do Supabase; para loja OAuth, \`node scripts/frota/acordar-projeto.mjs\`).`,
      );
    }
    linhas.push(
      "```",
      `node scripts/frota/conferir-frota.mjs --sha ${sha} --vercel`,
      "```",
    );
  } else if (!ok) {
    if (bancoSemProva.length)
      linhas.push(
        "",
        `O porteiro respondeu 503 banco-indisponivel, mas a sonda direta ao banco (sem o porteiro) não confirmou banco fora: ${resumoDasProvas(bancoSemProva)}. ${bancoSemProva.some((p) => p.estado === "no-ar") ? "Onde o banco respondeu, ele está no ar e a causa é o front novo (o porteiro deste deployment não consegue montar a loja)." : ""}${bancoSemProva.some((p) => p.estado === "nao-rodou") ? " Onde a sonda direta ao banco não rodou, não há prova de que o banco caiu." : ""}`,
      );
    if (cadernetaSemProva)
      linhas.push(
        "",
        cadernetaSemProva.estado === "no-ar"
          ? `O porteiro abriu as lojas pela reserva da caderneta, mas a caderneta respondeu ao deployment promovido (${cadernetaSemProva.detalhe}): ela está no ar e a causa é o porteiro novo (não lê a resposta da caderneta para uma loja), não a caderneta.`
          : `O porteiro abriu as lojas pela reserva da caderneta, mas a sonda da caderneta pelo deployment promovido não provou que a caderneta caiu (${cadernetaSemProva.detalhe}): sem essa prova, a reserva pode ser do front novo.`,
      );
    linhas.push(
      "",
      bancoSemProva.some((p) => p.estado === "no-ar")
        ? "**FALHOU.** O front novo não monta a loja com o banco no ar: voltar AGORA a frota inteira:"
        : cadernetaSemProva?.estado === "no-ar"
          ? "**FALHOU.** O porteiro novo não lê a caderneta que está no ar: voltar AGORA a frota inteira:"
          : "**FALHOU.** Se houver LOJA_TROCADA (isolamento), voltar AGORA a frota inteira:",
      "```",
      `vercel rollback ${producaoAnterior} --yes --scope ${politica.projetoVercel?.escopo ?? "<slug do time>"}`,
      "```",
      "Depois de um rollback a atribuição automática de domínios fica desligada até o próximo promote.",
    );
  }
  const bloqueiosDepois =
    ok || incerto
      ? []
      : [{ alvo: "frota", motivo: "conferência pós-promote falhou" }];
  if (acordou.erro || acordou.lojas.length) {
    linhas.push(
      "",
      "## 7. PRIORIDADE ALTA — loja que acordou durante a publicação",
      "",
      "Ela estava fora do ar no inventário, então NÃO passou pela prontidão desta release, e agora responde ativa: pode estar servindo este front com o banco atrasado. Não é caso de rollback da frota: rode, para cada uma, o passo pós-acordar (o id da loja sai do `--ver`):",
      "",
    );
    if (acordou.erro) linhas.push(`- ${acordou.erro}`);
    for (const l of acordou.lojas) {
      const alvo = `${canais.canais[l.ref]?.nome ?? l.ref} (${l.ref})`;
      const comando = comandoDepoisDeAcordarNaPublicacao(l);
      linhas.push(
        `- ${alvo}: estava ${l.estado} e agora responde ativa em ${l.dominios.join(", ")}`,
        "```",
        comando,
        "```",
      );
      bloqueiosDepois.push({
        alvo,
        motivo: `acordou durante a publicação: estava ${l.estado} no inventário e agora responde ativa em ${l.dominios.join(", ")}, sem a prontidão da release ${sha}. Rode: ${comando}`,
      });
    }
    if (acordou.erro)
      bloqueiosDepois.push({ alvo: "frota", motivo: acordou.erro });
  }
  let codigo = 0;
  if (bloqueiosDepois.length) codigo = 1;
  else if (incerto) codigo = CODIGO_INCERTO;
  return {
    codigo,
    relatorio: linhas.join("\n"),
    bloqueios: bloqueiosDepois,
    avisos,
    notasDaVersao,
    lojas,
    lojasForaDoAr: foraDoAr,
    producaoAnterior,
  };
}

/** "Savy (<ref>) em a, b: HTTP 540 (projeto pausado)", uma por banco sondado; nunca a chave. */
function resumoDasProvas(provas) {
  const grupos = new Map();
  for (const p of provas) {
    const chave = `${p.ref ?? "-"}|${p.estado}|${p.detalhe}`;
    if (!grupos.has(chave)) grupos.set(chave, { ...p, dominios: [] });
    grupos.get(chave).dominios.push(p.dominio);
  }
  return [...grupos.values()]
    .map((g) => {
      const quem = g.ref ? `${g.loja ?? g.ref} (${g.ref})` : "sem loja";
      const como =
        g.estado === "fora"
          ? `banco fora, ${g.detalhe}`
          : g.estado === "no-ar"
            ? `o banco respondeu ${g.detalhe}`
            : `sonda direta ao banco não rodou: ${g.detalhe}`;
      return `${quem} em ${g.dominios.sort().join(", ")}: ${como}`;
    })
    .join("; ");
}

/**
 * "a loja Savy (<ref>) está com o banco fora do ar em a, b", uma frase por loja do inventário de ANTES do promote (`lojasAntes`);
 * endereço que não era de loja nenhuma antes sai sozinho ("a loja em x").
 */
function lojasComBancoFora(bancoFora, lojasAntes) {
  const frases = [];
  const restantes = new Set(bancoFora);
  for (const l of lojasAntes) {
    const dominios = l.dominios.filter((d) => restantes.has(d)).sort();
    if (!dominios.length) continue;
    for (const d of dominios) restantes.delete(d);
    frases.push(
      `a loja ${l.titulo || l.ref} (${l.ref}) está com o banco fora do ar em ${dominios.join(", ")}`,
    );
  }
  for (const d of [...restantes].sort())
    frases.push(`a loja em ${d} está com o banco fora do ar`);
  return frases;
}

/**
 * Lojas que estavam fora do ar no inventário (`foraDoAr`) e, na conferência depois do promote, respondem ATIVAS (ficha da própria
 * loja, sem o contrato de fora do ar) em algum endereço. É a corrida em que uma instrução de acordar, impressa para a release
 * anterior, é rodada no meio da publicação: a loja não passou pela prontidão desta release.
 * REDE DE SEGURANÇA SECUNDÁRIA: o porteiro guarda a decisão "fora do ar" por até 60 s, então um acordar recente pode não aparecer
 * aqui. A guarda principal é o `--depois-de-acordar` do estado-da-loja.mjs, obrigatório depois de rodar a instrução de acordar.
 * Devolve { lojas: [{ref, estado, dominios, shaAntes}], erro } — `erro` quando havia loja fora do ar e a conferência não trouxe
 * resultados legíveis (nunca "nenhuma acordou" no escuro). `shaAntes` = a release que os endereços dela serviam no inventário,
 * ou null quando ela não diz qual instrução a acordou (ver o comentário no laço).
 */
export function lojasQueAcordaramNaPublicacao(foraDoAr, pos, inventario, sha) {
  if (!foraDoAr.length) return { lojas: [], erro: null };
  if (!Array.isArray(pos?.resultados))
    return {
      lojas: [],
      erro: `a conferência depois do promote não trouxe os resultados por endereço: não há como saber se ${foraDoAr.map((l) => l.ref).join(", ")} (fora do ar no inventário) acordou durante a publicação`,
    };
  const lojas = [];
  for (const l of foraDoAr) {
    const dominios = pos.resultados
      .filter(
        (r) =>
          !r.esperado && !r.foraDoAr && refDaLojaSondada(r.ficha) === l.ref,
      )
      .map((r) => r.dominio)
      .sort();
    if (!dominios.length) continue;
    // A release que o front servia nos endereços dela no inventário. Só vale como --sha da instrução se for UMA, legível e DIFERENTE
    // da release que está sendo publicada: numa 2ª rodada do --promover (a 1ª promoveu e a conferência falhou) o inventário já serve
    // esta release, mas a instrução rodada no meio pode ter sido impressa para a anterior; sugerir --sha = esta release faria o
    // --depois-de-acordar dizer OK sem conferir nada. Nesse caso, e nos ambíguos, null: o operador preenche com a instrução de verdade.
    const shas = new Set(
      (inventario.sondas ?? [])
        .filter((sonda) => l.dominios.includes(sonda.dominio))
        .map((sonda) => sonda.versao?.codeSha),
    );
    const [shaAntes] = shas;
    lojas.push({
      ref: l.ref,
      estado: l.estado,
      dominios,
      shaAntes:
        shas.size === 1 && RE_SHA.test(String(shaAntes)) && shaAntes !== sha
          ? shaAntes
          : null,
    });
  }
  return { lojas, erro: null };
}

/**
 * O --depois-de-acordar de uma loja que acordou na publicação. Com `shaAntes` (a release servida no inventário, diferente da que se
 * publica), --sha e --base = ela: o estado-da-loja.mjs só imprime instrução para a release em produção, então a da corrida, rodada entre
 * o inventário e o promote, foi impressa para ela. Mesmo que a instrução fosse mais velha, a prontidão para a release atual confere o
 * ledger INTEIRO e todas as functions; só a prova fresca de objetos fica restrita às migrations novas desde a base. Sem `shaAntes`,
 * marcadores: o operador copia --sha e --base da instrução que rodou. O id da loja não está na sondagem (só o ref): sai do --ver.
 */
function comandoDepoisDeAcordarNaPublicacao(l) {
  const sha = l.shaAntes ?? "<--sha da instrução de acordar>";
  return `node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja "<id da loja, do --ver>" --ref ${l.ref} --sha ${sha} --base ${l.shaAntes ?? "<--base da instrução de acordar>"}`;
}

// ------------------------------------------------------------------ dependências reais

export function rodar(comando, args, opcoes = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      comando,
      args,
      {
        timeout: opcoes.timeout ?? 180000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        cwd: opcoes.cwd ?? RAIZ,
        // só o download do nova-loja passa env (lote 573); o portão, nunca
        env: opcoes.env ?? process.env,
      },
      (erro, stdout, stderr) => {
        if (erro) {
          const linha = String(stderr || "")
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => l && !/new version|recommend/i.test(l))
            .pop();
          const falha = new Error(
            `${path.basename(comando)} ${args[0]} falhou${linha ? `: ${linha.slice(0, 200)}` : ""}`,
          );
          if (
            typeof erro.code === "number" &&
            erro.killed !== true &&
            !erro.signal
          ) {
            falha.codigoSaida = erro.code;
          }
          // rede/tempo esgotado: `comUmaRetentativa` repete UMA vez as leituras
          if (falhaDeComandoEhTransitoria(erro, stderr)) {
            falha.transitorio = true;
            const retryAfterMs = extrairRetryAfterDeTexto(String(stderr || ""));
            if (retryAfterMs !== null)
              falha.retryAfterMs = Math.min(
                TETO_ESPERA_RETENTATIVA_MS,
                retryAfterMs,
              );
          }
          reject(falha);
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

/**
 * O `promote` por execFile, sem shell: o CLI resolvido por resolverCliVercel
 * (no Windows, node + vc.js; nunca o vercel.cmd) e argumentos separados. O id
 * passa pelo formato `dpl_…` antes de virar argumento.
 */
export function argumentosDoPromote(cli, id, escopo) {
  if (!RE_DEPLOYMENT.test(String(id)))
    throw new Error(`deployment inválido para promote: ${id}`);
  // --scope = slug do time dono do projeto (politica.projetoVercel.escopo, lido
  // da API em 06/10): o promote não depende de qual conta está ativa no login.
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(escopo ?? "")))
    throw new Error(`escopo (slug do time) inválido para promote: ${escopo}`);
  return {
    comando: cli.comando,
    args: [
      ...cli.prefixo,
      "promote",
      id,
      "--yes",
      "--timeout",
      "5m",
      "--scope",
      escopo,
    ],
  };
}

/** Só .exe no Windows: execFile sem shell não roda .cmd (EINVAL); sem .exe, o nome puro. */
function comandoNoWindows(nome) {
  if (process.platform !== "win32") return nome;
  for (const dir of (process.env.PATH ?? process.env.Path ?? "").split(
    path.delimiter,
  )) {
    const c = path.join(dir, `${nome}.exe`);
    if (dir && existsSync(c)) return c;
  }
  return nome;
}

function listarArquivos(dir, base = dir) {
  const saida = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) saida.push(...listarArquivos(p, base));
    else saida.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return saida;
}

/** `git show` síncrono com cache (null = o arquivo não existe naquele SHA). */
function lerNoSha(sha, caminho, cache) {
  const chave = `${sha}:${caminho}`;
  if (cache.has(chave)) return cache.get(chave);
  let conteudo = null;
  try {
    conteudo = execFileSync("git", ["-C", RAIZ, "show", `${sha}:${caminho}`], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    conteudo = null;
  }
  cache.set(chave, conteudo);
  return conteudo;
}

/**
 * Apaga uma pasta criada por mkdtemp nesta leitura (C8 da caça da frota de 300,
 * 26/11/2026: o portão deixava ~14 pastas por loja em cada ensaio, nunca
 * apagadas — 1.457 com 2 lojas, ~4.200 por ensaio com 300). Nada é lido delas
 * depois: migrationList devolve a saída do CLI e baixarFuncao o conteúdo já em
 * memória. Falha ao apagar (arquivo preso pelo antivírus no Windows) não muda o
 * resultado da leitura: sobra a pasta, como antes, e o portão segue.
 */
function apagarPastaTemporaria(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // a pasta fica; a decisão do portão não depende dela
  }
}

/**
 * Quantos runs o GitHub entrega por busca (`gh run list --limit`): 1000 é o
 * TETO da API (com filtro de `created`, `status` ou `head_sha`, "up to 1,000
 * results for each search"). A lista vem do mais novo para o mais antigo e o
 * teto corta o FIM: com ~60 lojas × 8 lotes × 2 provas a prova mais antiga já
 * sai da janela, e um apply antigo AINDA EM EXECUÇÃO sumia da lista e deixava
 * passar a evidência que ele venceu (falha aberta; plano L9, 26/11/2026).
 * Por isso a leitura é em faixas de data (lerRunsEmFaixas), nunca só os 1000
 * mais novos.
 */
export const RUNS_LIDOS_POR_WORKFLOW = 1000;

/**
 * Vida máxima de um run no GitHub (docs.github.com, 26/11/2026): pode ser
 * re-executado até 30 dias depois de criado, e cada run dura no máximo 35
 * dias (o que passar disso é cancelado). Um apply criado antes de
 * (prova − 65 dias) não pode ter rodado depois da prova. Os runs ainda não
 * terminados de antes disso são lidos à parte, pelo estado.
 */
export const VIDA_MAXIMA_DE_UM_RUN_MS = (30 + 35) * 24 * 3600 * 1000;

/** Folga para o relógio desta máquina diferir do relógio do GitHub. */
export const FOLGA_DO_RELOGIO_MS = 3600 * 1000;

/** Estados de um run que ainda não terminou, na ordem do ciclo de vida (lidos
 * nessa ordem: um run que avança de estado entre duas buscas cai na primeira). */
export const ESTADOS_EM_ANDAMENTO = [
  "requested",
  "waiting",
  "pending",
  "queued",
  "in_progress",
];

/** Antes do GitHub Actions existir: a faixa dos não terminados começa aqui. */
const INICIO_DO_GITHUB_ACTIONS_MS = Date.parse("2018-01-01T00:00:00Z");

/** Instante no formato da busca do GitHub (`YYYY-MM-DDTHH:MM:SS+00:00`). */
const instanteDaBusca = (ms) =>
  `${new Date(ms).toISOString().slice(0, 19)}+00:00`;

/** O segundo (em ms) em que o run foi criado: a busca por `created` é por segundo. */
const segundoDoRun = (r) => Math.floor(Date.parse(r?.createdAt) / 1000) * 1000;

function janelaEstourou(motivo) {
  return Object.assign(new Error(`JANELA_ESTOUROU: ${motivo}`), {
    code: "JANELA_ESTOUROU",
  });
}

/**
 * Lê TODOS os runs de um workflow que a decisão precisa, sem o corte de 1000.
 * `buscar({ created?, status? })` faz UMA busca (`gh run list` com o teto de
 * 1000) e devolve o array. Passos:
 *  1. uma busca sem filtro, a mesma de sempre: menos de 1000 = a história
 *     inteira coube, e acabou (nenhum custo extra);
 *  2. senão, a faixa [desde, ate] de `created`, dividida ao meio sempre que
 *     uma busca volta com 1000 (as metades se tocam no segundo do meio: a
 *     busca é inclusiva, e o repetido sai pelo databaseId);
 *  3. a lista sem filtro do passo 1 confere a leitura por faixas: run dela
 *     criado dentro da faixa que as faixas não trouxeram = filtro não confiável;
 *  4. com `emAndamento`, os runs ainda não terminados criados ANTES de
 *     `desde`, um estado por vez (ESTADOS_EM_ANDAMENTO), também em faixas.
 * Falha FECHADA (erro com code JANELA_ESTOUROU, nunca lista cortada): faixa de
 * um segundo ainda com 1000, run fora da faixa pedida (filtro ignorado), run
 * da lista sem filtro faltando nas faixas, ou 1000+ runs sem faixa para dividir.
 * Devolve do mais novo para o mais antigo; um run lido duas vezes fica com a
 * leitura de `updatedAt` mais recente.
 */
export async function lerRunsEmFaixas({
  desde,
  ate,
  emAndamento = false,
  buscar,
}) {
  const semFiltro = await buscar({});
  if (semFiltro.length < RUNS_LIDOS_POR_WORKFLOW) return semFiltro;
  if (!Number.isFinite(desde) || !Number.isFinite(ate) || desde > ate) {
    throw janelaEstourou(
      `${semFiltro.length} runs na busca sem filtro (o teto do GitHub) e nenhuma faixa de datas para dividir`,
    );
  }
  const porId = new Map();
  const guardar = (r) => {
    const antes = porId.get(r.databaseId);
    if (
      !antes ||
      Date.parse(r.updatedAt ?? r.createdAt) >
        Date.parse(antes.updatedAt ?? antes.createdAt)
    )
      porId.set(r.databaseId, r);
  };
  const faixa = async (de, fim, status) => {
    const nome = `${instanteDaBusca(de)}..${instanteDaBusca(fim)}`;
    const runs = await buscar({
      created: nome,
      ...(status ? { status } : {}),
    });
    for (const r of runs) {
      const t = segundoDoRun(r);
      if (!(t >= de && t <= fim)) {
        throw janelaEstourou(
          `o GitHub devolveu o run ${r?.databaseId} (criado ${r?.createdAt}) fora da faixa ${nome}: o filtro por data não foi aplicado`,
        );
      }
      guardar(r);
    }
    if (runs.length < RUNS_LIDOS_POR_WORKFLOW) return;
    if (fim - de <= 1000) {
      throw janelaEstourou(
        `${runs.length} runs${status ? ` ${status}` : ""} criados no mesmo segundo (${nome}): a faixa não divide mais`,
      );
    }
    const meio = de + Math.floor((fim - de) / 2000) * 1000;
    await faixa(de, meio, status);
    await faixa(meio, fim, status);
  };
  const de = Math.floor(desde / 1000) * 1000;
  const fim = Math.ceil(ate / 1000) * 1000;
  await faixa(de, fim);
  for (const r of semFiltro) {
    const t = segundoDoRun(r);
    if (t >= de && t <= fim && !porId.has(r.databaseId)) {
      throw janelaEstourou(
        `a leitura por faixas não trouxe o run ${r.databaseId} (criado ${r.createdAt}) que a lista sem filtro trouxe: o filtro por data não é confiável`,
      );
    }
  }
  for (const r of semFiltro) guardar(r);
  if (emAndamento) {
    for (const status of ESTADOS_EM_ANDAMENTO) {
      await faixa(INICIO_DO_GITHUB_ACTIONS_MS, de, status);
    }
  }
  return [...porId.values()].sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      Number(b.databaseId) - Number(a.databaseId),
  );
}

/**
 * Quanto uma lista de runs já lida vale para a pergunta seguinte, medido no
 * RELÓGIO DE QUEM PERGUNTA (a diferença entre os `ate` das duas perguntas, que
 * são `agora + folga`): 60 s. É o tempo que um run criado POR OUTRO (um humano
 * rodando um apply à mão, outra sessão) pode ficar sem aparecer; o que o
 * próprio robô cria aparece na hora (invalidarRuns). Com a mesma janela
 * (`agora` fixo, como no ensaio do portão) a lista vale a leitura inteira,
 * como sempre valeu.
 */
export const VALIDADE_DA_LISTA_DE_RUNS_MS = 60 * 1000;

/** No máximo tantas listas guardadas por workflow (as velhas saem antes). */
const LISTAS_GUARDADAS_POR_WORKFLOW = 16;

/**
 * O leitor da lista de runs do GitHub, COMPARTILHADO por todas as lojas de uma
 * rodada (A1 da caça da frota de 300 lojas, 02/12/2026). Antes, a chave do cache
 * levava o `agora` de cada volta: nunca acertava, e cada passo de cada loja
 * relia 65 dias de applies (a cota de ~5.000 chamadas/hora do GitHub acabava
 * com ~20 lojas).
 *
 * Uma lista lida serve a uma pergunta quando TODAS valem:
 *  1. a janela dela COBRE a pedida (`desde` igual ou mais antigo, ou até
 *     `validadeMs` mais novo: a ponta velha das janelas é margem da folga do
 *     relógio) — a lista é a mesma que a leitura própria devolveria, com runs
 *     a mais ou a menos só na margem, e a decisão (evidenciaDaProva) escolhe
 *     por título, projeto e hora, nunca pela borda da janela;
 *  2. é FRESCA: a pergunta é de até `validadeMs` depois da leitura (diferença
 *     de `ate`), ou é a MESMA janela (`agora` fixo: o instantâneo do ensaio);
 *  3. NINGUÉM a invalidou: `invalidarRuns({ workflow, projeto })` é chamado
 *     pelo robô logo DEPOIS de disparar e logo DEPOIS de esperar um run. O aviso
 *     vale para a lista lida ANTES dele (a geração vai junto com a leitura, e
 *     uma leitura em voo conta como lida antes) e só para quem pergunta por
 *     aquele projeto (`projetos`), porque o run de uma loja não muda a prova de
 *     outra — sem isso nenhuma lista seria reaproveitada, porque cada volta de
 *     cada loja vem logo depois de um disparo. Aviso sem projeto vale para o
 *     workflow inteiro; sem workflow, para tudo; pergunta sem `projetos` é
 *     "qualquer projeto". Na dúvida, relê.
 * Perguntas em voo ao mesmo tempo dividem UMA leitura (a promessa fica na
 * lista). Falha de rede não fica guardada. O estouro da janela (JANELA_ESTOUROU)
 * fica, mas só vale para a MESMA janela: uma janela maior que estoura não prova
 * que a menor estoure (quem pegou uma leitura em voo de janela maior e viu o
 * estouro lê por conta própria).
 * `validadeMs` 0 (ou inválido) = o comportamento de antes: só a mesma janela acerta.
 */
export function criarLeitorDeRuns({
  executarGh,
  repo = REPO_DA_FROTA,
  validadeMs = VALIDADE_DA_LISTA_DE_RUNS_MS,
}) {
  // nunca mais que a folga do relógio: é ela que dá margem às janelas (abaixo)
  const validade =
    Number.isFinite(validadeMs) && validadeMs > 0
      ? Math.min(validadeMs, FOLGA_DO_RELOGIO_MS)
      : 0;
  const listas = new Map(); // `${workflow}|${emAndamento}` → [leitura]
  const avisos = new Map(); // `${workflow}\0${projeto}` → geração do último aviso
  let avisoGeral = 0;
  let geracao = 0;

  const mesmaJanela = (l, desde, ate) =>
    l.desde === (desde ?? null) && l.ate === (ate ?? null);
  const cobre = (l, desde, ate) => {
    if (mesmaJanela(l, desde, ate)) return true;
    // estouro e janela sem limites só valem para a MESMA janela
    if (l.estado === "estouro") return false;
    if (![l.desde, l.ate, desde, ate].every(Number.isFinite)) return false;
    // janela invertida (fim antes do começo) não é janela: nunca vem do cache,
    // lê por conta (e estoura, com 1000+ runs, como sempre estourou)
    if (desde > ate || l.desde > l.ate) return false;
    // `ate - l.ate`: a pergunta é de até `validade` depois da leitura. E a janela
    // guardada pode começar até `validade` DEPOIS da pedida: duas lojas que
    // pedem juntas têm `agora` um pouco diferente (a que leu o ledger mais
    // devagar tem o `agora` mais velho) e as janelas são `agora − vida − folga`:
    // o que sobra na ponta velha é margem da folga (1 h), nunca run que decide.
    return l.desde - desde <= validade && ate - l.ate <= validade;
  };
  const invalidada = (l, workflow, projetos) => {
    if (avisoGeral > l.geracao) return true;
    const qualquer = !Array.isArray(projetos) || projetos.length === 0;
    for (const [marca, g] of avisos) {
      if (g <= l.geracao) continue;
      const [w, p] = marca.split("\u0000");
      if (w !== workflow) continue;
      if (p === "" || qualquer || projetos.includes(p)) return true;
    }
    return false;
  };

  const invalidarRuns = ({ workflow, projeto } = {}) => {
    geracao += 1;
    if (typeof workflow !== "string" || !workflow) avisoGeral = geracao;
    else
      avisos.set(
        `${workflow}\u0000${typeof projeto === "string" ? projeto : ""}`,
        geracao,
      );
  };

  const listarRuns = async (
    workflow,
    { desde, ate, emAndamento = false, projetos } = {},
  ) => {
    const chave = `${workflow}|${emAndamento}`;
    const guardadas = listas.get(chave) ?? [];
    for (const l of [...guardadas].reverse()) {
      if (!cobre(l, desde, ate) || invalidada(l, workflow, projetos)) continue;
      try {
        return await l.promessa;
      } catch (e) {
        if (e?.code !== "JANELA_ESTOUROU" || mesmaJanela(l, desde, ate))
          throw e;
        break; // a janela maior estourou; a minha pode caber: leio por conta
      }
    }
    const buscar = async ({ created, status } = {}) =>
      JSON.parse(
        await executarGh([
          "run",
          "list",
          "--workflow",
          workflow,
          ...(created ? ["--created", created] : []),
          ...(status ? ["--status", status] : []),
          "--limit",
          String(RUNS_LIDOS_POR_WORKFLOW),
          "--json",
          "databaseId,displayTitle,headSha,createdAt,updatedAt,conclusion,status",
          // o repositório da frota, nunca o padrão do diretório (fork, clone)
          "--repo",
          repo,
        ]),
      );
    const nova = {
      desde: desde ?? null,
      ate: ate ?? null,
      geracao,
      estado: "lendo",
      promessa: null,
    };
    // A promessa (não o resultado) fica guardada: quem chega com a leitura em
    // voo espera a mesma `gh run list` em vez de abrir outra.
    nova.promessa = lerRunsEmFaixas({ desde, ate, emAndamento, buscar }).then(
      (runs) => {
        nova.estado = "ok";
        return runs;
      },
      (e) => {
        if (e?.code === "JANELA_ESTOUROU") nova.estado = "estouro";
        else {
          // Falha de rede não fica guardada: a nova tentativa lê de novo.
          const atual = listas.get(chave) ?? [];
          listas.set(
            chave,
            atual.filter((x) => x !== nova),
          );
        }
        throw e;
      },
    );
    const mantidas = guardadas.filter(
      (x) =>
        x.estado === "lendo" ||
        !Number.isFinite(x.ate) ||
        !Number.isFinite(nova.ate) ||
        nova.ate - x.ate <= validade,
    );
    listas.set(
      chave,
      [...mantidas, nova].slice(-LISTAS_GUARDADAS_POR_WORKFLOW),
    );
    return nova.promessa;
  };

  return { listarRuns, invalidarRuns };
}

/**
 * Caminhos por `git diff` de criarArvoreIgual (o mesmo número de
 * exigencia-da-release.mjs): a linha de comando do Windows para em 32.767
 * caracteres, e a lista inteira (migrations + consultas) já passou disso.
 */
const LOTE_ARVORE_IGUAL = 100;

/**
 * Memoiza `git diff --quiet a b -- ...caminhos` dentro da instância de
 * `dependenciasReais`, compartilhando a promessa em voo entre chamadas
 * concorrentes para a mesma chave `${a}\0${b}\0${caminhos.join("\0")}`.
 * A lista vai ao git em lotes de LOTE_ARVORE_IGUAL.
 *
 * Anti-envenenamento: só entram no cache permanente os resultados
 * determinísticos do `git diff --quiet`:
 *  - exit 0 em todos os lotes → cacheia `true`
 *  - exit 1 (não transitório, sem killed/signal) → cacheia `false`
 *  - qualquer outro erro (exit 128/commit ausente antes de `git fetch`,
 *    timeout, ENOENT, exceção) → devolve `false` sem gravar no cache e remove
 *    da tabela em voo no `finally`.
 */
export function criarArvoreIgual(executarGit) {
  const resolvidos = new Map();
  const emVoo = new Map();
  return async (a, b, caminhos) => {
    if (
      !RE_SHA.test(String(a)) ||
      !RE_SHA.test(String(b)) ||
      !Array.isArray(caminhos) ||
      caminhos.some((c) => typeof c !== "string")
    )
      return false;
    const lista = [...caminhos];
    const chave = `${a}\0${b}\0${lista.join("\0")}`;
    if (resolvidos.has(chave)) return resolvidos.get(chave);
    if (emVoo.has(chave)) return emVoo.get(chave);
    let finalizou = false;
    const promessa = (async () => {
      try {
        // Um lote por vez; o que não sair 0 cai no catch e para o laço. O true
        // só vem depois do último. Pathspec mágico (":(exclude)…") vale para a
        // lista inteira: dividir mudaria a pergunta.
        const passo = lista.some((c) => c.startsWith(":"))
          ? lista.length
          : LOTE_ARVORE_IGUAL;
        let i = 0;
        do {
          const lote = lista.slice(i, i + passo);
          await executarGit(["diff", "--quiet", a, b, "--", ...lote]);
          i += passo;
        } while (i < lista.length); // lista vazia = 1 chamada (a árvore toda)
        resolvidos.set(chave, true);
        return true;
      } catch (e) {
        const codigoSaida =
          typeof e?.codigoSaida === "number"
            ? e.codigoSaida
            : typeof e?.exitCode === "number"
              ? e.exitCode
              : typeof e?.code === "number"
                ? e.code
                : null;
        if (
          codigoSaida === 1 &&
          e?.transitorio !== true &&
          e?.killed !== true &&
          !e?.signal
        ) {
          resolvidos.set(chave, false);
        }
        return false; // diferença (exit 1) ou commit ausente/erro: sem evidência
      } finally {
        finalizou = true;
        emVoo.delete(chave);
      }
    })();
    if (!finalizou) emVoo.set(chave, promessa);
    return promessa;
  };
}

/**
 * `rodarGh(args, opcoes)`, `rodarSupabase(args, opcoes)` e `rodarGit(args)`
 * existem só para os testes trocarem o `gh`, o CLI do Supabase e o `git` por
 * dublês (nunca rede, nunca token); em produção ninguém passa nada e valem os
 * CLIs reais do PATH, exatamente como antes.
 *
 * `frota: { sha, relogio? }` (E2 T9): `sha` é a versão que o portão decide. Com
 * ele, listarRuns/logDoRun passam a juntar à lista real do GitHub o livro de
 * provas do ÚLTIMO frota.yml com sucesso, e só se a origem dele estiver provada
 * (orquestrador/livro-da-frota.mjs: path, evento, ramo da base, versão, árvore
 * do motor igual à do topo, artefato do próprio run, manifesto batendo). Sem a
 * origem provada o livro NÃO entra, e todo frota.yml conta como apply de fora
 * (orquestrador/evidencia-combinada.mjs, regra d). Sem `frota`, nada muda:
 * nem o livro, nem a leitura de frota.yml. SHA inválido é erro na montagem.
 * O módulo do livro é carregado sob demanda (import dinâmico): ele importa
 * este arquivo, e o ciclo não pode mudar a ordem em que os dois se avaliam.
 */
export function dependenciasReais({
  rodarGh,
  rodarSupabase,
  rodarGit,
  validadeDaListaDeRunsMs,
  frota,
} = {}) {
  if (
    frota !== undefined &&
    (frota === null ||
      typeof frota !== "object" ||
      !RE_SHA.test(String(frota.sha)))
  )
    throw new Error(
      "dependenciasReais: `frota` pede { sha } com a versão (40 hex minúsculos)",
    );
  const politica = lerPolitica();
  const canais = lerCanais();
  const executor = criarExecutorVercel();
  const supabase = comandoNoWindows("supabase");
  const gh = comandoNoWindows("gh");
  const executarGh = rodarGh ?? ((args, opcoes) => rodar(gh, args, opcoes));
  const executarSupabase =
    rodarSupabase ?? ((args, opcoes) => rodar(supabase, args, opcoes));
  const git = rodarGit ?? ((args) => rodar("git", ["-C", RAIZ, ...args]));
  const cache = new Map();
  const leitorDeRuns = criarLeitorDeRuns({
    executarGh,
    ...(validadeDaListaDeRunsMs === undefined
      ? {}
      : { validadeMs: validadeDaListaDeRunsMs }),
  });
  const deps = {
    politica,
    canais,
    fetchImpl: fetch,
    // Progresso da prontidão por loja: só o STDERR (o stdout é o relatório e
    // o `--json` é o que outros scripts leem).
    progresso: (linha) => {
      process.stderr.write(`${linha}\n`);
    },
    // Só leitura, chave publicável, 5 s, no máximo 1 nova tentativa.
    sondarBanco: (supabaseUrl, chave) => sondarBancoDaLoja(supabaseUrl, chave),
    // GET "/" do endereço próprio do deployment promovido, 15 s, no máximo 1 nova tentativa.
    sondarCaderneta: (url) => sondarCadernetaDoDeployment(url),
    vercelApi: executor,
    inventariar: (p) =>
      inventariar(p, { pedirVercel: true, executorVercel: executor }),
    conferirFrota: (p, sha, inventarioPronto, cobertura) =>
      conferirFrota(p, {
        ...cobertura,
        sha,
        pedirVercel: true,
        executorVercel: executor,
        ...(inventarioPronto ? { inventarioPronto } : {}),
      }),
    promover: (id) => {
      const { comando, args } = argumentosDoPromote(
        resolverCliVercel(),
        id,
        politica.projetoVercel?.escopo,
      );
      return rodar(comando, args, { timeout: 400000 });
    },
    // Passo 4b: a Global Config pela sessão da CLI vercel logada (D2).
    reservaApi: criarVercelApi(),
    esperar: (ms) => new Promise((ok) => setTimeout(ok, ms)),
    listarMigrationsNoSha: async (sha) =>
      (await git(["ls-tree", "--name-only", `${sha}:supabase/migrations`]))
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    listarFuncoesNoSha: async (sha) =>
      (await git(["ls-tree", "-d", "--name-only", `${sha}:supabase/functions`]))
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    lerArquivoNoSha: (sha, caminho) => lerNoSha(sha, caminho, cache),
    arvoreIgual: criarArvoreIgual(git),
    // `{ desde, ate, emAndamento, projetos }` é a janela que a decisão precisa
    // (ms) e os projetos que ela julga: lerRunsEmFaixas lê tudo dela, sem o
    // corte de 1000 do GitHub, e a lista lida é COMPARTILHADA entre as lojas
    // (criarLeitorDeRuns). O orquestrador chama `invalidarRuns` depois de cada
    // disparo e de cada espera: o run que o robô criou aparece na leitura seguinte.
    listarRuns: leitorDeRuns.listarRuns,
    invalidarRuns: leitorDeRuns.invalidarRuns,
    logDoRun: (id) =>
      executarGh(
        ["run", "view", String(Number(id)), "--log", "--repo", REPO_DA_FROTA],
        { timeout: 120000 },
      ),
    // SHA do topo do ramo no GitHub (o commit que um `gh workflow run --ref` roda),
    // trazido para o repositório local se faltar, para comparar árvores com a release.
    // Lido no REPOSITÓRIO DA FROTA (o mesmo dos disparos), nunca no `origin`
    // do checkout: num fork ou clone o origin é outro repositório.
    topoDoRamo: async (ramo) => {
      if (!/^[A-Za-z0-9._/-]+$/.test(ramo))
        throw new Error(`ramo inválido ${ramo}`);
      let sha = "";
      try {
        const r = JSON.parse(
          await executarGh([
            "api",
            `repos/${REPO_DA_FROTA}/git/ref/heads/${ramo}`,
          ]),
        );
        if (r?.object?.type === "commit") sha = String(r.object.sha ?? "");
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
      if (!RE_SHA.test(sha))
        throw new Error(`${REPO_DA_FROTA} sem o ramo ${ramo}`);
      try {
        await git(["cat-file", "-e", `${sha}^{commit}`]);
      } catch {
        await git([
          "fetch",
          "--quiet",
          "--no-tags",
          `https://github.com/${REPO_DA_FROTA}.git`,
          sha,
        ]);
      }
      return sha;
    },
    migrationList: async (ref) => {
      if (!RE_REF.test(ref)) throw new Error(`ref inválido ${ref}`);
      const dir = mkdtempSync(path.join(os.tmpdir(), `frota-ledger-${ref}-`));
      try {
        mkdirSync(path.join(dir, "supabase", "migrations"), {
          recursive: true,
        });
        await executarSupabase(
          ["link", "--project-ref", ref, "--workdir", dir, "--password", ""],
          { cwd: dir },
        );
        // `--output-format json` (o `-o json` é ignorado pelo CLI 2.118); o leitor aceita JSON e a tabela.
        // `return await`: sem o await, o finally apagaria a pasta com o CLI ainda rodando nela.
        return await executarSupabase(
          [
            "migration",
            "list",
            "--linked",
            "--workdir",
            dir,
            "--output-format",
            "json",
          ],
          { cwd: dir },
        );
      } finally {
        apagarPastaTemporaria(dir);
      }
    },
    listarFuncoes: async (ref) => {
      if (!RE_REF.test(ref)) throw new Error(`ref inválido ${ref}`);
      const saida = await executarSupabase([
        "functions",
        "list",
        "--project-ref",
        ref,
        "-o",
        "json",
      ]);
      const ini = saida.indexOf("[");
      const fim = saida.lastIndexOf("]");
      if (ini < 0 || fim < ini)
        throw new Error("functions list não devolveu JSON");
      const lista = JSON.parse(saida.slice(ini, fim + 1));
      if (!Array.isArray(lista))
        throw new Error("functions list não é uma lista");
      // version/updated_at: a âncora da retomada do orquestrador (functions.mjs)
      return lista.map((f) => ({
        slug: f.slug,
        verify_jwt: f.verify_jwt,
        version: f.version,
        updated_at: f.updated_at,
      }));
    },
    baixarFuncao: baixadorDeFuncaoPeloCli(executarSupabase),
  };
  if (frota === undefined) return deps;
  // E2 T9: a fonte combinada (livro do último frota.yml com origem provada +
  // lista real). Preguiçosa: nada é lido, nem o módulo carregado, até a 1ª prova.
  let fonte = null;
  const daFrota = () => {
    fonte ??= import("./orquestrador/livro-da-frota.mjs").then((m) => ({
      m,
      f: m.criarFonteDaFrota({
        sha: frota.sha,
        ramo: canais.ramoDaRelease,
        rodarGh: executarGh,
        topoDoRamo: (ramo) => deps.topoDoRamo(ramo),
        arvoreIgual: (a, b, caminhos) => deps.arvoreIgual(a, b, caminhos),
        ...(frota.relogio ? { relogio: frota.relogio } : {}),
      }),
    }));
    return fonte;
  };
  return {
    ...deps,
    listarRuns: async (workflow, janela) =>
      (await daFrota()).f.listarRuns(workflow, janela),
    logDoRun: async (id) => (await daFrota()).f.logDoRun(id),
    diagnosticoDoLivroDaFrota: async () => (await daFrota()).f.diagnostico(),
    descricaoDoLivroDaFrota: async () => {
      const { m, f } = await daFrota();
      return m.descreverLivroDaFrota(await f.diagnostico());
    },
  };
}

/**
 * O download do código de UMA function no ar, como o portão o lê (exportado
 * para o functions-da-loja.mjs comparar pelo MESMO critério, lote 566):
 * `supabase functions download <nome> --use-api` numa pasta temporária, e
 * devolve [{ caminho: "supabase/functions/...", conteudo }] lido em memória
 * antes de apagar a pasta. `executarSupabase(args, opcoes)` é o executor do
 * CLI (padrão: o `supabase` do PATH, com o login de quem roda); os testes
 * passam um dublê e nunca chegam ao CLI de verdade.
 *
 * O PORTÃO chama `(ref, nome)` e nada muda para ele: uma chamada, o ambiente
 * do processo (o login de quem roda). O nova-loja (lote 573) passa também
 * `{ token }` (async → o access token OAuth da ORG central desta rodada): a
 * 1ª tentativa roda o CLI com SUPABASE_ACCESS_TOKEN = esse token (o CLI dá a
 * ele precedência sobre o login salvo) e, se ela falhar ou o token não vier,
 * a 2ª é a de hoje, pelo login. Ler é igual pelas duas: o ref é único, e o
 * que se compara é o mesmo arquivo. O token só vive no ambiente do filho e
 * nunca sai em mensagem.
 */
export function baixadorDeFuncaoPeloCli(
  executarSupabase = (args, opcoes) =>
    rodar(comandoNoWindows("supabase"), args, opcoes),
) {
  const umaVez = async (ref, nome, env) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), `frota-fn-${nome}-`));
    try {
      mkdirSync(path.join(dir, "supabase"), { recursive: true });
      // `--use-api`: o `download` padrão (eszip extraído no Docker) passou a
      // devolver o bundle TRANSPILADO (tipos apagados, código reformatado) e
      // acusava "difere" em TODA function, até nas que a release não tocou
      // (07/11/2026, release 1.5.153). Pela API sai o fonte que foi publicado.
      await executarSupabase(
        [
          "functions",
          "download",
          nome,
          "--project-ref",
          ref,
          "--workdir",
          dir,
          "--use-api",
        ],
        env === undefined ? { cwd: dir } : { cwd: dir, env },
      );
      const raiz = path.join(dir, "supabase", "functions");
      if (!existsSync(raiz)) return [];
      // o conteúdo é lido AQUI, antes do finally: quem chama só vê a memória
      return listarArquivos(raiz).map((rel) => ({
        caminho: `supabase/functions/${rel}`,
        conteudo: readFileSync(path.join(raiz, rel), "utf8"),
      }));
    } finally {
      apagarPastaTemporaria(dir);
    }
  };
  return async (ref, nome, { token } = {}) => {
    if (!RE_REF.test(ref) || !RE_FUNCAO.test(nome))
      throw new Error("ref ou nome inválido");
    if (typeof token === "function") {
      let valor = null;
      try {
        valor = await token();
      } catch {
        valor = null; // sem o token da org, fica a tentativa pelo login
      }
      if (typeof valor === "string" && valor !== "") {
        try {
          return await umaVez(ref, nome, {
            ...process.env,
            SUPABASE_ACCESS_TOKEN: valor,
          });
        } catch {
          // recusado (formato, escopo, rede): a tentativa de hoje, abaixo
        }
      }
    }
    return await umaVez(ref, nome);
  };
}

// ------------------------------------------------------------------ CLI

export function lerArgumentos(argv) {
  const a = { sha: null, deployment: null, promover: false, json: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--promover") a.promover = true;
    else if (x === "--sha" || x === "--deployment" || x === "--json") {
      const v = argv[++i];
      if (!v || v.startsWith("--")) throw new Error(`${x} exige um valor`);
      a[x.slice(2)] = v;
    } else throw new Error(`argumento desconhecido: ${x}`);
  }
  if (!a.sha || !RE_SHA.test(a.sha.toLowerCase()))
    throw new Error("--sha <40 hex> é obrigatório");
  if (!a.deployment || !RE_DEPLOYMENT.test(a.deployment))
    throw new Error("--deployment <dpl_…> é obrigatório");
  a.sha = a.sha.toLowerCase();
  return a;
}

/** O conteúdo do --json (o relatório em Markdown fica de fora). */
export function resumoEmJson(r, geradoEm) {
  return `${JSON.stringify(
    {
      geradoEm,
      codigo: r.codigo,
      bloqueios: r.bloqueios,
      puladas: Array.isArray(r.avisos)
        ? r.avisos.map(({ ref, nome, motivo }) => ({ ref, nome, motivo }))
        : [],
      notasDaVersao: r.notasDaVersao,
      lojas: r.lojas,
      lojasForaDoAr: r.lojasForaDoAr ?? [],
      producaoAnterior: r.producaoAnterior,
    },
    null,
    2,
  )}\n`;
}

const USO =
  "Uso: node scripts/frota/publicar-release.mjs --sha <40hex> --deployment <dpl_…> [--promover] [--json <arquivo>]";

export async function main(argv = process.argv.slice(2)) {
  let a;
  try {
    a = lerArgumentos(argv);
  } catch (e) {
    console.error(`${e.message}\n${USO}`);
    return 2;
  }
  const deps = dependenciasReais({ frota: { sha: a.sha } });
  const r = await publicarRelease(
    { sha: a.sha, deploymentId: a.deployment, promover: a.promover },
    deps,
  );
  console.log(r.relatorio);
  // de onde veio a prova do job (ou por que não entrou): sem isso, o
  // SEM_EVIDENCIA do portão não diz se faltou o livro ou faltou a prova
  try {
    console.log(await deps.descricaoDoLivroDaFrota());
  } catch (e) {
    console.log(`livro da frota: NÃO lido (${e.message})`);
  }
  if (a.json) writeFileSync(a.json, resumoEmJson(r, new Date().toISOString()));
  return r.codigo;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (c) => {
      process.exitCode = c;
    },
    (e) => {
      console.error(`erro inesperado: ${e.message}`);
      process.exitCode = 2;
    },
  );
}
