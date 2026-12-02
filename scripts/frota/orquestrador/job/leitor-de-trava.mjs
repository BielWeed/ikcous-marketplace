/* eslint-disable security/detect-object-injection -- as chaves indexadas são as colunas fixas da consulta (COLUNAS_DA_TRAVA) e o cadastro de lojas já validado, atrás de `Object.hasOwn`; nada vem de entrada de rede. */
/**
 * leitor-de-trava.mjs — o LEITOR DE TRAVA do banco da frota (01/12/2026,
 * tarefa T6x do E2; contrato `lerTrava` da T6m, `resolverAppliesIncertos`, e
 * da T6l, `decidirAutoResolucao`): responde "há um apply segurando o banco
 * desta loja AGORA?".
 *
 * POR QUE ELE EXISTE, E POR QUE ERRAR AQUI SAI CARO: o apply que ficou
 * INCERTO (o runner morreu no meio) só vira "nao-rodou" sozinho com o ledger
 * sem nenhuma das versões, a ficha NEGATIVA e a trava LIVRE. O runner morto
 * não mata a requisição já entregue ao Supabase: o arquivo pode estar rodando
 * agora, sem nada no ledger ainda (a versão só aparece no COMMIT). Um "livre"
 * errado aqui libera o refazer de uma migration que talvez esteja rodando =
 * migration repetida em banco de cliente. Por isso o desenho é fail-closed: o
 * único retorno que libera é `{ lida: true, livre: true }`, e cada dúvida
 * vira `{ lida: false }`.
 *
 * O QUE ELE ENXERGA (o que o apply segura, e por quanto tempo — tudo some no
 * COMMIT, no RAISE e na queda da conexão; aplicar-migrations.cjs, commit
 * f3a4238f7):
 *   1. a TRANCA DO LEDGER: `LOCK TABLE supabase_migrations.schema_migrations
 *      IN SHARE ROW EXCLUSIVE MODE NOWAIT`, 1ª instrução da transação de
 *      CADA arquivo (e da prova BEGIN/ROLLBACK). No pg_locks: uma linha
 *      `locktype = 'relation'` naquela tabela, modo ShareRowExclusiveLock;
 *   2. a TRAVA ADVISORY `pg_try_advisory_xact_lock(20261201, 1)`, tomada logo
 *      depois (a 2ª linha contra um apply que ainda rode sem a tranca). A
 *      chave de DUAS partes int4 aparece no pg_locks como
 *      `locktype = 'advisory'`, classid 20261201, objid 1, objsubid 2 (a de
 *      uma chave bigint teria objsubid 1: não é a nossa).
 * "Livre" exige as DUAS ausentes. Além da tranca, conta como ocupado
 * qualquer lock de ESCRITA no ledger (RowExclusive, Share, ShareRowExclusive,
 * Exclusive, AccessExclusive): é o que uma versão antiga do apply, um
 * `supabase db push` ou outra ferramenta seguram ao gravar o registro, e
 * "nao-rodou" com alguém gravando migrations na loja não se afirma. Fica de
 * fora, de propósito, só leitura (AccessShare: o próprio conferir e o
 * pg_dump), RowShare e ShareUpdateExclusive (vacuum/analyze automático do
 * ledger): não são apply, e tratá-los como apply travaria o "nao-rodou" por
 * motivo nenhum.
 *
 * COMO LÊ (a MESMA forma de chamada do conferir): uma consulta SELECT só, para
 * o endpoint só-leitura da Management API (`POST /v1/projects/{ref}/database/
 * query/read-only`, papel `supabase_read_only_user`, `chamarLeitura` de
 * scripts/publicacao/conferir-banco.cjs), um statement só (o MESMO
 * `contarStatements` que o conferir usa recusaria mais de um), `ref` de 20
 * letras resolvido do cadastro (lojas.json). Este módulo NÃO fala com a rede
 * nem com token nenhum: `consultar` é INJETADO (quem liga o job, T6v-3/T13,
 * entrega o transporte; os testes entregam um dublê).
 *
 * O CONTRATO DO `consultar` (quem o implementa deve cumpri-lo; o que falta é
 * dúvida):
 *   consultar({ ref, projeto, query, timeoutMs, signal })
 *     -> { ref, projeto, linhas }
 *   `ref` e `projeto` são ECO da loja que o transporte de fato consultou
 *   (o `ref` que foi para a URL, o `projeto` de onde ele saiu); `linhas` são
 *   as linhas da resposta (o array que `extrairLinhas` do conferir devolve).
 *   Lançar, rejeitar, não responder no prazo ou responder outra forma = a
 *   leitura não valeu. O `signal` é abortado quando o prazo estoura.
 *
 * A RESPOSTA TEM DE SER EXATAMENTE UMA LINHA com as 5 colunas de
 * COLUNAS_DA_TRAVA, cada uma uma contagem (inteiro >= 0, ou o texto canônico
 * dele). Uma linha só, por construção (agregados), então "mais de uma linha"
 * ou "nenhuma" já é resposta estranha. As colunas `ledger_existe`, `enxerga` e
 * `replica` são CANÁRIOS contra o "livre" que vem de uma vista cega:
 *   - `ledger_existe` = 1: o banco tem o `supabase_migrations.schema_migrations`
 *     (é um banco de loja, e a tranca teria onde existir);
 *   - `enxerga` >= 1: o pg_locks mostrou ao menos o próprio processo que
 *     fez a consulta (vista vazia por permissão ou filtro nunca vira "livre");
 *   - `replica` = 0: não é uma réplica (os locks do primário não aparecem
 *     numa réplica).
 *
 * A LOJA CERTA: `ref` e `projeto` do pedido têm de bater com o CADASTRO
 * (`lojas.json`, via `resolverRef`: o ref do projeto é o do ref pedido), e o
 * `consultar` tem de ecoar os dois. Par que não bate = nem consulta.
 *
 * MAIS DE UMA LEITURA: o padrão é 2 leituras com espera entre elas, e "livre"
 * exige TODAS livres. Fecha o caso de a requisição do apply ainda estar a
 * caminho do banco na 1ª leitura. NÃO fecha o de uma requisição que demore
 * mais que a espera para chegar (ver "O QUE NÃO SE GARANTE").
 *
 * SEGREDO: este módulo nunca recebe token e NUNCA repete texto de erro de
 * `consultar` (um 401 do Supabase pode trazer o cabeçalho): nem no retorno
 * (só `{ lida }` ou `{ lida, livre }`), nem no `diagnostico` (só um CÓDIGO
 * fechado, e o ref/projeto/disparo do pedido pelo `textoSeguro` do cadastro).
 *
 * O QUE NÃO SE GARANTE (quem liga o job precisa saber):
 *   - a premissa de que o apply que rodou naquele banco TEM a tranca/advisory
 *     (aplicar-migrations.cjs >= f3a4238f7): o banco não guarda marca disso.
 *     Um apply de versão anterior, sem advisory, não é visto por esta
 *     leitura. Pré-condição de release (CONTRATOS, T6m-7): a trava-banco no ar
 *     no banco de CADA loja antes de qualquer "nao-rodou" automático;
 *   - uma requisição que ainda não CHEGOU ao banco: só se vê o que já está
 *     tomado;
 *   - o SQL não foi executado contra um Postgres de verdade nesta tarefa (só
 *     os testes de texto e de forma); a prova viva (duas conexões, uma
 *     segurando as travas e outra lendo por esta consulta) é do CI de banco.
 *
 * NUNCA LANÇA: toda saída de `lerTrava` é um objeto novo; erro de qualquer
 * parte (consultar, resolverRef, dormir, diagnostico) vira `{ lida: false }`.
 * Erro de LIGAÇÃO (opção inválida na montagem) lança ao criar, de propósito:
 * um leitor mal ligado não deve virar um "não sei" silencioso a cada loja.
 */

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const lojasCjs = require("../../lojas.cjs");

