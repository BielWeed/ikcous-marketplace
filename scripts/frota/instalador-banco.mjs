/* eslint-disable security/detect-non-literal-fs-filename -- lê só os .sql da pasta de migrations deste repositório (caminho resolvido aqui ou passado por quem chama, nunca de rede). */
/**
 * instalador-banco.mjs — o BANCO da loja nova, do zero, pela Management API
 * (L4b, T6–T8, 26/11/2026). Quem chama é o orquestrador `nova-loja.mjs`
 * (passo `banco`); quem fala HTTP é o cliente da Management API (T2). Este
 * módulo não abre conexão nem lê segredo: recebe um `cliente` e devolve o que
 * aconteceu.
 *
 * POR QUE EXISTE (ensaio de 25/11, `equipe/escala-de-assinantes/
 * ENSAIO-INSTALACAO-DO-ZERO.md`): a fila aplica 276/276 num banco vazio, MAS
 *   - rodar de novo QUEBRA: 115 das 276 não são idempotentes (muitas recusam
 *     de propósito com B1_BASELINE_DIVERGENT). Retomar é "fila menos o
 *     ledger", nunca "reaplicar tudo";
 *   - o ledger (`supabase_migrations.schema_migrations`) não nasce sozinho, e
 *     o portão da publicação (`versoesAplicadas` em publicar-release.mjs)
 *     TRAVA com ledger vazio. `POST /database/migrations` não aceita a versão,
 *     então o registro vai pelo `POST /database/query`, DENTRO da mesma
 *     transação do corpo (falhou um, volta o outro);
 *   - a ordem é por TEXTO: as duas versões de 13 dígitos (2026110000000 e
 *     2026110000100) caem nas posições 83/84; em ordem numérica cairiam antes
 *     da baseline e quebrariam.
 *
 * AS TRÊS PEÇAS:
 *   planejarInstalacao(estado, arquivos)  pura: decide recusar / instalar / nada.
 *   envelopeDoArquivo(arquivo)            pura: o SQL de UMA requisição.
 *   instalar(cliente, plano, {aplicar})   executa; sem `aplicar: true` só lê.
 *                                         Toda chamada passa pelo ritmo da
 *                                         Management API (clienteComRitmo).
 *
 * CONTRATO DO CLIENTE (o T2 implementa):
 *   cliente.consultar(sql) → Promise<Array<object>> com as linhas do ÚLTIMO
 *   comando. Rejeita com um Error que tem `tipo`:
 *     "sql"  — SÓ quando o corpo da resposta é um erro do PRÓPRIO Postgres
 *              com SQLSTATE (`codigo` = o SQLSTATE de 5 caracteres). Como o
 *              envelope é BEGIN…COMMIT numa requisição só, o COMMIT não
 *              rodou: nada daquele arquivo ficou gravado. Resposta do GATEWAY
 *              (413, 429, 401, 403, 5xx, corpo sem SQLSTATE) NÃO é "sql",
 *              mesmo que ela diga que nada rodou: o instalador não adivinha;
 *     qualquer outro (timeout, rede, HTTP do gateway, erro sem tipo) — a
 *              requisição pode ter comitado e perdido a resposta. ESTADO
 *              DESCONHECIDO: para, não repete, e manda conferir o ledger (que
 *              diz a verdade porque o registro vai na mesma transação do corpo).
 *
 * A MARCA DE INSTALAÇÃO (`supabase_migrations.ikcous_instalacao`, linha id=1;
 * revisão Opus de 26/11, bloqueante 2): nasce na MESMA transação do ledger e
 * só ganha `concluida_em` depois da conferência final. Ledger NÃO vazio só se
 * retoma com a marca EM CURSO; sem marca (todas as lojas de hoje) ou com ela
 * concluída é "loja já instalada" e RECUSA: loja que vende e está atrasada
 * recebe migration nova pelo aplicar-migrations.yml (portão de publicação),
 * nunca por aqui. (Guarda por store_config não serve: toda loja instalada tem
 * a ficha id=1 — quem a semeia é a 20261540000000, na própria fila, e antes
 * dela nenhuma migration a gravava: os INSERT das antigas estão dentro do corpo
 * de upsert_store_config. A linha não distingue loja instalada de loja que
 * vende.) A ÚNICA exceção é a loja que ESTE instalador
 * terminou e que está completa (marca concluída + ledger == fila inteira):
 * rodar de novo dá JA_INSTALADA, saída de sucesso, só leituras (26/11/2026;
 * antes devolvia o mesmo RECUSADO das recusas perigosas). E, só com a opção
 * `atualizarConcluida` (lote 566, 28/11/2026: uma release nova deixava a loja
 * em instalação travada para sempre), a loja que este instalador concluiu e
 * cujo ledger é um começo contínuo da fila recebe as migrations NOVAS do fim
 * ("atualizar"), com o mesmo envelope e as mesmas conferências; a marca
 * continua concluída. Sem a opção (a loja que já está no cadastro da frota),
 * a recusa fica como era.
 *
 * OS PRIVILÉGIOS PADRÃO DE PUBLIC (26/11/2026): desde 30/05/2026 projeto
 * Supabase NOVO nasce sem o `ALTER DEFAULT PRIVILEGES` que dava acesso a
 * anon/authenticated/service_role em toda tabela, sequência e função nova de
 * public — e as migrations contam com ele (a baseline não tem GRANT). Sem ele,
 * a loja nova nasce com 42501 na vitrine e no painel, ou uma guarda de
 * migration recusa no meio. Os 9 comandos (scripts/ci/banco/
 * privilegios-padrao.cjs, os MESMOS do banco do CI) vão DENTRO da transação
 * do DDL do ledger e da marca: nascem juntos ou não nascem, e por isso
 * "ledger com versão" implica "privilégios aplicados antes da 1ª migration".
 * Toda rodada que grava reaplica o DDL (idempotente: conceder de novo não muda
 * nada) e CONFERE o pg_default_acl antes de enviar qualquer migration (ou de
 * marcar concluída): não bateu, FALHOU, nada enviado. A retomada (e o "nada")
 * lê ANTES do DDL também: se achou faltando (alguém revogou entre rodadas, ou
 * o banco foi começado antes desta trava), FALHA FECHADA sem gravar nada —
 * decisão da hub, 26/11/2026: reaplicar e seguir esconderia as tabelas que
 * nasceram sem acesso enquanto faltava. A mensagem diz o que conferir e traz
 * o SQL para reaplicar à mão; depois disso, a rodada seguinte segue.
 *
 * O QUE ESTE MÓDULO ASSUME (e a prova viva tests/banco/instalador-nova-loja-
 * viva.cjs mede num Postgres 17): a requisição é UMA sessão e o texto inteiro
 * roda como uma consulta simples (o Postgres analisa a string toda antes de
 * executar: erro de sintaxe em qualquer ponto não roda nada). Que a Management
 * API se comporta assim é o que o "gate de transporte" de
 * aplicar-migrations.yml prova a cada run; o T1 (P3) mede na loja real.
 */

import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// listarMigrations: a MESMA régua da fila que o db-ci usa (raiz, 13 ou 14
// dígitos, sem rollback-manual-*, sem subpasta, ordem de texto).
const { listarMigrations } = require("../ci/banco/util.cjs");
// dividirEmStatements/contarStatements: o lexer que o aplicar-migrations.yml
// usa para recusar controle de transação no topo (dollar-quote com tag de
// dígito, E'\'', comentário aninhado). `instrucoesDeNivelDeTopo` de util.cjs
// NÃO serve aqui: o lexer dele não reconhece tag com dígito ($preflight_2026…$)
// e acusava 2190 falsos BEGIN/END nas 276 migrations reais (medido 26/11).
const {
  dividirEmStatements,
  contarStatements,
} = require("../publicacao/conferir-banco.cjs");