/** A chave de DUAS partes int4 que o apply toma (`CHAVE_DA_TRAVA = '20261201, 1'`). */
export const CHAVE_DA_TRAVA = Object.freeze({
  classid: 20261201,
  objid: 1,
  objsubid: 2,
});

/** Os modos de lock no ledger que valem como "alguém está gravando migrations". */
export const MODOS_DE_ESCRITA_NO_LEDGER = Object.freeze([
  "RowExclusiveLock",
  "ShareLock",
  "ShareRowExclusiveLock",
  "ExclusiveLock",
  "AccessExclusiveLock",
]);

/** As colunas da ÚNICA linha que a consulta devolve, em ordem alfabética. */
export const COLUNAS_DA_TRAVA = Object.freeze([
  "advisory",
  "enxerga",
  "ledger",
  "ledger_existe",
  "replica",
]);

const MODOS_EM_SQL = MODOS_DE_ESCRITA_NO_LEDGER.map((m) => `'${m}'`).join(", ");
const BANCO_ATUAL =
  "(SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname = pg_catalog.current_database())";

/**
 * UM SELECT só, sem `;`, só de leitura: nenhuma função que toma lock (nada de
 * pg_advisory_*), nada do pedido dentro do texto (é o mesmo para toda loja). Os
 * agregados fazem a resposta ser SEMPRE uma linha.
 */
export const SQL_DA_TRAVA = `SELECT
  (SELECT pg_catalog.count(*)::int FROM pg_catalog.pg_locks l
    WHERE l.locktype = 'advisory'
      AND l.database = ${BANCO_ATUAL}
      AND l.classid = ${CHAVE_DA_TRAVA.classid}
      AND l.objid = ${CHAVE_DA_TRAVA.objid}
      AND l.objsubid = ${CHAVE_DA_TRAVA.objsubid}) AS advisory,
  (SELECT pg_catalog.count(*)::int FROM pg_catalog.pg_locks l
    WHERE l.pid = pg_catalog.pg_backend_pid()) AS enxerga,
  (SELECT pg_catalog.count(*)::int FROM pg_catalog.pg_locks l
    JOIN pg_catalog.pg_class c ON c.oid = l.relation
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE l.locktype = 'relation'
      AND l.database = ${BANCO_ATUAL}
      AND n.nspname = 'supabase_migrations'
      AND c.relname = 'schema_migrations'
      AND l.mode IN (${MODOS_EM_SQL})) AS ledger,
  (SELECT pg_catalog.count(*)::int FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'supabase_migrations'
      AND c.relname = 'schema_migrations') AS ledger_existe,
  (CASE WHEN pg_catalog.pg_is_in_recovery() THEN 1 ELSE 0 END) AS replica`;

/** O padrão: 2 leituras, 3 s entre elas, 30 s de prazo por leitura. */
export const LEITURAS_PADRAO = 2;
export const ESPERA_PADRAO_MS = 3000;
export const PRAZO_PADRAO_MS = 30_000;
const LEITURAS_MAXIMAS = 5;
const ESPERA_MAXIMA_MS = 60_000;
const PRAZO_MAXIMO_MS = 120_000;
const TAMANHO_MAXIMO_DO_DISPARO = 200;

const RE_CONTAGEM_EM_TEXTO = /^(?:0|[1-9][0-9]{0,8})$/;

const dormirDeVerdade = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Objeto de dados simples (o que `JSON.parse` entrega), não array nem instância. */
function ehObjetoSimples(v) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Inteiro >= 0 (ou o texto canônico dele), senão null. */
function contagem(v) {
  if (typeof v === "number")
    return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v === "string" && RE_CONTAGEM_EM_TEXTO.test(v)) return Number(v);
  return null;
}