// Os DEFAULT PRIVILEGES de fábrica de public (ALL em tabela/sequência e
// EXECUTE em função nova para anon, authenticated e service_role) e a
// conferência deles no pg_default_acl: a MESMA fonte que o banco efêmero do CI
// usa (provisionar-efemero.cjs). Projeto Supabase novo nasce sem essa regra
// desde 30/05/2026; as migrations contam com ela (baseline sem GRANT).
const {
  comandosDosPrivilegiosPadrao,
  SQL_CONFERIR_PRIVILEGIOS_PADRAO,
  SQL_CONFERIR_PRIVILEGIOS_DO_POSTGRES,
} = require("../ci/banco/privilegios-padrao.cjs");

const PASTA_MIGRATIONS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../supabase/migrations",
);

/** Quem entra na fila: o mesmo filtro de `listarMigrations` (só o nome, sem
 * pasta). Quem entra na fila e tem nome fora de `NOME_VALIDO` é RECUSADO, não
 * some: o nome vai literal no SQL do ledger. */
const DA_FILA = /^\d{13,14}_.*\.sql$/;
const NOME_VALIDO = /^(\d{13,14})_([a-z0-9_-]+)\.sql$/;

/** O mesmo regex de aplicar-migrations.yml (CONTROLE_DE_TRANSACAO): só o que
 * ENCERRA ou REABRE a transação do envelope. SAVEPOINT, RELEASE e ROLLBACK TO
 * não encerram: passam. */
const CONTROLE_DE_TRANSACAO =
  /^(BEGIN|START\s+TRANSACTION|COMMIT|END|ABORT|ROLLBACK(?!\s+(TO|PREPARED)\b)|PREPARE\s+TRANSACTION|SET\s+TRANSACTION)\b/;

export const SQL_ESTADO =
  "SELECT (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p'))::int AS tabelas_em_public, to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS ledger_existe, to_regclass('supabase_migrations.ikcous_instalacao') IS NOT NULL AS marca_existe;";
export const SQL_LEDGER =
  "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;";
export const SQL_MARCA =
  "SELECT concluida_em IS NOT NULL AS concluida FROM supabase_migrations.ikcous_instalacao WHERE id = 1;";
export const SQL_CONCLUIR =
  "UPDATE supabase_migrations.ikcous_instalacao SET concluida_em = now() WHERE id = 1 AND concluida_em IS NULL;";
/** Leitura: `papel_dono` e `faltando` ('' = os privilégios padrão batem). */
export const SQL_PRIVILEGIOS = SQL_CONFERIR_PRIVILEGIOS_PADRAO;
/** A mesma leitura medindo o postgres, para quem lê com o papel só-leitura. */
export const SQL_PRIVILEGIOS_DO_POSTGRES = SQL_CONFERIR_PRIVILEGIOS_DO_POSTGRES;

const MARCAS = new Set(["ausente", "em_curso", "concluida"]);
const LOJA_JA_INSTALADA =
  "loja já instalada; migration nova vai pelo aplicar-migrations.yml";

const RECEITA_DE_RESET =
  "Este instalador NUNCA instala por cima. Se o projeto é mesmo da loja nova e não tem dado de ninguém, a receita de reset medida no ensaio de 25/11 (ENSAIO-INSTALACAO-DO-ZERO.md, seção 2.1) é: apagar as 11 políticas das migrations em storage.objects, os 4 buckets em storage.buckets (banners, branding, devolucoes, products) e as 4 tarefas em cron.job (devolver-cupons-de-pedidos-mortos, expirar-pedidos-vencidos, reconciliar-pagamentos e, desde a 20261510000000, limpar-livro-de-registro), e então DROP SCHEMA public CASCADE + recriar o public com as permissões padrão. Apagar só o public NÃO basta (82 migrations falham depois). É decisão do dono, com o SQL na frente dele.";

// ─── T6: o plano ────────────────────────────────────────────────────────────

function estadoLegivel(e) {
  return (
    e !== null &&
    typeof e === "object" &&
    Number.isInteger(e.tabelasEmPublic) &&
    e.tabelasEmPublic >= 0 &&
    typeof e.ledgerExiste === "boolean" &&
    Array.isArray(e.versoesNoLedger) &&
    e.versoesNoLedger.every((v) => typeof v === "string") &&
    (e.ledgerExiste || e.versoesNoLedger.length === 0) &&
    MARCAS.has(e.marca) &&
    // a marca nasce na MESMA transação do ledger: marca sem ledger não existe
    (e.ledgerExiste || e.marca === "ausente")
  );
}

const recusa = (motivo, estado) => ({
  acao: "recusar",
  motivo,
  estado,
  fila: [],
  jaNoLedger: 0,
  total: 0,
});

/**
 * Decide, sem tocar em nada, o que a instalação faria.
 *
 * @param estadoObservado {tabelasEmPublic, ledgerExiste, versoesNoLedger} (de lerEstado)
 * @param arquivosDoRepo  [{arquivo, corpo}] — `arquivo` é o nome (ou caminho
 *        relativo; quem tem pasta no caminho não é da fila)
 * @param opcoes          { atualizarConcluida?: true } — só com ela (literal)
 *        a loja de marca CONCLUÍDA cujo ledger é um começo contínuo da fila
 *        vira "atualizar" (as migrations novas do fim); sem ela, "loja já
 *        instalada" e recusa, como sempre. Quem liga é o nova-loja.mjs, só
 *        para loja que ainda não está no cadastro da frota (a do cadastro
 *        recebe migration nova pelo aplicar-migrations.yml).
 * @returns {acao: "recusar"|"instalar"|"nada"|"ja_instalada"|"atualizar",
 *          motivo, estado, fila: [{arquivo, versao, nome, envelope}],
 *          jaNoLedger, total}
 */
export function planejarInstalacao(estadoObservado, arquivosDoRepo, opcoes) {
  const estado = estadoObservado;
  if (!estadoLegivel(estado)) {
    return recusa(
      "RECUSADO: estado do banco ilegível (esperava tabelasEmPublic inteiro >= 0, ledgerExiste booleano, versoesNoLedger lista de texto e marca ausente|em_curso|concluida, sem marca quando não há ledger). Ledger não lido nunca vira 'nada falta'.",
      estado,
    );
  }
  if (!Array.isArray(arquivosDoRepo)) {
    return recusa(
      "RECUSADO: lista de arquivos do repositório ilegível.",
      estado,
    );
  }

  const fila = arquivosDoRepo
    .filter((a) => typeof a?.arquivo === "string" && DA_FILA.test(a.arquivo))
    .sort((a, b) =>
      a.arquivo < b.arquivo ? -1 : a.arquivo > b.arquivo ? 1 : 0,
    );

  const porVersao = new Map();
  for (const a of fila) {
    const m = NOME_VALIDO.exec(a.arquivo);
    if (!m) {
      return recusa(
        `RECUSADO: ${a.arquivo} está na fila mas o nome foge do padrão <13 ou 14 dígitos>_<a-z 0-9 _ ->.sql (o nome vai literal no ledger).`,
        estado,
      );
    }
    if (porVersao.has(m[1])) {
      return recusa(
        `RECUSADO: versão ${m[1]} repetida no repositório (${porVersao.get(m[1])} e ${a.arquivo}); o ledger guardaria só uma e a outra seria reaplicada na retomada.`,
        estado,
      );
    }
    porVersao.set(m[1], a.arquivo);
  }
  if (fila.length === 0) {
    return recusa(
      "RECUSADO: fila vazia — nenhuma migration <13 ou 14 dígitos>_*.sql na pasta (pasta errada?).",
      estado,
    );
  }

  const noLedger = new Set(estado.versoesNoLedger);
  // Ledger com versões = algo já rodou. Só ESTE instalador, no meio do
  // caminho (marca em curso), pode continuar; o resto é loja instalada, e
  // migration nova numa loja instalada passa pelo portão de publicação.
  // A instalada por ESTE instalador e COMPLETA (o ledger é exatamente a fila)
  // não é recusa: é "já instalada", sucesso sem gravar.
  if (
    estado.marca === "concluida" &&
    estado.tabelasEmPublic > 0 &&
    noLedger.size === porVersao.size &&
    [...noLedger].every((v) => porVersao.has(v))
  ) {
    return {
      acao: "ja_instalada",
      motivo: `JÁ INSTALADA: as ${fila.length} migrations da fila estão no ledger e a marca de instalação está concluída. Nada a fazer aqui; migration nova vai pelo aplicar-migrations.yml.`,
      estado,
      fila: [],
      jaNoLedger: noLedger.size,
      total: fila.length,
    };
  }
  // A loja que ESTE instalador concluiu e que uma release deixou para trás
  // (lote 566): só com a opção, só com a marca concluída e só se o ledger é
  // um começo CONTÍNUO da fila (as guardas de baixo: versão estranha, public
  // vazio e lacuna continuam recusando). O que falta são as migrations NOVAS
  // do fim, aplicadas com o mesmo envelope (corpo + ledger numa transação).
  const atualizar =
    opcoes?.atualizarConcluida === true &&
    estado.marca === "concluida" &&
    noLedger.size > 0;
  if (noLedger.size > 0 && estado.marca !== "em_curso" && !atualizar) {
    return recusa(
      `RECUSADO: ${LOJA_JA_INSTALADA} (o ledger registra ${noLedger.size} versão(ões) e a marca de instalação está ${estado.marca === "concluida" ? "concluída" : "ausente — não foi este instalador que começou este banco"}). Nada se aplica por aqui.`,
      estado,
    );
  }
  if (noLedger.size === 0 && estado.marca === "concluida") {
    return recusa(
      "RECUSADO: estado incoerente — a marca de instalação diz concluída, mas o ledger está vazio. Diagnóstico antes de qualquer apply.",
      estado,
    );
  }
  const estranhas = [...noLedger].filter((v) => !porVersao.has(v)).sort();
  if (estranhas.length > 0) {
    return recusa(
      `RECUSADO: o ledger registra ${estranhas.join(", ")}, que não existe no repositório deste checkout (checkout velho, ou ledger que não foi este instalador que escreveu). Nada se aplica; diagnóstico antes.`,
      estado,
    );
  }

  if (noLedger.size === 0 && estado.tabelasEmPublic > 0) {
    return recusa(
      `RECUSADO: o banco não está vazio (${estado.tabelasEmPublic} tabela(s) em public) e o ledger ${estado.ledgerExiste ? "existe mas está vazio" : "não existe"}: não sei o que já rodou, e 115 das 276 migrations quebram se rodarem de novo. Receita de reset: ${RECEITA_DE_RESET}`,
      estado,
    );
  }
  if (noLedger.size > 0 && estado.tabelasEmPublic === 0) {
    return recusa(
      `RECUSADO: estado incoerente — o ledger registra ${noLedger.size} versão(ões) mas public não tem tabela nenhuma (alguém apagou o public?). Diagnóstico antes de qualquer apply.`,
      estado,
    );
  }

  // O ledger tem de ser um PREFIXO da fila: retomar com lacuna aplicaria uma
  // migration antiga DEPOIS de uma mais nova (regressão silenciosa).
  const primeiraFaltando = fila.findIndex(
    (a) => !noLedger.has(a.arquivo.split("_")[0]),
  );
  if (primeiraFaltando >= 0) {
    const depois = fila
      .slice(primeiraFaltando + 1)
      .filter((a) => noLedger.has(a.arquivo.split("_")[0]));
    if (depois.length > 0) {
      return recusa(
        `RECUSADO: o ledger tem lacuna — falta ${fila.at(primeiraFaltando).arquivo} mas já registra ${depois.map((a) => a.arquivo).join(", ")}. Retomar aplicaria fora de ordem. Diagnóstico antes.`,
        estado,
      );
    }
  }

  const pendentes = fila.filter((a) => !noLedger.has(a.arquivo.split("_")[0]));
  const itens = [];
  for (const a of pendentes) {
    const m = NOME_VALIDO.exec(a.arquivo);
    let envelope;
    try {
      envelope = envelopeDoArquivo(a);
    } catch (e) {
      return recusa(
        `${e.message} (nada foi aplicado: o plano inteiro é recusado antes da 1ª gravação)`,
        estado,
      );
    }
    itens.push({ arquivo: a.arquivo, versao: m[1], nome: m[2], envelope });
  }

  if (atualizar) {
    // ledger == fila já saiu como ja_instalada lá em cima; sem nada a aplicar
    // aqui não há o que atualizar (defesa: nunca vira "nada", que marcaria)
    if (itens.length === 0) {
      return recusa(
        "RECUSADO: estado incoerente — a marca está concluída e nada falta, mas a loja não fechou como já instalada. Diagnóstico antes.",
        estado,
      );
    }
    return {
      acao: "atualizar",
      motivo: `atualização: a instalação está concluída com ${noLedger.size} de ${fila.length}; faltam ${itens.length} migration(s) nova(s) desta pasta, todas depois da última do ledger (a partir de ${itens[0].arquivo})`,
      estado,
      fila: itens,
      jaNoLedger: noLedger.size,
      total: fila.length,
    };
  }

  return {
    acao: itens.length === 0 ? "nada" : "instalar",
    motivo:
      itens.length === 0
        ? `nada a aplicar: as ${fila.length} migrations da fila já estão no ledger; falta só marcar a instalação como concluída`
        : noLedger.size === 0
          ? `instalação do zero: ${itens.length} migrations, em ordem de texto`
          : `retomada: ${noLedger.size} já no ledger, faltam ${itens.length} (a partir de ${itens[0].arquivo})`,
    estado,
    fila: itens,
    jaNoLedger: noLedger.size,
    total: fila.length,
  };
}

/** Os arquivos da fila deste repositório, com o corpo, pela régua do db-ci. */
export function arquivosDoRepo(pasta = PASTA_MIGRATIONS) {
  return listarMigrations(pasta).map((caminho) => ({
    arquivo: path.basename(caminho),
    corpo: fs.readFileSync(caminho, "utf8"),
  }));
}