/**
 * Lê UMA resposta do `consultar`. → { motivo } se a leitura não vale (o motivo
 * é um código fechado), ou { ocupada: boolean }.
 */
function interpretar(resposta, ref, projeto) {
  if (!ehObjetoSimples(resposta)) return { motivo: "RESPOSTA_TORTA" };
  if (resposta.ref !== ref || resposta.projeto !== projeto)
    return { motivo: "LOJA_DIFERENTE" };
  const { linhas } = resposta;
  if (!Array.isArray(linhas) || linhas.length !== 1)
    return { motivo: "RESPOSTA_TORTA" };
  const linha = linhas[0];
  if (!ehObjetoSimples(linha)) return { motivo: "RESPOSTA_TORTA" };
  const chaves = Object.keys(linha).sort();
  if (
    chaves.length !== COLUNAS_DA_TRAVA.length ||
    chaves.some((c, i) => c !== COLUNAS_DA_TRAVA[i])
  )
    return { motivo: "RESPOSTA_TORTA" };
  const n = {};
  for (const c of COLUNAS_DA_TRAVA) {
    n[c] = contagem(linha[c]);
    if (n[c] === null) return { motivo: "RESPOSTA_TORTA" };
  }
  if (n.ledger_existe !== 1 || n.enxerga < 1 || n.replica !== 0)
    return { motivo: "BANCO_FORA_DO_ESPERADO" };
  return { ocupada: n.advisory > 0 || n.ledger > 0 };
}

/**
 * Cria o leitor. → `lerTrava({ ref, projeto, disparo }) -> { lida, livre }`.
 *
 * @param {object} opcoes
 * @param {Function} opcoes.consultar   ver "O CONTRATO DO `consultar`" no cabeçalho
 * @param {Function} [opcoes.resolverRef] (projeto) -> ref de 20 letras; o padrão lê o lojas.json
 * @param {Function} [opcoes.dormir]    (ms) -> Promise; o padrão é setTimeout
 * @param {number}   [opcoes.leituras]  de 2 a 5 (padrão 2); "livre" exige todas livres
 * @param {number}   [opcoes.esperaEntreLeiturasMs] de 0 a 60000 (padrão 3000)
 * @param {number}   [opcoes.timeoutMs] de 1 a 120000 (padrão 30000), por leitura
 * @param {Function} [opcoes.diagnostico] ({ motivo, ref, projeto, disparo, leitura }) só CÓDIGOS
 */