const RAIZ_DO_REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const PASTA_NO_COMMIT = "supabase/migrations";
const RE_SHA_DO_COMMIT = /^[0-9a-f]{40}$/;
const RE_OBJETO = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** O git deste repositório (bytes; `entrada` vira o stdin). */
function gitDoRepo(args, entrada) {
  return execFileSync("git", ["-C", RAIZ_DO_REPO, ...args], {
    input: entrada,
    maxBuffer: 256 * 1024 * 1024,
    stdio: [entrada === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    windowsHide: true,
  });
}

/**
 * Os arquivos da fila como estão no COMMIT `sha` (lote 573), pela MESMA régua
 * de listarMigrations (só a raiz de supabase/migrations, 13 ou 14 dígitos,
 * .sql, ordem de texto) — nunca da árvore de trabalho: um arquivo solto ou
 * editado na pasta não entra num banco de loja. Um `ls-tree` e um
 * `cat-file --batch` (uma chamada para as ~290). Qualquer coisa fora do
 * formato é erro: nunca uma fila pela metade.
 *
 * git(args, entrada?) → bytes (o teste passa um dublê).
 */
export function arquivosDoCommit(sha, { git = gitDoRepo } = {}) {
  if (typeof sha !== "string" || !RE_SHA_DO_COMMIT.test(sha))
    throw new Error("arquivosDoCommit: SHA fora do formato (40 hex).");
  const lista = Buffer.from(
    git(["ls-tree", "-z", sha, "--", `${PASTA_NO_COMMIT}/`]),
  ).toString("utf8");
  const daFila = [];
  for (const registro of lista.split("\0")) {
    if (registro === "") continue;
    const tab = registro.indexOf("\t");
    const [, tipo, objeto] = registro.slice(0, Math.max(tab, 0)).split(" ");
    const caminho = registro.slice(tab + 1);
    if (tab < 0 || !caminho.startsWith(`${PASTA_NO_COMMIT}/`))
      throw new Error("arquivosDoCommit: ls-tree fora do formato.");
    const nome = caminho.slice(PASTA_NO_COMMIT.length + 1);
    if (
      tipo !== "blob" ||
      nome.includes("/") ||
      !/^\d{13,14}_/.test(nome) ||
      !nome.endsWith(".sql")
    )
      continue;
    if (!RE_OBJETO.test(objeto ?? ""))
      throw new Error("arquivosDoCommit: ls-tree fora do formato.");
    daFila.push({ nome, objeto });
  }
  daFila.sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0));
  if (daFila.length === 0) return [];
  const saida = Buffer.from(
    git(["cat-file", "--batch"], `${daFila.map((a) => a.objeto).join("\n")}\n`),
  );
  let pos = 0;
  return daFila.map(({ nome, objeto }) => {
    const fim = saida.indexOf(0x0a, pos);
    const [obj, tipo, tamanho] =
      fim < 0 ? [] : saida.toString("utf8", pos, fim).split(" ");
    const inicio = fim + 1;
    const n = /^\d{1,10}$/.test(tamanho ?? "") ? Number(tamanho) : -1;
    if (
      obj !== objeto ||
      tipo !== "blob" ||
      n < 0 ||
      saida[inicio + n] !== 0x0a
    )
      throw new Error(
        `arquivosDoCommit: ${nome} não foi lido do commit ${sha}.`,
      );
    pos = inicio + n + 1;
    return { arquivo: nome, corpo: saida.toString("utf8", inicio, inicio + n) };
  });
}

// ─── T7: o envelope ─────────────────────────────────────────────────────────

/** Pula espaço e comentários (de linha e de bloco ANINHÁVEL, como o Postgres)
 * até a primeira palavra do comando — cópia de inicioDoStatement de
 * aplicar-migrations.yml. */
function inicioDoStatement(s) {
  let i = 0;
  for (;;) {
    while (i < s.length && /\s/.test(s.charAt(i))) i++;
    if (s.startsWith("--", i)) {
      while (i < s.length && s.charAt(i) !== "\n" && s.charAt(i) !== "\r") i++;
      continue;
    }
    if (s.startsWith("/*", i)) {
      let nivel = 1;
      i += 2;
      while (i < s.length && nivel > 0) {
        if (s.startsWith("/*", i)) {
          nivel++;
          i += 2;
        } else if (s.startsWith("*/", i)) {
          nivel--;
          i += 2;
        } else i++;
      }
      continue;
    }
    break;
  }
  return s.slice(i).toUpperCase();
}

/**
 * O SQL de UMA requisição: `BEGIN;` + corpo + registro no ledger + `COMMIT;`.
 * O registro vai DENTRO da transação: se o corpo falha, o registro não
 * acontece; se o registro falha, o corpo volta. Formato de
 * aplicar-migrations.yml (`(version, name)`, `statements` fica NULL), MAS SEM
 * `ON CONFLICT`: versão já registrada (outro instalador, reenvio) dá 23505 e a
 * transação inteira volta. Com `ON CONFLICT DO NOTHING` o reenvio de uma
 * versão antiga regravava o corpo dela por cima do de uma mais nova, sem erro
 * (revisão Opus de 26/11, bloqueante 1: taxa() de 0,05 voltava a 0,10).
 * LANÇA (RECUSADO) se o corpo tem controle de transação no topo (encerraria o
 * envelope no meio), não termina em ';' ou o nome foge do padrão.
 */
export function envelopeDoArquivo({ arquivo, corpo } = {}) {
  const m = NOME_VALIDO.exec(typeof arquivo === "string" ? arquivo : "");
  if (!m) {
    throw new Error(
      `RECUSADO (nome fora do padrão <13 ou 14 dígitos>_<a-z 0-9 _ ->.sql): ${arquivo}`,
    );
  }
  if (typeof corpo !== "string" || contarStatements(corpo) === 0) {
    throw new Error(`RECUSADO (arquivo sem nenhum comando): ${arquivo}`);
  }
  for (const s of dividirEmStatements(corpo)) {
    if (CONTROLE_DE_TRANSACAO.test(inicioDoStatement(s))) {
      throw new Error(
        `RECUSADO (controle de transação no topo do arquivo; o envelope comitaria pela metade): ${arquivo}`,
      );
    }
  }
  if (contarStatements(`${corpo}\nSELECT 1`) === contarStatements(corpo)) {
    throw new Error(
      `RECUSADO (o arquivo termina sem ponto e vírgula): ${arquivo}`,
    );
  }
  const registro = `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('${m[1]}', '${m[2]}');`;
  return `BEGIN;\n${corpo}\n${registro}\nCOMMIT;\n`;
}

/** Os privilégios padrão de public (os 9 comandos de privilegios-padrao.cjs,
 * ver o cabeçalho), o ledger no formato do CLI do Supabase (as mesmas 4
 * instruções de pkg/migration/history.go: tabela só com version, depois as
 * colunas) E a marca de instalação, numa transação só (nascem juntos ou não
 * nascem) e idempotente: rodar duas vezes não muda nada (conceder de novo é
 * nada; a linha da marca que já existe, em curso, fica como está). Só roda
 * quando o plano é "instalar" ou "nada", isto é, ledger vazio ou marca em
 * curso: nunca numa loja já instalada. */
export function ddlDoLedger() {
  // Uma instrução por linha; o "" final dá o "\n" depois do COMMIT.
  return [
    "BEGIN;",
    ...comandosDosPrivilegiosPadrao().map((c) => `${c};`),
    "CREATE SCHEMA IF NOT EXISTS supabase_migrations;",
    "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text NOT NULL PRIMARY KEY);",
    "ALTER TABLE supabase_migrations.schema_migrations ADD COLUMN IF NOT EXISTS statements text[];",
    "ALTER TABLE supabase_migrations.schema_migrations ADD COLUMN IF NOT EXISTS name text;",
    "CREATE TABLE IF NOT EXISTS supabase_migrations.ikcous_instalacao (id int PRIMARY KEY CHECK (id = 1), iniciada_em timestamptz NOT NULL DEFAULT now(), concluida_em timestamptz);",
    "INSERT INTO supabase_migrations.ikcous_instalacao (id) VALUES (1) ON CONFLICT (id) DO NOTHING;",
    "COMMIT;",
    "",
  ].join("\n");
}

// ─── T8: a execução ─────────────────────────────────────────────────────────

/** Até três LEITURAS: quantas tabelas em public, se o ledger e a marca
 * existem, o que o ledger registra e se a marca está concluída. Resposta fora
 * do formato LANÇA (nunca vira "vazio"). Tabela da marca sem a linha 1 conta
 * como "ausente" (não foi este instalador que a deixou assim). */
export async function lerEstado(cliente) {
  const linhas = await cliente.consultar(SQL_ESTADO);
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    !l ||
    !Number.isInteger(l.tabelas_em_public) ||
    typeof l.ledger_existe !== "boolean" ||
    typeof l.marca_existe !== "boolean"
  ) {
    throw new Error(
      `resposta do estado fora do formato: ${JSON.stringify(linhas)?.slice(0, 200)}`,
    );
  }
  let versoes = [];
  if (l.ledger_existe) {
    const r = await cliente.consultar(SQL_LEDGER);
    if (!Array.isArray(r) || !r.every((x) => typeof x?.version === "string")) {
      throw new Error(
        `resposta do ledger fora do formato: ${JSON.stringify(r)?.slice(0, 200)}`,
      );
    }
    versoes = r.map((x) => x.version);
  }
  let marca = "ausente";
  if (l.marca_existe) {
    const r = await cliente.consultar(SQL_MARCA);
    if (
      !Array.isArray(r) ||
      r.length > 1 ||
      (r.length === 1 && typeof r[0]?.concluida !== "boolean")
    ) {
      throw new Error(
        `resposta da marca fora do formato: ${JSON.stringify(r)?.slice(0, 200)}`,
      );
    }
    if (r.length === 1) marca = r[0].concluida ? "concluida" : "em_curso";
  }
  return {
    tabelasEmPublic: l.tabelas_em_public,
    ledgerExiste: l.ledger_existe,
    versoesNoLedger: versoes,
    marca,
  };
}

function mesmoEstado(a, b) {
  const va = [...a.versoesNoLedger].sort().join(",");
  const vb = [...b.versoesNoLedger].sort().join(",");
  return (
    a.ledgerExiste === b.ledgerExiste &&
    a.tabelasEmPublic > 0 === b.tabelasEmPublic > 0 &&
    a.marca === b.marca &&
    va === vb
  );
}

const DICA_DO_LEDGER =
  "O DDL do ledger é idempotente: conferir se supabase_migrations.schema_migrations e supabase_migrations.ikcous_instalacao existem (nascem juntos ou não nascem).";
const DICA_DA_MARCA =
  "As migrations já estavam todas conferidas no ledger; só a marca de conclusão ficou em dúvida. Rodar de novo: o plano dá 'nada' e marca.";

function falhaDeEscrita(erro, arquivo, versao, aplicados, dica) {
  const msg = String(erro?.message ?? erro).slice(0, 500);
  if (erro?.tipo === "sql") {
    const codigo = erro.codigo ?? "?";
    return {
      estado: "FALHOU",
      arquivo,
      codigo,
      aplicados,
      mensagem: `FALHOU em ${arquivo} (código ${codigo}): ${msg}. O banco recusou dentro da transação: nada deste arquivo foi gravado, e os ${aplicados.length} anteriores desta rodada estão no ledger. Corrija e rode de novo: a retomada começa por este arquivo.`,
    };
  }
  const detalheRepeticao = ehErro429(erro)
    ? "As tentativas de backoff para HTTP 429 (limite de taxa do gateway) se esgotaram"
    : "Nada foi repetido";
  return {
    estado: "ESTADO_DESCONHECIDO",
    arquivo,
    codigo: erro?.codigo ?? erro?.tipo ?? "?",
    aplicados,
    mensagem: `ESTADO DESCONHECIDO: confira o ledger antes de qualquer nova tentativa. ${arquivo} foi enviado e a resposta não veio (${msg}): a transação pode ter comitado ou voltado inteira. ${versao ? `Se a versão ${versao} estiver em supabase_migrations.schema_migrations, comitou; se não estiver, nada dela ficou.` : dica} ${detalheRepeticao}; rodar o instalador de novo relê o ledger e retoma do ponto certo.`,
  };
}

// ─── O ritmo da Management API ──────────────────────────────────────────────

/**
 * A Management API aceita 120 pedidos por minuto por projeto e por endpoint;
 * passou disso, responde 429 até o fim da janela
 * (https://supabase.com/docs/reference/api/introduction, "Rate limits",
 * conferido em 26/11/2026). A fila inteira são ~290 pedidos ao MESMO
 * database/query, e um banco vazio aplica cada um em milissegundos: sem ritmo,
 * o 121º toma 429. Entre o FIM de uma resposta e o envio seguinte passam ao
 * menos INTERVALO_MINIMO_MS; como cada pedido chega ao servidor antes da
 * própria resposta, chegam no máximo ~100 em qualquer janela de 60 s, com
 * folga para as leituras de quem chama.
 *
 * BACKOFF EM HTTP 429: se ainda assim o rate limiter do gateway devolver 429
 * Too Many Requests (que rejeita no gateway ANTES de encaminhar o SQL ao
 * Postgres — e, além disso, todo envelope tem INSERT no ledger SEM ON CONFLICT
 * dentro da mesma transação), `clienteComRitmo` repete com backoff controlado
 * até `TETO_TENTATIVAS_429` tentativas totais, respeitando `Retry-After` quando
 * presente e finito (com teto de `ATRASO_MAXIMO_429_MS` por tentativa). Erros
 * 4xx reais (400/401/403/404), 5xx, SQLSTATE (`tipo: "sql"`), rede e timeout
 * NUNCA recebem repetição: propagam imediatamente.
 */
export const INTERVALO_MINIMO_MS = 600;
export const TETO_TENTATIVAS_429 = 4;
export const ATRASO_BASE_429_MS = 1_000;
export const ATRASO_MAXIMO_429_MS = 30_000;
const TETO_ABSOLUTO_TENTATIVAS_429 = 10;
const TETO_ABSOLUTO_ATRASO_429_MS = 120_000;

/** Estado compartilhado por wrapper de `clienteComRitmo` para impedir
 * empilhamento de loops de retry quando o cliente já envolvido (ex.: em
 * `nova-loja.mjs`) é repassado a `instalar()`. */
const ESTADO_DO_RITMO = new WeakMap();

/** Só HTTP 429 de transporte/gateway; erro do Postgres (`tipo: "sql"`) e outros
 * status HTTP (400/401/403/404/5xx) nunca são tratados como 429. */
function ehErro429(erro) {
  if (erro === null || typeof erro !== "object") return false;
  if (erro.tipo === "sql") return false;
  const status = erro.status ?? erro.statusCode;
  if (status !== undefined && status !== null) return status === 429;
  return /\bHTTP\s+429\b/i.test(String(erro.message ?? ""));
}

function cabecalhoRetryAfterDe(erro) {
  if (erro.retryAfter !== undefined && erro.retryAfter !== null) {
    return erro.retryAfter;
  }
  const h = erro.headers;
  if (h === null || typeof h !== "object") return null;
  if (typeof h.get === "function") return h.get("retry-after");
  const entrada = Object.entries(h).find(
    ([chave]) => chave.toLowerCase() === "retry-after",
  );
  return entrada ? entrada[1] : null;
}

/** A data HTTP do `Retry-After` (IMF-fixdate RFC 9110): só este formato;
 * o Date.parse do V8 é leniente demais (aceita "-5", "abc 1", "retry 2030"). */
const RE_DATA_HTTP =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Lê `Retry-After` em milissegundos (número finito >= 0), ou null se
 * ausente, inválido ou HTTP-date no passado (cai no backoff exponencial). */