export function criarLeitorDeTrava(opcoes) {
  const o = opcoes ?? {};
  if (typeof o.consultar !== "function")
    throw new TypeError("criarLeitorDeTrava: consultar precisa ser uma função");
  if (o.resolverRef !== undefined && typeof o.resolverRef !== "function")
    throw new TypeError(
      "criarLeitorDeTrava: resolverRef precisa ser uma função",
    );
  if (o.dormir !== undefined && typeof o.dormir !== "function")
    throw new TypeError("criarLeitorDeTrava: dormir precisa ser uma função");
  if (o.diagnostico !== undefined && typeof o.diagnostico !== "function")
    throw new TypeError(
      "criarLeitorDeTrava: diagnostico precisa ser uma função",
    );
  const inteiroEntre = (valor, padrao, min, max, nome) => {
    const v = valor === undefined ? padrao : valor;
    if (!Number.isInteger(v) || v < min || v > max)
      throw new RangeError(
        `criarLeitorDeTrava: ${nome} precisa ser um inteiro de ${min} a ${max}`,
      );
    return v;
  };
  const leituras = inteiroEntre(
    o.leituras,
    LEITURAS_PADRAO,
    2,
    LEITURAS_MAXIMAS,
    "leituras",
  );
  const espera = inteiroEntre(
    o.esperaEntreLeiturasMs,
    ESPERA_PADRAO_MS,
    0,
    ESPERA_MAXIMA_MS,
    "esperaEntreLeiturasMs",
  );
  const prazo = inteiroEntre(
    o.timeoutMs,
    PRAZO_PADRAO_MS,
    1,
    PRAZO_MAXIMO_MS,
    "timeoutMs",
  );
  const consultar = o.consultar;
  const dormir = o.dormir ?? dormirDeVerdade;
  const diagnosticar = o.diagnostico;

  let refsDoCadastro = null;
  const resolverRef =
    o.resolverRef ??
    ((projeto) => {
      refsDoCadastro ??= lojasCjs.refsPorProjeto();
      return Object.hasOwn(refsDoCadastro, projeto)
        ? refsDoCadastro[projeto]
        : undefined;
    });

  /** Conta de si só um CÓDIGO; o que sai do pedido passa pelo textoSeguro. */
  const contar = (motivo, pedido, leitura) => {
    if (diagnosticar === undefined) return;
    try {
      diagnosticar({
        motivo,
        ref: lojasCjs.textoSeguro(pedido?.ref, 20),
        projeto: lojasCjs.textoSeguro(pedido?.projeto, 40),
        disparo: lojasCjs.textoSeguro(pedido?.disparo, 80),
        leitura,
      });
    } catch {
      /* quem escuta não muda o resultado */
    }
  };

  /** UMA consulta com prazo. → { resposta } ou { motivo }. Nunca lança. */
  async function consultarUmaVez(ref, projeto) {
    const controle = new AbortController();
    let temporizador;
    const estouro = new Promise((resolve) => {
      temporizador = setTimeout(() => {
        controle.abort();
        resolve({ motivo: "PRAZO" });
      }, prazo);
    });
    const chamada = Promise.resolve()
      .then(() =>
        consultar(
          Object.freeze({
            ref,
            projeto,
            query: SQL_DA_TRAVA,
            timeoutMs: prazo,
            signal: controle.signal,
          }),
        ),
      )
      .then(
        (resposta) => ({ resposta }),
        // o erro NÃO é lido: pode trazer cabeçalho, URL ou token
        () => ({ motivo: "CONSULTA_FALHOU" }),
      );
    try {
      return await Promise.race([chamada, estouro]);
    } finally {
      clearTimeout(temporizador);
    }
  }

  return async function lerTrava(pedido) {
    try {
      const ref = pedido?.ref;
      const projeto = pedido?.projeto;
      const disparo = pedido?.disparo;
      if (
        !ehObjetoSimples(pedido) ||
        typeof ref !== "string" ||
        !lojasCjs.RE_REF.test(ref) ||
        typeof projeto !== "string" ||
        !lojasCjs.RE_PROJETO.test(projeto) ||
        typeof disparo !== "string" ||
        disparo.length < 1 ||
        disparo.length > TAMANHO_MAXIMO_DO_DISPARO
      ) {
        contar("ENTRADA", pedido, 0);
        return { lida: false };
      }
      if (resolverRef(projeto) !== ref) {
        contar("LOJA_DIFERENTE", pedido, 0);
        return { lida: false };
      }
      for (let leitura = 1; leitura <= leituras; leitura++) {
        if (leitura > 1) await dormir(espera);
        const lido = await consultarUmaVez(ref, projeto);
        if (lido.motivo !== undefined) {
          contar(lido.motivo, pedido, leitura);
          return { lida: false };
        }
        const visto = interpretar(lido.resposta, ref, projeto);
        if (visto.motivo !== undefined) {
          contar(visto.motivo, pedido, leitura);
          return { lida: false };
        }
        if (visto.ocupada) {
          contar("TRAVA_PRESENTE", pedido, leitura);
          return { lida: true, livre: false };
        }
      }
      contar("LIVRE", pedido, leituras);
      return { lida: true, livre: true };
    } catch {
      // qualquer outra coisa (resolverRef, dormir...) é dúvida; o erro não é lido
      contar("ERRO_INTERNO", pedido, 0);
      return { lida: false };
    }
  };
}