function lerRetryAfterMs(erro, agoraEpoch) {
  if (
    typeof erro.retryAfterMs === "number" &&
    Number.isFinite(erro.retryAfterMs) &&
    erro.retryAfterMs >= 0
  ) {
    return Math.round(erro.retryAfterMs);
  }
  const bruto = cabecalhoRetryAfterDe(erro);
  if (bruto === null || bruto === undefined) return null;
  if (typeof bruto === "number") {
    return Number.isFinite(bruto) && bruto >= 0
      ? Math.round(bruto * 1000)
      : null;
  }
  if (typeof bruto !== "string") return null;
  const texto = bruto.trim();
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
  if (!RE_DATA_HTTP.test(texto)) return null;
  const dataMs = Date.parse(texto);
  const agoraMs = agoraEpoch();
  if (!Number.isFinite(dataMs) || dataMs <= agoraMs) return null;
  return Math.round(dataMs - agoraMs);
}

function atrasoDo429Ms(
  erro,
  tentativa,
  { atrasoBase429Ms, atrasoMaximo429Ms, agoraEpoch },
) {
  const doCabecalho = lerRetryAfterMs(erro, agoraEpoch);
  if (doCabecalho !== null) {
    return Math.min(atrasoMaximo429Ms, Math.max(0, doCabecalho));
  }
  const exponencial = atrasoBase429Ms * 2 ** (tentativa - 1);
  return Math.min(atrasoMaximo429Ms, Math.max(0, exponencial));
}

/**
 * O `cliente` com ritmo e backoff controlado em HTTP 429: cada `consultar`
 * espera, se preciso, até `intervaloMs` depois do fim da chamada anterior
 * (com erro ou sem), e repete APENAS HTTP 429 (respeitando `Retry-After`
 * quando presente e finito, limitado a `atrasoMaximo429Ms` e nunca abaixo do
 * piso `intervaloMs`, até `maxTentativas429` tentativas totais). Nunca repete
 * 400/401/403/404, 5xx, SQLSTATE, timeout nem erro de rede. Se `cliente` já
 * veio de `clienteComRitmo`, desembrulha o cliente base, preserva o relógio
 * da chamada anterior e herda as opções omitidas para nunca multiplicar
 * tentativas (4x4) nem perder a configuração do wrapper interno.
 *
 * `ritmo` (injetável; o teste usa relógio falso):
 *   intervaloMs       inteiro >= 0 (0 = sem espera: banco local, sem limite);
 *                     qualquer outro valor vale INTERVALO_MINIMO_MS (torto
 *                     nunca fica mais rápido);
 *   agora             () => ms (padrão: performance.now, que não anda para trás);
 *   agoraEpoch        () => ms epoch para Retry-After HTTP-date (padrão: Date.now);
 *   esperar           (ms) => Promise (padrão: setTimeout);
 *   maxTentativas429  inteiro em [1, 10] (padrão: TETO_TENTATIVAS_429 = 4);
 *   atrasoBase429Ms   inteiro >= 0 (padrão: ATRASO_BASE_429_MS = 1000);
 *   atrasoMaximo429Ms inteiro em [0, 120000] (padrão: ATRASO_MAXIMO_429_MS = 30000).
 * A espera de ritmo nunca passa de `intervaloMs`: um relógio que volta para
 * trás não trava a instalação.
 */
export function clienteComRitmo(cliente, ritmo = {}) {
  const anterior =
    cliente !== null && typeof cliente === "object"
      ? ESTADO_DO_RITMO.get(cliente)
      : undefined;
  const clienteBase = anterior ? anterior.clienteBase : cliente;
  const estado = anterior ? anterior.estado : { fimDaAnterior: null };
  const baseCfg = anterior?.config;

  const iv = ritmo?.intervaloMs;
  const intervaloMs =
    iv === undefined
      ? (baseCfg?.intervaloMs ?? INTERVALO_MINIMO_MS)
      : Number.isSafeInteger(iv) && iv >= 0
        ? iv
        : INTERVALO_MINIMO_MS;
  const agora =
    typeof ritmo?.agora === "function"
      ? ritmo.agora
      : (baseCfg?.agora ?? (() => globalThis.performance.now()));
  const agoraEpoch =
    typeof ritmo?.agoraEpoch === "function"
      ? ritmo.agoraEpoch
      : (baseCfg?.agoraEpoch ?? (() => Date.now()));
  const esperar =
    typeof ritmo?.esperar === "function"
      ? ritmo.esperar
      : (baseCfg?.esperar ?? ((ms) => new Promise((ok) => setTimeout(ok, ms))));
  const mt = ritmo?.maxTentativas429;
  const maxTentativas429 =
    mt === undefined
      ? (baseCfg?.maxTentativas429 ?? TETO_TENTATIVAS_429)
      : Number.isSafeInteger(mt) &&
          mt >= 1 &&
          mt <= TETO_ABSOLUTO_TENTATIVAS_429
        ? mt
        : TETO_TENTATIVAS_429;
  const am = ritmo?.atrasoMaximo429Ms;
  const atrasoMaximo429Ms =
    am === undefined
      ? (baseCfg?.atrasoMaximo429Ms ?? ATRASO_MAXIMO_429_MS)
      : Number.isSafeInteger(am) && am >= 0 && am <= TETO_ABSOLUTO_ATRASO_429_MS
        ? am
        : ATRASO_MAXIMO_429_MS;
  const ab = ritmo?.atrasoBase429Ms;
  const atrasoBase429Ms =
    ab === undefined
      ? Math.min(
          baseCfg?.atrasoBase429Ms ?? ATRASO_BASE_429_MS,
          atrasoMaximo429Ms,
        )
      : Number.isSafeInteger(ab) && ab >= 0 && ab <= atrasoMaximo429Ms
        ? ab
        : Math.min(ATRASO_BASE_429_MS, atrasoMaximo429Ms);

  const config = {
    intervaloMs,
    agora,
    agoraEpoch,
    esperar,
    maxTentativas429,
    atrasoBase429Ms,
    atrasoMaximo429Ms,
  };

  const envolvido = {
    async consultar(sql) {
      for (let tentativa = 1; tentativa <= maxTentativas429; tentativa += 1) {
        if (
          tentativa === 1 &&
          estado.fimDaAnterior !== null &&
          intervaloMs > 0
        ) {
          const falta = Math.min(
            intervaloMs,
            estado.fimDaAnterior + intervaloMs - agora(),
          );
          if (falta > 0) await esperar(falta);
        }
        try {
          const resposta = await clienteBase.consultar(sql);
          estado.fimDaAnterior = agora();
          return resposta;
        } catch (erro) {
          estado.fimDaAnterior = agora();
          if (!ehErro429(erro) || tentativa >= maxTentativas429) {
            throw erro;
          }
          const esperaMs = atrasoDo429Ms(erro, tentativa, {
            atrasoBase429Ms,
            atrasoMaximo429Ms,
            agoraEpoch,
          });
          const esperaEfetiva = Math.max(intervaloMs, esperaMs);
          if (esperaEfetiva > 0) await esperar(esperaEfetiva);
        }
      }
    },
  };
  ESTADO_DO_RITMO.set(envolvido, { clienteBase, estado, config });
  return envolvido;
}

/** Lê a conferência dos privilégios padrão (SÓ leitura). Resposta fora do
 * formato LANÇA: nunca vira "bate". */
export async function lerPrivilegiosPadrao(cliente, sql = SQL_PRIVILEGIOS) {
  const linhas = await cliente.consultar(sql);
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    !l ||
    typeof l.papel_dono !== "string" ||
    typeof l.faltando !== "string"
  ) {
    throw new Error(
      `resposta da conferência dos privilégios padrão fora do formato: ${JSON.stringify(linhas)?.slice(0, 200)}`,
    );
  }
  return { papelDono: l.papel_dono, faltando: l.faltando };
}

const FASE_DOS_PRIVILEGIOS = "privilégios padrão";
const SEM_ELES =
  "sem eles as tabelas e funções das migrations nascem sem acesso para anon, authenticated e service_role (42501 na vitrine e no painel) ou uma guarda de migration recusa no meio";

function falhaNaLeituraDosPrivilegios(erro, aplicados, quando) {
  return {
    estado: "FALHOU",
    fase: FASE_DOS_PRIVILEGIOS,
    aplicados,
    mensagem: `FALHOU ao conferir os privilégios padrão de public ${quando} (${String(erro?.message ?? erro).slice(0, 300)}). Nenhuma migration foi enviada nesta rodada. Conferência é só leitura e o DDL é idempotente: rodar de novo é seguro.`,
  };
}

/** A recusa da retomada que achou os privilégios padrão faltando: em
 * português simples, o que pode ter acontecido, o que conferir e o SQL para
 * reaplicar à mão (os MESMOS 9 comandos do DDL e a mesma conferência). */
function recusaDaRetomadaSemPrivilegios({ papelDono, faltando }) {
  const comandos = comandosDosPrivilegiosPadrao()
    .map((c) => `${c};`)
    .join("\n");
  return [
    `FALHOU: esta retomada achou os privilégios padrão de public FALTANDO para o papel ${papelDono} (falta: ${faltando}). Nada foi gravado nesta rodada.`,
    "Por que parar: as migrations que já rodaram criaram tabelas, sequências e funções. As que nasceram enquanto os privilégios faltavam podem ter ficado sem acesso para anon, authenticated e service_role (a vitrine e o painel dariam 42501), e reaplicar agora só vale para o que nascer daqui para a frente.",
    "Antes de reaplicar à mão, conferir no SQL Editor desta loja: (1) quem tirou a regra e quando; (2) as permissões das tabelas de public (Database → Tables, ou pg_class.relacl), comparando com uma loja antiga — atenção, algumas tabelas são fechadas de propósito pelas migrations, como frota_lojas e frota_segredo. O que tiver nascido sem acesso precisa de GRANT próprio.",
    `Depois, reaplicar à mão (o mesmo que o instalador aplica):\n${comandos}`,
    `E conferir (tem de voltar faltando vazio):\n${SQL_PRIVILEGIOS}`,
    "Feito isso, rodar o instalador de novo: a retomada segue do ponto do ledger.",
  ].join("\n\n");
}

/**
 * "atualizar" com `aplicar` (lote 566): a loja que ESTE instalador concluiu
 * recebe as migrations novas do fim. O estado já foi relido e conferido por
 * quem chama (mesmoEstado). Os privilégios padrão têm de bater ANTES (o que
 * nasce agora conta com eles; faltando = FALHOU fechado, nada gravado). Sem
 * DDL do ledger e sem SQL_CONCLUIR: o ledger e a marca já existem e a marca
 * continua concluída — só os envelopes (corpo + ledger numa transação, sem ON
 * CONFLICT: outro comando que registrou a mesma versão dá 23505 e volta
 * tudo). Para na primeira falha; o OK só sai com a releitura mostrando TODAS
 * as versões enviadas no ledger e a marca ainda concluída.
 */
async function atualizarConcluida(cliente, plano) {
  let priv;
  try {
    priv = await lerPrivilegiosPadrao(cliente);
  } catch (e) {
    return falhaNaLeituraDosPrivilegios(e, [], "antes de atualizar");
  }
  if (priv.faltando !== "") {
    return {
      estado: "FALHOU",
      fase: FASE_DOS_PRIVILEGIOS,
      aplicados: [],
      mensagem: `FALHOU: a loja está instalada, mas os privilégios padrão de public do papel ${priv.papelDono} não batem (falta: ${priv.faltando}); ${SEM_ELES}. Nenhuma migration nova foi enviada: diagnóstico antes (a consulta 185-privilegios-padrao-em-public mede a regra).`,
    };
  }
  const aplicados = [];
  for (const item of plano.fila) {
    try {
      await cliente.consultar(item.envelope);
    } catch (e) {
      return falhaDeEscrita(e, item.arquivo, item.versao, aplicados);
    }
    aplicados.push(item.arquivo);
  }
  let depois;
  try {
    depois = await lerEstado(cliente);
  } catch (e) {
    return {
      estado: "FALHOU",
      fase: "conferência",
      releituraFalhou: true,
      aplicados,
      mensagem: `FALHOU ao conferir o ledger depois de atualizar (${String(e?.message ?? e).slice(0, 300)}): os ${aplicados.length} envios voltaram sem erro, mas sem a conferência não digo OK.`,
    };
  }
  const registradas = new Set(depois.versoesNoLedger);
  const faltam = plano.fila
    .filter((i) => !registradas.has(i.versao))
    .map((i) => i.versao);
  if (faltam.length > 0) {
    return {
      estado: "FALHOU",
      fase: "conferência",
      aplicados,
      mensagem: `FALHOU na conferência: o ledger não registra ${faltam.join(", ")} depois de envio sem erro. Diagnóstico antes de rodar de novo.`,
    };
  }
  if (depois.marca !== "concluida") {
    return {
      estado: "FALHOU",
      fase: "conferência",
      aplicados,
      mensagem: `FALHOU na conferência: a marca de instalação está ${depois.marca}, esperava concluída (esta rodada não mexe nela). Diagnóstico antes.`,
    };
  }
  return {
    estado: "OK",
    aplicados,
    mensagem: `OK: ${aplicados.length} migration(s) nova(s) aplicada(s) e registrada(s); o ledger tem ${registradas.size}; a instalação continua concluída.`,
  };
}

/**
 * Executa o plano. Sem `aplicar: true` (literal) é ENSAIO: só leituras.
 * Sempre relê o estado antes (o banco pode ter mudado desde o plano: outro
 * instalador, alguém no SQL Editor) e, se mudou, RECUSA sem gravar. Para na
 * primeira falha, nunca repete. Antes da 1ª migration (e antes de marcar
 * concluída) os privilégios padrão de public têm de bater no pg_default_acl;
 * não bateu, FALHOU sem enviar nada (ver o cabeçalho). TODA chamada ao
 * banco passa pelo ritmo (clienteComRitmo, `opcoes.ritmo`; padrão: 600 ms
 * entre o fim de uma resposta e o envio seguinte, relógio de verdade).
 *
 * @returns {estado: "OK"|"ENSAIO"|"NADA_A_FAZER"|"JA_INSTALADA"|"RECUSADO"|
 *          "FALHOU"|"ESTADO_DESCONHECIDO", mensagem, aplicados?, aplicaria?,
 *          arquivo?, codigo?, fase?, releituraFalhou?}  (releituraFalhou: os
 *          envios voltaram sem erro e a releitura da conferência falhou)
 */
export async function instalar(clienteSemRitmo, plano, opcoes = {}) {
  const aplicar = opcoes?.aplicar === true;
  const cliente = clienteComRitmo(clienteSemRitmo, opcoes?.ritmo);
  if (!plano || plano.acao === "recusar") {
    return {
      estado: "RECUSADO",
      mensagem: plano?.motivo ?? "RECUSADO: sem plano",
      aplicados: [],
    };
  }
  if (
    plano.acao !== "instalar" &&
    plano.acao !== "nada" &&
    plano.acao !== "ja_instalada" &&
    plano.acao !== "atualizar"
  ) {
    return {
      estado: "RECUSADO",
      mensagem: `RECUSADO: ação de plano desconhecida (${plano.acao})`,
      aplicados: [],
    };
  }

  let agora;
  try {
    agora = await lerEstado(cliente);
  } catch (e) {
    return {
      estado: "FALHOU",
      fase: "leitura",
      aplicados: [],
      mensagem: `FALHOU ao ler o estado do banco: ${String(e?.message ?? e).slice(0, 300)}. Nada foi gravado.`,
    };
  }
  if (!mesmoEstado(plano.estado, agora)) {
    return {
      estado: "RECUSADO",
      aplicados: [],
      mensagem: `RECUSADO: o banco mudou desde o plano (ledger com ${agora.versoesNoLedger.length} versão(ões), esperava ${plano.estado.versoesNoLedger.length}; marca ${agora.marca}, esperava ${plano.estado.marca}). Outro instalador rodando, ou alguém mexeu: planeje de novo. Nada foi gravado.`,
    };
  }

  if (plano.acao === "ja_instalada") {
    // Só leituras, com ou sem `aplicar`: este instalador não grava em loja
    // instalada. O sucesso só sai se os privilégios padrão também batem — uma
    // loja instalada antes desta trava (ou que perdeu a regra) aparece aqui.
    let priv;
    try {
      priv = await lerPrivilegiosPadrao(cliente);
    } catch (e) {
      return falhaNaLeituraDosPrivilegios(e, [], "da loja já instalada");
    }
    if (priv.faltando !== "") {
      return {
        estado: "FALHOU",
        fase: FASE_DOS_PRIVILEGIOS,
        aplicados: [],
        mensagem: `FALHOU: a loja está instalada (marca concluída, ledger completo), mas os privilégios padrão de public do papel ${priv.papelDono} não batem (falta: ${priv.faltando}); ${SEM_ELES}. Este instalador não grava em loja instalada: diagnóstico antes (conferir as permissões das tabelas; a consulta 185-privilegios-padrao-em-public mede a regra).`,
      };
    }
    return {
      estado: "JA_INSTALADA",
      aplicados: [],
      mensagem: `${plano.motivo} Privilégios padrão de public conferidos (papel ${priv.papelDono}). Nada foi gravado.`,
    };
  }

  if (!aplicar) {
    if (plano.acao === "nada") {
      // Só chega aqui com a marca EM CURSO e o ledger completo: a rodada
      // anterior aplicou e conferiu tudo, e a resposta da marca se perdeu.
      return {
        estado: "ENSAIO",
        aplicados: [],
        aplicaria: [],
        mensagem: `ENSAIO (nada gravado): ${plano.motivo}. Rode com --aplicar para marcar.`,
      };
    }
    return {
      estado: "ENSAIO",
      aplicados: [],
      aplicaria: plano.fila.map((i) => i.arquivo),
      mensagem: `ENSAIO (nada gravado): ${plano.motivo}. Antes da 1ª, os privilégios padrão de public. Rode com --aplicar para gravar.`,
    };
  }

  if (plano.acao === "atualizar") {
    return await atualizarConcluida(cliente, plano);
  }

  // Retomada ("instalar" com ledger, ou "nada"): o que já nasceu nasceu com os
  // privilégios que havia. Faltando agora = falha FECHADA, nada gravado.
  if (plano.jaNoLedger > 0) {
    let antes;
    try {
      antes = await lerPrivilegiosPadrao(cliente);
    } catch (e) {
      return falhaNaLeituraDosPrivilegios(e, [], "antes de retomar");
    }
    if (antes.faltando !== "") {
      return {
        estado: "FALHOU",
        fase: FASE_DOS_PRIVILEGIOS,
        aplicados: [],
        mensagem: recusaDaRetomadaSemPrivilegios(antes),
      };
    }
  }

  const aplicados = [];
  try {
    await cliente.consultar(ddlDoLedger());
  } catch (e) {
    return falhaDeEscrita(e, "(ledger)", null, aplicados, DICA_DO_LEDGER);
  }
  let priv;
  try {
    priv = await lerPrivilegiosPadrao(cliente);
  } catch (e) {
    return falhaNaLeituraDosPrivilegios(e, aplicados, "depois do DDL");
  }
  if (priv.faltando !== "") {
    return {
      estado: "FALHOU",
      fase: FASE_DOS_PRIVILEGIOS,
      aplicados,
      mensagem: `FALHOU: o DDL dos privilégios padrão de public voltou sem erro, mas o pg_default_acl do papel ${priv.papelDono} não bate (falta: ${priv.faltando}); ${SEM_ELES}. Nenhuma migration foi enviada nesta rodada. Diagnóstico antes de rodar de novo.`,
    };
  }

  if (plano.acao === "nada") {
    try {
      await cliente.consultar(SQL_CONCLUIR);
    } catch (e) {
      return falhaDeEscrita(e, "(marca de conclusão)", null, [], DICA_DA_MARCA);
    }
    return {
      estado: "NADA_A_FAZER",
      aplicados: [],
      mensagem: `${plano.motivo}: marcada agora. A loja está instalada; migration nova vai pelo aplicar-migrations.yml.`,
    };
  }

  for (const item of plano.fila) {
    try {
      await cliente.consultar(item.envelope);
    } catch (e) {
      return falhaDeEscrita(e, item.arquivo, item.versao, aplicados);
    }
    aplicados.push(item.arquivo);
  }

  // Conferência: o OK só sai se o ledger registra TODAS as versões enviadas.
  let depois;
  try {
    depois = await lerEstado(cliente);
  } catch (e) {
    return {
      estado: "FALHOU",
      fase: "conferência",
      // a releitura não aconteceu: o que os envios fizeram não foi visto
      // (o nova-loja.mjs diz INCERTO, não NÃO)
      releituraFalhou: true,
      aplicados,
      mensagem: `FALHOU ao conferir o ledger depois de aplicar (${String(e?.message ?? e).slice(0, 300)}): os ${aplicados.length} envios voltaram sem erro, mas sem a conferência não digo OK.`,
    };
  }
  const registradas = new Set(depois.versoesNoLedger);
  const faltam = plano.fila
    .filter((i) => !registradas.has(i.versao))
    .map((i) => i.versao);
  if (faltam.length > 0) {
    return {
      estado: "FALHOU",
      fase: "conferência",
      aplicados,
      mensagem: `FALHOU na conferência: o ledger não registra ${faltam.join(", ")} depois de envio sem erro. Diagnóstico antes de rodar de novo.`,
    };
  }
  if (depois.marca !== "em_curso") {
    return {
      estado: "FALHOU",
      fase: "conferência",
      aplicados,
      mensagem: `FALHOU na conferência: a marca de instalação está ${depois.marca}, esperava em_curso (o DDL a cria junto com o ledger). Não marco concluída; diagnóstico antes.`,
    };
  }

  // Só depois da conferência, e numa requisição À PARTE: a marca concluída é
  // o que encerra este instalador nesta loja (dali em diante, JA_INSTALADA ou recusa).
  try {
    await cliente.consultar(SQL_CONCLUIR);
  } catch (e) {
    return falhaDeEscrita(
      e,
      "(marca de conclusão)",
      null,
      aplicados,
      DICA_DA_MARCA,
    );
  }
  return {
    estado: "OK",
    aplicados,
    mensagem: `OK: ${aplicados.length} migrations aplicadas e registradas; o ledger tem ${registradas.size}; instalação marcada como concluída.`,
  };
}
